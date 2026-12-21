// sources/plugins/npm-scripts/backend/index.js
// Backend плагина NPM Scripts — перенос sources/server/npm.js.
// Регистрирует IPC: npm-scripts-list, npm-run-script, npm-stop-script.

import path from "node:path";
import { readFile, stat } from "node:fs/promises";
import { spawn } from "node:child_process";
import crypto from "node:crypto";

const MAX_OUTPUT_BYTES = 2 * 1024 * 1024;

// Скрипты из package.json открытого проекта исполняются через
// shell (`shell: isWin`) — вредоносный package.json = RCE при нажатии «Запустить».
const pendingRunTokens = new Map(); // token -> { root, name, expiresAt }
const RUN_TOKEN_TTL_MS = 60_000;

function _pruneExpiredTokens() {
  const now = Date.now();
  for (const [tok, rec] of pendingRunTokens) {
    if (rec.expiresAt <= now) pendingRunTokens.delete(tok);
  }
}

async function listNpmScripts(root) {
  const pkgPath = path.join(root, "package.json");
  let raw;
  try {
    raw = await readFile(pkgPath, "utf-8");
  } catch (e) {
    if (e.code === "ENOENT") {
      return { found: false, scripts: [], packageManager: null };
    }
    return {
      found: true,
      error: "package.json не читается: " + e.message,
      scripts: [],
    };
  }

  let pkg;
  try {
    pkg = JSON.parse(raw);
  } catch (e) {
    return {
      found: true,
      error: "package.json содержит ошибку JSON: " + e.message,
      scripts: [],
    };
  }

  const scriptsObj =
    pkg && pkg.scripts && typeof pkg.scripts === "object" ? pkg.scripts : {};
  const scripts = Object.entries(scriptsObj).map(([name, cmd]) => ({
    name,
    command: String(cmd),
  }));

  let packageManager = "npm";
  const checks = [
    ["pnpm-lock.yaml", "pnpm"],
    ["yarn.lock", "yarn"],
    ["bun.lockb", "bun"],
  ];
  for (const [file, name] of checks) {
    try {
      await stat(path.join(root, file));
      packageManager = name;
      break;
    } catch {}
  }

  return { found: true, scripts, packageManager };
}

const SCRIPT_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9:_.-]*$/;

async function runNpmScript(root, name, job, progress) {
  if (typeof name !== "string" || !SCRIPT_NAME_RE.test(name)) {
    throw new Error(`Недопустимое имя скрипта: ${JSON.stringify(name)}`);
  }
  const info = await listNpmScripts(root);
  if (!info.found) throw new Error("package.json не найден");
  if (info.error) throw new Error(info.error);
  if (!info.scripts.some((s) => s.name === name)) {
    throw new Error(`Скрипт "${name}" не найден в package.json`);
  }

  const pm = info.packageManager || "npm";
  const isWin = process.platform === "win32";
  // По умолчанию — без shell (прямой spawn pm). На Windows .cmd-файлы
  // требуют shell, поэтому там shell остаётся, но только после подтверждения.
  const useShell = isWin;
  const command = isWin ? `${pm}.cmd` : pm;

  let totalBytes = 0;

  progress("npm-output", `$ ${pm} run ${name}\n`);

  return new Promise((resolve, reject) => {
    let proc;
    try {
      proc = spawn(command, ["run", name], {
        cwd: root,
        windowsHide: true,
        shell: useShell,
        env: { ...process.env, FORCE_COLOR: "0", CI: "1" },
      });
    } catch (e) {
      progress("npm-output", `[error] ${e.message}\n`);
      reject(e);
      return;
    }
    job.proc = proc;

    let aborted = false;
    const onAbort = () => {
      aborted = true;
      try {
        if (isWin) {
          spawn("taskkill", ["/pid", proc.pid, "/T", "/F"], {
            windowsHide: true,
          });
        } else {
          proc.kill("SIGKILL");
        }
      } catch {}
    };

    if (job.controller) {
      if (job.controller.signal.aborted) onAbort();
      else
        job.controller.signal.addEventListener("abort", onAbort, {
          once: true,
        });
    }

    const handleData = (chunk) => {
      if (totalBytes >= MAX_OUTPUT_BYTES) return;
      const text = chunk.toString("utf-8");
      totalBytes += Buffer.byteLength(text, "utf-8");
      progress("npm-output", text);
      if (totalBytes >= MAX_OUTPUT_BYTES) {
        progress("npm-output", "\n[вывод обрезан: превышен лимит]\n");
        onAbort();
      }
    };

    proc.stdout?.on("data", handleData);
    proc.stderr?.on("data", handleData);

    proc.on("close", (code) => {
      job.proc = null;
      if (job.controller) {
        try {
          job.controller.signal.removeEventListener("abort", onAbort);
        } catch {}
      }
      progress("npm-output", `\n[exit ${code ?? "?"}]\n`);
      resolve({ exitCode: code, ok: code === 0, stopped: aborted });
    });
    proc.on("error", (e) => {
      job.proc = null;
      if (job.controller) {
        try {
          job.controller.signal.removeEventListener("abort", onAbort);
        } catch {}
      }
      progress("npm-output", `\n[error] ${e.message}\n`);
      reject(e);
    });
  });
}

export default {
  id: "npm-scripts",
  handlers: {
    "npm-scripts-list": async (payload) => await listNpmScripts(payload.root),
    // Выдаёт одноразовый токен на запуск скрипта. Frontend обязан
    // показать пользователю точную команду и получить подтверждение, затем
    // вернуть токен в npm-run-script.
    "npm-scripts-confirm-run": async (payload) => {
      _pruneExpiredTokens();
      const root = String(payload?.root || "");
      const name = String(payload?.name || "");
      if (!root || !SCRIPT_NAME_RE.test(name)) {
        return { ok: false, error: "Недопустимые параметры" };
      }
      const info = await listNpmScripts(root);
      if (!info.found) return { ok: false, error: "package.json не найден" };
      if (info.error) return { ok: false, error: info.error };
      const script = info.scripts.find((s) => s.name === name);
      if (!script) return { ok: false, error: `Скрипт "${name}" не найден` };
      const pm = info.packageManager || "npm";
      const isWin = process.platform === "win32";
      const commandLine = `${pm} run ${name}`;
      const token = crypto.randomBytes(24).toString("hex");
      pendingRunTokens.set(token, {
        root,
        name,
        expiresAt: Date.now() + RUN_TOKEN_TTL_MS,
      });
      return {
        ok: true,
        token,
        commandLine,
        packageManager: pm,
        willUseShell: isWin,
      };
    },
    "npm-run-script": async (payload, ctx) => {
      // Требуем валидный одноразовый токен от confirm-run.
      const token = String(payload?.token || "");
      _pruneExpiredTokens();
      const rec = pendingRunTokens.get(token);
      if (!rec) {
        throw new Error(
          "Запуск отклонён: нет подтверждения пользователя (нужен токен от npm-scripts-confirm-run).",
        );
      }
      if (rec.root !== payload.root || rec.name !== payload.name) {
        pendingRunTokens.delete(token);
        throw new Error("Запуск отклонён: токен не соответствует запросу.");
      }
      pendingRunTokens.delete(token);

      const job = ctx.createJob({ kind: "npm" });
      try {
        return await runNpmScript(
          payload.root,
          payload.name,
          job,
          ctx.progress,
        );
      } finally {
        ctx.releaseJob();
      }
    },
    "npm-stop-script": async (_payload, ctx) => ({
      stopped: ctx.stopJobsWithProc("npm"),
    }),
  },
};
