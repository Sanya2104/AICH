// sources/server/agent-tools.js
// Выполнение tool-действий агента:
//   read/recall/list_dir/find_files/grep/patch/edit_lines/write/revert/shell/selftest.
// Парсинг и валидация JSON-ответа модели — в agent.js.

import path from "path";
import { spawn } from "node:child_process";
import {
  readFile,
  readdir,
  stat,
  mkdir,
  writeFile,
  rm,
  realpath,
} from "node:fs/promises";
import {
  AGENT_TOOL_RESULT_MAX,
  MAX_READ_BYTES,
  MAX_WRITE_FILE_CHARS,
  GREP_MAX_FILES,
  GREP_MAX_MATCHES,
  CODE_EXTENSIONS,
  EXTENSIONLESS_FILES,
  BINARY_EXTENSIONS,
  IGNORE_DIRS,
  SELF_CRITICAL_FILES,
  RUN_SHELL_TIMEOUT_MS,
  RUN_SHELL_OUTPUT_MAX,
  RUN_SHELL_BLOCKED_RE,
} from "./config.js";
import { listFiles, resolveInsideRoot, syntaxCheck } from "./fs.js";
import { createShellDecoder } from "./shell-output.js";
import {
  dispatchAgentAction,
  registerTool,
  _toolSchema,
  _strProp,
} from "./tool-registry.js";
import { recordToolUsage } from "./agent-tools-smart.js";

// Умные инструменты пишут статистику Token Saver внутри себя —
// обёртка agentExecute их пропускает, чтобы не считать дважды.
const SMART_TOOLS = new Set([
  "smart_read",
  "smart_search",
  "code_outline",
  "token_stats",
]);

// Короткое описание действия для журнала «последних вызовов».
function describeToolAction(a) {
  if (!a || typeof a !== "object") return "";
  for (const k of ["path", "pattern", "command", "query", "url"]) {
    const v = a[k];
    if (typeof v === "string" && v.trim()) {
      return k + ": " + v.trim().slice(0, 100);
    }
  }
  return "";
}

// Файл проходит фильтр, если у него «кодовое» расширение
// или имя входит в список файлов без расширения (LICENSE, Makefile…).
function isAllowedFile(name, ext) {
  return CODE_EXTENSIONS.has(ext) || EXTENSIONLESS_FILES.has(name.toLowerCase());
}

// ─── Кэш содержимого файлов ───
const MAX_FILE_CACHE_ENTRIES = 200;
const MAX_SNAPSHOT_KEYS = 120;
const fileContentCache = new Map();

function _cacheKey(root, relPath) {
  return path.resolve(root) + "::" + String(relPath || "");
}

function _evictFileCacheIfNeeded() {
  while (fileContentCache.size > MAX_FILE_CACHE_ENTRIES) {
    const oldest = fileContentCache.keys().next();
    if (oldest.done) break;
    fileContentCache.delete(oldest.value);
  }
}

async function readFileCached(root, relPath) {
  const fullPath = resolveInsideRoot(root, relPath);
  const ext = path.extname(fullPath).toLowerCase();
  if (BINARY_EXTENSIONS.has(ext)) {
    throw new Error(
      `Файл ${relPath} — бинарный (${ext}), не читается как текст.`,
    );
  }
  const s = await stat(fullPath);
  if (!s.isFile()) throw new Error("Не файл");
  if (s.size > MAX_READ_BYTES)
    throw new Error(`Файл слишком большой: ${(s.size / 1024).toFixed(1)} KB`);

  const key = _cacheKey(root, relPath);
  const cached = fileContentCache.get(key);
  if (cached && cached.mtimeMs === s.mtimeMs && cached.size === s.size) {
    // LRU: обновляем позицию ключа, чтобы frequently-used записи не вытеснялись.
    fileContentCache.delete(key);
    fileContentCache.set(key, cached);
    return { content: cached.content, fromCache: true, size: s.size };
  }
  const content = await readFile(fullPath, "utf-8");
  fileContentCache.set(key, {
    content,
    mtimeMs: s.mtimeMs,
    size: s.size,
  });
  _evictFileCacheIfNeeded();
  return { content, fromCache: false, size: s.size };
}

async function updateFileCache(root, relPath, content) {
  const key = _cacheKey(root, relPath);
  try {
    const fullPath = resolveInsideRoot(root, relPath);
    const s = await stat(fullPath);
    if (s.isFile()) {
      fileContentCache.delete(key);
      fileContentCache.set(key, {
        content: String(content ?? ""),
        mtimeMs: s.mtimeMs,
        size: s.size,
      });
      _evictFileCacheIfNeeded();
    } else {
      fileContentCache.delete(key);
    }
  } catch {
    fileContentCache.delete(key);
  }
}

// ─── Снапшоты файлов для revert_file ───
// Кольцевой буфер последних версий на путь. Записывается ПЕРЕД каждым
// мутирующим вызовом (apply_patch / write_file / edit_lines). Хранит:
//   • content: string — предыдущее содержимое файла;
//   • content: null   — файл был создан агентом (revert его удалит);
//   • timestamp: number.
// Используется revert_file.
const MAX_SNAPSHOTS_PER_FILE = 5;
const fileSnapshots = new Map();
let snapshotSeq = 0;

// ─── Границы хода агента для «Откатить ход» ───
// В начале каждого хода (IPC agent-mark-turn) создаётся метка с
// последовательностными номерами (seq) последних снапшотов каждого
// файла. agent-revert-turn откатывает файлы к первому снапшоту,
// созданному ПОСЛЕ метки, — т.е. к состоянию начала именно этого хода.
// seq-сравнение устойчиво к вытеснению старых снапшотов (ring buffer).
const MAX_TURN_MARKS = 20;
const turnMarks = []; // { markId, keyToSeq: Map<string, number> }

function _evictSnapshotsIfNeeded() {
  while (fileSnapshots.size > MAX_SNAPSHOT_KEYS) {
    const oldest = fileSnapshots.keys().next();
    if (oldest.done) break;
    fileSnapshots.delete(oldest.value);
  }
}

function _recordSnapshot(root, relPath, content) {
  const key = _cacheKey(root, relPath);
  let arr = fileSnapshots.get(key);
  if (!arr) {
    arr = [];
    fileSnapshots.set(key, arr);
    _evictSnapshotsIfNeeded();
  }
  // Дедупликацию подряд идущих одинаковых снапшотов НЕ делаем: при двух
  // подряд мутациях с одинаковым «до» второй снапшот — это шаг отката,
  // его потеря лишает агента возможности откатиться. Количество ограничено
  // кольцевым буфером MAX_SNAPSHOTS_PER_FILE.
  arr.push({ content, timestamp: Date.now(), seq: ++snapshotSeq });
  if (arr.length > MAX_SNAPSHOTS_PER_FILE) arr.shift();
}

// ─── Утилиты apply_patch ───

function findClosestSnippet(content, search, contextLines = 20) {
  const lines = content.split("\n");
  const searchLines = search
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l.length >= 5);
  if (!searchLines.length) return null;

  let foundIdx = -1;
  for (const sl of searchLines.slice(0, 3)) {
    const needle = sl.slice(0, 40);
    if (needle.length < 5) continue;
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].includes(needle)) {
        foundIdx = i;
        break;
      }
    }
    if (foundIdx >= 0) break;
  }

  if (foundIdx < 0) {
    const firstWord = searchLines[0].split(/\s+/)[0];
    if (firstWord && firstWord.length >= 4) {
      for (let i = 0; i < lines.length; i++) {
        if (lines[i].includes(firstWord)) {
          foundIdx = i;
          break;
        }
      }
    }
  }

  if (foundIdx < 0) return null;

  const start = Math.max(0, foundIdx - 5);
  const end = Math.min(lines.length, foundIdx + contextLines);
  return {
    text: lines
      .slice(start, end)
      .map((l, j) => `${String(start + j + 1).padStart(4)}: ${l}`)
      .join("\n"),
    startLine: start + 1,
    endLine: end,
    foundLine: foundIdx + 1,
  };
}

function tryApplyPatch(currentContent, search, replace) {
  const normalizeCRLF = (s) => String(s ?? "").replace(/\r\n/g, "\n");
  const content = normalizeCRLF(currentContent);
  const srch = normalizeCRLF(search);
  const repl = normalizeCRLF(replace);

  const occurrences = content.split(srch).length - 1;
  if (occurrences === 1) {
    const idx = content.indexOf(srch);
    const out = content.slice(0, idx) + repl + content.slice(idx + srch.length);
    const useCRLF = /\r\n/.test(currentContent);
    return { ok: true, content: useCRLF ? out.replace(/\n/g, "\r\n") : out };
  }
  if (occurrences > 1) {
    return {
      ok: false,
      error: `фрагмент встречается ${occurrences} раз. Расширь search.`,
    };
  }

  // Требующем ≥2 уникальных строк-якорей в search И проверяем, что
  // каждый якорь встречается в файле ровно один раз (иначе локализация неоднозначна).
  const anchorLines = srch
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l.length >= 5);
  const uniqueAnchors = new Set(anchorLines);
  if (uniqueAnchors.size < 2) {
    return {
      ok: false,
      error:
        "фрагмент не найден. Fuzzy-локализация отклонена: нужно ≥2 уникальных строк-якорей (≥5 симв.) в search.",
    };
  }
  for (const anchor of uniqueAnchors) {
    const count = content.split(anchor).length - 1;
    if (count !== 1) {
      return {
        ok: false,
        error: `фрагмент не найден. Fuzzy-локализация отклонена: якорь "${anchor.slice(0, 40)}" встречается в файле ${count} раз (нужно ровно 1).`,
      };
    }
  }

  const escapedSearch = srch.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const fuzzyRegexStr = escapedSearch
    .replace(/[ \t]+/g, "[ \\t]+")
    .replace(/\n/g, "\\s*\\n\\s*");
  try {
    const regex = new RegExp(fuzzyRegexStr, "g");
    const matches = [...content.matchAll(regex)];
    if (matches.length === 1) {
      const m = matches[0];
      const out =
        content.slice(0, m.index) + repl + content.slice(m.index + m[0].length);
      const useCRLF = /\r\n/.test(currentContent);
      return {
        ok: true,
        content: useCRLF ? out.replace(/\n/g, "\r\n") : out,
        matchOffset: m.index,
        fuzzy: true,
      };
    }
    if (matches.length > 1) {
      return {
        ok: false,
        error: `фрагмент встречается ${matches.length} раз даже с учётом разных пробелов.`,
      };
    }
  } catch {}
  return { ok: false, error: `фрагмент не найден.` };
}

// ─── Действия ───

async function doReadFile(root, toolAction, readFragments) {
  const offset = Math.max(0, parseInt(toolAction.offset, 10) || 0);
  const fragKey = `${toolAction.path}:${offset}`;
  const isRepeat =
    Array.isArray(readFragments) && readFragments.includes(fragKey);

  try {
    const { content, fromCache } = await readFileCached(root, toolAction.path);
    const totalLen = content.length;

    const alreadyFull =
      !isRepeat &&
      totalLen <= AGENT_TOOL_RESULT_MAX &&
      Array.isArray(readFragments) &&
      readFragments.some(
        (k) => typeof k === "string" && k.startsWith(`${toolAction.path}:`),
      );

    let warnPrefix = "";
    if (isRepeat) {
      warnPrefix =
        `⚠️ ПОВТОРНОЕ ЧТЕНИЕ ${fragKey}. Фрагмент уже был прочитан в этой сессии. ` +
        `Содержимое ниже — из кэша. НЕ ЧИТАЙ ЕГО СНОВА. ` +
        `Впредь используй recall_file или переходи к apply_patch/write_file.\n\n`;
    } else if (alreadyFull) {
      warnPrefix =
        `⚠️ Файл ${toolAction.path} уже прочитан ЦЕЛИКОМ в этой сессии. ` +
        `Содержимое ниже — из кэша. НЕ ЧИТАЙ ЕГО СНОВА. ` +
        `Переходи к apply_patch / write_file / recall_file.\n\n`;
    }

    const limit = Math.max(
      1000,
      parseInt(toolAction.limit, 10) || AGENT_TOOL_RESULT_MAX,
    );

    if (totalLen <= AGENT_TOOL_RESULT_MAX) {
      const cacheNote = fromCache ? " [из кэша сессии]" : "";
      const text = `${warnPrefix}Файл ${toolAction.path} (${totalLen} симв., прочитан ЦЕЛИКОМ${cacheNote}${offset > 0 ? ` — offset=${offset} проигнорирован` : ""}):\n${content}\n\n✓ Файл прочитан полностью. НЕ ВЫЗЫВАЙ read_file для него снова. Переходи к анализу или действию.`;
      return {
        text,
        meta: {
          action: "read_file",
          path: toolAction.path,
          length: totalLen,
          full: true,
          fromCache,
          isRepeat,
        },
      };
    }

    let realOffset = offset;
    if (realOffset >= totalLen) {
      realOffset = Math.max(0, totalLen - limit);
    }
    const sliced = content.slice(realOffset, realOffset + limit);
    const isTruncated = realOffset + limit < totalLen;
    const totalParts = Math.ceil(totalLen / limit);
    const currentPart = Math.floor(realOffset / limit) + 1;

    let text = `${warnPrefix}Файл ${toolAction.path} [ЧАСТЬ ${currentPart}/${totalParts}, всего ${totalLen} симв.${fromCache ? " [кэш]" : ""}]:\n${sliced}`;
    if (isTruncated) {
      text += `\n\n⚠️ ПОКАЗАНА ТОЛЬКО ЧАСТЬ (символы ${realOffset}–${Math.min(realOffset + limit, totalLen)} из ${totalLen}).`;
      text += `\n→ Продолжение: read_file с "offset": ${realOffset + limit}.`;
    } else {
      text += `\n\n✓ Это последняя часть. Файл прочитан полностью.`;
    }
    return {
      text,
      meta: {
        action: "read_file",
        path: toolAction.path,
        length: totalLen,
        full: !isTruncated,
        fromCache,
        isRepeat,
      },
    };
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
        ? `\n\n💡 ВОЗМОЖНЫЕ СОВПАДЕНИЯ: ${candidates.join(", ")}. Используй один из них через read_file.`
        : `\n\n💡 Используй list_dir(".") чтобы найти файл.`;
      throw new Error(`Файл "${userPath}" не найден.${hint}`);
    }
    throw e;
  }
}

async function doRecallFile(root, toolAction) {
  const relPath = toolAction.path;
  if (!relPath) throw new Error("Не указан путь для recall_file");
  const key = _cacheKey(root, relPath);
  let cached = fileContentCache.get(key);
  if (cached) {
    // Свежесть кэша: сверяем mtime/size файла (как в readFileCached).
    // Если файл изменился вне сессии — перечитываем, а не отдаём старьё.
    const s = await stat(resolveInsideRoot(root, relPath)).catch(() => null);
    if (!s || !s.isFile() || s.mtimeMs !== cached.mtimeMs || s.size !== cached.size) {
      fileContentCache.delete(key);
      try {
        const fresh = await readFileCached(root, relPath);
        // mtime/size берём ИЗНОВА после перечитывания: s может быть null
        // (файл удалён/не застатил), обращение к s.mtimeMs уронило бы вызов.
        const s2 = await stat(resolveInsideRoot(root, relPath)).catch(() => null);
        cached = {
          content: fresh.content,
          mtimeMs: s2 ? s2.mtimeMs : 0,
          size: s2 ? s2.size : fresh.size,
        };
      } catch {
        return {
          text:
            `Файл ${relPath} изменился и кэш сброшен, но перечитать его не удалось.\n` +
            `→ Попробуй read_file: {"action":"read_file","path":"${relPath}"}.`,
          meta: { action: "recall_file", path: relPath, fromCache: false },
        };
      }
    }
  }
  if (!cached) {
    return {
      text:
        `Файл ${relPath} не был прочитан в этой сессии (нет в кэше).\n` +
        `→ Используй обычный read_file: {"action":"read_file","path":"${relPath}"}.`,
      meta: { action: "recall_file", path: relPath, fromCache: false },
    };
  }

  const content = cached.content;
  const totalLen = content.length;
  const offset = Math.max(0, parseInt(toolAction.offset, 10) || 0);
  const limit = Math.max(
    1000,
    parseInt(toolAction.limit, 10) || AGENT_TOOL_RESULT_MAX,
  );

  if (totalLen <= limit && offset === 0) {
    return {
      text: `Файл ${relPath} (${totalLen} симв., из кэша сессии):\n${content}`,
      meta: {
        action: "recall_file",
        path: relPath,
        fromCache: true,
        length: totalLen,
        full: true,
      },
    };
  }

  let realOffset = offset;
  if (realOffset >= totalLen) realOffset = Math.max(0, totalLen - limit);
  const sliced = content.slice(realOffset, realOffset + limit);
  const isTruncated = realOffset + limit < totalLen;
  const totalParts = Math.ceil(totalLen / limit);
  const currentPart = Math.floor(realOffset / limit) + 1;

  let text = `Файл ${relPath} [ЧАСТЬ ${currentPart}/${totalParts}, всего ${totalLen} симв., из кэша]:\n${sliced}`;
  if (isTruncated) {
    text += `\n\n⚠️ Показана только часть (символы ${realOffset}–${Math.min(realOffset + limit, totalLen)} из ${totalLen}).`;
    text += `\n→ Продолжение: recall_file с "offset": ${realOffset + limit}.`;
  } else {
    text += `\n\n✓ Это последняя часть. Файл прочитан полностью.`;
  }
  return {
    text,
    meta: {
      action: "recall_file",
      path: relPath,
      fromCache: true,
      length: totalLen,
      full: !isTruncated,
      offset: realOffset,
    },
  };
}

async function doListDir(root, toolAction) {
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
      if (!isAllowedFile(e.name, ext)) continue;
      lines.push("[FILE] " + e.name);
    }
  }
  const text = !lines.length
    ? `Папка ${toolAction.path || "."} пуста или без кодовых файлов.`
    : `Содержимое ${toolAction.path || "."}:\n${lines.slice(0, 300).join("\n")}`;
  return {
    text,
    meta: {
      action: "list_dir",
      path: toolAction.path || ".",
      count: lines.length,
    },
  };
}

async function doFindFiles(root, toolAction) {
  // pattern опционален: пусто / не задан / "*" = все файлы в path (с лимитом).
  const rawPattern = String(toolAction.pattern ?? "").trim();
  const pattern = rawPattern || "*";

  const basePath = toolAction.path
    ? String(toolAction.path)
        .replace(/\\/g, "/")
        .replace(/^\.?\/+/, "")
        .replace(/\/+$/, "")
    : "";
  const maxResults = Math.max(
    1,
    Math.min(200, parseInt(toolAction.maxResults, 10) || 50),
  );

  // Glob-матчинг (* / ?) — по basename. Иначе — подстрока (case-insensitive).
  let matcher;
  if (/[*?]/.test(pattern)) {
    const escaped = pattern
      .replace(/[.+^${}()|[\]\\]/g, "\\$&")
      .replace(/\*/g, "[^/]*")
      .replace(/\?/g, "[^/]");
    let re;
    try {
      re = new RegExp(escaped, "i");
    } catch (e) {
      throw new Error(
        `Некорректный glob "${pattern}": ${e.message}. Используй простой pattern.`,
      );
    }
    matcher = (p) => re.test(p.split("/").pop());
  } else {
    const lower = pattern.toLowerCase();
    matcher = (p) => p.toLowerCase().includes(lower);
  }

  const allFiles = await listFiles(root);
  const results = [];
  for (const f of allFiles) {
    const p = String(f.path || "").replace(/\\/g, "/");
    if (basePath && !(p === basePath || p.startsWith(basePath + "/"))) continue;
    if (matcher(p)) {
      results.push(p);
      if (results.length >= maxResults) break;
    }
  }

  const scopeNote = basePath ? ` в ${basePath}` : "";
  const text = results.length
    ? `Найдено ${results.length}${results.length >= maxResults ? ` (лимит ${maxResults})` : ""} по pattern "${pattern}"${scopeNote}:\n${results.join("\n")}` +
      (results.length >= maxResults
        ? `\n\n⚠️ Показаны первые ${maxResults}. Уточни pattern или path.`
        : "")
    : `По pattern "${pattern}"${scopeNote} ничего не найдено.\n` +
      `💡 Попробуй:\n` +
      `  • изменить pattern ("*test*" вместо "test");\n` +
      `  • расширить path ("." вместо подпапки);\n` +
      `  • list_dir(".") чтобы увидеть структуру;\n` +
      `  • grep по содержимому, если ищешь текст внутри файла.`;

  return {
    text,
    meta: {
      action: "find_files",
      pattern,
      path: basePath || ".",
      count: results.length,
    },
  };
}

async function doGrep(root, toolAction) {
  const pattern = toolAction.pattern;
  if (!pattern) throw new Error("Не указан pattern для grep");
  // Защита от ReDoS. Ограничиваем длину и отклоняем
  // явно катастрофические конструкции (вложенные квантификаторы).
  const patStr = String(pattern);
  if (patStr.length > 500) {
    throw new Error("grep: pattern слишком длинный (> 500 симв.)");
  }
  // Группа (в т.ч. non-capture/lookahead) с квантификатором внутри
  // и квантификатором снаружи: (a+)+, (?:x*)* и т.п.
  if (/\((?:\?[:=!])?[^)]*[+*][^)]*\)[+*{]/.test(patStr)) {
    throw new Error(
      "grep: pattern содержит потенциально опасную конструкцию (вложенные квантификаторы). Упрости pattern.",
    );
  }
  // Форма (...)+ / (...)* / (...){n,} — квантификатор над группой.
  if (/\([^)]+\)[+*]|\([^)]+\)\{\d/.test(patStr)) {
    throw new Error(
      "grep: pattern содержит квантификатор над группой (...)+ / (...)* / (...){n}. Упрости pattern (например, без скобок).",
    );
  }
  const flags = toolAction.caseSensitive === true ? "" : "i";
  let re;
  try {
    re = new RegExp(pattern, flags);
  } catch (e) {
    throw new Error(
      "Некорректная регулярка: " +
        e.message +
        ". Попробуй более простой pattern (без спецсимволов, если не нужны).",
    );
  }
  const startPath = resolveInsideRoot(root, toolAction.path || ".");
  const matches = [];
  let scanned = 0;
  // Защита от циклов через симлинк-каталоги (a → b → a).
  const visitedDirs = new Set();
  const rootResolved = path.resolve(root);
  // realpath-проверка «путь внутри root»: симлинк не должен вести наружу.
  async function isInsideRootReal(p) {
    const real = await realpath(p).catch(() => null);
    if (!real) return false;
    return (
      real === rootResolved || real.startsWith(rootResolved + path.sep)
    );
  }

  let contextLines = Math.max(
    0,
    Math.min(3, parseInt(toolAction.context ?? 1, 10) || 0),
  );
  const MAX_WITH_CONTEXT = 20;

  async function scanFile(filePath) {
    try {
      const s = await stat(filePath);
      if (!s.isFile()) return;
      if (s.size > MAX_READ_BYTES) return;
      const ext = path.extname(filePath).toLowerCase();
      if (BINARY_EXTENSIONS.has(ext)) return;
      const content = await readFile(filePath, "utf-8");
      scanned++;
      const lines = content.split("\n");
      const rel = path.relative(root, filePath).replace(/\\/g, "/");
      for (let i = 0; i < lines.length; i++) {
        if (re.test(lines[i])) {
          if (matches.length >= GREP_MAX_MATCHES) return;
          matches.push({
            rel,
            lineNo: i + 1,
            text: lines[i].slice(0, 200),
            prev: i > 0 ? lines[i - 1].slice(0, 200) : null,
            next: i + 1 < lines.length ? lines[i + 1].slice(0, 200) : null,
          });
          if (matches.length >= GREP_MAX_MATCHES) return;
        }
      }
    } catch {}
  }

  async function scanDir(dir) {
    if (matches.length >= GREP_MAX_MATCHES || scanned >= GREP_MAX_FILES) return;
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
      } else if (e.isSymbolicLink()) {
        // Симлинки: lstat → stat. Файл — читаем; каталог — рекурсия
        // (циклы отсекаются visitedDirs, выход за root — realpath-проверкой).
        const st = await stat(full).catch(() => null);
        if (!st) continue;
        if (!(await isInsideRootReal(full))) continue;
        if (st.isDirectory()) {
          if (IGNORE_DIRS.has(e.name)) continue;
          let realDir = null;
          try {
            realDir = await realpath(full);
          } catch {
            continue;
          }
          if (visitedDirs.has(realDir)) continue;
          visitedDirs.add(realDir);
          await scanDir(full);
        } else if (st.isFile()) {
          const ext = path.extname(e.name).toLowerCase();
          if (!isAllowedFile(e.name, ext)) continue;
          await scanFile(full);
        }
      } else if (e.isFile()) {
        const ext = path.extname(e.name).toLowerCase();
        if (!isAllowedFile(e.name, ext)) continue;
        await scanFile(full);
      }
    }
  }

  const s = await stat(startPath).catch(() => null);
  if (!s)
    throw new Error(
      `Путь ${toolAction.path} не найден. Попробуй list_dir(".").`,
    );
  if (s.isFile()) await scanFile(startPath);
  else if (s.isDirectory()) await scanDir(startPath);

  const useContext = contextLines > 0 && matches.length <= MAX_WITH_CONTEXT;
  if (contextLines > 0 && matches.length > MAX_WITH_CONTEXT) {
    contextLines = 0;
  }

  const outLines = [];
  for (const m of matches) {
    if (useContext) {
      if (m.prev != null) outLines.push(`${m.rel}:${m.lineNo - 1}- ${m.prev}`);
    }
    outLines.push(`${m.rel}:${m.lineNo}: ${m.text}`);
    if (useContext) {
      if (m.next != null) outLines.push(`${m.rel}:${m.lineNo + 1}+ ${m.next}`);
    }
  }

  const caseNote = toolAction.caseSensitive === true ? " (case-sensitive)" : "";
  const text = !matches.length
    ? `По паттерну /${pattern}/${caseNote} ничего не найдено (проверено ${scanned} файлов).\n` +
      `💡 Попробуй:\n` +
      `  1. Упростить pattern: убери "function", "const", "async" — ищи только имя (например, "sendCustomMessage" вместо "function sendCustomMessage").\n` +
      `  2. Расширить path до "." (поиск по всему проекту).\n` +
      `  3. Другую формулировку (синоним, имя переменной, фрагмент текста).\n` +
      `  4. Если ищешь функцию — попробуй grep по имени без скобок.\n` +
      `  5. Если ищешь ФАЙЛ по имени — используй find_files, а не grep.`
    : `Найдено ${matches.length} совпадений (проверено ${scanned})${useContext ? " с контекстом ±1" : ""}${caseNote}:\n${outLines.join("\n")}`;

  return {
    text,
    meta: {
      action: "grep",
      path: toolAction.path || ".",
      pattern,
      matches: matches.length,
    },
  };
}

async function doVerifySyntax(root, toolAction) {
  const relPath = toolAction.path;
  if (!relPath) throw new Error("Не указан путь для verify_syntax");
  const fullPath = resolveInsideRoot(root, relPath);
  const result = await syntaxCheck(fullPath);
  const text = result.ok
    ? `✓ Файл ${relPath} — синтаксис OK`
    : `✗ Файл ${relPath}: ${result.error}`;
  return {
    text,
    meta: { action: "verify_syntax", path: relPath, ok: result.ok },
  };
}

async function doApplyPatch(root, toolAction, appRoot, signal) {
  const relPath = toolAction.path;
  if (!relPath) throw new Error("Не указан путь для apply_patch");
  const patches = Array.isArray(toolAction.patches) ? toolAction.patches : [];
  if (!patches.length) throw new Error("Пустой список патчей");
  const fullPath = resolveInsideRoot(root, relPath);
  let currentContent;
  try {
    const s = await stat(fullPath);
    if (!s.isFile()) throw new Error("Не файл");
    if (s.size > MAX_READ_BYTES)
      throw new Error(`Файл слишком большой: ${(s.size / 1024).toFixed(1)} KB`);
    currentContent = await readFile(fullPath, "utf-8");
  } catch (e) {
    if (e.code === "ENOENT")
      throw new Error(
        `Файл ${relPath} не найден. 💡 Используй write_file для создания нового файла.`,
      );
    throw new Error(`Не удалось прочитать ${relPath}: ${e.message}`);
  }

  for (let i = 0; i < patches.length; i++) {
    const p = patches[i];
    const search = String(p?.search ?? "");
    const replace = String(p?.replace ?? "");
    if (!search) throw new Error(`Патч #${i + 1}: пустой search`);

    const lineCount = search.split("\n").length;
    if (search.length < 15) {
      throw new Error(
        `Патч #${i + 1}: search слишком короткий (${search.length} симв.). 💡 Минимум 15 символов.`,
      );
    }
    if (lineCount < 2 && search.length < 30) {
      throw new Error(
        `Патч #${i + 1}: однострочный search слишком короткий (${search.length} симв., 1 строка). 💡 Расширь до 2–3 строк контекста ИЛИ сделай однострочник длиннее 30 символов.`,
      );
    }
    if (replace === undefined || replace === null) {
      throw new Error(
        `Патч #${i + 1}: не указан replace (для удаления используй пустую строку "")`,
      );
    }
  }

  let newContent = currentContent;
  const applied = [];
  const patchOffsets = [];
  for (let i = 0; i < patches.length; i++) {
    const p = patches[i];
    const search = String(p?.search ?? "");
    const replace = String(p?.replace ?? "");
    const result = tryApplyPatch(newContent, search, replace);
    if (!result.ok) {
      const preview = search.slice(0, 100).replace(/\n/g, "⏎");

      const closest = findClosestSnippet(newContent, search);
      let snippetBlock = "";

      if (closest) {
        snippetBlock =
          `\n\n💡 РЕАЛЬНЫЙ ТЕКСТ ФАЙЛА (строки ${closest.startLine}-${closest.endLine}):\n` +
          "```\n" +
          closest.text +
          "\n```\n\n" +
          `Твой search НЕ СОВПАЛ с этим текстом. Скопируй search ОТСЮДА (2–3 строки контекста, включая отступы и переносы).`;
      } else {
        const head = newContent.split("\n").slice(0, 30);
        snippetBlock =
          `\n\n💡 Начало файла (первые 30 строк):\n` +
          "```\n" +
          head.map((l, j) => `${String(j + 1).padStart(4)}: ${l}`).join("\n") +
          "\n```\n\n" +
          `Найди нужное место и сделай apply_patch с точным search. ` +
          `Если нужного места нет в первых 30 строках — прочитай дальше: {"action":"read_file","path":"${relPath}","offset":12000}.`;
      }

      if (closest) {
        const head = newContent.split("\n").slice(0, 15);
        snippetBlock +=
          `\n\n💡 Для ориентира — начало файла (первые 15 строк):\n` +
          "```\n" +
          head.map((l, j) => `${String(j + 1).padStart(4)}: ${l}`).join("\n") +
          "\n```";
      }

      throw new Error(
        `Патч #${i + 1}: ${result.error}\nНачало search: "${preview}${search.length > 100 ? "…" : ""}"${snippetBlock}`,
      );
    }
    newContent = result.content;
    applied.push(i + 1);
    // Логируем offset выбранной fuzzy-локализации в meta.
    if (result.fuzzy && typeof result.matchOffset === "number") {
      patchOffsets.push({ patch: i + 1, offset: result.matchOffset });
    }
  }

  if (signal?.aborted) {
    const err = new Error("Отменено пользователем");
    err.isCancelled = true;
    throw err;
  }

  await writeFile(fullPath, newContent, "utf-8");
  const syntax = await syntaxCheck(fullPath);
  if (!syntax.ok) {
    await writeFile(fullPath, currentContent, "utf-8");
    throw new Error(
      `Синтаксическая ошибка (${path.extname(relPath) || "file"}):\n${syntax.error}\n\nВсе изменения откачены.\n\n💡 Твоя правка сломала синтаксис. Проанализируй текст ошибки выше, исправь ошибку в replace и отправь apply_patch снова.`,
    );
  }
  _recordSnapshot(root, relPath, currentContent);
  await updateFileCache(root, relPath, newContent);

  const delta = newContent.length - currentContent.length;
  const isSelfEdit = path.resolve(root) === path.resolve(appRoot);
  const isCritical =
    isSelfEdit && SELF_CRITICAL_FILES.has(path.basename(relPath));
  const restartNote = isCritical
    ? " ⚠️ Требуется перезапуск AICH (кнопка 🔄)."
    : "";
  const text = `Файл ${relPath}: применено патчей ${applied.length} из ${patches.length}. Размер: ${currentContent.length} → ${newContent.length} (${delta >= 0 ? "+" : ""}${delta}).${restartNote}`;
  return {
    text,
    meta: {
      action: "apply_patch",
      path: relPath,
      oldLength: currentContent.length,
      newLength: newContent.length,
      delta,
      appliedCount: applied.length,
      ...(patchOffsets.length ? { fuzzyPatchOffsets: patchOffsets } : {}),
    },
  };
}

async function doEditLines(root, toolAction, appRoot, signal) {
  const relPath = toolAction.path;
  if (!relPath) throw new Error("Не указан путь для edit_lines");

  const startLine = parseInt(toolAction.startLine, 10);
  const endLine = parseInt(toolAction.endLine, 10);
  const newContent = String(toolAction.newContent ?? "");

  if (!Number.isFinite(startLine) || startLine < 1) {
    throw new Error("edit_lines: startLine должно быть числом ≥ 1.");
  }
  if (!Number.isFinite(endLine) || endLine < startLine) {
    throw new Error(
      `edit_lines: endLine (${endLine}) должно быть ≥ startLine (${startLine}).`,
    );
  }

  const fullPath = resolveInsideRoot(root, relPath);
  let currentContent;
  try {
    // Тот же лимит размера, что в doApplyPatch/doReadFile (MAX_READ_BYTES).
    const s = await stat(fullPath);
    if (!s.isFile()) throw new Error("Не файл");
    if (s.size > MAX_READ_BYTES)
      throw new Error(`Файл слишком большой: ${(s.size / 1024).toFixed(1)} KB`);
    currentContent = await readFile(fullPath, "utf-8");
  } catch (e) {
    if (e.code === "ENOENT") {
      throw new Error(
        `Файл ${relPath} не найден. Для создания нового файла — write_file.`,
      );
    }
    throw e instanceof Error && /слишком большой|Не файл/.test(e.message)
      ? e
      : new Error(`Не удалось прочитать ${relPath}: ${e.message}`);
  }

  // Нормализуем к LF для корректной построчной работы. В конце вернём
  // исходный стиль переводов строк (CRLF, если файл был в CRLF).
  const isCRLF = /\r\n/.test(currentContent);
  const normalizedCurrent = isCRLF
    ? currentContent.replace(/\r\n/g, "\n")
    : currentContent;
  const lines = normalizedCurrent.split("\n");

  if (startLine > lines.length) {
    throw new Error(
      `edit_lines: startLine (${startLine}) за пределами файла (${lines.length} строк).`,
    );
  }
  const actualEnd = Math.min(endLine, lines.length);

  const before = lines.slice(0, startLine - 1);
  const after = lines.slice(actualEnd);
  // newContent модели тоже может содержать CRLF — нормализуем к LF
  // перед разбиением, чтобы вставленные строки были консистентны.
  const normalizedNew =
    newContent === "" ? "" : newContent.replace(/\r\n/g, "\n");
  const insertLines = normalizedNew === "" ? [] : normalizedNew.split("\n");

  let finalContent = [...before, ...insertLines, ...after].join("\n");
  if (isCRLF) {
    finalContent = finalContent.replace(/\n/g, "\r\n");
  }

  if (signal?.aborted) {
    const err = new Error("Отменено пользователем");
    err.isCancelled = true;
    throw err;
  }

  await writeFile(fullPath, finalContent, "utf-8");
  const syntax = await syntaxCheck(fullPath);
  if (!syntax.ok) {
    await writeFile(fullPath, currentContent, "utf-8");
    throw new Error(
      `Синтаксическая ошибка (${path.extname(relPath) || "file"}):\n${syntax.error}\n\nИзменения откачены.\n\n💡 Проанализируй ошибку и повтори edit_lines (номера строк могли сдвинуться — перечитай файл).`,
    );
  }
  _recordSnapshot(root, relPath, currentContent);
  await updateFileCache(root, relPath, finalContent);

  const delta = finalContent.length - currentContent.length;
  const removedLines = actualEnd - startLine + 1;
  const addedLines = insertLines.length;
  const endNote =
    actualEnd < endLine
      ? ` (endLine ${endLine} обрезан до ${actualEnd} — конец файла)`
      : "";

  const isSelfEdit = path.resolve(root) === path.resolve(appRoot);
  const isCritical =
    isSelfEdit && SELF_CRITICAL_FILES.has(path.basename(relPath));
  const restartNote = isCritical
    ? " ⚠️ Требуется перезапуск AICH (кнопка 🔄)."
    : "";

  const text =
    `Файл ${relPath}: строки ${startLine}-${actualEnd}${endNote} → ${addedLines} ${addedLines === 1 ? "строка" : "строк"}. ` +
    `Размер: ${currentContent.length} → ${finalContent.length} (${delta >= 0 ? "+" : ""}${delta}). ` +
    `Удалено строк: ${removedLines}.${restartNote}`;

  return {
    text,
    meta: {
      action: "edit_lines",
      path: relPath,
      startLine,
      endLine: actualEnd,
      removedLines,
      addedLines,
      oldLength: currentContent.length,
      newLength: finalContent.length,
      delta,
    },
  };
}

async function doWriteFile(root, toolAction, appRoot, signal) {
  const relPath = toolAction.path;
  if (!relPath) throw new Error("Не указан путь для write_file");
  const ext = path.extname(relPath).toLowerCase();
  if (BINARY_EXTENSIONS.has(ext)) {
    throw new Error(
      `write_file — текстовый. Файл ${relPath} бинарный (${ext}), запись текстом сломает его. 💡 Попроси пользователя положить вручную.`,
    );
  }
  const fullPath = resolveInsideRoot(root, relPath);
  let oldContent = null;
  try {
    oldContent = await readFile(fullPath, "utf-8");
  } catch (e) {
    // Ловим ТОЛЬКО «файла нет» (ENOENT). Любая другая ошибка чтения
    // (EACCES и т.п.) пробрасывается — иначе существующий файл был бы
    // ошибочно помечен как «созданный агентом», и revert_file удалил бы его.
    if (e.code !== "ENOENT") {
      throw new Error(
        `Не удалось прочитать старый ${relPath}: ${e.message}`,
      );
    }
  }
  await mkdir(path.dirname(fullPath), { recursive: true });
  const content = String(toolAction.content ?? "");

  if (content.length > MAX_WRITE_FILE_CHARS) {
    throw new Error(
      `write_file: content слишком большой (${content.length} симв., максимум ${MAX_WRITE_FILE_CHARS}).\n` +
        `💡 Используй apply_patch или edit_lines для точечных правок, либо разбей файл на несколько write_file.`,
    );
  }

  if (signal?.aborted) {
    const err = new Error("Отменено пользователем");
    err.isCancelled = true;
    throw err;
  }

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
      `Синтаксическая ошибка (${ext || "file"}):\n${syntax.error}\n\nЗапись откачена.\n\n💡 Твой код невалиден. Проанализируй ошибку выше, исправь и отправь write_file снова с исправленным content.`,
    );
  }
  // Снапшот: oldContent=null означает "файл был создан агентом" —
  // revert_file такой снапшот трактует как "удалить файл".
  _recordSnapshot(root, relPath, oldContent);
  await updateFileCache(root, relPath, content);

  const isSelfEdit = path.resolve(root) === path.resolve(appRoot);
  const isCritical =
    isSelfEdit && SELF_CRITICAL_FILES.has(path.basename(relPath));
  const restartNote = isCritical
    ? " ⚠️ Требуется перезапуск AICH (кнопка 🔄)."
    : "";
  const text = `Файл ${relPath} ${oldContent !== null ? "перезаписан" : "создан"}. Символов: ${content.length}.${restartNote}`;
  return {
    text,
    meta: {
      action: "write_file",
      path: relPath,
      oldLength: oldContent !== null ? oldContent.length : null,
      newLength: content.length,
      delta: oldContent !== null ? content.length - oldContent.length : null,
      created: oldContent === null,
    },
  };
}

async function doRevertFile(root, toolAction, appRoot, signal) {
  const relPath = toolAction.path;
  if (!relPath) throw new Error("Не указан путь для revert_file");

  const key = _cacheKey(root, relPath);
  const arr = fileSnapshots.get(key);
  if (!arr || !arr.length) {
    throw new Error(
      `revert_file: нет снапшотов для ${relPath}.\n` +
        `💡 revert_file откатывает только то, что агент менял в этой сессии (apply_patch / write_file / edit_lines). ` +
        `Если файл не менялся — откатывать нечего.`,
    );
  }

  const fullPath = resolveInsideRoot(root, relPath);
  let currentContent = null;
  try {
    currentContent = await readFile(fullPath, "utf-8");
  } catch {}

  const snapshot = arr[arr.length - 1];

  if (signal?.aborted) {
    const err = new Error("Отменено пользователем");
    err.isCancelled = true;
    throw err;
  }

  // Особый случай: файл был СОЗДАН агентом (snapshot.content === null)
  // → revert удаляет файл, возвращая состояние "до создания".
  if (snapshot.content === null) {
    try {
      await rm(fullPath, { force: true });
    } catch (e) {
      throw new Error(
        `revert_file: не удалось удалить созданный файл ${relPath}: ${e.message}`,
      );
    }
    arr.pop();
    if (!arr.length) fileSnapshots.delete(key);
    await updateFileCache(root, relPath, "");

    const isSelfEdit = path.resolve(root) === path.resolve(appRoot);
    const isCritical =
      isSelfEdit && SELF_CRITICAL_FILES.has(path.basename(relPath));
    const restartNote = isCritical
      ? " ⚠️ Требуется перезапуск AICH (кнопка 🔄)."
      : "";

    const text =
      `Файл ${relPath} был создан агентом — удалён (откат к состоянию «до создания»). ` +
      `Осталось снапшотов для этого файла: ${arr.length}.${restartNote}`;

    return {
      text,
      meta: {
        action: "revert_file",
        path: relPath,
        deleted: true,
        oldLength: currentContent !== null ? currentContent.length : null,
        remainingSnapshots: arr.length,
      },
    };
  }

  await writeFile(fullPath, snapshot.content, "utf-8");
  const syntax = await syntaxCheck(fullPath);
  if (!syntax.ok) {
    if (currentContent !== null) {
      await writeFile(fullPath, currentContent, "utf-8");
    }
    throw new Error(
      `revert_file: снапшот невалиден (${syntax.error}). Откат отменён, ` +
        `текущее состояние файла ${relPath} сохранено.`,
    );
  }

  // Снапшот использован — удаляем. Следующий revert откатит на шаг назад.
  arr.pop();
  if (!arr.length) fileSnapshots.delete(key);
  await updateFileCache(root, relPath, snapshot.content);

  const delta =
    currentContent !== null
      ? snapshot.content.length - currentContent.length
      : null;
  const isSelfEdit = path.resolve(root) === path.resolve(appRoot);
  const isCritical =
    isSelfEdit && SELF_CRITICAL_FILES.has(path.basename(relPath));
  const restartNote = isCritical
    ? " ⚠️ Требуется перезапуск AICH (кнопка 🔄)."
    : "";

  const text =
    `Файл ${relPath} откачен к снапшоту от ${new Date(snapshot.timestamp).toLocaleTimeString("ru-RU")}. ` +
    `Размер: ${currentContent !== null ? currentContent.length : "?"} → ${snapshot.content.length}` +
    `${delta !== null ? ` (${delta >= 0 ? "+" : ""}${delta})` : ""}. ` +
    `Осталось снапшотов для этого файла: ${arr.length}.${restartNote}`;

  return {
    text,
    meta: {
      action: "revert_file",
      path: relPath,
      oldLength: currentContent !== null ? currentContent.length : null,
      restoredLength: snapshot.content.length,
      delta,
      remainingSnapshots: arr.length,
    },
  };
}

// ─── «Откатить весь ход агента» ───

// Вызывается в начале каждого хода агента (agent-run.js). Создаёт метку
// boundaries хода: seq последних снапшотов каждого файла. agent-revert-turn
// откатывает файлы к первому снапшоту, созданному после метки.
export function agentMarkTurnStart(root) {
  const keyToSeq = new Map();
  for (const [key, arr] of fileSnapshots) {
    if (arr.length) {
      keyToSeq.set(key, arr[arr.length - 1].seq || 0);
    }
  }
  const markId =
    Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 8);
  turnMarks.push({ markId, keyToSeq });
  while (turnMarks.length > MAX_TURN_MARKS) turnMarks.shift();
  return {
    text: `Границы хода отмечены (${keyToSeq.size} файлов со снапшотами).`,
    meta: { action: "agent-mark-turn", markId, marked: keyToSeq.size },
  };
}

// Откат одного файла к состоянию на момент начала хода (метка turnMark).
async function _revertFileToTurnStart(root, relPath, keyToSeq, signal) {
  const key = _cacheKey(root, relPath);
  const arr = fileSnapshots.get(key);
  if (!arr || !arr.length) {
    return { path: relPath, ok: true, skipped: true, note: "нет снапшотов" };
  }

  const baselineSeq = keyToSeq.get(key) || 0;
  // Первый снапшот, созданный после метки = содержимое файла на момент
  // начала хода (снапшоты пишутся ПЕРЕД каждой мутацией).
  const idx = arr.findIndex((s) => (s.seq || 0) > baselineSeq);
  if (idx === -1) {
    return { path: relPath, ok: true, skipped: true, note: "в этом ходу не менялся" };
  }

  if (signal?.aborted) {
    const err = new Error("Отменено пользователем");
    err.isCancelled = true;
    throw err;
  }

  const fullPath = resolveInsideRoot(root, relPath);
  let currentContent = null;
  try {
    currentContent = await readFile(fullPath, "utf-8");
  } catch {}

  const target = arr[idx];

  // Файл не существовал в начале хода (создан агентом) → удаляем.
  if (target.content === null) {
    await rm(fullPath, { force: true });
    arr.length = idx;
    if (!arr.length) fileSnapshots.delete(key);
    await updateFileCache(root, relPath, "");
    return { path: relPath, ok: true, deleted: true };
  }

  await writeFile(fullPath, target.content, "utf-8");
  const syntax = await syntaxCheck(fullPath);
  if (!syntax.ok) {
    if (currentContent !== null) {
      await writeFile(fullPath, currentContent, "utf-8");
    }
    return {
      path: relPath,
      ok: false,
      error: `проверка синтаксиса не пройдена (${syntax.error}), откат отменён`,
    };
  }

  // Снапшоты хода отброшены; снапшоты прошлых ходов сохранены.
  const partial =
    idx === 0 && baselineSeq > 0 && arr.length >= MAX_SNAPSHOTS_PER_FILE;
  arr.length = idx;
  if (!arr.length) fileSnapshots.delete(key);
  await updateFileCache(root, relPath, target.content);
  return { path: relPath, ok: true, deleted: false, partial };
}

// Откат всех файлов, изменённых в ходе агента, к состоянию до хода.
// markId — метка начала хода (из agent-mark-turn); без неё берётся
// последняя метка.
export async function agentRevertTurn(root, files, markId = null, signal = null) {
  if (!Array.isArray(files) || !files.length) {
    throw new Error("agent-revert-turn: не указаны файлы для отката");
  }
  const mark = markId
    ? turnMarks.find((m) => m.markId === markId)
    : turnMarks[turnMarks.length - 1];
  const keyToSeq = mark ? mark.keyToSeq : new Map();

  const results = [];
  for (const relPath of files) {
    try {
      results.push(
        await _revertFileToTurnStart(root, relPath, keyToSeq, signal),
      );
    } catch (e) {
      results.push({ path: relPath, ok: false, error: e?.message || String(e) });
    }
  }

  const restored = results.filter((r) => r.ok && !r.skipped);
  const skipped = results.filter((r) => r.skipped);
  const failed = results.filter((r) => !r.ok);

  const lines = [];
  if (restored.length) {
    let suffix = `Откатано к состоянию до хода: ${restored.length} файл(ов)`;
    const deletedCount = restored.filter((r) => r.deleted).length;
    const partialCount = restored.filter((r) => r.partial).length;
    if (deletedCount)
      suffix += ` (в т.ч. удалено созданных агентом: ${deletedCount})`;
    if (partialCount)
      suffix += `; частично (снапшоты вытеснены): ${partialCount}`;
    suffix += ".";
    lines.push(suffix);
  }
  if (skipped.length) {
    lines.push(`Без изменений в этом ходу: ${skipped.length} файл(ов).`);
  }
  if (failed.length) {
    lines.push(
      `Ошибки отката: ${failed.length} — ` +
        failed.map((f) => `${f.path}: ${f.error}`).join("; "),
    );
  }

  return {
    text: lines.join(" ") || "Нечего откатывать.",
    meta: {
      action: "agent-revert-turn",
      restored: restored.length,
      skipped: skipped.length,
      failed: failed.length,
      results,
    },
  };
}

function doRunShell(root, toolAction, signal) {
  return new Promise((resolve, reject) => {
    const command = String(toolAction.command ?? "").trim();
    if (!command) {
      reject(new Error("Не указана command для run_shell"));
      return;
    }
    if (command.length > 2000) {
      reject(new Error("Команда слишком длинная (> 2000 симв.)"));
      return;
    }
    if (RUN_SHELL_BLOCKED_RE.test(command)) {
      reject(
        new Error(
          "Команда заблокирована как потенциально разрушительная. " +
            "Используй безопасные операции; destructive-действия проси у пользователя вручную.",
        ),
      );
      return;
    }
    if (signal?.aborted) {
      const err = new Error("Отменено пользователем");
      err.isCancelled = true;
      reject(err);
      return;
    }

    const isWin = process.platform === "win32";
    const shell = isWin ? process.env.ComSpec || "cmd.exe" : "/bin/bash";
    // chcp 65001 — чтобы утилиты, уважающие кодовую страницу консоли
    // (node, git, python), писали в UTF-8. Встроенные ошибки cmd.exe и
    // ipconfig всё равно идут в CP866 при редиректе → их декодирует
    // decodeShellChunk().
    const fullCommand = isWin ? `chcp 65001 >nul 2>&1 & ${command}` : command;
    const args = isWin ? ["/c", fullCommand] : ["-c", command];

    let proc;
    try {
      proc = spawn(shell, args, {
        cwd: root,
        windowsHide: true,
        env: { ...process.env, CI: "1", NO_COLOR: "1" },
      });
    } catch (e) {
      reject(new Error("Не удалось запустить команду: " + e.message));
      return;
    }

    let stdout = "";
    let stderr = "";
    let truncated = false;
    let settled = false;

    const finish = (fn) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      fn();
    };

    // Стриминговые декодеры: многбайтные UTF-8 символы не рвутся на
    // границах чанков (отдельное состояние на stdout и stderr).
    const decodeOut = createShellDecoder();
    const decodeErr = createShellDecoder();

    // Общий суммарный бюджет вывода: stdout и stderr делят его,
    // иначе stderr мог раздуть результат вдвое от лимита.
    const appendOut = (chunk) => {
      if (stdout.length + stderr.length >= RUN_SHELL_OUTPUT_MAX) {
        truncated = true;
        return;
      }
      const s = decodeOut(chunk);
      const remaining = Math.max(
        0,
        RUN_SHELL_OUTPUT_MAX - stdout.length - stderr.length,
      );
      if (s.length > remaining) {
        stdout += s.slice(0, remaining);
        truncated = true;
      } else {
        stdout += s;
      }
    };
    const appendErr = (chunk) => {
      if (stdout.length + stderr.length >= RUN_SHELL_OUTPUT_MAX) {
        truncated = true;
        return;
      }
      const s = decodeErr(chunk);
      const remaining = Math.max(
        0,
        RUN_SHELL_OUTPUT_MAX - stdout.length - stderr.length,
      );
      if (s.length > remaining) {
        stderr += s.slice(0, remaining);
        truncated = true;
      } else {
        stderr += s;
      }
    };

    proc.stdout?.on("data", appendOut);
    proc.stderr?.on("data", appendErr);

    // Убийство дерева процессов: proc.kill убивает только cmd.exe,
    // а дочерние процессы (дети shell'а) остаются живы. На win32 —
    // taskkill /T /F (паттерн из ipc.js stopJobsWithProc), с fallback.
    const killProcTree = () => {
      try {
        if (process.platform === "win32" && proc.pid) {
          const tk = spawn("taskkill", ["/pid", String(proc.pid), "/T", "/F"], {
            windowsHide: true,
          });
          // Асинхронный "error" (ENOENT и т.п.) без слушателя уронил бы процесс.
          tk.on("error", () => {
            try {
              proc.kill("SIGKILL");
            } catch {}
          });
        } else {
          proc.kill("SIGKILL");
        }
      } catch {
        try {
          proc.kill("SIGKILL");
        } catch {}
      }
    };

    const timer = setTimeout(() => {
      killProcTree();
      finish(() =>
        reject(
          new Error(
            `Таймаут ${RUN_SHELL_TIMEOUT_MS / 1000}с. Команда убита.\n` +
              `Вывод на момент таймаута:\n${stdout.slice(-2000)}`,
          ),
        ),
      );
    }, RUN_SHELL_TIMEOUT_MS);

    const onAbort = () => {
      killProcTree();
      const err = new Error("Отменено пользователем");
      err.isCancelled = true;
      finish(() => reject(err));
    };
    signal?.addEventListener("abort", onAbort, { once: true });

    proc.on("error", (e) => {
      finish(() => reject(new Error("Ошибка запуска: " + e.message)));
    });

    proc.on("close", (code) => {
      // Добиваем хвосты декодеров: если процесс завершился на середине
      // многбайтной UTF-8-последовательности, до 3 байта могли остаться.
      const tailOut = decodeOut(Buffer.alloc(0));
      if (tailOut) {
        const rem = Math.max(
          0,
          RUN_SHELL_OUTPUT_MAX - stdout.length - stderr.length,
        );
        if (tailOut.length > rem) {
          stdout += tailOut.slice(0, rem);
          truncated = true;
        } else {
          stdout += tailOut;
        }
      }
      const tailErr = decodeErr(Buffer.alloc(0));
      if (tailErr) {
        const rem = Math.max(
          0,
          RUN_SHELL_OUTPUT_MAX - stdout.length - stderr.length,
        );
        if (tailErr.length > rem) {
          stderr += tailErr.slice(0, rem);
          truncated = true;
        } else {
          stderr += tailErr;
        }
      }
      finish(() => {
        const head = `Команда: ${command}\nКод выхода: ${code ?? "?"}`;
        let body = "";
        if (stdout) body += `\nSTDOUT:\n${stdout}`;
        if (stderr) body += `\nSTDERR:\n${stderr}`;
        if (!stdout && !stderr) body += "\n(без вывода)";
        if (truncated)
          body += `\n\n⚠️ Вывод обрезан (${RUN_SHELL_OUTPUT_MAX} симв.).`;
        const text = head + body;
        resolve({
          text,
          meta: {
            action: "run_shell",
            command,
            exitCode: code ?? null,
            truncated,
          },
        });
      });
    });
  });
}

async function doSelftest(root, appRoot, toolAction) {
  if (appRoot && path.resolve(root) !== path.resolve(appRoot)) {
    return {
      text:
        `Самопроверка AICH проверяет только сам редактор (${appRoot}).\n` +
        `Открытый проект: ${root}.\n\n` +
        `Для проверки проекта используй run_shell с его собственными тестами:\n` +
        `  • npm test / npm run build / npm run lint — если есть в package.json\n` +
        `  • node --check <файл> — синтаксис отдельного JS\n` +
        `  • git diff --stat — что изменено`,
      meta: { action: "selftest", skipped: true },
    };
  }
  const { runSelftest, formatSelftest } = await import("./selftest.js");
  const only = toolAction.only ? String(toolAction.only) : null;
  const report = await runSelftest({ only });
  const summary = report.ok
    ? `Самопроверка пройдена: ${report.passed} проверок, 0 провалов.`
    : `Самопроверка НЕ пройдена: ${report.failed} провалов из ${report.passed + report.failed}.`;
  return {
    text: summary + "\n\n" + formatSelftest(report),
    meta: {
      action: "selftest",
      ok: report.ok,
      passed: report.passed,
      failed: report.failed,
      failures: report.failures,
    },
  };
}

export async function agentExecute(
  root,
  toolAction,
  appRoot,
  signal = null,
  history = null,
  readFragments = null,
) {
  // Диспетчеризация через реестр инструментов (tool-registry.js):
  // switch заменён на registry.get(action).run(...). Встроенные
  // инструменты зарегистрированы ниже в этом файле; умные (Token Saver)
  // — в agent-tools-smart.js. Новые инструменты не требуют правки этого файла.
  const result = await dispatchAgentAction(root, toolAction, {
    appRoot,
    signal,
    history,
    readFragments,
  });
  // Token Saver: учитываем использование ВСЕХ инструментов (вызовы и
  // выданные символы). Умные пишут статистику внутри себя — пропускаем.
  try {
    const name = toolAction && toolAction.action;
    if (name && !SMART_TOOLS.has(name)) {
      let served = 0;
      if (typeof result === "string") served = result.length;
      else if (result && typeof result.text === "string")
        served = result.text.length;
      else served = JSON.stringify(result ?? "").length;
      void recordToolUsage(appRoot, name, served, describeToolAction(toolAction));
    }
  } catch {
    // Статистика не должна ронять выполнение инструмента.
  }
  return result;
}

// ═══ Регистрация встроенных инструментов ═══
// Схемы + исполнители в одном месте (раньше схемы жили в agent.js,
// диспетчер — switch здесь; теперь единая точка registerTool).
// plan/done — псевдо-инструменты: схема есть (для нативного
// tool-calling), run нет — их обрабатывает фронтенд до agentExecute.

const _P = _strProp;

registerTool({
  name: "read_file",
  schema: _toolSchema(
    "read_file",
    "Прочитать файл проекта. ≤12000 символов — целиком; больше — по частям (offset/limit). Для повторных чтений и больших файлов предпочитай smart_read.",
    {
      path: _P("Путь файла относительно корня проекта"),
      offset: { type: "number", description: "Смещение в символах (кратно 12000)" },
      limit: { type: "number", description: "Максимум символов за чтение" },
    },
    ["path"],
  ),
  run: (root, action, ctx) => doReadFile(root, action, ctx.readFragments),
});

registerTool({
  name: "recall_file",
  schema: _toolSchema(
    "recall_file",
    "Вернуть уже прочитанный в этой сессии файл из кэша (дешевле read_file).",
    {
      path: _P("Путь файла"),
      offset: { type: "number", description: "Смещение в символах" },
      limit: { type: "number", description: "Максимум символов" },
    },
    ["path"],
  ),
  run: (root, action) => doRecallFile(root, action),
});

registerTool({
  name: "list_dir",
  schema: _toolSchema(
    "list_dir",
    "Содержимое папки проекта (один уровень).",
    { path: _P("Путь папки относительно корня проекта") },
    ["path"],
  ),
  run: (root, action) => doListDir(root, action),
});

registerTool({
  name: "find_files",
  schema: _toolSchema(
    "find_files",
    "Поиск файлов ПО ИМЕНИ (glob-подстрока, например *test*). Не по содержимому.",
    {
      pattern: _P("Glob-шаблон имени; по умолчанию * (все файлы)"),
      path: _P("Папка поиска (по умолчанию корень)"),
      maxResults: { type: "number", description: "Лимит результатов (≤200)" },
    },
  ),
  run: (root, action) => doFindFiles(root, action),
});

registerTool({
  name: "grep",
  schema: _toolSchema(
    "grep",
    "Поиск по СОДЕРЖИМОМУ файлов регулярным выражением (по умолчанию без учёта регистра). Для рутинного поиска предпочитай smart_search (компактный вывод + кэш).",
    {
      pattern: _P("Регулярное выражение"),
      path: _P("Папка/файл поиска"),
      context: { type: "number", description: "Контекст: 1 → ±1 строка" },
      caseSensitive: { type: "boolean", description: "Учитывать регистр" },
    },
    ["pattern", "path"],
  ),
  run: (root, action) => doGrep(root, action),
});

registerTool({
  name: "apply_patch",
  schema: _toolSchema(
    "apply_patch",
    "Точечная правка файла: массив пар search/replace. search КОПИРУЙ из read_file (≥2 строк или ≥30 символов).",
    {
      path: _P("Путь файла"),
      patches: {
        type: "array",
        description: 'Патчи [{"search":"...","replace":"..."}]',
        items: {
          type: "object",
          properties: {
            search: _P("Фрагмент для замены (копия из файла)"),
            replace: _P("Новый фрагмент (пустая строка = удаление)"),
          },
          required: ["search", "replace"],
        },
      },
    },
    ["path", "patches"],
  ),
  run: (root, action, ctx) =>
    doApplyPatch(root, action, ctx.appRoot, ctx.signal),
});

registerTool({
  name: "edit_lines",
  schema: _toolSchema(
    "edit_lines",
    "Замена строк файла по номерам (1-based, включительно). newContent=\"\" — удалить строки.",
    {
      path: _P("Путь файла"),
      startLine: { type: "number", description: "Первая строка (≥1)" },
      endLine: { type: "number", description: "Последняя строка (≥ startLine)" },
      newContent: _P("Новое содержимое диапазона"),
    },
    ["path", "startLine", "endLine", "newContent"],
  ),
  run: (root, action, ctx) => doEditLines(root, action, ctx.appRoot, ctx.signal),
});

registerTool({
  name: "write_file",
  schema: _toolSchema(
    "write_file",
    "Создать файл или перезаписать его целиком (лимит 50000 символов).",
    {
      path: _P("Путь файла"),
      content: _P("Полное содержимое файла"),
    },
    ["path", "content"],
  ),
  run: (root, action, ctx) => doWriteFile(root, action, ctx.appRoot, ctx.signal),
});

registerTool({
  name: "revert_file",
  schema: _toolSchema(
    "revert_file",
    "Откатить файл к снапшоту (состояние до последней правки агента в сессии).",
    { path: _P("Путь файла") },
    ["path"],
  ),
  run: (root, action) => doRevertFile(root, action),
});

registerTool({
  name: "verify_syntax",
  schema: _toolSchema(
    "verify_syntax",
    "Проверить синтаксис файла (JS/JSON/HTML/CSS) после правки.",
    { path: _P("Путь файла") },
    ["path"],
  ),
  run: (root, action) => doVerifySyntax(root, action),
});

registerTool({
  name: "run_shell",
  schema: _toolSchema(
    "run_shell",
    "Выполнить shell-команду (Windows cmd, таймаут 120с). Destructive-команды блокируются.",
    { command: _P("Команда для выполнения") },
    ["command"],
  ),
  run: (root, action, ctx) => doRunShell(root, action, ctx.signal),
});

registerTool({
  name: "selftest",
  schema: _toolSchema(
    "selftest",
    "Запустить самопроверку AICH (только при само-правках AICH).",
    { only: _P("Только указанная проверка") },
  ),
  run: (root, action, ctx) => doSelftest(root, ctx.appRoot, action),
});

registerTool({
  name: "plan",
  schema: _toolSchema(
    "plan",
    "Вернуть план задачи (режим PLAN): список шагов. НЕ выполняй действия — пользователь подтвердит план.",
    {
      steps: {
        type: "array",
        description: "Список шагов плана",
        items: { type: "string" },
      },
    },
    ["steps"],
  ),
  // run отсутствует: plan обрабатывает фронтенд (карточка подтверждения).
});

registerTool({
  name: "done",
  schema: _toolSchema(
    "done",
    "Завершить задачу с готовым ответом/отчётом.",
    { message: _P("Готовый ответ или отчёт о проделанной работе") },
    ["message"],
  ),
  // run отсутствует: done обрабатывает фронтенд.
});
