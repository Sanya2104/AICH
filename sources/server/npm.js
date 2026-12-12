// sources/server/npm.js
// Чтение package.json и запуск npm-скриптов через spawn.

import path from "node:path";
import { readFile, stat } from "node:fs/promises";
import { spawn } from "node:child_process";

const MAX_OUTPUT_BYTES = 2 * 1024 * 1024;

export async function listNpmScripts(root) {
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

export async function runNpmScript(root, name, job, progress) {
  const info = await listNpmScripts(root);
  if (!info.found) throw new Error("package.json не найден");
  if (info.error) throw new Error(info.error);
  if (!info.scripts.some((s) => s.name === name)) {
    throw new Error(`Скрипт "${name}" не найден в package.json`);
  }

  const pm = info.packageManager || "npm";
  const isWin = process.platform === "win32";
  const command = isWin ? `${pm}.cmd` : pm;

  let totalBytes = 0;

  progress("npm-output", `$ ${pm} run ${name}\n`);

  return new Promise((resolve, reject) => {
    let proc;
    try {
      proc = spawn(command, ["run", name], {
        cwd: root,
        windowsHide: true,
        shell: true,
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
          // ★ На Windows убиваем всё дерево процессов (cmd.exe + node)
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

    proc.stdout.on("data", handleData);
    proc.stderr.on("data", handleData);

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
