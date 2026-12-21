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

function buildPattern(query, caseSensitive, useRegex, wholeWord) {
  if (useRegex) {
    // Защита от ReDoS. Ограничиваем длину паттерна и
    // отклоняем явно катастрофические конструкции (вложенные квантификаторы).
    const q = String(query || "");
    if (q.length > 500) {
      throw new Error("Regex слишком длинный (> 500 симв.)");
    }
    // Простая эвристика: вложенные квантификаторы (a+)+, (a|b)*{2,} и т.п.
    // Ищем паттерны вида (X)(quant)(quant) где X содержит квантификатор.
    if (/\([^)]*[+*][^)]*\)[+*{]/.test(q)) {
      throw new Error(
        "Regex содержит потенциально опасную конструкцию (вложенные квантификаторы). Упростите паттерн.",
      );
    }
    try {
      return new RegExp(query, caseSensitive ? "g" : "gi");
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
    scanned++;
    try {
      const content = await readFileInRoot(root, f.path);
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
