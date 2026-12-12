// sources/server/agent.js
// Агент: парсинг JSON-ответа, один шаг, выполнение tool-действий.

import path from "path";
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
} from "./config.js";
import { callAIChat } from "./ai.js";
import {
  listFiles,
  readFileInRoot,
  resolveInsideRoot,
  syntaxCheck,
} from "./fs.js";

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
      depth--;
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

export async function agentStep(
  root,
  history,
  preferredProvider = null,
  signal = null,
  options = {},
) {
  const task = options.task || "";

  // ★ Защищаем history[0] (там задача + контекст) от вытеснения
  let trimmed;
  if (history.length <= AGENT_HISTORY_KEEP) {
    trimmed = history;
  } else {
    // Сохраняем первый элемент + последние (AGENT_HISTORY_KEEP - 1)
    trimmed = [history[0], ...history.slice(-(AGENT_HISTORY_KEEP - 1))];
  }

  const messages = [
    { role: "system", content: AGENT_SYSTEM_PROMPT },
    ...trimmed,
  ];

  // ★ Принудительное напоминание о задаче в самом конце контекста
  if (task) {
    messages.push({
      role: "user",
      content: `🚨 КРИТИЧЕСКОЕ НАПОМИНАНИЕ: Твоя задача — "${task}". Смотри в блок "КОНТЕКСТ ИЗ ПРЕДЫДУЩЕЙ РАБОТЫ" в самом первом сообщении. НЕ ПЕРЕЧИТЫВАЙ уже прочитанные файлы. ВЫПОЛНЯЙ задачу: используй apply_patch или write_file.`,
    });
  }

  const r = await callAIChat(messages, signal, preferredProvider, options);

  if (!r || !r.content || !r.content.trim()) {
    throw new Error("Модель вернула пустой ответ.");
  }

  const action = extractAction(r.content);
  return { action, raw: r.content, reasoning: r.reasoning || "" };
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

async function doReadFile(root, toolAction) {
  try {
    const content = await readFileInRoot(root, toolAction.path);
    const totalLen = content.length;
    const requestedOffset = Math.max(0, parseInt(toolAction.offset, 10) || 0);
    const limit = Math.max(
      1000,
      parseInt(toolAction.limit, 10) || AGENT_TOOL_RESULT_MAX,
    );

    if (totalLen <= AGENT_TOOL_RESULT_MAX) {
      const text = `Файл ${toolAction.path} (${totalLen} симв., прочитан ЦЕЛИКОМ${requestedOffset > 0 ? ` — offset=${requestedOffset} проигнорирован` : ""}):\n${content}\n\n✓ Файл прочитан полностью. НЕ ВЫЗЫВАЙ read_file для него снова. Переходи к анализу или действию.`;
      return {
        text,
        meta: {
          action: "read_file",
          path: toolAction.path,
          length: totalLen,
          full: true,
        },
      };
    }

    let offset = requestedOffset;
    if (offset >= totalLen) {
      offset = Math.max(0, totalLen - limit);
    }
    const sliced = content.slice(offset, offset + limit);
    const isTruncated = offset + limit < totalLen;
    const totalParts = Math.ceil(totalLen / limit);
    const currentPart = Math.floor(offset / limit) + 1;

    let text = `Файл ${toolAction.path} [ЧАСТЬ ${currentPart}/${totalParts}, всего ${totalLen} симв.]:\n${sliced}`;
    if (isTruncated) {
      text += `\n\n⚠️ ПОКАЗАНА ТОЛЬКО ЧАСТЬ (символы ${offset}–${Math.min(offset + limit, totalLen)} из ${totalLen}).`;
      text += `\n→ Продолжение: read_file с "offset": ${offset + limit}.`;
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
        ". Попробуй более простой pattern.",
    );
  }
  const startPath = resolveInsideRoot(root, toolAction.path || ".");
  const matches = [];
  let scanned = 0;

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
      for (let i = 0; i < lines.length; i++) {
        if (re.test(lines[i])) {
          const rel = path.relative(root, filePath).replace(/\\/g, "/");
          matches.push(`${rel}:${i + 1}: ${lines[i].slice(0, 200)}`);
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

  const text = !matches.length
    ? `По паттерну /${pattern}/ ничего не найдено (проверено ${scanned} файлов). Попробуй более простой pattern или другое место.`
    : `Найдено ${matches.length} совпадений (проверено ${scanned}):\n${matches.join("\n")}`;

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
    if (search.length < 15 || search.split("\n").length < 2) {
      throw new Error(
        `Патч #${i + 1}: search слишком короткий (${search.length} симв., ${search.split("\n").length} строк). 💡 Расширь до 2–3 строк контекста (20+ символов).`,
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
      const isSmallFile = currentContent.length < 15000;
      const preview = search.slice(0, 100).replace(/\n/g, "⏎");
      const hint = isSmallFile
        ? `\n\n💡 ВАРИАНТЫ (выбери ОДИН):\n` +
          `  1. Прочитай файл заново: {"action":"read_file","path":"${relPath}"} — увидишь точный текст, ` +
          `скопируй search из реального вывода\n` +
          `  2. Полная перезапись: {"action":"write_file","path":"${relPath}","content":"<весь файл с правкой>"} ` +
          `— файл всего ${currentContent.length} символов, влезет целиком\n` +
          `  3. Расширь search на 3-5 строк контекста, чтобы он был уникальным`
        : `\n\n💡 ВАРИАНТЫ:\n` +
          `  1. Расширь search на 3-5 строк контекста\n` +
          `  2. Прочитай фрагмент: {"action":"read_file","path":"${relPath}","offset":0} ` +
          `— увидишь точный текст в этом районе\n` +
          `  3. Используй более длинный search с уникальными строками`;
      throw new Error(
        `Патч #${i + 1}: ${result.error}\nНачало search: "${preview}${search.length > 100 ? "…" : ""}"${hint}`,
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
  const delta = newContent.length - currentContent.length;
  const isSelfEdit = path.resolve(root) === path.resolve(appRoot);
  const isCritical =
    isSelfEdit && SELF_CRITICAL_FILES.has(path.basename(relPath));
  const restartNote = isCritical
    ? " ⚠ Требуется перезапуск AICH (кнопка 🔄)."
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
  const isSelfEdit = path.resolve(root) === path.resolve(appRoot);
  const isCritical =
    isSelfEdit && SELF_CRITICAL_FILES.has(path.basename(relPath));
  const restartNote = isCritical
    ? " ⚠ Требуется перезапуск AICH (кнопка 🔄)."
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

export async function agentExecute(root, toolAction, appRoot, signal = null) {
  const { action } = toolAction;
  switch (action) {
    case "read_file":
      return await doReadFile(root, toolAction);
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
    default:
      throw new Error(
        "Неизвестное действие: " +
          action +
          ". Используй одну из форм: read_file, list_dir, grep, apply_patch, write_file, verify_syntax, done.",
      );
  }
}
