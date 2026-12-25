// sources/plugins/logcat/backend/index.js
// Backend плагина Logcat — перенос sources/server/logcat.js.
// Регистрирует IPC-действия: logcat-devices, logcat-run, logcat-stop,
// logcat-adb-restart (kill-server + start-server).

import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import path from "node:path";
import os from "node:os";
import { access, constants } from "node:fs/promises";
import { decodeShellChunk } from "../../../server/shell-output.js";

const execFileP = promisify(execFile);

const LOGCAT_FLUSH_MS = 100;
const LOGCAT_FLUSH_LINES = 200;

let _adbPathCache = null;
let _adbPathCacheExplicit = null;

function adbBinaryName() {
  return process.platform === "win32" ? "adb.exe" : "adb";
}

async function fileExists(p) {
  if (!p) return false;
  try {
    await access(p, constants.F_OK);
    return true;
  } catch {
    return false;
  }
}

function commonAdbCandidates() {
  const name = adbBinaryName();
  const list = [];
  const home = os.homedir();

  for (const envName of ["ANDROID_HOME", "ANDROID_SDK_ROOT"]) {
    const v = process.env[envName];
    if (v) list.push(path.join(v, "platform-tools", name));
  }

  if (process.platform === "win32") {
    const localAppData =
      process.env.LOCALAPPDATA || path.join(home, "AppData", "Local");
    const programFiles = process.env.ProgramFiles || "C:\\Program Files";
    const programFilesX86 =
      process.env["ProgramFiles(x86)"] || "C:\\Program Files (x86)";
    list.push(
      path.join(localAppData, "Android", "Sdk", "platform-tools", name),
      path.join(
        home,
        "AppData",
        "Local",
        "Android",
        "Sdk",
        "platform-tools",
        name,
      ),
      "C:\\Android\\platform-tools\\adb.exe",
      "C:\\platform-tools\\adb.exe",
      "C:\\adb\\adb.exe",
      path.join(programFiles, "Android", "platform-tools", name),
      path.join(programFilesX86, "Android", "platform-tools", name),
    );
  } else if (process.platform === "darwin") {
    list.push(
      path.join(home, "Library", "Android", "sdk", "platform-tools", name),
      "/usr/local/bin/adb",
      "/opt/homebrew/bin/adb",
    );
  } else {
    list.push(
      path.join(home, "Android", "Sdk", "platform-tools", name),
      "/usr/local/bin/adb",
      "/usr/bin/adb",
      "/opt/android-sdk/platform-tools/adb",
      "/snap/bin/adb",
    );
  }
  return list;
}

// Валидация явного пути к adb.
// Если путь не прошёл — возвращаем null, и resolveAdbPath падёт с ошибкой.
const _userSelectedAdbPaths = new Set();
const ADB_PATHS_MAX = 500;

// Ключ сравнения: на Windows пути регистронезависимы (C:\X\adb.exe == c:\x\ADB.EXE).
function _adbPathKey(p) {
  const resolved = path.resolve(String(p));
  return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

export function registerUserSelectedAdbPath(p) {
  if (!p) return;
  const key = _adbPathKey(p);
  // LRU: повторная регистрация переносит путь в конец очереди.
  if (_userSelectedAdbPaths.has(key)) _userSelectedAdbPaths.delete(key);
  _userSelectedAdbPaths.add(key);
  // Ограничиваем размер списка, чтобы он не рос бесконечно.
  while (_userSelectedAdbPaths.size > ADB_PATHS_MAX) {
    const oldest = _userSelectedAdbPaths.values().next().value;
    _userSelectedAdbPaths.delete(oldest);
  }
}

async function validateAdbExplicitPath(exp) {
  const full = path.resolve(exp);
  const base = path.basename(full).toLowerCase();
  const expectedName = adbBinaryName().toLowerCase();
  if (base !== expectedName) {
    throw new Error(
      `Недопустимый путь к adb: имя файла должно быть "${expectedName}", получено "${base}".`,
    );
  }
  // Явно выбранный пользователем путь (через диалог) — доверяем.
  if (_userSelectedAdbPaths.has(_adbPathKey(full))) {
    if (await fileExists(full)) return full;
  }
  // Доверенные каталоги: Android SDK + PATH.
  const trustedDirs = [];
  for (const envName of ["ANDROID_HOME", "ANDROID_SDK_ROOT"]) {
    const v = process.env[envName];
    if (v) trustedDirs.push(path.resolve(v));
  }
  if (process.platform === "win32") {
    const localAppData =
      process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
    trustedDirs.push(path.resolve(localAppData, "Android", "Sdk"));
    trustedDirs.push(
      path.resolve(os.homedir(), "AppData", "Local", "Android", "Sdk"),
    );
    const pf = process.env.ProgramFiles || "C:\\Program Files";
    const pfx = process.env["ProgramFiles(x86)"] || "C:\\Program Files (x86)";
    trustedDirs.push(path.resolve(pf, "Android"));
    trustedDirs.push(path.resolve(pfx, "Android"));
  } else if (process.platform === "darwin") {
    trustedDirs.push(
      path.resolve(os.homedir(), "Library", "Android", "sdk"),
      "/usr/local/bin",
      "/opt/homebrew/bin",
    );
  } else {
    trustedDirs.push(
      path.resolve(os.homedir(), "Android", "Sdk"),
      "/usr/local/bin",
      "/usr/bin",
      "/opt/android-sdk",
      "/snap/bin",
    );
  }
  // PATH-каталоги.
  const pathEnv = process.env.PATH || "";
  for (const dir of pathEnv.split(path.delimiter)) {
    if (dir) trustedDirs.push(path.resolve(dir));
  }
  for (const dir of trustedDirs) {
    if (full.startsWith(dir + path.sep) || full === dir) {
      if (await fileExists(full)) return full;
    }
  }
  throw new Error(
    `Путь к adb вне доверенных каталогов: ${full}\n` +
      `Разрешены только Android SDK, каталоги из PATH и пути, выбранные через диалог.\n` +
      `Проверьте «Настройки → Android» (поле «Путь к adb»).`,
  );
}

async function resolveAdbPath(explicitPath) {
  const exp = String(explicitPath || "").trim();

  if (exp !== _adbPathCacheExplicit) {
    _adbPathCache = null;
    _adbPathCacheExplicit = exp;
  }
  if (_adbPathCache) return _adbPathCache;

  if (exp) {
    // Валидация явного пути к adb.
    const validated = await validateAdbExplicitPath(exp);
    _adbPathCache = validated;
    return validated;
  }

  for (const c of commonAdbCandidates()) {
    if (await fileExists(c)) {
      _adbPathCache = c;
      return c;
    }
  }

  try {
    await execFileP(adbBinaryName(), ["version"], {
      windowsHide: true,
      timeout: 3000,
    });
    _adbPathCache = adbBinaryName();
    return _adbPathCache;
  } catch (e) {
    if (e && e.code && e.code !== "ENOENT") {
      _adbPathCache = adbBinaryName();
      return _adbPathCache;
    }
  }

  const checked = commonAdbCandidates()
    .map((p) => "  " + p)
    .join("\n");
  throw new Error(
    "adb не найден в PATH и стандартных местах Android SDK.\n\n" +
      "Проверены пути:\n" +
      checked +
      "\n  и PATH.\n\n" +
      "Решения:\n" +
      "  1. Установите Android platform-tools и добавьте папку platform-tools в PATH,\n" +
      "  2. или откройте «Настройки → Android» и укажите путь к adb.exe вручную.",
  );
}

function execAdb(adbPath, args, timeoutMs) {
  return execFileP(adbPath, args, { windowsHide: true, timeout: timeoutMs });
}

async function listAdbDevices(opts = {}) {
  const adb = await resolveAdbPath(opts.adbPath);

  try {
    await execAdb(adb, ["version"], 3000);
  } catch (e) {
    throw new Error(
      "Не удалось запустить adb (" + adb + "): " + (e.message || e),
    );
  }

  let stdout;
  try {
    const r = await execAdb(adb, ["devices", "-l"], 5000);
    stdout = r.stdout || "";
  } catch (e) {
    throw new Error(
      "adb devices: " + ((e.stderr || e.message || "").trim() || e),
    );
  }

  const lines = stdout.split("\n").slice(1);
  const devices = [];
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    const parts = line.split(/\s+/);
    if (parts.length < 2) continue;
    const serial = parts[0];
    const state = parts[1];
    let model = "";
    for (let i = 2; i < parts.length; i++) {
      if (parts[i].startsWith("model:")) {
        model = parts[i].slice("model:".length);
        break;
      }
    }
    devices.push({ serial, state, model });
  }
  return devices;
}

async function runLogcat(opts, job, progress) {
  const serial = String((opts && opts.serial) || "").trim();
  if (!serial) throw new Error("Не выбрано устройство.");
  const adb = await resolveAdbPath(opts && opts.adbPath);
  const args = ["-s", serial, "logcat", "-v", "threadtime"];

  return new Promise((resolve, reject) => {
    let proc;
    try {
      proc = spawn(adb, args, { windowsHide: true });
    } catch (e) {
      reject(new Error("Не удалось запустить adb: " + e.message));
      return;
    }
    job.proc = proc;

    let aborted = false;
    let pendingLines = [];
    let flushTimer = null;
    let buf = "";

    const flush = () => {
      if (flushTimer) {
        clearTimeout(flushTimer);
        flushTimer = null;
      }
      if (!pendingLines.length) return;
      progress("logcat-output", pendingLines.join("\n") + "\n");
      pendingLines = [];
    };

    const scheduleFlush = () => {
      if (!flushTimer) {
        flushTimer = setTimeout(flush, LOGCAT_FLUSH_MS);
      }
    };

    const onAbort = () => {
      aborted = true;
      if (flushTimer) {
        clearTimeout(flushTimer);
        flushTimer = null;
      }
      try {
        if (process.platform === "win32") {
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
      buf += decodeShellChunk(chunk);
      const lines = buf.split("\n");
      buf = lines.pop() || "";
      if (!lines.length) return;
      for (const l of lines) pendingLines.push(l);
      if (pendingLines.length >= LOGCAT_FLUSH_LINES) flush();
      else scheduleFlush();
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
      if (buf) {
        pendingLines.push(buf);
        buf = "";
      }
      flush();
      resolve({ ok: true, stopped: aborted, exitCode: code });
    });

    proc.on("error", (e) => {
      job.proc = null;
      if (job.controller) {
        try {
          job.controller.signal.removeEventListener("abort", onAbort);
        } catch {}
      }
      reject(new Error("Ошибка adb: " + e.message));
    });
  });
}

// ═══════════════════════════════════════════════════════════════════
// Перезапуск ADB-сервера: kill-server + start-server.
// Возвращает сводку для UI (версия, число устройств, вывод команд).
// ═══════════════════════════════════════════════════════════════════
async function restartAdbServer(opts = {}) {
  const adb = await resolveAdbPath(opts.adbPath);

  // 1. kill-server — сервер мог не быть запущен, это не ошибка.
  let killOut = "";
  try {
    const r = await execAdb(adb, ["kill-server"], 5000);
    killOut = ((r.stdout || "") + (r.stderr || "")).trim();
  } catch (e) {
    killOut = (e.stderr || e.message || "" || "").trim();
  }

  // 2. start-server — вот это обязательно должно пройти.
  let startOut = "";
  try {
    const r = await execAdb(adb, ["start-server"], 10000);
    startOut = ((r.stdout || "") + (r.stderr || "")).trim();
  } catch (e) {
    throw new Error(
      "adb start-server: " +
        ((e.stderr || e.message || "").trim() || String(e)),
    );
  }

  // 3. Best-effort: версия + количество устройств для отчёта.
  let version = "";
  try {
    const v = await execAdb(adb, ["version"], 3000);
    const lines = (v.stdout || "").split("\n").filter((l) => l.trim());
    version = lines[0] ? lines[0].trim() : "";
  } catch {}

  let devicesCount = null;
  try {
    const d = await execAdb(adb, ["devices"], 5000);
    const lines = (d.stdout || "")
      .split("\n")
      .slice(1)
      .filter((l) => l.trim());
    devicesCount = lines.length;
  } catch {}

  return {
    adb,
    killOutput: killOut,
    startOutput: startOut,
    version,
    devicesCount,
  };
}

export default {
  id: "logcat",
  handlers: {
    "logcat-devices": async (payload) => {
      return await listAdbDevices({
        adbPath: payload && payload.adbPath,
      });
    },
    "logcat-run": async (payload, ctx) => {
      const job = ctx.createJob({ kind: "logcat" });
      try {
        return await runLogcat(
          {
            serial: payload && payload.serial,
            adbPath: payload && payload.adbPath,
          },
          job,
          ctx.progress,
        );
      } finally {
        ctx.releaseJob();
      }
    },
    "logcat-stop": async (_payload, ctx) => ({
      stopped: ctx.stopJobsWithProc("logcat"),
    }),
    "logcat-adb-restart": async (payload) => {
      return await restartAdbServer({
        adbPath: payload && payload.adbPath,
      });
    },
    // Регистрация пути к adb, выбранного через диалог.
    // Вызывается фронтом ТОЛЬКО после успешного pick-file.
    "logcat-register-adb-path": async (payload) => {
      const p = String((payload && payload.path) || "").trim();
      if (!p) throw new Error("Пустой путь");
      registerUserSelectedAdbPath(p);
      return { registered: true };
    },
  },
};
