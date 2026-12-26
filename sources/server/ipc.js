// sources/server/ipc.js
// IPC-роутер. Плагинные действия обрабатываются через plugin-registry
// до основного dispatch. Встроенные действия — в реестре ipcHandlers.

import path from "path";
import { platform } from "node:os";
import { mkdir, writeFile, stat } from "node:fs/promises";
import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";

import { MAX_SAVE_BYTES, MAX_CONCURRENT_IPC } from "./config.js";
import { AI_MODELS } from "../ai-models/index.js";
import { setTitleBarColor } from "./dwm.js";
import { saveThemePreference } from "./theme-store.js";
import { getOsTheme, stopOsThemeWatcher } from "./os-theme.js";
import {
  askAI,
  summarizeChat,
  getProviderStatusList,
  pingAllProviders,
  getAILogs,
  clearAILogs,
} from "./ai.js";
import {
  listFiles,
  readFileInRoot,
  readImageInRoot,
  readFileAbsolute,
  readImageAbsolute,
  writeFileAbsolute,
  resolveInsideRoot,
  registerAllowedPath,
  fsMkdirInRoot,
  fsCreateFileInRoot,
  fsRenameInRoot,
  fsDeleteInRoot,
  fsCopyInRoot,
} from "./fs.js";
import { startProjectWatcher, stopProjectWatcher } from "./watcher.js";
import {
  agentStep,
  agentExecute,
  agentMarkTurnStart,
  agentRevertTurn,
} from "./agent.js";
import { analyzeProject, analyzeProjectFull } from "./analysis.js";
import { serverLog } from "./server-log.js";
import {
  ensurePluginsLoaded,
  listPluginManifests,
  readPluginFile,
  hasPluginAction,
  tryPluginAction,
} from "./plugin-registry.js";

const execFileAsync = promisify(execFile);
const activeJobs = new Map();
let activeIpcCount = 0;

function stopJobsWithProc(kindFilter = null) {
  let stopped = 0;
  for (const j of activeJobs.values()) {
    if (!j || !j.proc) continue;
    if (kindFilter && j.kind !== kindFilter) continue;
    try {
      if (platform() === "win32") {
        spawn("taskkill", ["/pid", j.proc.pid, "/T", "/F"], {
          windowsHide: true,
        });
      } else {
        j.proc.kill("SIGKILL");
      }
      stopped++;
    } catch {}
    j.proc = null;
    if (j.controller) {
      try {
        j.controller.abort();
      } catch {}
    }
  }
  return stopped;
}

async function pickFolderWindows() {
  const script = `
Add-Type -AssemblyName System.Windows.Forms
$d = New-Object System.Windows.Forms.FolderBrowserDialog
$d.Description = 'Выберите папку проекта'
$d.ShowNewFolderButton = $false
$res = $d.ShowDialog()
if ($res -eq [System.Windows.Forms.DialogResult]::OK) { Write-Output $d.SelectedPath }
`;
  const encoded = Buffer.from(script, "utf16le").toString("base64");
  try {
    const { stdout } = await execFileAsync(
      "powershell",
      ["-NoProfile", "-ExecutionPolicy", "Bypass", "-EncodedCommand", encoded],
      { windowsHide: true },
    );
    return stdout.trim();
  } catch (e) {
    throw new Error("Не удалось запустить PowerShell: " + e.message);
  }
}

async function pickFolderMac() {
  const { stdout } = await execFileAsync("osascript", [
    "-e",
    'POSIX path of (choose folder with prompt "Выберите папку проекта")',
  ]);
  return stdout.trim();
}

async function pickFolderLinux() {
  try {
    const { stdout } = await execFileAsync("zenity", [
      "--file-selection",
      "--directory",
      "--title=Выберите папку проекта",
    ]);
    return stdout.trim();
  } catch {
    try {
      const { stdout } = await execFileAsync("kdialog", [
        "--getexistingdirectory",
        "~",
        "Выберите папку проекта",
      ]);
      return stdout.trim();
    } catch {
      throw new Error(
        "Не удалось открыть диалог выбора папки. Установите zenity или kdialog.",
      );
    }
  }
}

async function pickFolder() {
  const os = platform();
  let folder = "";
  if (os === "win32") folder = await pickFolderWindows();
  else if (os === "darwin") folder = await pickFolderMac();
  else folder = await pickFolderLinux();
  if (!folder) throw new Error("Проект не выбран");
  return folder;
}

async function pickFileWindows() {
  const script = `
Add-Type -AssemblyName System.Windows.Forms
$f = New-Object System.Windows.Forms.OpenFileDialog
$f.Filter = 'All files (*.*)|*.*'
$f.CheckFileExists = $true
$res = $f.ShowDialog()
if ($res -eq [System.Windows.Forms.DialogResult]::OK) { Write-Output $f.FileName }
`;
  const encoded = Buffer.from(script, "utf16le").toString("base64");
  try {
    const { stdout } = await execFileAsync(
      "powershell",
      ["-NoProfile", "-ExecutionPolicy", "Bypass", "-EncodedCommand", encoded],
      { windowsHide: true },
    );
    return stdout.trim();
  } catch (e) {
    throw new Error("Не удалось запустить PowerShell: " + e.message);
  }
}

async function pickFileMac() {
  const { stdout } = await execFileAsync("osascript", [
    "-e",
    "POSIX path of (choose file)",
  ]);
  return stdout.trim();
}

async function pickFileLinux() {
  try {
    const { stdout } = await execFileAsync("zenity", [
      "--file-selection",
      "--title=Выберите файл",
    ]);
    return stdout.trim();
  } catch {
    try {
      const { stdout } = await execFileAsync("kdialog", [
        "--getopenfilename",
        "~",
        "Выберите файл",
      ]);
      return stdout.trim();
    } catch {
      throw new Error(
        "Не удалось открыть диалог выбора файла. Установите zenity или kdialog.",
      );
    }
  }
}

async function pickFile() {
  const os = platform();
  let file = "";
  if (os === "win32") file = await pickFileWindows();
  else if (os === "darwin") file = await pickFileMac();
  else file = await pickFileLinux();
  if (!file) throw new Error("Файл не выбран");
  registerAllowedPath(file);
  return file;
}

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

function makePluginCtx(id, progress, appRoot) {
  return {
    id,
    appRoot,
    progress,
    createJob: (opts) => {
      const job = {
        controller: new AbortController(),
        proc: null,
        kind: (opts && opts.kind) || "plugin",
      };
      activeJobs.set(id, job);
      return job;
    },
    releaseJob: () => {
      activeJobs.delete(id);
    },
    stopJobsWithProc,
    signal: () => activeJobs.get(id)?.controller?.signal || null,
  };
}

const ipcHandlers = new Map();

function registerIpc(action, fn) {
  ipcHandlers.set(action, fn);
}

// Серверный reasoning-gate: при thinking=false не пересылаем reasoningDelta клиенту.
//
// Буферизация дельт: при thinking-стриме чанков тысячи, а каждый
// progress() — это нативный webview.evaluateScript. На финальном ответе
// анализа с размышлением это забивало event loop сервера и WebView —
// запрос формально шёл, но UI «подвисал» и ответ не доходил. Копим
// дельты и отправляем пачкой раз в STREAM_FLUSH_MS; хвост гарантированно
// сбрасывается через .flush() после завершения запроса.
const STREAM_FLUSH_MS = 120;
function makeStreamOnDelta(progress, thinking) {
  let accContent = "";
  let accReasoning = "";
  let timer = null;
  const flush = () => {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    const content = accContent;
    const reasoning = accReasoning;
    accContent = "";
    accReasoning = "";
    if (!content && !reasoning) return;
    const delta = {};
    if (content) delta.contentDelta = content;
    // reasoning-gate: без thinking не отдаём размышления клиенту.
    if (reasoning && thinking) delta.reasoningDelta = reasoning;
    if (!delta.contentDelta && !delta.reasoningDelta) return;
    try {
      progress("stream", delta);
    } catch {}
  };
  const schedule = () => {
    if (timer) return;
    timer = setTimeout(flush, STREAM_FLUSH_MS);
  };
  const fn = (delta, meta) => {
    // meta-вызов из tryProviderStream (finishReason/model): сначала
    // сбрасываем накопленное, чтобы порядок дельт не сбивался.
    if (meta) {
      flush();
      return;
    }
    if (!delta) return;
    if (delta.reset) {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      accContent = "";
      accReasoning = "";
      try {
        progress("stream", { reset: true });
      } catch {}
      return;
    }
    if (delta.contentDelta) accContent += delta.contentDelta;
    if (delta.reasoningDelta) accReasoning += delta.reasoningDelta;
    schedule();
  };
  fn.flush = flush;
  return fn;
}

registerIpc("plugins-list", async () => {
  await ensurePluginsLoaded();
  return listPluginManifests();
});

registerIpc("plugin-file", async (payload) => {
  await ensurePluginsLoaded();
  const p = String(payload && payload.path ? payload.path : "").trim();
  if (!p) throw new Error("Пустой путь");
  return await readPluginFile(p);
});

// ─── Token Saver: статистика для UI ───
registerIpc("ts-stats", async (_payload, ctx) => {
  const { readTokenStats, summarizeStats } = await import("./token-stats-export.js");
  const raw = await readTokenStats(ctx.appRoot);
  return summarizeStats(raw);
});

registerIpc("ts-reset", async (_payload, ctx) => {
  const { resetTokenStats } = await import("./token-stats-export.js");
  await resetTokenStats(ctx.appRoot);
  return { ok: true };
});

registerIpc("pick-folder", async () => await pickFolder());
registerIpc("pick-file", async () => await pickFile());

registerIpc("close-app", async (_payload, ctx) => {
  ctx.reply(true, { closing: true });
  stopJobsWithProc();
  // Останавливаем опрос реестра темы ОС (иначе интервал висит вечно).
  stopOsThemeWatcher();
  setTimeout(() => process.exit(0), 300);
  return { __replied: true };
});

registerIpc("set-window-chrome", async (payload, ctx) => {
  const clamp = (v) => {
    const n = Math.round(Number(v));
    if (!Number.isFinite(n)) return 0;
    return Math.max(0, Math.min(255, n));
  };
  const bg = payload && payload.bg ? payload.bg : {};
  const tb = payload && payload.titlebar ? payload.titlebar : {};
  const r = clamp(bg.r);
  const g = clamp(bg.g);
  const b = clamp(bg.b);
  const a = bg.a != null ? clamp(bg.a) : 255;
  const dark = !!tb.dark;
  // Сохраняем именно ПРЕДПОЧТЕНИЕ пользователя (dark/light/system),
  // а не эффективную тему — иначе при выборе «Система» preference
  // затирался бы на фактическую тему ОС и сбрасывался после перезапуска.
  const pref =
    payload &&
    (payload.theme === "light" ||
      payload.theme === "dark" ||
      payload.theme === "system")
      ? payload.theme
      : dark
        ? "dark"
        : "light";

  const webview = ctx && ctx.webview;
  if (webview && typeof webview.setBackgroundColor === "function") {
    webview.setBackgroundColor(r, g, b, a);
  }
  await saveThemePreference(ctx.appRoot, pref);
  const info = await setTitleBarColor(
    clamp(tb.r),
    clamp(tb.g),
    clamp(tb.b),
    clamp(tb.br),
    clamp(tb.bg),
    clamp(tb.bb),
    dark,
  );
  return { ok: true, bg: [r, g, b, a], titlebar: info, theme: pref };
});

// Публичный IPC register-allowed-path УДАЛЁН.
registerIpc("list-files", async (payload) => {
  const root = await validateRoot(payload.root);
  return await listFiles(root);
});

registerIpc("read-file", async (payload) => {
  const root = await validateRoot(payload.root);
  return await readFileInRoot(root, payload.path);
});

registerIpc("read-image", async (payload) => {
  const root = await validateRoot(payload.root);
  return await readImageInRoot(root, payload.path);
});

registerIpc("read-absolute-file", async (payload) => {
  return await readFileAbsolute(payload.path);
});

registerIpc("read-absolute-image", async (payload) => {
  return await readImageAbsolute(payload.path);
});

registerIpc("save-absolute-file", async (payload) => {
  return await writeFileAbsolute(payload.path, payload.content);
});

registerIpc("save-file", async (payload) => {
  const root = await validateRoot(payload.root);
  const relPath = payload.path;
  if (!relPath) throw new Error("Не указан путь для save-file");
  const fullPath = resolveInsideRoot(root, relPath);
  await mkdir(path.dirname(fullPath), { recursive: true });
  const content = String(payload.content ?? "");
  const byteLen = Buffer.byteLength(content, "utf-8");
  if (byteLen > MAX_SAVE_BYTES) {
    throw new Error(
      `Содержимое слишком большое: ${(byteLen / 1024 / 1024).toFixed(1)} MB (макс ${(MAX_SAVE_BYTES / 1024 / 1024).toFixed(0)} MB)`,
    );
  }
  await writeFile(fullPath, content, "utf-8");
  return { saved: true, path: relPath, size: byteLen };
});

registerIpc("fs-mkdir", async (payload) => {
  const root = await validateRoot(payload.root);
  return await fsMkdirInRoot(root, payload.path);
});

registerIpc("fs-create-file", async (payload) => {
  const root = await validateRoot(payload.root);
  return await fsCreateFileInRoot(root, payload.path, payload.content || "");
});

registerIpc("fs-rename", async (payload) => {
  const root = await validateRoot(payload.root);
  return await fsRenameInRoot(root, payload.from, payload.to);
});

registerIpc("fs-delete", async (payload) => {
  const root = await validateRoot(payload.root);
  return await fsDeleteInRoot(root, payload.path);
});

registerIpc("fs-copy", async (payload) => {
  const root = await validateRoot(payload.root);
  return await fsCopyInRoot(root, payload.from, payload.to);
});

registerIpc("watch-project", async (payload, ctx) => {
  const root = await validateRoot(payload.root);
  startProjectWatcher(ctx.webview, root);
  return { watching: true, root };
});

registerIpc("unwatch-project", async () => {
  stopProjectWatcher();
  return { watching: false };
});

registerIpc("summarize-chat", async (payload) => {
  return await summarizeChat(
    payload.messages || [],
    payload.preferredProvider || null,
    {
      disabledProviders: payload.disabledProviders || [],
      providerConfigs: payload.providerConfigs || null,
    },
  );
});

registerIpc("is-self-edit", async (payload, ctx) => {
  const isSelf =
    payload.root && path.resolve(payload.root) === path.resolve(ctx.appRoot);
  return { isSelf: !!isSelf, appRoot: ctx.appRoot };
});

registerIpc("restart-app", async (_payload, ctx) => {
  ctx.reply(true, { restarting: true });
  stopJobsWithProc();
  // Останавливаем опрос реестра темы ОС перед перезапуском.
  stopOsThemeWatcher();
  setTimeout(() => {
    try {
      const isPkg = typeof process.pkg !== "undefined";
      const isSEA = !!(process.versions && process.versions.sea);
      // Аргументы selftest не наследуем: иначе --selftest повторится
      // у ребёнка и он сразу уйдёт в самопроверку вместо GUI.
      const rawArgs = isPkg || isSEA ? [] : process.argv.slice(1);
      const args = rawArgs.filter((a) => !/^--selftest(=|$)/.test(a));
      const child = spawn(process.execPath, args, {
        detached: true,
        stdio: "ignore",
        cwd: process.cwd(),
        windowsHide: false,
      });
      child.on("spawn", () => {
        setTimeout(() => process.exit(0), 200);
      });
      child.on("error", (e) => {
        console.error("Restart spawn failed:", e);
        setTimeout(() => process.exit(0), 1000);
      });
      child.unref();
    } catch (e) {
      console.error("Restart spawn failed:", e);
      setTimeout(() => process.exit(0), 1000);
    }
  }, 300);
  return { __replied: true };
});

registerIpc("ask-ai", async (payload, ctx) => {
  const job = { controller: new AbortController(), kind: "ask" };
  activeJobs.set(ctx.id, job);
  let rawOnDelta = null;
  try {
    const stream = !!payload.stream;
    // onDelta с перехватом finish_reason=length: стриминговый путь
    // callAIWithFallback не отдаёт finishReason в результате, поэтому
    // сигнал «оборвано» ловится здесь по обёртке дельты.
    let sawLength = false;
    rawOnDelta = stream
      ? makeStreamOnDelta(ctx.progress, !!payload.thinking)
      : null;
    const onDelta = rawOnDelta
      ? (delta, meta) => {
          // meta-вызов из tryProviderStream: onDelta(null, {finishReason, model})
          if (meta && meta.finishReason === "length" && !sawLength) {
            sawLength = true;
            try {
              ctx.progress("truncated", {});
            } catch {}
          }
          rawOnDelta(delta, meta);
        }
      : null;
    return await askAI(
      payload.prompt,
      payload.code,
      payload.filePath,
      job.controller.signal,
      payload.preferredProvider || null,
      {
        thinking: !!payload.thinking,
        disabledProviders: payload.disabledProviders || [],
        providerConfigs: payload.providerConfigs || null,
        stream,
        onDelta,
        files: Array.isArray(payload.files) ? payload.files : null,
        // История диалога (messages) — для regenerate/continuation в askAI.
        messages: Array.isArray(payload.messages) ? payload.messages : null,
      },
    );
  } finally {
    try {
      if (rawOnDelta && typeof rawOnDelta.flush === "function") rawOnDelta.flush();
    } catch {}
    activeJobs.delete(ctx.id);
  }
});

registerIpc("analyze-project", async (payload, ctx) => {
  const job = { controller: new AbortController(), kind: "analysis" };
  activeJobs.set(ctx.id, job);
  let streamOnDelta = null;
  const t0 = Date.now();
  serverLog(
    ctx.appRoot,
    `analyze-project start id=${ctx.id} thinking=${!!payload.thinking} root=${payload.root}`,
  );
  try {
    const stream = !!payload.stream;
    streamOnDelta = stream
      ? makeStreamOnDelta(ctx.progress, !!payload.thinking)
      : null;
    const result = await analyzeProject(
      payload.root,
      payload.prompt,
      ctx.progress,
      job.controller.signal,
      payload.preferredProvider || null,
      {
        thinking: !!payload.thinking,
        disabledProviders: payload.disabledProviders || [],
        providerConfigs: payload.providerConfigs || null,
        stream,
        onDelta: streamOnDelta,
      },
    );
    serverLog(
      ctx.appRoot,
      `analyze-project done id=${ctx.id} ms=${Date.now() - t0} ` +
        `answerChars=${String(result && result.answer ? result.answer.length : 0)} ` +
        `reasoningChars=${String(result && result.reasoning ? result.reasoning.length : 0)}`,
    );
    return result;
  } finally {
    try {
      if (streamOnDelta && typeof streamOnDelta.flush === "function")
        streamOnDelta.flush();
    } catch {}
    activeJobs.delete(ctx.id);
  }
});

registerIpc("analyze-project-full", async (payload, ctx) => {
  const job = { controller: new AbortController(), kind: "analysis" };
  activeJobs.set(ctx.id, job);
  let streamOnDelta = null;
  const t0 = Date.now();
  serverLog(
    ctx.appRoot,
    `analyze-project-full start id=${ctx.id} thinking=${!!payload.thinking} root=${payload.root}`,
  );
  try {
    const stream = !!payload.stream;
    streamOnDelta = stream
      ? makeStreamOnDelta(ctx.progress, !!payload.thinking)
      : null;
    const result = await analyzeProjectFull(
      payload.root,
      payload.prompt,
      ctx.progress,
      job.controller.signal,
      payload.preferredProvider || null,
      {
        thinking: !!payload.thinking,
        disabledProviders: payload.disabledProviders || [],
        providerConfigs: payload.providerConfigs || null,
        stream,
        onDelta: streamOnDelta,
      },
    );
    serverLog(
      ctx.appRoot,
      `analyze-project-full done id=${ctx.id} ms=${Date.now() - t0} ` +
        `answerChars=${String(result && result.answer ? result.answer.length : 0)} ` +
        `reasoningChars=${String(result && result.reasoning ? result.reasoning.length : 0)} ` +
        `filesProcessed=${result && result.filesProcessed}`,
    );
    return result;
  } finally {
    try {
      if (streamOnDelta && typeof streamOnDelta.flush === "function")
        streamOnDelta.flush();
    } catch {}
    activeJobs.delete(ctx.id);
  }
});

// Отмена анализа: abortим ТОЛЬКО задачи анализа (kind:"analysis").
// Раньше abort шёл по всем activeJobs — отмена анализа убивала бы
// параллельные ask-ai / agent-step / agent-execute / plugin-задачи.
registerIpc("cancel-analysis", async () => {
  let cancelled = 0;
  for (const [id, job] of activeJobs) {
    if (!job || job.kind !== "analysis") continue;
    try {
      job.controller.abort();
    } catch {}
    activeJobs.delete(id);
    cancelled++;
  }
  return { cancelled: cancelled > 0 };
});

// Универсальная отмена AI-задач по kind'ам. payload.kinds — массив
// ("ask" | "analysis" | "agent"); без kinds отменяет все три AI-типа.
// Plugin-задачи (kind:"plugin" иproc-задачи) не трогает.
registerIpc("cancel-job", async (payload) => {
  const allowed =
    Array.isArray(payload && payload.kinds) && payload.kinds.length
      ? new Set(payload.kinds.map((k) => String(k)))
      : new Set(["analysis", "ask", "agent"]);
  let cancelled = 0;
  for (const [id, job] of activeJobs) {
    if (!job || !allowed.has(job.kind)) continue;
    try {
      job.controller.abort();
    } catch {}
    activeJobs.delete(id);
    cancelled++;
  }
  return { cancelled: cancelled > 0 };
});

registerIpc("agent-step", async (payload, ctx) => {
  const job = { controller: new AbortController(), kind: "agent" };
  activeJobs.set(ctx.id, job);
  try {
    return await agentStep(
      payload.root,
      payload.history,
      payload.preferredProvider || null,
      job.controller.signal,
      {
        thinking: !!payload.thinking,
        task: payload.task,
        taskKind: payload.taskKind || "modify",
        disabledProviders: payload.disabledProviders || [],
        providerConfigs: payload.providerConfigs || null,
      },
    );
  } finally {
    activeJobs.delete(ctx.id);
  }
});

registerIpc("agent-execute", async (payload, ctx) => {
  const job = { controller: new AbortController(), kind: "agent" };
  activeJobs.set(ctx.id, job);
  try {
    return await agentExecute(
      payload.root,
      payload.toolAction,
      ctx.appRoot,
      job.controller.signal,
      payload.history,
      payload.readFragments,
    );
  } finally {
    activeJobs.delete(ctx.id);
  }
});

// Метка начала хода агента: границы снапшотов для «Откатить ход».
registerIpc("agent-mark-turn", async (payload) => {
  return agentMarkTurnStart(payload.root);
});

// Откат всех файлов, изменённых в ходе агента, к состоянию до хода.
registerIpc("agent-revert-turn", async (payload) => {
  return await agentRevertTurn(payload.root, payload.files, payload.markId);
});

// Действие "selftest" перенесено в плагин sources/plugins/selftest/
// (backend регистрирует IPC-хендлер "selftest"). Ядро больше не владеет
// им: результат самопроверки выводит плагин в модальное окно, не в чат.

// Тема ОС: реестр Windows (AppsUseLightTheme) — источник истины
// для режима "system". Фронтенд запрашивает её при старте и
// получает пуш-обновления через window.onOsThemeChanged.
registerIpc("get-os-theme", async () => {
  return await getOsTheme();
});

registerIpc("providers-list", async () => {
  return AI_MODELS.map((p) => ({
    id: p.id,
    name: p.name,
    icon: p.icon || "",
    description: p.description || "",
    model: p.model || "",
    priority: p.priority ?? 1000,
    // Метаданные доступа/тарификации для UI: где нужен ключ, а где бесплатно.
    pricing: p.pricing || (p.auth ? "key" : "free"),
    requiresKey: p.requiresKey ?? p.pricing !== "free",
    capabilities: {
      streaming: p.capabilities?.streaming !== false,
      thinking: !!p.capabilities?.thinking,
      tools: p.capabilities?.tools || null,
    },
    configurable: p.configurable
      ? { key: p.configurable.key, fields: p.configurable.fields || [] }
      : null,
  }));
});

registerIpc("providers-status", async (payload) => {
  return getProviderStatusList({
    providerConfigs: (payload && payload.providerConfigs) || null,
  });
});

registerIpc("providers-ping", async (payload) => {
  return await pingAllProviders({
    providerConfigs: (payload && payload.providerConfigs) || null,
  });
});

// Список моделей OpenAI-совместимого провайдера (GET {base}/models).
// Используется кнопкой «⟳ Список с сервера» в настройках модели.
registerIpc("ai-list-models", async (payload) => {
  const key = payload && payload.key;
  const configs = (payload && payload.providerConfigs) || {};
  const cfg = key ? configs[key] : null;
  if (!cfg) throw new Error("Провайдер не настроен (нет baseUrl/apiKey)");
  const model = AI_MODELS.find(
    (m) => m.configurable && m.configurable.key === key,
  );
  if (!model || typeof model.applyConfig !== "function") {
    throw new Error("Модель не поддерживает запрос списка");
  }
  const updated = model.applyConfig(cfg);
  if (!updated || !updated.endpoint) {
    throw new Error("Некорректные настройки провайдера");
  }
  // endpoint вида https://api.aiai.by/v1/chat/completions → /v1/models
  const modelsUrl = updated.endpoint.replace(
    /\/chat\/completions\/?$/i,
    "/models",
  );
  if (modelsUrl === updated.endpoint) {
    throw new Error(
      "endpoint не похож на Chat Completions API (ожидался суффикс /chat/completions)",
    );
  }
  const headers = {};
  if (updated.auth) headers["Authorization"] = updated.auth;
  const res = await fetch(modelsUrl, {
    headers,
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} при запросе списка`);
  const data = await res.json();
  const ids = Array.isArray(data.data)
    ? data.data.map((m) => m && m.id).filter((id) => typeof id === "string" && id)
    : [];
  return { models: ids };
});

registerIpc("ai-logs-get", async (payload) => {
  const limit = payload && payload.limit ? Number(payload.limit) : 200;
  return { logs: getAILogs(limit) };
});

registerIpc("ai-logs-clear", async () => {
  clearAILogs();
  return { cleared: true };
});

async function processIpcMessage(req, webview, appRoot) {
  const { id, action, payload } = req;

  // Жёсткая валидация id: интерполируется в evaluateScript на фронте,
  // поэтому принимаем ТОЛЬКО конечное число (иначе — инъекция кода).
  if (typeof id !== "number" || !Number.isFinite(id)) {
    console.error("[IPC] отклонён запрос с невалидным id:", typeof id);
    return;
  }

  if (activeIpcCount >= MAX_CONCURRENT_IPC) {
    try {
      webview.evaluateScript(
        `window.onIpcResponse && window.onIpcResponse(${id}, false, ${JSON.stringify("Слишком много параллельных запросов. Подождите.")})`,
      );
    } catch {}
    return;
  }
  activeIpcCount++;

  let replied = false;
  const reply = (ok, data) => {
    if (replied) return;
    replied = true;
    let json = "null";
    try {
      json = JSON.stringify(data ?? null);
    } catch (e) {
      serverLog(appRoot, `[IPC] reply stringify failed action=${action}: ${e.message}`);
      json = JSON.stringify(`Не удалось сериализовать ответ: ${e.message}`);
      ok = false;
    }
    const script = `window.onIpcResponse && window.onIpcResponse(${id}, ${ok}, ${json})`;
    try {
      webview.evaluateScript(script);
    } catch (e) {
      // Раньше ошибка тут только логировалась — клиент оставался ждать
      // ответ вечно. Пишем в диагностический лог и отправляем хотя бы
      // признак ошибки, чтобы UI не подвисал.
      serverLog(
        appRoot,
        `[IPC] reply failed action=${action} id=${id} bytes=${script.length} err=${e.message}`,
      );
      try {
        webview.evaluateScript(
          `window.onIpcResponse && window.onIpcResponse(${id}, false, ${JSON.stringify(
            "Не удалось передать ответ в интерфейс. См. .data/aich-server.log",
          )})`,
        );
      } catch {}
    }
  };
  const progress = (phase, msg) => {
    try {
      webview.evaluateScript(
        `window.onIpcProgress && window.onIpcProgress(${id}, ${JSON.stringify(phase ?? null)}, ${JSON.stringify(msg ?? null)})`,
      );
    } catch {}
  };

  try {
    if (hasPluginAction(action)) {
      const pctx = makePluginCtx(id, progress, appRoot);
      const pres = await tryPluginAction(action, payload || {}, pctx);
      if (pres.handled) {
        if (pres.ok) {
          reply(true, pres.result);
        } else {
          reply(false, String(pres.error || "plugin error"));
        }
        return;
      }
    }

    const handler = ipcHandlers.get(action);
    if (!handler) {
      throw new Error("Unknown action: " + action);
    }

    const ctx = { reply, progress, appRoot, webview, id };
    const result = await handler(payload || {}, ctx);
    if (result && result.__replied) {
    } else {
      reply(true, result);
    }
  } catch (e) {
    serverLog(
      appRoot,
      `[IPC] handler error action=${action}: ${String(e && e.message ? e.message : e)}`,
    );
    reply(false, String(e.message || e));
  } finally {
    activeIpcCount--;
  }
}

export function registerIpcHandlers(webview, appRoot) {
  ensurePluginsLoaded().catch((e) => {
    console.error("[IPC] Plugins preload failed:", e);
  });

  webview.onIpcMessage((message) => {
    let req;
    try {
      req = JSON.parse(message.body.toString());
    } catch (e) {
      // Битый JSON: логируем, иначе фронт молча висит в ожидании ответа.
      console.error("[IPC] невалидный JSON-запрос:", e.message);
      return;
    }
    if (!req || typeof req !== "object") return;
    // id должен быть числом (см. проверку в processIpcMessage).
    if (typeof req.id !== "number" || !Number.isFinite(req.id)) {
      console.error("[IPC] сообщение без числового id отклонено");
      return;
    }

    processIpcMessage(req, webview, appRoot).catch((e) => {
      console.error("[IPC] uncaught:", e);
    });
  });
}

export const CORE_ACTIONS = new Set(ipcHandlers.keys());
