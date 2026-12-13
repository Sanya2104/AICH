// sources/server/agent.js
// Агент: парсинг JSON-ответа, один шаг, выполнение tool-действий.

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
      content: `🚨 КРИТИЧЕСКОЕ НАПОМИНАНИЕ: Твоя задача — "${task}". Смотри в блок "КОНТЕКСТ ИЗ ПРЕДЫДУЩЕЙ РАБОТЫ" в самом первом сообщении. Если файл там есть — НЕ ПЕРЕЧИТЫВАЙ его. ВЫПОЛНЯЙ задачу: используй apply_patch или write_file.`,
    });
  }

  const r = await callAIChat(messages, signal, preferredProvider, options);

  if (!r || !r.content || !r.content.trim()) {
    throw new Error("Модель вернула пустой ответ.");
  }

  const action = extractAction(r.content);
  return {
    action,
    raw: r.content,
    reasoning: r.reasoning || "",
    provider: r.provider || "",
    providerName: r.providerName || "",
    model: r.model || "",
  };
}

// ★ Ищет ближайший фрагмент в файле по первым строкам search.
//   Возвращает реальный текст файла, чтобы модель могла скорректировать search.
function findClosestSnippet(content, search, contextLines = 20) {
  const lines = content.split("\n");
  const searchLines = search
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l.length >= 5);
  if (!searchLines.length) return null;

  let foundIdx = -1;
  // Пробуем первые 3 значимых строки search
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

  // Если не нашли по строке — ищем по первому слову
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

async function doReadFile(root, toolAction, readFragments) {
  const offset = Math.max(0, parseInt(toolAction.offset, 10) || 0);
  const fragKey = `${toolAction.path}:${offset}`;

  if (Array.isArray(readFragments) && readFragments.includes(fragKey)) {
    throw new Error(
      `Фрагмент "${fragKey}" уже прочитан в этом сеансе. НЕ ПЕРЕЧИТЫВАЙ. Используй apply_patch или write_file.`,
    );
  }

  try {
    const content = await readFileInRoot(root, toolAction.path);
    const totalLen = content.length;

    // ★ Маленький файл уже читался целиком с другим offset — не отдавать дубликат.
    if (
      totalLen <= AGENT_TOOL_RESULT_MAX &&
      Array.isArray(readFragments) &&
      readFragments.some(
        (k) => typeof k === "string" && k.startsWith(`${toolAction.path}:`),
      )
    ) {
      throw new Error(
        `Файл "${toolAction.path}" уже прочитан ЦЕЛИКОМ в этом сеансе (с другим offset). НЕ ПЕРЕЧИТЫВАЙ. Используй apply_patch или write_file.`,
      );
    }
    const limit = Math.max(
      1000,
      parseInt(toolAction.limit, 10) || AGENT_TOOL_RESULT_MAX,
    );

    if (totalLen <= AGENT_TOOL_RESULT_MAX) {
      const text = `Файл ${toolAction.path} (${totalLen} симв., прочитан ЦЕЛИКОМ${offset > 0 ? ` — offset=${offset} проигнорирован` : ""}):\n${content}\n\n✓ Файл прочитан полностью. НЕ ВЫЗЫВАЙ read_file для него снова. Переходи к анализу или действию.`;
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

    let realOffset = offset;
    if (realOffset >= totalLen) {
      realOffset = Math.max(0, totalLen - limit);
    }
    const sliced = content.slice(realOffset, realOffset + limit);
    const isTruncated = realOffset + limit < totalLen;
    const totalParts = Math.ceil(totalLen / limit);
    const currentPart = Math.floor(realOffset / limit) + 1;

    let text = `Файл ${toolAction.path} [ЧАСТЬ ${currentPart}/${totalParts}, всего ${totalLen} симв.]:\n${sliced}`;
    if (isTruncated) {
      text += `\n\n⚠️️ ПОКАЗАНА ТОЛЬКО ЧАСТЬ (символы ${realOffset}–${Math.min(realOffset + limit, totalLen)} из ${totalLen}).`;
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
      const preview = search.slice(0, 100).replace(/\n/g, "⏎");

      // ★ Показываем реальный текст файла вокруг предполагаемого места
      const closest = findClosestSnippet(newContent, search);
      let snippetBlock = "";
      if (closest) {
        snippetBlock =
          `\n\n💡 РЕАЛЬНЫЙ ТЕКСТ ФАЙЛА (строки ${closest.startLine}-${closest.endLine}):\n` +
          "```\n" +
          closest.text +
          "\n```\n\n" +
          `Проанализируй РЕАЛЬНЫЙ текст выше. Твой search НЕ СОВПАЛ с ним. ` +
          `Сделай новый apply_patch с search, ТОЧНО скопированным из реального текста (учти все пробелы и переносы).`;
      } else {
        // Если не нашли — показываем хотя бы начало файла
        const head = newContent.split("\n").slice(0, 60);
        snippetBlock =
          `\n\n💡 Не удалось найти похожее место. Начало файла (первые 60 строк):\n` +
          "```\n" +
          head.map((l, j) => `${String(j + 1).padStart(4)}: ${l}`).join("\n") +
          "\n```\n\n" +
          `Найди нужное место в этом фрагменте и сделай apply_patch с точным search. ` +
          `Если нужного места нет в первых 60 строках — прочитай дальше: {"action":"read_file","path":"${relPath}","offset":6000}.`;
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

// ★ Выполнение shell-команды агентом. Работает в корне проекта,
//   с таймаутом, лимитом вывода и блокировкой разрушительных команд.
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

// Самопроверка проекта без окна. Даёт агенту объективный сигнал «не сломал»:
// синтаксис, ресурсы, DOM-контракт, CSS, fs, поиск, npm, git, парсинг действий.
async function doSelftest(root, appRoot, toolAction) {
  // Самопроверка проверяет сам AICH, а не открытый проект. Если открыт другой
  // проект — подсказываем, как проверить его (npm test через run_shell).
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
          ". Используй одну из форм: read_file, list_dir, grep, run_shell, apply_patch, write_file, verify_syntax, selftest, done.",
      );
  }
}
