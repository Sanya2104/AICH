// sources/plugins/terminal/backend/index.js
// Backend плагина Terminal — перенос sources/server/terminal.js.
// Регистрирует IPC-действия: terminal-run, terminal-stop.

import { spawn } from "node:child_process";
import path from "node:path";
import { stat } from "node:fs/promises";
import {
  RUN_SHELL_TIMEOUT_MS,
  RUN_SHELL_BLOCKED_RE,
} from "../../../server/config.js";
import { decodeShellChunk } from "../../../server/shell-output.js";

const TERMINAL_MAX_OUTPUT_BYTES = 2 * 1024 * 1024;

async function validateRoot(rawRoot) {
  const root = String(rawRoot || "").trim();
  if (!root) throw new Error("Не указан корень проекта");
  const resolved = path.resolve(root);
  let s;
  try {
    s = await stat(resolved);
  } catch (e) {
    throw new Error("Корень проекта недоступен: " + e.message);
  }
  if (!s.isDirectory()) throw new Error("Корень проекта не является папкой");
  return resolved;
}

async function runTerminalCommand(root, command, job, progress) {
  const cmd = String(command || "").trim();
  if (!cmd) throw new Error("Пустая команда");
  if (cmd.length > 2000) {
    throw new Error(
      `Команда слишком длинная (${cmd.length} симв., максимум 2000).`,
    );
  }
  if (RUN_SHELL_BLOCKED_RE.test(cmd)) {
    throw new Error(
      "Команда заблокирована как потенциально разрушительная. " +
        "Если она действительно нужна — выполните её напрямую в системном терминале.",
    );
  }

  const isWin = process.platform === "win32";
  const shell = isWin ? process.env.ComSpec || "cmd.exe" : "/bin/bash";
  const fullCmd = isWin ? `chcp 65001 >nul 2>&1 & ${cmd}` : cmd;
  const args = isWin ? ["/c", fullCmd] : ["-c", cmd];

  return new Promise((resolve, reject) => {
    let proc;
    try {
      proc = spawn(shell, args, {
        cwd: root,
        windowsHide: true,
        env: { ...process.env, FORCE_COLOR: "0", CI: "1" },
      });
    } catch (e) {
      reject(new Error("Не удалось запустить команду: " + e.message));
      return;
    }
    job.proc = proc;

    let aborted = false;
    let totalBytes = 0;
    let timeoutFired = false;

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

    const timeout = setTimeout(() => {
      timeoutFired = true;
      onAbort();
    }, RUN_SHELL_TIMEOUT_MS);

    const handleData = (chunk) => {
      if (totalBytes >= TERMINAL_MAX_OUTPUT_BYTES) return;
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
      totalBytes += buf.length;
      const text = decodeShellChunk(buf);
      progress("terminal-output", text);
      if (totalBytes >= TERMINAL_MAX_OUTPUT_BYTES) {
        progress("terminal-output", "\n[вывод обрезан: превышен лимит 2 MB]\n");
        onAbort();
      }
    };

    proc.stdout?.on("data", handleData);
    proc.stderr?.on("data", handleData);

    proc.on("close", (code) => {
      clearTimeout(timeout);
      job.proc = null;
      if (job.controller) {
        try {
          job.controller.signal.removeEventListener("abort", onAbort);
        } catch {}
      }
      if (timeoutFired) {
        progress(
          "terminal-output",
          `\n[таймаут ${RUN_SHELL_TIMEOUT_MS / 1000}с — команда остановлена]\n`,
        );
      } else if (aborted) {
        progress("terminal-output", "\n[остановлено пользователем]\n");
      } else if (code !== 0 && code !== null) {
        progress("terminal-output", `\n[exit ${code}]\n`);
      }
      resolve({ exitCode: code, ok: code === 0, stopped: aborted });
    });

    proc.on("error", (e) => {
      clearTimeout(timeout);
      job.proc = null;
      if (job.controller) {
        try {
          job.controller.signal.removeEventListener("abort", onAbort);
        } catch {}
      }
      progress("terminal-output", `\n[error] ${e.message}\n`);
      reject(e);
    });
  });
}

export default {
  id: "terminal",
  handlers: {
    "terminal-run": async (payload, ctx) => {
      const root = await validateRoot(payload.root);
      const job = ctx.createJob({ kind: "terminal" });
      try {
        return await runTerminalCommand(
          root,
          payload.command,
          job,
          ctx.progress,
        );
      } finally {
        ctx.releaseJob();
      }
    },
    "terminal-stop": async (_payload, ctx) => ({
      stopped: ctx.stopJobsWithProc("terminal"),
    }),
  },
};
