// sources/server/search.js
// Поиск по содержимому файлов проекта.

import { SEARCH_MAX_RESULTS, BINARY_EXTENSIONS } from "./config.js";
import { listFiles, readFileInRoot } from "./fs.js";

export async function searchInProject(root, query, options = {}) {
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
    // ★ ФИКС №22: не сканируем бинарники.
    const dot = f.path.lastIndexOf(".");
    const ext = dot >= 0 ? f.path.slice(dot).toLowerCase() : "";
    if (BINARY_EXTENSIONS.has(ext)) continue;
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
