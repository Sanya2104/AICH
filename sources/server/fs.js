// sources/server/fs.js
// Файловые операции: обход директорий, чтение, ignore-фильтр, syntax-check.

import path from "path";
import { readFile, readdir, stat, realpath } from "node:fs/promises";
import { spawn } from "node:child_process";
import {
  AI_IGNORE_FILE,
  MAX_DEPTH,
  MAX_FILES,
  MAX_READ_BYTES,
  IGNORE_DIRS,
  CODE_EXTENSIONS,
  BINARY_EXTENSIONS,
  JS_EXTENSIONS,
} from "./config.js";

// ─── .aiignore matcher ───

export async function loadAiIgnoreMatcher(root) {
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

  const rules = [];
  for (const raw of lines) {
    const negated = raw.startsWith("!");
    let p = negated ? raw.slice(1) : raw;
    if (!p) continue;
    const isDir = p.endsWith("/");
    if (isDir) p = p.slice(0, -1);
    const anchored = p.startsWith("/");
    if (anchored) p = p.slice(1);
    const hasSlash = p.includes("/");
    const escaped = p.replace(/[.+^${}()|[\]\\]/g, "\\$&");
    const withGlobs = escaped
      .replace(/\*\*/g, "<<DOUBLE_STAR>>")
      .replace(/\*/g, "[^/]*")
      .replace(/<<DOUBLE_STAR>>/g, ".*")
      .replace(/\?/g, "[^/]");
    let pattern;
    if (anchored || hasSlash) {
      pattern = new RegExp("^" + withGlobs + (isDir ? "(?:/.*)?$" : "$"));
    } else {
      pattern = new RegExp("(?:^|/)" + withGlobs + (isDir ? "(?:/.*)?$" : "$"));
    }
    rules.push({ pattern, negated });
  }

  return (relPath) => {
    let ignored = false;
    for (const rule of rules) {
      if (rule.pattern.test(relPath)) ignored = !rule.negated;
    }
    return ignored;
  };
}

// ─── Обход ───

async function walkDir(dir, root, depth, counter, isIgnored, visited) {
  if (depth > MAX_DEPTH || counter.count >= MAX_FILES) return [];
  let realDir;
  try {
    realDir = await realpath(dir);
  } catch {
    return [];
  }
  // Симлинк за пределы root не должен разыменовываться в список файлов.
  const rootResolved = path.resolve(root);
  if (
    !realDir.startsWith(rootResolved + path.sep) &&
    realDir !== rootResolved
  ) {
    return [];
  }
  if (visited.has(realDir)) return [];
  visited.add(realDir);

  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return [];
  }

  const results = [];
  for (const entry of entries) {
    if (counter.count >= MAX_FILES) break;
    if (entry.isDirectory()) {
      if (entry.name.startsWith(".")) continue;
      if (IGNORE_DIRS.has(entry.name)) continue;
    }
    const full = path.join(dir, entry.name);
    const rel = path.relative(root, full).replace(/\\/g, "/");
    if (isIgnored && isIgnored(rel)) continue;

    if (entry.isDirectory()) {
      results.push(
        ...(await walkDir(full, root, depth + 1, counter, isIgnored, visited)),
      );
    } else if (entry.isFile() || entry.isSymbolicLink()) {
      const ext = path.extname(entry.name).toLowerCase();
      if (!CODE_EXTENSIONS.has(ext)) continue;
      try {
        const s = await stat(full);
        if (!s.isFile()) continue;
        if (s.size > MAX_READ_BYTES) continue;
        if (entry.isSymbolicLink()) {
          const realFile = await realpath(full).catch(() => null);
          if (!realFile) continue;
          if (
            !realFile.startsWith(rootResolved + path.sep) &&
            realFile !== rootResolved
          ) {
            continue;
          }
        }
        if (counter.count >= MAX_FILES) break;
        results.push({ path: rel, size: s.size });
        counter.count++;
      } catch {}
    }
  }
  return results;
}

export async function listFiles(root) {
  const isIgnored = await loadAiIgnoreMatcher(root);
  const counter = { count: 0 };
  const visited = new Set();
  const list = await walkDir(root, root, 0, counter, isIgnored, visited);
  list.sort((a, b) => a.path.localeCompare(b.path));
  return list;
}

export function resolveInsideRoot(root, relPath) {
  const rootResolved = path.resolve(root);
  const full = path.resolve(rootResolved, relPath || ".");
  if (!full.startsWith(rootResolved + path.sep) && full !== rootResolved)
    throw new Error("Путь вне выбранной папки");
  return full;
}

export async function readFileInRoot(root, relPath) {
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
  return await readFile(fullPath, "utf-8");
}

// ─── Синтаксические проверки ───

function countLinesTo(content, index) {
  return content.slice(0, index).split("\n").length;
}

const HTML_VOID_TAGS = new Set([
  "area",
  "base",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "link",
  "meta",
  "param",
  "source",
  "track",
  "wbr",
]);

function stripUnparseableHtml(content) {
  return content
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, "")
    .replace(/<pre\b[^>]*>[\s\S]*?<\/pre>/gi, "")
    .replace(/<code\b[^>]*>[\s\S]*?<\/code>/gi, "")
    .replace(/<textarea\b[^>]*>[\s\S]*?<\/textarea>/gi, "")
    .replace(/<svg\b[^>]*>[\s\S]*?<\/svg>/gi, "")
    .replace(/<math\b[^>]*>[\s\S]*?<\/math>/gi, "")
    .replace(/<!doctype[^>]*>/gi, "")
    .replace(/<\?[\s\S]*?\?>/g, "");
}

function checkHtmlBalance(content) {
  const stripped = stripUnparseableHtml(content);
  const tagRe = /<(\/?)([a-zA-Z][a-zA-Z0-9-]*)\b([^>]*)>/g;
  const openStack = [];
  let m;
  while ((m = tagRe.exec(stripped))) {
    const close = m[1] === "/";
    const tag = m[2].toLowerCase();
    const attrs = m[3] || "";
    const selfClosing = attrs.trim().endsWith("/");
    if (close) {
      const expected = openStack.pop();
      if (expected !== tag) {
        return {
          ok: false,
          error: `Несовпадение: закрывающий </${tag}> на строке ${countLinesTo(content, m.index)} (ожидался </${expected || "?"}>)`,
        };
      }
    } else if (!selfClosing && !HTML_VOID_TAGS.has(tag)) {
      if (openStack.length < 200) openStack.push(tag);
    }
  }
  if (openStack.length) {
    const unclosed = openStack
      .slice(-3)
      .map((t) => `<${t}>`)
      .join(", ");
    return {
      ok: false,
      error: `Не закрыты теги: ${unclosed}${openStack.length > 3 ? ` (+ещё ${openStack.length - 3})` : ""}`,
    };
  }
  return { ok: true };
}

function checkCssBalance(content) {
  const stripped = content
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(["'])(?:\\.|(?!\1).)*\1/g, '""');
  let depth = 0;
  for (let i = 0; i < stripped.length; i++) {
    const ch = stripped[i];
    if (ch === "{") depth++;
    else if (ch === "}") {
      depth--;
      if (depth < 0) {
        return {
          ok: false,
          error: `Лишняя закрывающая } на строке ${countLinesTo(stripped, i)}`,
        };
      }
    }
  }
  if (depth > 0) {
    return { ok: false, error: `Не закрыто ${depth} блок(ов) {` };
  }
  return { ok: true };
}

// ★ ФИКС №25: node --check по файлу + fallback на ESM через stdin.
//    Без этого агент откатывает валидный ESM-код в проектах без "type":"module".

function runNodeCheckFile(filePath) {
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

function runNodeCheckStdin(content, inputType) {
  return new Promise((resolve) => {
    const args = ["--check"];
    if (inputType) args.push("--input-type=" + inputType);
    const proc = spawn(process.execPath, args, { windowsHide: true });
    let stderr = "";
    proc.stderr.on("data", (d) => (stderr += d.toString()));
    proc.on("close", (code) => {
      if (code === 0) resolve({ ok: true });
      else resolve({ ok: false, error: stderr.trim().slice(0, 800) });
    });
    proc.on("error", (e) => resolve({ ok: false, error: e.message }));
    try {
      proc.stdin.write(content);
      proc.stdin.end();
    } catch (e) {
      resolve({ ok: false, error: e.message });
    }
  });
}

async function checkJsSyntax(filePath) {
  const first = await runNodeCheckFile(filePath);
  if (first.ok) return first;

  // Fallback: файл может быть ESM без "type":"module" в package.json.
  // Характерные ошибки node --check в этом случае:
  //   "Cannot use import statement outside a module"
  //   "Unexpected token 'export'"
  const isEsmComplaint =
    /Cannot use import statement|Unexpected token 'export'|Cannot use export statement|await is only valid in async functions.*top-level/i.test(
      first.error,
    );
  if (!isEsmComplaint) return first;

  try {
    const content = await readFile(filePath, "utf-8");
    const esm = await runNodeCheckStdin(content, "module");
    if (esm.ok) return esm;
  } catch {}
  // Если и ESM-проверка не прошла — возвращаем оригинальную ошибку CJS,
  // чтобы не путать пользователя вторичной диагностикой.
  return first;
}

export async function syntaxCheck(filePath) {
  const ext = path.extname(filePath).toLowerCase();

  // JS — через node --check
  if (JS_EXTENSIONS.has(ext)) {
    return await checkJsSyntax(filePath);
  }

  // JSON — через JSON.parse
  if (ext === ".json") {
    try {
      const content = await readFile(filePath, "utf-8");
      JSON.parse(content);
      return { ok: true };
    } catch (e) {
      return { ok: false, error: "JSON: " + e.message };
    }
  }

  // HTML — баланс тегов
  if (ext === ".html" || ext === ".htm") {
    try {
      const content = await readFile(filePath, "utf-8");
      return checkHtmlBalance(content);
    } catch (e) {
      return { ok: false, error: "HTML: " + e.message };
    }
  }

  // CSS — баланс { }
  if ([".css", ".scss", ".sass", ".less"].includes(ext)) {
    try {
      const content = await readFile(filePath, "utf-8");
      return checkCssBalance(content);
    } catch (e) {
      return { ok: false, error: "CSS: " + e.message };
    }
  }

  // Остальное — не проверяем
  return { ok: true };
}
