// sources/server/agent.js
// Агент: парсинг JSON-ответа, один шаг, выполнение tool-действий.
//
// ПАМЯТЬ: модульный кэш содержимого файлов (Map root::path → {content, mtimeMs, size}).
//   • read_file сначала смотрит в кэш, диск читается только при расхождении mtime/size.
//   • recall_file отдаёт содержимое ТОЛЬКО из кэша (без чтения диска).
//   • apply_patch / write_file инвалидируют кэш для изменённого файла.
//
// ПОВТОРНЫЕ ЧТЕНИЯ: read_file больше НЕ бросает "уже прочитан в этом сеансе".
//   Вместо этого отдаёт содержимое из кэша с предупреждением в шапке и
//   ставит meta.isRepeat = true. Это устраняет циклы:
//     read_file → "already read" → recall_file → read_file → ...
//   Бюджет totalReads всё равно растёт — модель не может читать бесконечно.

import path from "path";
import { spawn } from "node:child_process";
import {
  readFile,
  readdir,
  stat,
  mkdir,
  writeFile,
  rm,
} from "node:fs/promises";
import {
  AGENT_HISTORY_KEEP,
  AGENT_SYSTEM_PROMPT,
  AGENT_TOOL_RESULT_MAX,
  MAX_READ_BYTES,
  GREP_MAX_FILES,
  GREP_MAX_MATCHES,
  CODE_EXTENSIONS,
  BINARY_EXTENSIONS,
  IGNORE_DIRS,
  SELF_CRITICAL_FILES,
  RUN_SHELL_TIMEOUT_MS,
  RUN_SHELL_OUTPUT_MAX,
  RUN_SHELL_BLOCKED_RE,
} from "./config.js";
import { callAIChat } from "./ai.js";
import { listFiles, resolveInsideRoot, syntaxCheck } from "./fs.js";

// ─── Кэш содержимого файлов ───
const fileContentCache = new Map();

function _cacheKey(root, relPath) {
  return path.resolve(root) + "::" + String(relPath || "");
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
    return { content: cached.content, fromCache: true, size: s.size };
  }
  const content = await readFile(fullPath, "utf-8");
  fileContentCache.set(key, {
    content,
    mtimeMs: s.mtimeMs,
    size: s.size,
  });
  return { content, fromCache: false, size: s.size };
}

async function updateFileCache(root, relPath, content) {
  const key = _cacheKey(root, relPath);
  try {
    const fullPath = resolveInsideRoot(root, relPath);
    const s = await stat(fullPath);
    if (s.isFile()) {
      fileContentCache.set(key, {
        content: String(content ?? ""),
        mtimeMs: s.mtimeMs,
        size: s.size,
      });
    } else {
      fileContentCache.delete(key);
    }
  } catch {
    fileContentCache.delete(key);
  }
}

// ─── Парсинг JSON-ответа модели ───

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
      if (ch === '"') inString = false;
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
      if (depth > 0) depth--;
      if (depth === 0 && start >= 0) {
        results.push(text.slice(start, i + 1));
        start = -1;
      }
    }
  }
  return results;
}

export function extractAction(text) {
  if (!text) return { action: "done", message: "Пустой ответ модели." };

  const tryParse = (s) => {
    try {
      let fixed = s.trim();
      if (!fixed) return null;
      return JSON.parse(fixed);
    } catch {
      try {
        let fixed = s.trim();
        const start = fixed.indexOf("{");
        const end = fixed.lastIndexOf("}");
        if (start >= 0 && end > start) {
          fixed = fixed.slice(start, end + 1);
          fixed = fixed.replace(/,\s*([}\]])/g, "$1");
          return JSON.parse(fixed);
        }
      } catch {}
      return null;
    }
  };

  let obj = tryParse(text);
  if (obj && typeof obj === "string") {
    const inner = tryParse(obj);
    if (inner && inner.action) return inner;
  }
  if (obj && obj.action) return obj;

  const m = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (m) {
    obj = tryParse(m[1]);
    if (obj && typeof obj === "string") {
      const inner = tryParse(obj);
      if (inner && inner.action) return inner;
    }
    if (obj && obj.action) return obj;
  }

  const objects = extractBalancedJsonObjects(text);
  for (const candidate of objects) {
    obj = tryParse(candidate);
    if (obj && obj.action) return obj;
  }

  const doneMatch = text.match(
    /\{\s*"action"\s*:\s*"done"\s*,\s*"message"\s*:\s*"([\s\S]*)"\s*\}/,
  );
  if (doneMatch) {
    let msg = doneMatch[1];
    msg = msg.replace(/\\n/g, "\n").replace(/\\"/g, '"').replace(/\\\\/g, "\\");
    return { action: "done", message: msg };
  }

  console.warn("extractAction fallback, текст:", text.slice(0, 200));
  throw new Error(
    "Модель вернула текст вместо JSON-действия. Ответ модели: " +
      text.trim().slice(0, 300),
  );
}

// Валидация формы действия. Возвращает action (нормализованный) или
// бросает Error с подсказкой, какое поле не так. Это закрывает дыру,
// когда модель вернула валидный JSON, но с неправильными полями.
export function validateActionShape(action) {
  if (!action || typeof action !== "object") {
    throw new Error("Действие не является объектом.");
  }
  if (typeof action.action !== "string" || !action.action.trim()) {
    throw new Error("Поле action обязательно и должно быть непустой строкой.");
  }
  const pathRequired = [
    "read_file",
    "recall_file",
    "list_dir",
    "grep",
    "apply_patch",
    "write_file",
    "verify_syntax",
  ];
  if (pathRequired.includes(action.action)) {
    if (typeof action.path !== "string" || !action.path.trim()) {
      throw new Error(
        `Для действия "${action.action}" поле path обязательно и должно быть непустой строкой.`,
      );
    }
  }
  if (action.action === "apply_patch") {
    if (!Array.isArray(action.patches) || !action.patches.length) {
      throw new Error(
        'apply_patch: поле patches обязательно и должно быть непустым массивом [{"search":"...","replace":"..."}].',
      );
    }
    for (let i = 0; i < action.patches.length; i++) {
      const p = action.patches[i] || {};
      if (typeof p.search !== "string" || !p.search.trim()) {
        throw new Error(
          `apply_patch: у патча #${i + 1} поле search обязательно и должно быть непустой строкой.`,
        );
      }
      if (typeof p.replace !== "string") {
        throw new Error(
          `apply_patch: у патча #${i + 1} поле replace обязательно (для удаления — пустая строка "").`,
        );
      }
    }
  }
  if (action.action === "write_file") {
    if (typeof action.content !== "string") {
      throw new Error(
        'write_file: поле content обязательно и должно быть строкой (для пустого файла — "").',
      );
    }
  }
  if (action.action === "run_shell") {
    if (typeof action.command !== "string" || !action.command.trim()) {
      throw new Error(
        "run_shell: поле command обязательно и должно быть непустой строкой.",
      );
    }
    if (action.command.length > 2000) {
      throw new Error(
        `run_shell: command слишком длинная (${action.command.length} симв., максимум 2000).`,
      );
    }
  }
  if (action.action === "done") {
    if (typeof action.message !== "string") {
      throw new Error("done: поле message обязательно и должно быть строкой.");
    }
  }
  if (action.offset != null && !Number.isFinite(Number(action.offset))) {
    throw new Error("Поле offset должно быть числом.");
  }
  if (action.limit != null && !Number.isFinite(Number(action.limit))) {
    throw new Error("Поле limit должно быть числом.");
  }
  // Нормализация числовых полей
  if (action.offset != null) action.offset = Number(action.offset);
  if (action.limit != null) action.limit = Number(action.limit);
  // Обрезка пробелов в путях
  if (typeof action.path === "string") action.path = action.path.trim();
  return action;
}

export async function agentStep(
  root,
  history,
  preferredProvider = null,
  signal = null,
  options = {},
) {
  const task = options.task || "";

  let trimmed;
  if (history.length <= AGENT_HISTORY_KEEP) {
    trimmed = history;
  } else {
    trimmed = [history[0], ...history.slice(-(AGENT_HISTORY_KEEP - 1))];
  }

  const messages = [
    { role: "system", content: AGENT_SYSTEM_PROMPT },
    ...trimmed,
  ];

  if (task) {
    messages.push({
      role: "user",
      content: `🚨 КРИТИЧЕСКОЕ НАПОМИНАНИЕ: Твоя задача — "${task}". Смотри в блок "КОНТЕКСТ ИЗ ПРЕДЫДУЩЕЙ РАБОТЫ" в самом первом сообщении. Если файл там есть — НЕ ПЕРЕЧИТЫВАЙ его через read_file, используй recall_file. ВЫПОЛНЯЙ задачу: используй apply_patch или write_file.`,
    });
  }

  const r = await callAIChat(messages, signal, preferredProvider, options);

  if (!r || !r.content || !r.content.trim()) {
    throw new Error("Модель вернула пустой ответ.");
  }

  let action;
  try {
    action = extractAction(r.content);
    validateActionShape(action);
  } catch (e) {
    throw new Error(
      `Некорректный ответ модели: ${e.message}\n\nВерни РОВНО ОДИН JSON-объект по схеме действия.`,
    );
  }

  return {
    action,
    raw: r.content,
    reasoning: r.reasoning || "",
    provider: r.provider || "",
    providerName: r.providerName || "",
    model: r.model || "",
  };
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
      return { ok: true, content: useCRLF ? out.replace(/\n/g, "\r\n") : out };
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

function doRecallFile(root, toolAction) {
  const relPath = toolAction.path;
  if (!relPath) throw new Error("Не указан путь для recall_file");
  const key = _cacheKey(root, relPath);
  const cached = fileContentCache.get(key);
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

  // Небольшой файл или явный запрос целиком — отдаём как есть.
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

  // Большой файл: отдаём запрошенный фрагмент, а не весь текст целиком —
  // иначе 36K символов раздувают контекст на каждом шаге.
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
      if (!CODE_EXTENSIONS.has(ext)) continue;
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

async function doGrep(root, toolAction) {
  const pattern = toolAction.pattern;
  if (!pattern) throw new Error("Не указан pattern для grep");
  let re;
  try {
    re = new RegExp(pattern, "i");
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
      } else if (e.isFile()) {
        const ext = path.extname(e.name).toLowerCase();
        if (!CODE_EXTENSIONS.has(ext)) continue;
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

  // УЛУЧШЕНО: при 0 совпадений даём конкретные альтернативы.
  const text = !matches.length
    ? `По паттерну /${pattern}/ ничего не найдено (проверено ${scanned} файлов).\n` +
      `💡 Попробуй:\n` +
      `  1. Упростить pattern: убери "function", "const", "async" — ищи только имя (например, "sendCustomMessage" вместо "function sendCustomMessage").\n` +
      `  2. Расширить path до "." (поиск по всему проекту).\n` +
      `  3. Другую формулировку (синоним, имя переменной, фрагмент текста).\n` +
      `  4. Если ищешь функцию — попробуй grep по имени без скобок.`
    : `Найдено ${matches.length} совпадений (проверено ${scanned})${useContext ? " с контекстом ±1" : ""}:\n${outLines.join("\n")}`;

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

      // Дополнительный фрагмент — начало файла для ориентира, если closest нашёлся.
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
  } catch {}
  await mkdir(path.dirname(fullPath), { recursive: true });
  const content = String(toolAction.content ?? "");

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
            "Используй безопасные операции;destructive-действия проси у пользователя вручную.",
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
    const args = isWin ? ["/c", command] : ["-c", command];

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

    const appendOut = (chunk) => {
      if (stdout.length + stderr.length >= RUN_SHELL_OUTPUT_MAX) {
        truncated = true;
        return;
      }
      const s = String(chunk);
      if (stdout.length + s.length > RUN_SHELL_OUTPUT_MAX) {
        stdout += s.slice(0, RUN_SHELL_OUTPUT_MAX - stdout.length);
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
      const s = String(chunk);
      if (stderr.length + s.length > RUN_SHELL_OUTPUT_MAX) {
        stderr += s.slice(0, RUN_SHELL_OUTPUT_MAX - stderr.length);
        truncated = true;
      } else {
        stderr += s;
      }
    };

    proc.stdout?.on("data", appendOut);
    proc.stderr?.on("data", appendErr);

    const timer = setTimeout(() => {
      try {
        proc.kill("SIGKILL");
      } catch {}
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
      try {
        proc.kill("SIGKILL");
      } catch {}
      const err = new Error("Отменено пользователем");
      err.isCancelled = true;
      finish(() => reject(err));
    };
    signal?.addEventListener("abort", onAbort, { once: true });

    proc.on("error", (e) => {
      finish(() => reject(new Error("Ошибка запуска: " + e.message)));
    });

    proc.on("close", (code) => {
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
  const { action } = toolAction;
  switch (action) {
    case "read_file":
      return await doReadFile(root, toolAction, readFragments);
    case "recall_file":
      return doRecallFile(root, toolAction);
    case "list_dir":
      return await doListDir(root, toolAction);
    case "grep":
      return await doGrep(root, toolAction);
    case "verify_syntax":
      return await doVerifySyntax(root, toolAction);
    case "apply_patch":
      return await doApplyPatch(root, toolAction, appRoot, signal);
    case "write_file":
      return await doWriteFile(root, toolAction, appRoot, signal);
    case "run_shell":
      return await doRunShell(root, toolAction, signal);
    case "selftest":
      return await doSelftest(root, appRoot, toolAction);
    default:
      throw new Error(
        "Неизвестное действие: " +
          action +
          ". Используй одну из форм: read_file, recall_file, list_dir, grep, run_shell, apply_patch, write_file, verify_syntax, selftest, done.",
      );
  }
}
