// sources/plugins/search/backend/index.js
// Backend плагина Search — перенос sources/server/search.js.
// Регистрирует IPC: search-in-project, replace-in-file, replace-in-project.

import {
  SEARCH_MAX_RESULTS,
  BINARY_EXTENSIONS,
} from "../../../server/config.js";
import {
  listFiles,
  readFileInRoot,
  writeFileInRoot,
} from "../../../server/fs.js";

// Максимальная длина regex-паттерна. Жёсткий лимит: даже «безопасные»
// по эвристике паттерны могут быть дорогими на больших файлах.
const REGEX_MAX_LENGTH = 100;

// Детектор катастрофических групп: квантификатор («)», за которым идёт
// +, * или {n,m}) применён к группе, внутри которой есть свой квантификатор
// (на любой глубине вложенности) либо альтернация «|».
// Ловит: (a+)+, (x+x+)+y, ((a+)b)+, (a|b)*{2,}, (a|aa)+$.
// Пропускает: ^[a-z]+$, \d{4}-\d{2}, (foo|bar)baz, a+b*c, (?:abc)+def.
function _hasDangerousGroupQuantifier(q) {
  const stack = [];
  for (let i = 0; i < q.length; i++) {
    const c = q[i];
    if (c === "\\") {
      i++; // экранированный символ — пропускаем
      continue;
    }
    if (c === "(") {
      stack.push(i);
    } else if (c === ")") {
      const open = stack.pop();
      if (open === undefined) continue;
      const next = q[i + 1] || "";
      if (next !== "+" && next !== "*" && next !== "{") continue;
      const inner = q.slice(open + 1, i);
      // (?…)-префиксы (?:, ?=, ?!, ?<?) — не часть данных.
      const body = inner.replace(/^\?[:=!<]/, "");
      if (/[+*]|\{\d/.test(body) || body.includes("|")) return true;
    }
  }
  return false;
}
// Файлы больше этого размера пропускаются при поиске/замене (regex по
// ним слишком дорог; бинарные расширения отсеиваются отдельно).
const SEARCH_MAX_FILE_BYTES = 2 * 1024 * 1024;

function buildPattern(query, caseSensitive, useRegex, wholeWord) {
  if (useRegex) {
    // Защита от ReDoS. Ограничиваем длину паттерна и
    // отклоняем явно катастрофические конструкции (вложенные квантификаторы).
    const q = String(query || "");
    if (q.length > REGEX_MAX_LENGTH) {
      throw new Error(
        `Слишком сложный паттерн (> ${REGEX_MAX_LENGTH} симв.). Упростите выражение.`,
      );
    }
    // Эвристика ReDoS: для каждой группы «(…)+/*/{n,m}» смотрим содержимое —
    // квантификатор внутри (на любой глубине: (a+)+, (x+x+)+y, ((a+)b)+) или
    // альтернация внутри ((a|aa)+$ — полиномиальный бэктрекинг) → отклоняем.
    if (_hasDangerousGroupQuantifier(q)) {
      throw new Error(
        "Regex содержит потенциально опасную конструкцию (вложенные квантификаторы). Упростите паттерн.",
      );
    }
    let src = q;
    // wholeWord при useRegex раньше молча игнорировался — оборачиваем
    // паттерн в \b(?:…)\b, если он не начит/не заканчивается якорем.
    if (wholeWord && !/^(?:\^|\\b)/.test(src) && !/(?:$|\\b)$/.test(src)) {
      src = "\\b(?:" + src + ")\\b";
    }
    try {
      return new RegExp(src, caseSensitive ? "g" : "gi");
    } catch (e) {
      throw new Error("Некорректная регулярка: " + e.message);
    }
  }
  const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  if (wholeWord) {
    return new RegExp(`\\b${escaped}\\b`, caseSensitive ? "g" : "gi");
  }
  return new RegExp(escaped, caseSensitive ? "g" : "gi");
}

export async function searchInProject(root, query, options = {}) {
  if (!query || typeof query !== "string") throw new Error("Пустой запрос");
  const caseSensitive = !!options.caseSensitive;
  const useRegex = !!options.useRegex;
  const wholeWord = !!options.wholeWord;
  const maxResults = Math.min(options.maxResults || SEARCH_MAX_RESULTS, 1000);

  const pattern = buildPattern(query, caseSensitive, useRegex, wholeWord);

  const files = await listFiles(root);
  const results = [];
  let scanned = 0;
  for (const f of files) {
    if (results.length >= maxResults) break;
    const dot = f.path.lastIndexOf(".");
    const ext = dot >= 0 ? f.path.slice(dot).toLowerCase() : "";
    if (BINARY_EXTENSIONS.has(ext)) continue;
    try {
      const content = await readFileInRoot(root, f.path);
      // Слишком большие файлы пропускаем: regex по ним слишком дорог.
      if (content.length > SEARCH_MAX_FILE_BYTES) continue;
      scanned++;
      const lines = content.split("\n");
      for (let i = 0; i < lines.length; i++) {
        pattern.lastIndex = 0;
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

export async function replaceInFile(
  root,
  relPath,
  query,
  replacement,
  options = {},
) {
  const caseSensitive = !!options.caseSensitive;
  const useRegex = !!options.useRegex;
  const wholeWord = !!options.wholeWord;

  const pattern = buildPattern(query, caseSensitive, useRegex, wholeWord);

  try {
    const content = await readFileInRoot(root, relPath);
    if (content.length > SEARCH_MAX_FILE_BYTES) {
      return { path: relPath, count: 0, error: "Файл больше 2 МБ — замена пропущена" };
    }

    const matches = content.match(pattern);
    const count = matches ? matches.length : 0;

    if (count > 0) {
      let newContent;
      if (useRegex) {
        // Всегда используем функцию-возврат, чтобы
        // отключить интерпретацию $&-последовательностей в replacement.
        newContent = content.replace(pattern, () => replacement);
      } else {
        newContent = content.replace(pattern, () => replacement);
      }
      await writeFileInRoot(root, relPath, newContent);
    }

    return { path: relPath, count };
  } catch (e) {
    return { path: relPath, count: 0, error: e.message };
  }
}

export async function replaceInProject(root, query, replacement, options = {}) {
  const caseSensitive = !!options.caseSensitive;
  const useRegex = !!options.useRegex;
  const wholeWord = !!options.wholeWord;

  const pattern = buildPattern(query, caseSensitive, useRegex, wholeWord);
  const files = await listFiles(root);

  let totalReplacements = 0;
  let filesChanged = 0;
  const details = [];
  const errors = [];

  for (const f of files) {
    const dot = f.path.lastIndexOf(".");
    const ext = dot >= 0 ? f.path.slice(dot).toLowerCase() : "";
    if (BINARY_EXTENSIONS.has(ext)) continue;

    try {
      const content = await readFileInRoot(root, f.path);
      // Слишком большие файлы пропускаем: regex по ним слишком дорог.
      if (content.length > SEARCH_MAX_FILE_BYTES) continue;

      const matches = content.match(pattern);
      if (!matches || matches.length === 0) continue;

      const count = matches.length;
      let newContent;
      if (useRegex) {
        // Функция-возврат отключает $&-инъекции.
        newContent = content.replace(pattern, () => replacement);
      } else {
        newContent = content.replace(pattern, () => replacement);
      }

      await writeFileInRoot(root, f.path, newContent);
      totalReplacements += count;
      filesChanged++;
      details.push({ path: f.path, count });
    } catch (e) {
      errors.push({ path: f.path, error: e.message });
    }
  }

  return {
    filesChanged,
    totalReplacements,
    details,
    errors,
  };
}

export default {
  id: "search",
  handlers: {
    "search-in-project": async (payload) => {
      return await searchInProject(
        payload.root,
        payload.query,
        payload.options || {},
      );
    },
    "replace-in-file": async (payload) => {
      return await replaceInFile(
        payload.root,
        payload.path,
        payload.query,
        payload.replacement,
        payload.options || {},
      );
    },
    "replace-in-project": async (payload) => {
      return await replaceInProject(
        payload.root,
        payload.query,
        payload.replacement,
        payload.options || {},
      );
    },
  },
};
