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
import { backupExistingFile } from "./backups.js";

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
          fixed = fixed.replace(/,\s*([}\]])/g, "$1"); // Убираем висячие запятые
          return JSON.parse(fixed);
        }
      } catch {}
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

  // АВАРИЙНЫЙ ПАРСЕР: если JSON невалидный (например, из-за переносов строк или неэкранированных кавычек),
  // но текст явно начинается с {"action":"done","message":"..."
  const doneMatch = text.match(
    /\{\s*"action"\s*:\s*"done"\s*,\s*"message"\s*:\s*"([\s\S]*)"\s*\}/,
  );
  if (doneMatch) {
    let msg = doneMatch[1];
    // Разэкранируем то, что модель могла заэкранировать
    msg = msg.replace(/\\n/g, "\n").replace(/\\"/g, '"').replace(/\\\\/g, "\\");
    return { action: "done", message: msg };
  }

  console.warn("extractAction fallback, текст:", text.slice(0, 200));
  return {
    action: "done",
    message: text.trim() || "Не удалось разобрать ответ модели.",
  };
}

export async function agentStep(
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

function tryApplyPatch(currentContent, search, replace) {
  // 1. Прямое совпадение (идеально)
  const occurrences = currentContent.split(search).length - 1;
  if (occurrences === 1) {
    return { ok: true, content: currentContent.replace(search, () => replace) };
  }
  if (occurrences > 1) {
    return {
      ok: false,
      error: `фрагмент встречается ${occurrences} раз. Расширь search, чтобы он был уникальным.`,
    };
  }

  // 2. Fuzzy-совпадение (игнорируем количество пробелов/переносов строк)
  const escapedSearch = search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const fuzzyRegexStr = escapedSearch.replace(/\s+/g, "\\s+");
  try {
    const regex = new RegExp(fuzzyRegexStr, "g");
    const matches = [...currentContent.matchAll(regex)];
    if (matches.length === 1) {
      return {
        ok: true,
        content: currentContent.replace(regex, () => replace),
      };
    }
    if (matches.length > 1) {
      return {
        ok: false,
        error: `фрагмент встречается ${matches.length} раз (даже с учётом разных пробелов). Расширь search.`,
      };
    }
  } catch (e) {
    // Если регулярка сломалась — игнорируем fuzzy-поиск
  }

  return {
    ok: false,
    error: `фрагмент не найден (ни с точными пробелами, ни с плавающими).`,
  };
}

export async function agentExecute(root, toolAction, appRoot) {
  const { action } = toolAction;

  if (action === "read_file") {
    try {
      const content = await readFileInRoot(root, toolAction.path);
      const totalLen = content.length;
      const offset = Math.max(0, parseInt(toolAction.offset, 10) || 0);
      const limit = Math.max(
        1000,
        parseInt(toolAction.limit, 10) || AGENT_TOOL_RESULT_MAX,
      );

      const sliced = content.slice(offset, offset + limit);
      const isTruncated = offset > 0 || offset + limit < totalLen;

      let result = `Файл ${toolAction.path} (всего ${totalLen} симв.):\n${sliced}`;

      if (isTruncated) {
        result += `\n\n⚠️ ВНИМАНИЕ: ФАЙЛ ОБРЕЗАН. Показаны символы с ${offset} по ${Math.min(offset + limit, totalLen)} из ${totalLen}.`;
        if (offset + limit < totalLen) {
          result += `\nЕсли нужно продолжение, вызови read_file с "offset": ${offset + limit}.`;
        }
        result += `\nНЕ ЧИТАЙ ФАЙЛ СНАЧАЛА БЕЗ offset! Лучше используй grep, чтобы найти нужные строки, а затем apply_patch.`;
      }

      return result;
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
    const startPath = resolveInsideRoot(root, toolAction.path || ".");
    const matches = [];
    let scanned = 0;

    async function scanFile(filePath) {
      try {
        const s = await stat(filePath);
        if (!s.isFile()) return;
        if (s.size > MAX_READ_BYTES) return;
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
          await scanFile(full);
        }
      }
    }

    try {
      const s = await stat(startPath);
      if (s.isFile()) {
        await scanFile(startPath);
      } else if (s.isDirectory()) {
        await scanDir(startPath);
      }
    } catch (e) {
      throw new Error(`Путь ${toolAction.path} не найден`);
    }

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

      const result = tryApplyPatch(newContent, search, replace);
      if (!result.ok) {
        const fallbackHint =
          currentContent.length < 15000
            ? `\n\n💡 СОВЕТ: Поскольку файл небольшой (${currentContent.length} симв.), используй write_file, чтобы перезаписать файл целиком с нужными изменениями.`
            : "";
        throw new Error(`Патч #${i + 1}: ${result.error}${fallbackHint}`);
      }
      newContent = result.content;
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
    const isSelfEdit = path.resolve(root) === path.resolve(appRoot);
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
    const isSelfEdit = path.resolve(root) === path.resolve(appRoot);
    const isCritical =
      isSelfEdit && SELF_CRITICAL_FILES.has(path.basename(relPath));
    const restartNote = isCritical
      ? " ⚠ Требуется перезапуск AICH (кнопка 🔄)."
      : "";
    return `Файл ${relPath} ${backupRel ? "перезаписан" : "создан"}.${backupRel ? " Бэкап: " + backupRel + "." : ""} Символов: ${content.length}.${restartNote}`;
  }
  throw new Error("Неизвестное действие: " + action);
}
