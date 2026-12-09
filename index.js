// index.js
import { Application } from "@webviewjs/webview";
import path from "path";
import { fileURLToPath } from "url";
import {
  readFile,
  readdir,
  stat,
  mkdir,
  writeFile,
  copyFile,
  access,
  rm,
} from "node:fs/promises";
import { constants as FS_CONST, mkdirSync } from "node:fs";
import { exec, spawn } from "node:child_process";
import { promisify } from "node:util";

const execAsync = promisify(exec);
const __dirname = path.dirname(fileURLToPath(import.meta.url));

const userDataPath = path.join(__dirname, ".data", "WebView2Data");
mkdirSync(userDataPath, { recursive: true });
process.env["WEBVIEW2_USER_DATA_FOLDER"] = userDataPath;

const SELF_CRITICAL_FILES = new Set([
  "index.js",
  "main.js",
  "editor-codemirror.js",
  "index.html",
  "main.css",
]);

const AI_TIMEOUT_MS = 90_000;

const AI_PROVIDERS = [
  {
    id: "kilo-auto",
    name: "Kilo Auto",
    endpoint: "https://api.kilo.ai/api/gateway/chat/completions",
    auth: "Bearer anonymous",
    model: "kilo-auto/free",
    priority: 1,
    cooldownMs: 60_000,
  },
  {
    id: "pollinations-openai",
    name: "Pollinations",
    endpoint: "https://text.pollinations.ai/openai",
    auth: null,
    model: "openai",
    priority: 2,
    cooldownMs: 20_000,
  },
  {
    id: "airforce-gpt4o-mini",
    name: "Airforce GPT-4o-mini",
    endpoint: "https://api.airforce/v1/chat/completions",
    auth: null,
    model: "gpt-4o-mini",
    priority: 3,
    cooldownMs: 30_000,
  },
  {
    id: "ovh-gpt-oss",
    name: "OVHcloud gpt-oss-120b",
    endpoint:
      "https://oai.endpoints.kepler.ai.cloud.ovh.net/v1/chat/completions",
    auth: null,
    model: "gpt-oss-120b",
    priority: 4,
    cooldownMs: 30_000,
  },
  {
    id: "llm7-default",
    name: "LLM7 default",
    endpoint: "https://api.llm7.io/v1/chat/completions",
    auth: "Bearer unused",
    model: "default",
    priority: 5,
    cooldownMs: 30_000,
  },
];

const providerCooldowns = new Map();
function isProviderAvailable(id) {
  const u = providerCooldowns.get(id);
  return !u || Date.now() > u;
}
function setCooldown(id, ms) {
  providerCooldowns.set(id, Date.now() + ms);
}

const MAX_READ_BYTES = 1024 * 1024;
const MAX_FILES = 5000;
const MAX_DEPTH = 15;
const SINGLE_FILE_CHARS = 12000;
const MAX_FILES_IN_MAP = 120;
const MAX_FILE_CONTEXT_CHARS = 4000;
const MAX_TOTAL_CONTEXT_CHARS = 10000;
const MAX_PICKED_FILES = 6;
const FULL_ANALYSIS_MAX_FILES = 200;
const FULL_ANALYSIS_BATCH_FILES = 6;
const FULL_ANALYSIS_BATCH_CHARS = 11000;
const FULL_ANALYSIS_PER_FILE_CHARS = 3000;
const FULL_ANALYSIS_FINDING_MAX_CHARS = 1200;
const FULL_ANALYSIS_MAX_REDUCE_CHARS = 12000;
const FULL_ANALYSIS_CONCURRENCY = 3;
const AGENT_MAX_STEPS = 10;
const AGENT_HISTORY_KEEP = 40;
const AGENT_TOOL_RESULT_MAX = 6000;
const GREP_MAX_FILES = 500;
const GREP_MAX_MATCHES = 50;
const BACKUP_DIR = ".ai-backups";
const BACKUP_TIMESTAMP_RE = /^[0-9T-]+$/;
const AI_IGNORE_FILE = ".aiignore";
const SEARCH_MAX_RESULTS = 300;

const THINKING_INSTRUCTION =
  "Перед итоговым ответом тщательно продумай задачу. Оформи свои черновые рассуждения внутри тега " +
  "<thinking>...</thinking> — там перечисли шаги анализа, рассмотри варианты, отметь ключевые детали. " +
  "Вне этого тега напиши итоговый ответ пользователю. Размышления не должны дублировать ответ — " +
  'это внутренняя работа. Если задача тривиальная (например, "привет") — можешь оставить тег пустым.';

const CODE_EXTENSIONS = new Set([
  ".js",
  ".mjs",
  ".cjs",
  ".ts",
  ".tsx",
  ".jsx",
  ".py",
  ".java",
  ".kt",
  ".kts",
  ".smali",
  ".scala",
  ".c",
  ".cc",
  ".cpp",
  ".h",
  ".hpp",
  ".cs",
  ".go",
  ".rs",
  ".rb",
  ".php",
  ".swift",
  ".m",
  ".mm",
  ".lua",
  ".pl",
  ".html",
  ".htm",
  ".css",
  ".scss",
  ".sass",
  ".less",
  ".vue",
  ".svelte",
  ".astro",
  ".json",
  ".xml",
  ".yml",
  ".yaml",
  ".toml",
  ".ini",
  ".conf",
  ".sql",
  ".sh",
  ".bash",
  ".zsh",
  ".ps1",
  ".bat",
  ".cmd",
  ".md",
  ".markdown",
  ".txt",
]);

const IGNORE_DIRS = new Set([
  "node_modules",
  ".git",
  ".svn",
  ".hg",
  "dist",
  "build",
  "out",
  "target",
  "bin",
  "obj",
  "classes",
  "gen",
  ".idea",
  ".vscode",
  ".vs",
  "__pycache__",
  "venv",
  ".venv",
  "env",
  "vendor",
  "Pods",
  ".gradle",
  ".next",
  ".nuxt",
  "coverage",
  BACKUP_DIR,
  ".data",
]);

const JS_EXTENSIONS = new Set([".js", ".mjs", ".cjs"]);

const SYSTEM_PROMPT =
  "Ты — опытный программист-помощник, разбираешься в том числе в ассемблерах (Smali/Dalvik, ARM, x86) и байткоде. " +
  "Если пользователь прислал код — анализируй его строго: сначала проверь, СОБЕРЁТСЯ ли фрагмент, затем — логику. " +
  "Если это не код — ответь по существу. Отвечай кратко, по делу, на русском. Оформляй код в markdown-блоки.\n\n" +
  "ВАЖНО для Smali/Dalvik: для wide-типов (long, double) в списках регистров invoke-* указывается ТОЛЬКО первый регистр пары. " +
  "Для (Ljava/lang/String;J)Z правильно: invoke-static {v2, v0}, ... Лишний регистр wide-пары — ошибка сборки.";

const AGENT_SYSTEM_PROMPT =
  "Ты — программист-агент, который работает с файлами проекта. Отвечай ТОЛЬКО валидным JSON-объектом без markdown-обёрток.\n\n" +
  "ЖЁСТКИЕ ПРАВИЛА (нарушение = провал задачи):\n" +
  "1. За один шаг — РОВНО ОДИН JSON-объект. НЕ склеивай несколько действий подряд.\n" +
  "2. НЕ пиши пояснений вне JSON.\n" +
  "3. ЗАПРЕЩЕНО возвращать done, если ты не внёс реальных изменений через apply_patch или write_file. " +
  "Если задача требует изменить файл — ты ОБЯЗАН вызвать apply_patch или write_file перед done.\n" +
  "4. Если read_file вернул 'не найден': НЕ СДАВАЙСЯ. Используй list_dir(\".\") или grep по имени файла, " +
  "чтобы найти правильный путь. Учитывай, что пользователь мог ошибиться в пути: например, написал " +
  "'sources/index.html', а файл лежит в корне как 'index.html'. Всегда сверяйся с картой файлов из задачи.\n" +
  '5. Если не знаешь структуру — НАЧНИ с list_dir("."). Не угадывай пути.\n' +
  "6. Если после 2-3 попыток файл всё ещё не найден — верни done с честным сообщением: " +
  "'Не удалось найти файл X. Доступные файлы: ...'. Не ври про успех.\n\n" +
  "Доступные действия (ровно одна из форм):\n" +
  '  {"action":"read_file","path":"..."}\n' +
  '  {"action":"list_dir","path":"..."}\n' +
  '  {"action":"grep","pattern":"regex","path":"..."}\n' +
  '  {"action":"apply_patch","path":"...","patches":[{"search":"...","replace":"..."}]}\n' +
  '  {"action":"write_file","path":"...","content":"..."}\n' +
  '  {"action":"done","message":"..."}\n\n' +
  "Детали действий:\n" +
  "- apply_patch — точечная правка СУЩЕСТВУЮЩЕГО файла. search должен встречаться РОВНО ОДИН РАЗ и содержать 2-3 строки контекста. " +
  "Все патчи одного apply_patch применяются АТОМАРНО.\n" +
  "- write_file — только для СОЗДАНИЯ НОВЫХ текстовых файлов. Не для правки существующих и не для бинарных " +
  "(иконки .ico, картинки .png/.jpg, шрифты .woff/.ttf — пользователь кладёт вручную).\n" +
  "- done — только когда задача реально выполнена. В message опиши конкретно, ЧТО и в КАКОМ файле изменено.";

let currentAnalysis = null;

const app = new Application();
const win = app.createBrowserWindow({
  title: "AI Code Helper",
  width: 1200,
  height: 780,
});

win.registerProtocol("app", async (request) => {
  const url = new URL(request.url);
  const decodedPath = decodeURIComponent(url.pathname).replace(/^\/+/, "");
  const resolved = path.resolve(__dirname, decodedPath);
  const rootResolved = path.resolve(__dirname);
  if (
    !resolved.startsWith(rootResolved + path.sep) &&
    resolved !== rootResolved
  ) {
    return new Response("Forbidden", {
      status: 403,
      headers: { "Content-Type": "text/plain; charset=utf-8" },
    });
  }
  try {
    const data = await readFile(resolved);
    const ext = path.extname(resolved).toLowerCase();
    const mimeTypes = {
      ".html": "text/html; charset=utf-8",
      ".js": "application/javascript; charset=utf-8",
      ".css": "text/css; charset=utf-8",
      ".json": "application/json; charset=utf-8",
      ".svg": "image/svg+xml",
      ".woff": "font/woff",
      ".woff2": "font/woff2",
      ".ttf": "font/ttf",
      ".otf": "font/otf",
      ".eot": "application/vnd.ms-fontobject",
      ".png": "image/png",
      ".jpg": "image/jpeg",
      ".jpeg": "image/jpeg",
      ".gif": "image/gif",
      ".ico": "image/x-icon",
    };
    return new Response(data, {
      headers: { "Content-Type": mimeTypes[ext] || "application/octet-stream" },
    });
  } catch {
    return new Response(`Not found: ${url.pathname}`, {
      status: 404,
      headers: { "Content-Type": "text/plain; charset=utf-8" },
    });
  }
});

const webview = win.createWebview({ url: "app://localhost/index.html" });

async function pickFolder() {
  const script = `
Add-Type -AssemblyName System.Windows.Forms
$d = New-Object System.Windows.Forms.FolderBrowserDialog
$d.Description = 'Выберите папку проекта'
$d.ShowNewFolderButton = $false
$res = $d.ShowDialog()
if ($res -eq [System.Windows.Forms.DialogResult]::OK) { Write-Output $d.SelectedPath }
`;
  const encoded = Buffer.from(script, "utf16le").toString("base64");
  const { stdout } = await execAsync(
    `powershell -NoProfile -ExecutionPolicy Bypass -EncodedCommand ${encoded}`,
    { windowsHide: true },
  );
  const folder = stdout.trim();
  if (!folder) throw new Error("Проект не выбран");
  return folder;
}

async function loadAiIgnoreMatcher(root) {
  const ignorePath = path.join(root, AI_IGNORE_FILE);
  let content;
  try {
    content = await readFile(ignorePath, "utf-8");
  } catch {
    return () => false;
  }
  const lines = content
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("#"));
  if (!lines.length) return () => false;
  const matchers = [];
  for (const raw of lines) {
    if (raw.startsWith("!")) continue;
    let p = raw;
    const isDir = p.endsWith("/");
    if (isDir) p = p.slice(0, -1);
    const anchored = p.startsWith("/");
    if (anchored) p = p.slice(1);
    const hasSlash = p.includes("/");
    const re = p
      .replace(/[.+^${}()|[\]\\]/g, "\\$&")
      .replace(/\*\*/g, "<<DS>>")
      .replace(/\*/g, "[^/]*")
      .replace(/<<DS>>/g, ".*")
      .replace(/\?/g, ".");
    let pattern;
    if (anchored || hasSlash)
      pattern = new RegExp("^" + re + (isDir ? "(?:/.*)?$" : "$"));
    else pattern = new RegExp("(?:^|/)" + re + (isDir ? "(?:/.*)?$" : "$"));
    try {
      matchers.push(pattern);
    } catch {}
  }
  if (!matchers.length) return () => false;
  return (relPath) => matchers.some((m) => m.test(relPath));
}

async function walkDir(dir, root, depth, counter, isIgnored) {
  if (depth > MAX_DEPTH || counter.count >= MAX_FILES) return [];
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  const results = [];
  for (const entry of entries) {
    if (counter.count >= MAX_FILES) break;
    if (entry.name.startsWith(".")) continue;
    const full = path.join(dir, entry.name);
    const rel = path.relative(root, full).replace(/\\/g, "/");
    if (isIgnored && isIgnored(rel)) continue;
    if (entry.isDirectory()) {
      if (IGNORE_DIRS.has(entry.name)) continue;
      results.push(
        ...(await walkDir(full, root, depth + 1, counter, isIgnored)),
      );
    } else if (entry.isFile()) {
      const ext = path.extname(entry.name).toLowerCase();
      if (!CODE_EXTENSIONS.has(ext)) continue;
      try {
        const s = await stat(full);
        if (s.size > MAX_READ_BYTES) continue;
        results.push({ path: rel, size: s.size });
        counter.count++;
      } catch {}
    }
  }
  return results;
}

async function listFiles(root) {
  const isIgnored = await loadAiIgnoreMatcher(root);
  const counter = { count: 0 };
  const list = await walkDir(root, root, 0, counter, isIgnored);
  list.sort((a, b) => a.path.localeCompare(b.path));
  return list;
}

function resolveInsideRoot(root, relPath) {
  const rootResolved = path.resolve(root);
  const full = path.resolve(rootResolved, relPath || ".");
  if (!full.startsWith(rootResolved + path.sep) && full !== rootResolved)
    throw new Error("Путь вне выбранной папки");
  return full;
}

async function readFileInRoot(root, relPath) {
  const fullPath = resolveInsideRoot(root, relPath);
  const s = await stat(fullPath);
  if (!s.isFile()) throw new Error("Не файл");
  if (s.size > MAX_READ_BYTES)
    throw new Error(`Файл слишком большой: ${(s.size / 1024).toFixed(1)} KB`);
  return await readFile(fullPath, "utf-8");
}

async function syntaxCheck(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  if (!JS_EXTENSIONS.has(ext)) return { ok: true };
  return new Promise((resolve) => {
    const proc = spawn(process.execPath, ["--check", filePath], {
      windowsHide: true,
    });
    let stderr = "";
    proc.stderr.on("data", (d) => (stderr += d.toString()));
    proc.on("close", (code) => {
      if (code === 0) resolve({ ok: true });
      else resolve({ ok: false, error: stderr.trim().slice(0, 800) });
    });
    proc.on("error", (e) => resolve({ ok: false, error: e.message }));
  });
}

function validateTimestamp(timestamp) {
  if (typeof timestamp !== "string" || !BACKUP_TIMESTAMP_RE.test(timestamp))
    throw new Error("Некорректный идентификатор версии");
  return timestamp;
}

function resolveBackupPath(root, relPath, timestamp) {
  validateTimestamp(timestamp);
  const rootResolved = path.resolve(root);
  const full = path.resolve(rootResolved, BACKUP_DIR, timestamp, relPath);
  if (!full.startsWith(rootResolved + path.sep) && full !== rootResolved)
    throw new Error("Путь вне проекта");
  return full;
}

async function listBackups(root, relPath) {
  if (!relPath) throw new Error("Не указан путь файла");
  const backupsDir = path.join(root, BACKUP_DIR);
  const result = [];
  let entries;
  try {
    entries = await readdir(backupsDir, { withFileTypes: true });
  } catch {
    return result;
  }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    if (!BACKUP_TIMESTAMP_RE.test(entry.name)) continue;
    try {
      const full = path.resolve(backupsDir, entry.name, relPath);
      const rootResolved = path.resolve(root);
      if (!full.startsWith(rootResolved + path.sep)) continue;
      const s = await stat(full);
      if (!s.isFile()) continue;
      result.push({ timestamp: entry.name, size: s.size });
    } catch {}
  }
  result.sort((a, b) => b.timestamp.localeCompare(a.timestamp));
  return result;
}

async function listAllBackups(root) {
  const backupsDir = path.join(root, BACKUP_DIR);
  const snapshots = [];
  let entries;
  try {
    entries = await readdir(backupsDir, { withFileTypes: true });
  } catch {
    return [];
  }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    if (!BACKUP_TIMESTAMP_RE.test(entry.name)) continue;
    const timestamp = entry.name;
    const snapshotDir = path.join(backupsDir, timestamp);
    const files = [];
    async function walkBackupDir(dir, relBase) {
      let sub;
      try {
        sub = await readdir(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const e of sub) {
        const full = path.join(dir, e.name);
        const rel = relBase ? relBase + "/" + e.name : e.name;
        if (e.isDirectory()) await walkBackupDir(full, rel);
        else if (e.isFile()) {
          try {
            const s = await stat(full);
            files.push({ path: rel, size: s.size });
          } catch {}
        }
      }
    }
    await walkBackupDir(snapshotDir, "");
    if (files.length) {
      files.sort((a, b) => a.path.localeCompare(b.path));
      snapshots.push({ timestamp, files });
    }
  }
  snapshots.sort((a, b) => b.timestamp.localeCompare(a.timestamp));
  return snapshots;
}

async function readBackup(root, relPath, timestamp) {
  const fullPath = resolveBackupPath(root, relPath, timestamp);
  const s = await stat(fullPath);
  if (!s.isFile()) throw new Error("Версия не найдена");
  if (s.size > MAX_READ_BYTES)
    throw new Error(`Версия слишком большая: ${(s.size / 1024).toFixed(1)} KB`);
  return await readFile(fullPath, "utf-8");
}

async function backupExistingFile(root, relPath) {
  const fullPath = resolveInsideRoot(root, relPath);
  try {
    await access(fullPath, FS_CONST.F_OK);
  } catch {
    return null;
  }
  const timestamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  const backupPath = path.join(root, BACKUP_DIR, timestamp, relPath);
  await mkdir(path.dirname(backupPath), { recursive: true });
  await copyFile(fullPath, backupPath);
  return backupPath.replace(root + path.sep, "").replace(/\\/g, "/");
}

async function restoreBackup(root, relPath, timestamp) {
  const content = await readBackup(root, relPath, timestamp);
  const newBackupRel = await backupExistingFile(root, relPath);
  const fullPath = resolveInsideRoot(root, relPath);
  await mkdir(path.dirname(fullPath), { recursive: true });
  await writeFile(fullPath, content, "utf-8");
  return {
    restored: true,
    path: relPath,
    fromTimestamp: timestamp,
    newBackup: newBackupRel,
    size: content.length,
  };
}

async function dirSize(dir) {
  let total = 0;
  try {
    const entries = await readdir(dir, { withFileTypes: true });
    for (const e of entries) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) total += await dirSize(full);
      else {
        try {
          total += (await stat(full)).size;
        } catch {}
      }
    }
  } catch {}
  return total;
}

async function cleanupBackups(root, options = {}) {
  const maxAgeDays = Math.max(1, Math.min(options.maxAgeDays || 30, 3650));
  const backupsDir = path.join(root, BACKUP_DIR);
  let entries;
  try {
    entries = await readdir(backupsDir, { withFileTypes: true });
  } catch {
    return { removed: 0, kept: 0, freedBytes: 0 };
  }
  const now = Date.now();
  const maxAgeMs = maxAgeDays * 24 * 60 * 60 * 1000;
  let removed = 0,
    kept = 0,
    freedBytes = 0;
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    if (!BACKUP_TIMESTAMP_RE.test(entry.name)) continue;
    const fullDir = path.join(backupsDir, entry.name);
    let ts;
    try {
      const iso = entry.name.replace(/T(\d{2})-(\d{2})-(\d{2})$/, "T$1:$2:$3");
      ts = new Date(iso + "Z").getTime();
    } catch {}
    if (ts && !isNaN(ts) && now - ts > maxAgeMs) {
      try {
        const size = await dirSize(fullDir);
        await rm(fullDir, { recursive: true, force: true });
        removed++;
        freedBytes += size;
      } catch {}
    } else {
      kept++;
    }
  }
  return { removed, kept, freedBytes };
}

async function searchInProject(root, query, options = {}) {
  if (!query || typeof query !== "string") throw new Error("Пустой запрос");
  const caseSensitive = !!options.caseSensitive;
  const useRegex = !!options.useRegex;
  const maxResults = Math.min(options.maxResults || SEARCH_MAX_RESULTS, 1000);
  let pattern;
  if (useRegex) {
    try {
      pattern = new RegExp(query, caseSensitive ? "" : "i");
    } catch (e) {
      throw new Error("Некорректная регулярка: " + e.message);
    }
  } else {
    const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    pattern = new RegExp(escaped, caseSensitive ? "" : "i");
  }
  const files = await listFiles(root);
  const results = [];
  let scanned = 0;
  for (const f of files) {
    if (results.length >= maxResults) break;
    scanned++;
    try {
      const content = await readFileInRoot(root, f.path);
      const lines = content.split("\n");
      for (let i = 0; i < lines.length; i++) {
        if (pattern.test(lines[i])) {
          results.push({
            path: f.path,
            line: i + 1,
            preview: lines[i].slice(0, 300),
          });
          if (results.length >= maxResults) break;
        }
      }
    } catch {}
  }
  return {
    results,
    total: results.length,
    truncated: results.length >= maxResults,
    scanned,
  };
}

function applyThinkingPrompt(messages) {
  if (messages.length && messages[0].role === "system") {
    return [
      {
        role: "system",
        content: messages[0].content + "\n\n" + THINKING_INSTRUCTION,
      },
      ...messages.slice(1),
    ];
  }
  return [{ role: "system", content: THINKING_INSTRUCTION }, ...messages];
}

function extractThinking(text) {
  if (!text) return { reasoning: "", answer: "" };
  const match = text.match(/<thinking>([\s\S]*?)<\/thinking>/i);
  if (match)
    return {
      reasoning: match[1].trim(),
      answer: text.replace(/<thinking>[\s\S]*?<\/thinking>/i, "").trim(),
    };
  return { reasoning: "", answer: text };
}

async function callAIWithFallback(
  messages,
  preferredProviderId = null,
  signal = null,
  options = {},
) {
  const { thinking = false } = options;
  const finalMessages = thinking ? applyThinkingPrompt(messages) : messages;
  const ordered = [...AI_PROVIDERS].sort((a, b) => {
    if (preferredProviderId) {
      if (a.id === preferredProviderId) return -1;
      if (b.id === preferredProviderId) return 1;
    }
    return a.priority - b.priority;
  });
  const errors = [];
  for (const provider of ordered) {
    if (!isProviderAvailable(provider.id)) {
      errors.push(`${provider.name}: в кулдауне`);
      continue;
    }
    if (signal && signal.aborted) {
      const err = new Error("Отменено пользователем");
      err.isCancelled = true;
      throw err;
    }
    const timeoutController = new AbortController();
    const timeoutId = setTimeout(
      () => timeoutController.abort(),
      AI_TIMEOUT_MS,
    );
    const combinedSignal = signal
      ? AbortSignal.any([signal, timeoutController.signal])
      : timeoutController.signal;
    try {
      const headers = { "Content-Type": "application/json" };
      if (provider.auth) headers["Authorization"] = provider.auth;
      const response = await fetch(provider.endpoint, {
        method: "POST",
        headers,
        body: JSON.stringify({
          model: provider.model,
          messages: finalMessages,
        }),
        signal: combinedSignal,
      });
      clearTimeout(timeoutId);
      if (response.status === 413) {
        errors.push(`${provider.name}: 413`);
        continue;
      }
      if (response.status === 429 || response.status === 402) {
        setCooldown(provider.id, provider.cooldownMs);
        errors.push(`${provider.name}: ${response.status} лимит`);
        continue;
      }
      if (!response.ok) {
        errors.push(`${provider.name}: HTTP ${response.status}`);
        continue;
      }
      const raw = await response.text();
      let data;
      try {
        data = JSON.parse(raw);
      } catch {
        errors.push(`${provider.name}: некорректный JSON`);
        continue;
      }
      const msg = data?.choices?.[0]?.message;
      const rawContent = msg?.content || "";
      const nativeReasoning =
        msg?.reasoning_content ||
        msg?.reasoning ||
        (Array.isArray(msg?.reasoning_details) &&
          msg.reasoning_details[0]?.text) ||
        "";
      if (!rawContent && !nativeReasoning) {
        errors.push(`${provider.name}: пустой ответ`);
        continue;
      }
      const parsed = extractThinking(rawContent);
      const content = parsed.answer || rawContent;
      const reasoning = thinking
        ? nativeReasoning || parsed.reasoning || ""
        : "";
      providerCooldowns.delete(provider.id);
      return { content, reasoning, provider: provider.id };
    } catch (e) {
      clearTimeout(timeoutId);
      if (e.name === "AbortError") {
        if (signal && signal.aborted) {
          const err = new Error("Отменено пользователем");
          err.isCancelled = true;
          throw err;
        }
        errors.push(`${provider.name}: таймаут ${AI_TIMEOUT_MS / 1000}с`);
        continue;
      }
      errors.push(`${provider.name}: ${e.message}`);
    }
  }
  throw new Error(
    "Все AI-провайдеры недоступны. Попробуйте позже.\n" + errors.join("\n"),
  );
}

async function callAI(
  systemPrompt,
  userPrompt,
  signal = null,
  preferredProvider = null,
  options = {},
) {
  const messages = [
    { role: "system", content: systemPrompt },
    { role: "user", content: userPrompt },
  ];
  return callAIWithFallback(messages, preferredProvider, signal, options);
}

async function callAIChat(
  messages,
  signal = null,
  preferredProvider = null,
  options = {},
) {
  return callAIWithFallback(messages, preferredProvider, signal, options);
}

async function askAI(
  prompt,
  code,
  filePath,
  signal = null,
  preferredProvider = null,
  options = {},
) {
  const tryOnce = async (maxChars) => {
    let payloadCode = code || "";
    if (payloadCode.length > maxChars)
      payloadCode = payloadCode.slice(0, maxChars) + "\n// ... (файл обрезан)";
    let userContent = filePath ? `Файл: ${filePath}\n` : "";
    userContent += `Запрос: ${prompt}`;
    if (payloadCode && payloadCode.trim())
      userContent += `\n\nКод:\n\`\`\`\n${payloadCode}\n\`\`\``;
    return callAI(
      SYSTEM_PROMPT,
      userContent,
      signal,
      preferredProvider,
      options,
    );
  };
  return await tryOnce(SINGLE_FILE_CHARS);
}

async function summarizeChat(messages, preferredProvider = null) {
  if (!Array.isArray(messages) || !messages.length) return "";
  const history = messages
    .filter((m) => m.role === "user" || m.role === "assistant")
    .map(
      (m) =>
        `${m.role === "user" ? "Пользователь" : "Ассистент"}: ${m.content}`,
    )
    .join("\n\n");
  const prompt =
    "Сожми следующий диалог в краткое summary (5–10 строк). Сохрани: ключевые задачи, имена файлов, " +
    "принятые решения, открытые вопросы. Пиши только summary, без вступлений и пояснений.\n\n" +
    history;
  const r = await callAI(
    "Ты — сжиматель диалогов. Отвечай только текстом summary.",
    prompt,
    null,
    preferredProvider,
  );
  return r.content;
}

function priorityScore(file) {
  const depth = (file.path.match(/\//g) || []).length;
  const name = file.path.split("/").pop().toLowerCase();
  let score = 100 - depth * 5;
  if (/^(index|main|app|server|client|api|route|entry)\./.test(name))
    score += 60;
  if (/\.(test|spec)\./.test(name)) score -= 25;
  if (/(^|\/)(test|tests|__tests__|spec)\//.test(file.path.toLowerCase()))
    score -= 25;
  if (/\.(md|txt)$/i.test(name)) score -= 10;
  if (file.size < 200) score -= 5;
  return score;
}

function parseFilePaths(text, availablePaths) {
  const available = new Set(availablePaths);
  const picked = [];
  const seen = new Set();
  const tryParse = (s) => {
    try {
      const parsed = JSON.parse(s.trim());
      const arr = Array.isArray(parsed) ? parsed : [parsed];
      for (const p of arr)
        if (typeof p === "string" && !seen.has(p)) {
          seen.add(p);
          picked.push(p);
        }
    } catch {}
  };
  tryParse(text);
  if (!picked.length) {
    const m = text.match(/```(?:json)?\s*([\s\S]*?)```/);
    if (m) tryParse(m[1]);
  }
  if (!picked.length) {
    for (const mm of text.matchAll(/"([^"]+\.[a-zA-Z0-9]+)"/g)) {
      const p = mm[1];
      if (!seen.has(p)) {
        seen.add(p);
        picked.push(p);
      }
    }
  }
  return picked.filter((p) => available.has(p)).slice(0, MAX_PICKED_FILES);
}

async function analyzeProject(
  root,
  userPrompt,
  progress,
  signal,
  preferredProvider = null,
  options = {},
) {
  const { thinking = false } = options;
  progress("scan", "Сканирую проект…");
  const files = await listFiles(root);
  if (!files.length) throw new Error("В папке не найдено файлов с кодом");
  const ranked = [...files].sort((a, b) => priorityScore(b) - priorityScore(a));
  const mapFiles = ranked.slice(0, MAX_FILES_IN_MAP);
  progress("plan", `Определяю релевантные файлы (${mapFiles.length} в карте)…`);
  const planSystem =
    "Отвечай ТОЛЬКО валидным JSON-массивом строк-путей. Если ничего не подходит — [].";
  const buildPlanPrompt = (factor) => {
    const n = Math.max(20, Math.floor(mapFiles.length * factor));
    const list = mapFiles
      .slice(0, n)
      .map((f) => f.path)
      .join("\n");
    return `Файлы:\n${list}\n\nЗадача: ${userPrompt}\n\nВыбери до ${MAX_PICKED_FILES} файлов. Формат: ["путь1","путь2"].`;
  };
  let pickedPaths = [];
  for (let i = 0; i < 3; i++) {
    try {
      const r = await callAI(
        planSystem,
        buildPlanPrompt([1, 0.6, 0.3][i]),
        signal,
        preferredProvider,
      );
      pickedPaths = parseFilePaths(
        r.content,
        mapFiles.map((f) => f.path),
      );
      break;
    } catch (e) {
      if (e.isCancelled) throw e;
      if (i < 2) continue;
      break;
    }
  }
  if (!pickedPaths.length)
    pickedPaths = ranked
      .slice(0, Math.min(4, ranked.length))
      .map((f) => f.path);
  progress("read", `Читаю ${pickedPaths.length} файлов…`);
  const fileCache = {};
  for (const p of pickedPaths) {
    try {
      fileCache[p] = await readFileInRoot(root, p);
    } catch {}
  }
  pickedPaths = pickedPaths.filter((p) => fileCache[p] !== undefined);
  if (!pickedPaths.length)
    throw new Error("Не удалось прочитать ни одного файла");
  const buildContext = (factor) => {
    const perFile = Math.floor(MAX_FILE_CONTEXT_CHARS * factor);
    const total = Math.floor(MAX_TOTAL_CONTEXT_CHARS * factor);
    let context = "";
    const used = [];
    for (const p of pickedPaths) {
      const content = fileCache[p];
      const trimmed =
        content.length > perFile
          ? content.slice(0, perFile) + "\n// ..."
          : content;
      const block = `\n\n=== ${p} ===\n${trimmed}`;
      if (context.length + block.length > total) {
        const remaining = total - context.length;
        if (remaining > 400) {
          context += block.slice(0, remaining) + "\n...";
          used.push(p);
        }
        break;
      }
      context += block;
      used.push(p);
    }
    return { context, used };
  };
  progress(
    "answer",
    thinking ? "Формирую ответ (с размышлением)…" : "Формирую ответ…",
  );
  const buildFinalPrompt = (context) =>
    `Задача: ${userPrompt}\n\nФайлы:\n${context}\n\nДай конкретный ответ: что менять / где проблема / как улучшить.`;
  let answer = null;
  let reasoning = "";
  let usedFiles = [];
  for (let i = 0; i < 3; i++) {
    const { context, used } = buildContext([1, 0.5, 0.25][i]);
    if (!context) throw new Error("Контекст пуст");
    try {
      const r = await callAI(
        SYSTEM_PROMPT,
        buildFinalPrompt(context),
        signal,
        preferredProvider,
        { thinking },
      );
      answer = r.content;
      reasoning = r.reasoning;
      usedFiles = used;
      break;
    } catch (e) {
      if (e.isCancelled) throw e;
      if (i < 2) continue;
      throw e;
    }
  }
  if (!answer) throw new Error("Не удалось получить ответ");
  progress("done", "Готово");
  return { answer, reasoning, filesUsed: usedFiles };
}

function makeBatches(files) {
  const batches = [];
  let current = { paths: [], chars: 0 };
  for (const f of files) {
    const est = Math.min(f.size, FULL_ANALYSIS_PER_FILE_CHARS);
    if (
      current.paths.length >= FULL_ANALYSIS_BATCH_FILES ||
      (current.chars + est > FULL_ANALYSIS_BATCH_CHARS &&
        current.paths.length > 0)
    ) {
      batches.push(current);
      current = { paths: [], chars: 0 };
    }
    current.paths.push(f.path);
    current.chars += est;
  }
  if (current.paths.length) batches.push(current);
  return batches;
}

async function mapBatch(batch, userPrompt, signal, preferredProvider) {
  let context = "";
  const filesRead = [];
  for (const p of batch.paths) {
    try {
      const content = await readFileInRoot(batch.root, p);
      const trimmed =
        content.length > FULL_ANALYSIS_PER_FILE_CHARS
          ? content.slice(0, FULL_ANALYSIS_PER_FILE_CHARS) + "\n// ..."
          : content;
      context += `\n\n=== ${p} ===\n${trimmed}`;
      filesRead.push(p);
    } catch {}
  }
  if (!context) return { findings: "", filesRead: [] };
  const prompt = `Задача: ${userPrompt}\n\nНайди во фрагментах ВСЁ по теме. Компактно (до ${FULL_ANALYSIS_FINDING_MAX_CHARS} симв.):\n- путь:строка → что нашёл\n\nЕсли ничего — ответь ровно: NOTHING\n\nФайлы:\n${context}`;
  try {
    const r = await callAI(SYSTEM_PROMPT, prompt, signal, preferredProvider);
    const trimmed = (r.content || "").trim();
    if (/^NOTHING$/i.test(trimmed)) return { findings: "", filesRead };
    return {
      findings: trimmed.slice(0, FULL_ANALYSIS_FINDING_MAX_CHARS),
      filesRead,
    };
  } catch (e) {
    if (e.isCancelled) throw e;
    if (batch.paths.length > 1) {
      const half = batch.paths.slice(
        0,
        Math.max(1, Math.floor(batch.paths.length / 2)),
      );
      return mapBatch(
        { paths: half, root: batch.root },
        userPrompt,
        signal,
        preferredProvider,
      );
    }
    throw e;
  }
}

async function analyzeProjectFull(
  root,
  userPrompt,
  progress,
  preferredProvider = null,
  options = {},
) {
  const { thinking = false } = options;
  const job = { controller: new AbortController(), cancelled: false };
  currentAnalysis = job;
  try {
    progress("scan", "Сканирую проект…");
    const files = await listFiles(root);
    if (!files.length) throw new Error("В папке не найдено файлов с кодом");
    const ranked = [...files].sort(
      (a, b) => priorityScore(b) - priorityScore(a),
    );
    const toAnalyze = ranked.slice(0, FULL_ANALYSIS_MAX_FILES);
    const skipped = Math.max(0, files.length - toAnalyze.length);
    const batches = makeBatches(toAnalyze).map((b) => ({ ...b, root }));
    const total = batches.length;
    progress(
      "plan",
      `Файлов: ${toAnalyze.length}, пачек: ${total}${skipped ? ` (ещё ${skipped} не влезли)` : ""}`,
    );
    const results = new Array(total);
    let nextIdx = 0,
      completed = 0,
      processed = 0;
    const worker = async () => {
      while (true) {
        if (job.cancelled || job.controller.signal.aborted) return;
        const i = nextIdx++;
        if (i >= total) return;
        const batch = batches[i];
        progress(
          "batch",
          `${completed}/${total} готово · сейчас: ${batch.paths[0]}${batch.paths.length > 1 ? " … " + batch.paths[batch.paths.length - 1] : ""}`,
        );
        try {
          const r = await mapBatch(
            batch,
            userPrompt,
            job.controller.signal,
            preferredProvider,
          );
          results[i] = r;
          processed += r.filesRead.length;
        } catch (e) {
          if (e.isCancelled || job.cancelled) return;
          results[i] = {
            findings: `(пачка ${i + 1}: ошибка ${e.message.slice(0, 120)})`,
            filesRead: batch.paths,
          };
        } finally {
          completed++;
          if (!job.cancelled) progress("batch", `${completed}/${total} готово`);
        }
      }
    };
    await Promise.all(
      Array.from(
        { length: Math.min(FULL_ANALYSIS_CONCURRENCY, total) },
        worker,
      ),
    );
    if (job.cancelled || job.controller.signal.aborted) {
      const err = new Error("ОТМЕНЕНО пользователем");
      err.isCancelled = true;
      throw err;
    }
    const allFindings = [];
    const filesWithFindings = new Set();
    for (let i = 0; i < results.length; i++) {
      const r = results[i];
      if (!r) continue;
      if (r.findings) {
        allFindings.push(`### Пачка ${i + 1}\n${r.findings}`);
        for (const p of r.filesRead) filesWithFindings.add(p);
      }
    }
    if (!allFindings.length)
      throw new Error("AI не нашёл ничего релевантного ни в одном файле");
    progress(
      "reduce",
      thinking
        ? "Формирую итоговый ответ (с размышлением)…"
        : "Формирую итоговый ответ…",
    );
    let combined = allFindings.join("\n\n");
    if (combined.length > FULL_ANALYSIS_MAX_REDUCE_CHARS)
      combined = combined.slice(0, FULL_ANALYSIS_MAX_REDUCE_CHARS) + "\n\n...";
    const finalPrompt = `Задача: ${userPrompt}\n\nНаходки:\n${combined}\n\nСформулируй единый ответ: где проблема, в каких файлах, что менять. Ссылайся на файлы. Markdown.`;
    let answer = null;
    let reasoning = "";
    try {
      const r = await callAI(
        SYSTEM_PROMPT,
        finalPrompt,
        job.controller.signal,
        preferredProvider,
        { thinking },
      );
      answer = r.content;
      reasoning = r.reasoning;
    } catch (e) {
      if (e.isCancelled) throw e;
      const shorter = combined.slice(
        0,
        Math.floor(FULL_ANALYSIS_MAX_REDUCE_CHARS / 2),
      );
      const r = await callAI(
        SYSTEM_PROMPT,
        finalPrompt.replace(combined, shorter),
        job.controller.signal,
        preferredProvider,
        { thinking },
      );
      answer = r.content;
      reasoning = r.reasoning;
    }
    progress(
      "done",
      `Готово — обработано ${processed} файлов, пачек: ${total}`,
    );
    return {
      answer,
      reasoning,
      filesUsed: [...filesWithFindings],
      filesProcessed: processed,
      filesSkipped: skipped,
    };
  } finally {
    if (currentAnalysis === job) currentAnalysis = null;
  }
}

function extractBalancedJsonObjects(text) {
  const results = [];
  let depth = 0,
    start = -1,
    inString = false,
    escaped = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (escaped) {
        escaped = false;
        continue;
      }
      if (ch === "\\") {
        escaped = true;
        continue;
      }
      if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
      continue;
    }
    if (ch === "{") {
      if (depth === 0) start = i;
      depth++;
    } else if (ch === "}") {
      depth--;
      if (depth === 0 && start >= 0) {
        results.push(text.slice(start, i + 1));
        start = -1;
      }
    }
  }
  return results;
}

function extractAction(text) {
  if (!text) return { action: "done", message: "Пустой ответ модели." };
  const tryParse = (s) => {
    try {
      return JSON.parse(s.trim());
    } catch {
      return null;
    }
  };

  let obj = tryParse(text);
  if (obj && obj.action) return obj;

  const m = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (m) {
    obj = tryParse(m[1]);
    if (obj && obj.action) return obj;
  }

  const objects = extractBalancedJsonObjects(text);
  for (const candidate of objects) {
    obj = tryParse(candidate);
    if (obj && obj.action) {
      if (objects.length > 1)
        console.warn(
          `extractAction: модель выдала ${objects.length} JSON, использую первый.`,
        );
      return obj;
    }
  }

  console.warn("extractAction fallback, текст:", text.slice(0, 200));
  return {
    action: "done",
    message: text.trim() || "Не удалось разобрать ответ модели.",
  };
}

async function agentStep(
  root,
  history,
  preferredProvider = null,
  signal = null,
) {
  const trimmed = history.slice(-AGENT_HISTORY_KEEP);
  const messages = [
    { role: "system", content: AGENT_SYSTEM_PROMPT },
    ...trimmed,
  ];
  const r = await callAIChat(messages, signal, preferredProvider);
  const action = extractAction(r.content);
  return { action, raw: r.content };
}

async function agentExecute(root, toolAction) {
  const { action } = toolAction;

  if (action === "read_file") {
    try {
      const content = await readFileInRoot(root, toolAction.path);
      const trimmed =
        content.length > AGENT_TOOL_RESULT_MAX
          ? content.slice(0, AGENT_TOOL_RESULT_MAX) + "\n... (обрезано)"
          : content;
      return `Файл ${toolAction.path} (${content.length} симв.):\n${trimmed}`;
    } catch (e) {
      if (e.code === "ENOENT" || /no such file/i.test(e.message)) {
        const allFiles = await listFiles(root);
        const userPath = toolAction.path || "";
        const basename = userPath.split("/").pop();
        const candidates = allFiles
          .filter((f) => f.path === basename || f.path.endsWith("/" + basename))
          .slice(0, 5)
          .map((f) => f.path);
        const hint = candidates.length
          ? `\n\nВозможные совпадения по имени файла: ${candidates.join(", ")}. Используй один из них.`
          : "";
        throw new Error(
          `Файл "${userPath}" не найден.${hint}\n` +
            `Проверь список файлов выше — возможно, путь другой (например, файл лежит в корне, а не в подпапке). ` +
            `Если не уверен — используй list_dir("."). НЕ возвращай done, пока не найдёшь файл.`,
        );
      }
      throw e;
    }
  }
  if (action === "list_dir") {
    const dirFull = resolveInsideRoot(root, toolAction.path || ".");
    const entries = await readdir(dirFull, { withFileTypes: true });
    const lines = [];
    for (const e of entries) {
      if (e.name.startsWith(".")) continue;
      if (e.isDirectory()) {
        if (IGNORE_DIRS.has(e.name)) continue;
        lines.push("[DIR]  " + e.name);
      } else {
        const ext = path.extname(e.name).toLowerCase();
        if (!CODE_EXTENSIONS.has(ext)) continue;
        lines.push("[FILE] " + e.name);
      }
    }
    if (!lines.length)
      return `Папка ${toolAction.path || "."} пуста или содержит только не кодовые файлы.`;
    return `Содержимое ${toolAction.path || "."}:\n${lines.slice(0, 300).join("\n")}`;
  }
  if (action === "grep") {
    const pattern = toolAction.pattern;
    if (!pattern) throw new Error("Не указан pattern для grep");
    let re;
    try {
      re = new RegExp(pattern, "i");
    } catch (e) {
      throw new Error("Некорректная регулярка: " + e.message);
    }
    const startDir = resolveInsideRoot(root, toolAction.path || ".");
    const matches = [];
    let scanned = 0;
    async function scanDir(dir) {
      if (matches.length >= GREP_MAX_MATCHES || scanned >= GREP_MAX_FILES)
        return;
      let entries;
      try {
        entries = await readdir(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const e of entries) {
        if (matches.length >= GREP_MAX_MATCHES || scanned >= GREP_MAX_FILES)
          return;
        if (e.name.startsWith(".")) continue;
        const full = path.join(dir, e.name);
        if (e.isDirectory()) {
          if (IGNORE_DIRS.has(e.name)) continue;
          await scanDir(full);
        } else if (e.isFile()) {
          const ext = path.extname(e.name).toLowerCase();
          if (!CODE_EXTENSIONS.has(ext)) continue;
          try {
            const s = await stat(full);
            if (s.size > MAX_READ_BYTES) continue;
            const content = await readFile(full, "utf-8");
            scanned++;
            const lines = content.split("\n");
            for (let i = 0; i < lines.length; i++) {
              if (re.test(lines[i])) {
                const rel = path.relative(root, full).replace(/\\/g, "/");
                matches.push(`${rel}:${i + 1}: ${lines[i].slice(0, 200)}`);
                if (matches.length >= GREP_MAX_MATCHES) return;
              }
            }
          } catch {}
        }
      }
    }
    await scanDir(startDir);
    if (!matches.length)
      return `По паттерну /${pattern}/ ничего не найдено (проверено ${scanned} файлов).`;
    return `Найдено ${matches.length} совпадений (проверено ${scanned} файлов):\n${matches.join("\n")}`;
  }
  if (action === "apply_patch") {
    const relPath = toolAction.path;
    if (!relPath) throw new Error("Не указан путь для apply_patch");
    const patches = Array.isArray(toolAction.patches) ? toolAction.patches : [];
    if (!patches.length) throw new Error("Пустой список патчей (patches)");
    const fullPath = resolveInsideRoot(root, relPath);
    let currentContent;
    try {
      const s = await stat(fullPath);
      if (!s.isFile()) throw new Error("Не файл");
      if (s.size > MAX_READ_BYTES)
        throw new Error(
          `Файл слишком большой: ${(s.size / 1024).toFixed(1)} KB`,
        );
      currentContent = await readFile(fullPath, "utf-8");
    } catch (e) {
      if (e.code === "ENOENT")
        throw new Error(
          `Файл ${relPath} не найден. Для создания нового используй write_file.`,
        );
      throw new Error(`Не удалось прочитать ${relPath}: ${e.message}`);
    }
    let newContent = currentContent;
    const applied = [];
    for (let i = 0; i < patches.length; i++) {
      const p = patches[i];
      const search = String(p?.search ?? "");
      const replace = String(p?.replace ?? "");
      if (!search) throw new Error(`Патч #${i + 1}: пустой search`);
      const occurrences = newContent.split(search).length - 1;
      if (occurrences === 0) {
        const preview = search.slice(0, 80).replace(/\n/g, "⏎");
        throw new Error(
          `Патч #${i + 1}: фрагмент не найден в ${relPath}. Начало: "${preview}${search.length > 80 ? "…" : ""}".`,
        );
      }
      if (occurrences > 1) {
        const preview = search.slice(0, 80).replace(/\n/g, "⏎");
        throw new Error(
          `Патч #${i + 1}: фрагмент встречается ${occurrences} раз. Расширь search. Начало: "${preview}${search.length > 80 ? "…" : ""}".`,
        );
      }
      newContent = newContent.split(search).join(replace);
      applied.push(i + 1);
    }
    const backupRel = await backupExistingFile(root, relPath);
    await writeFile(fullPath, newContent, "utf-8");
    const syntax = await syntaxCheck(fullPath);
    if (!syntax.ok) {
      await writeFile(fullPath, currentContent, "utf-8");
      throw new Error(
        `Синтаксическая ошибка:\n${syntax.error}\n\nВсе изменения откачены.`,
      );
    }
    const delta = newContent.length - currentContent.length;
    const isSelfEdit = path.resolve(root) === path.resolve(__dirname);
    const isCritical =
      isSelfEdit && SELF_CRITICAL_FILES.has(path.basename(relPath));
    const restartNote = isCritical
      ? " ⚠ Требуется перезапуск AICH (кнопка 🔄)."
      : "";
    return `Файл ${relPath}: применено патчей ${applied.length} из ${patches.length}. Размер: ${currentContent.length} → ${newContent.length} (${delta >= 0 ? "+" : ""}${delta}).${backupRel ? " Бэкап: " + backupRel + "." : ""}${restartNote}`;
  }
  if (action === "write_file") {
    const relPath = toolAction.path;
    if (!relPath) throw new Error("Не указан путь для write_file");
    const ext = path.extname(relPath).toLowerCase();
    if (
      [
        ".ico",
        ".png",
        ".jpg",
        ".jpeg",
        ".gif",
        ".webp",
        ".bmp",
        ".woff",
        ".woff2",
        ".ttf",
        ".otf",
        ".eot",
        ".zip",
        ".exe",
        ".dll",
        ".pdf",
      ].includes(ext)
    ) {
      throw new Error(
        `write_file — текстовый инструмент. Файл ${relPath} бинарный (${ext}), запись текстом сделает его битым. Попроси пользователя положить бинарный файл вручную.`,
      );
    }
    const fullPath = resolveInsideRoot(root, relPath);
    let oldContent = null;
    try {
      oldContent = await readFile(fullPath, "utf-8");
    } catch {}
    const backupRel = await backupExistingFile(root, relPath);
    await mkdir(path.dirname(fullPath), { recursive: true });
    const content = String(toolAction.content ?? "");
    await writeFile(fullPath, content, "utf-8");
    const syntax = await syntaxCheck(fullPath);
    if (!syntax.ok) {
      if (oldContent !== null) await writeFile(fullPath, oldContent, "utf-8");
      else {
        try {
          await rm(fullPath, { force: true });
        } catch {}
      }
      throw new Error(
        `Синтаксическая ошибка:\n${syntax.error}\n\nЗапись откачена.`,
      );
    }
    const isSelfEdit = path.resolve(root) === path.resolve(__dirname);
    const isCritical =
      isSelfEdit && SELF_CRITICAL_FILES.has(path.basename(relPath));
    const restartNote = isCritical
      ? " ⚠ Требуется перезапуск AICH (кнопка 🔄)."
      : "";
    return `Файл ${relPath} ${backupRel ? "перезаписан" : "создан"}.${backupRel ? " Бэкап: " + backupRel + "." : ""} Символов: ${content.length}.${restartNote}`;
  }
  throw new Error("Неизвестное действие: " + action);
}

webview.onIpcMessage(async (message) => {
  let req;
  try {
    req = JSON.parse(message.body.toString());
  } catch {
    return;
  }
  const { id, action, payload } = req;
  if (!id) return;
  const reply = (ok, data) => {
    webview.evaluateScript(
      `window.onIpcResponse && window.onIpcResponse(${id}, ${ok}, ${JSON.stringify(data)})`,
    );
  };
  const progress = (phase, msg) => {
    webview.evaluateScript(
      `window.onIpcProgress && window.onIpcProgress(${id}, ${JSON.stringify(phase)}, ${JSON.stringify(msg)})`,
    );
  };

  try {
    let result;
    switch (action) {
      case "pick-folder":
        result = await pickFolder();
        break;
      case "list-files":
        result = await listFiles(payload.root);
        break;
      case "read-file":
        result = await readFileInRoot(payload.root, payload.path);
        break;
      case "save-file": {
        const relPath = payload.path;
        if (!relPath) throw new Error("Не указан путь для save-file");
        const fullPath = resolveInsideRoot(payload.root, relPath);
        await mkdir(path.dirname(fullPath), { recursive: true });
        const content = String(payload.content ?? "");
        await writeFile(fullPath, content, "utf-8");
        result = { saved: true, path: relPath, size: content.length };
        break;
      }
      case "search-in-project":
        result = await searchInProject(
          payload.root,
          payload.query,
          payload.options || {},
        );
        break;
      case "summarize-chat":
        result = await summarizeChat(
          payload.messages || [],
          payload.preferredProvider || null,
        );
        break;
      case "cleanup-backups":
        result = await cleanupBackups(payload.root, payload.options || {});
        break;
      case "list-backups":
        result = await listBackups(payload.root, payload.path);
        break;
      case "list-all-backups":
        result = await listAllBackups(payload.root);
        break;
      case "read-backup":
        result = await readBackup(
          payload.root,
          payload.path,
          payload.timestamp,
        );
        break;
      case "restore-backup":
        result = await restoreBackup(
          payload.root,
          payload.path,
          payload.timestamp,
        );
        break;
      case "is-self-edit": {
        const isSelf =
          payload.root &&
          path.resolve(payload.root) === path.resolve(__dirname);
        result = { isSelf: !!isSelf, appRoot: __dirname };
        break;
      }
      case "restart-app": {
        reply(true, { restarting: true });
        setTimeout(() => {
          try {
            const args = process.argv.slice(1);
            const child = spawn(process.execPath, args, {
              detached: true,
              stdio: "ignore",
              cwd: process.cwd(),
              windowsHide: false,
            });
            child.unref();
          } catch (e) {
            console.error("Restart spawn failed:", e);
          }
          setTimeout(() => process.exit(0), 200);
        }, 300);
        return;
      }
      case "ask-ai": {
        const job = { controller: new AbortController(), cancelled: false };
        currentAnalysis = job;
        try {
          result = await askAI(
            payload.prompt,
            payload.code,
            payload.filePath,
            job.controller.signal,
            payload.preferredProvider || null,
            { thinking: !!payload.thinking },
          );
        } finally {
          if (currentAnalysis === job) currentAnalysis = null;
        }
        break;
      }
      case "analyze-project": {
        const job = { controller: new AbortController(), cancelled: false };
        currentAnalysis = job;
        try {
          result = await analyzeProject(
            payload.root,
            payload.prompt,
            progress,
            job.controller.signal,
            payload.preferredProvider || null,
            { thinking: !!payload.thinking },
          );
        } finally {
          if (currentAnalysis === job) currentAnalysis = null;
        }
        break;
      }
      case "analyze-project-full":
        result = await analyzeProjectFull(
          payload.root,
          payload.prompt,
          progress,
          payload.preferredProvider || null,
          { thinking: !!payload.thinking },
        );
        break;
      case "cancel-analysis":
        if (currentAnalysis) {
          currentAnalysis.cancelled = true;
          try {
            currentAnalysis.controller.abort();
          } catch {}
        }
        result = { cancelled: true };
        break;
      case "agent-step": {
        const job = { controller: new AbortController(), cancelled: false };
        currentAnalysis = job;
        try {
          result = await agentStep(
            payload.root,
            payload.history,
            payload.preferredProvider || null,
            job.controller.signal,
          );
        } finally {
          if (currentAnalysis === job) currentAnalysis = null;
        }
        break;
      }
      case "agent-execute":
        result = await agentExecute(payload.root, payload.toolAction);
        break;
      case "providers-status":
        result = AI_PROVIDERS.map((p) => ({
          id: p.id,
          name: p.name,
          available: isProviderAvailable(p.id),
          cooldownLeftMs: Math.max(
            0,
            (providerCooldowns.get(p.id) || 0) - Date.now(),
          ),
        }));
        break;
      default:
        throw new Error("Unknown action: " + action);
    }
    reply(true, result);
  } catch (e) {
    reply(false, String(e.message || e));
  }
});

app.run();
