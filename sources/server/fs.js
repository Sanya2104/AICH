// sources/server/fs.js
// Файловые операции: обход директорий, чтение, ignore-фильтр, syntax-check,
// мутирующие операции (mkdir/create/rename/delete/copy) для дерева,
// чтение изображений, операции с абсолютными путями (Открыть файл…).

import path from "path";
import { statSync, realpathSync } from "node:fs";
import {
  readFile,
  readdir,
  stat,
  realpath,
  mkdir,
  rm,
  rename as renameFs,
  cp,
  writeFile,
} from "node:fs/promises";
import { spawn } from "node:child_process";
import {
  AI_IGNORE_FILE,
  MAX_DEPTH,
  MAX_FILES,
  MAX_READ_BYTES,
  MAX_IMAGE_BYTES,
  MAX_SAVE_BYTES,
  IGNORE_DIRS,
  CODE_EXTENSIONS,
  EXTENSIONLESS_FILES,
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

    // Корректная обработка **
    const withGlobs = escaped
      .replace(/\*\//g, "(?:[^/]+/)*") // **/ -> любой уровень каталогов
      .replace(/\*\*/g, ".*") // оставшиеся **
      .replace(/\*/g, "[^/]*")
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

// Проверка «путь внутри root» с учётом регистра: на Windows realpath
// может отличаться регистром от path.resolve(root) — сравниваем в
// нижнем регистре, иначе легитимные пути отбрасывались бы.
function isInsideRoot(realPath, rootResolved) {
  if (process.platform === "win32") {
    const r = String(realPath).toLowerCase();
    const root = String(rootResolved).toLowerCase();
    return r.startsWith(root + path.sep) || r === root;
  }
  return realPath.startsWith(rootResolved + path.sep) || realPath === rootResolved;
}

// Файл проходит фильтр, если у него «кодовое» расширение
// или имя входит в список файлов без расширения (LICENSE, Makefile…).
function isAllowedFile(name, ext) {
  return CODE_EXTENSIONS.has(ext) || EXTENSIONLESS_FILES.has(name.toLowerCase());
}

async function walkDir(dir, root, depth, counter, isIgnored, visited) {
  if (depth > MAX_DEPTH || counter.count >= MAX_FILES) return [];
  let realDir;
  try {
    realDir = await realpath(dir);
  } catch {
    return [];
  }
  const rootResolved = path.resolve(root);
  if (!isInsideRoot(realDir, rootResolved)) {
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
    } else if (entry.isSymbolicLink()) {
      // Обработка symlink'ов
      const realStat = await stat(full).catch(() => null);
      if (!realStat) continue;

      if (realStat.isDirectory()) {
        if (entry.name.startsWith(".")) continue;
        if (IGNORE_DIRS.has(entry.name)) continue;
        results.push(
          ...(await walkDir(
            full,
            root,
            depth + 1,
            counter,
            isIgnored,
            visited,
          )),
        );
      } else if (realStat.isFile()) {
        const ext = path.extname(entry.name).toLowerCase();
        if (!isAllowedFile(entry.name, ext)) continue;
        if (realStat.size > MAX_READ_BYTES) continue;
        const realFile = await realpath(full).catch(() => null);
        if (!realFile) continue;
        if (!isInsideRoot(realFile, rootResolved)) {
          continue;
        }
        if (counter.count >= MAX_FILES) break;
        results.push({ path: rel, size: realStat.size });
        counter.count++;
      }
    } else if (entry.isFile()) {
      const ext = path.extname(entry.name).toLowerCase();
      if (!isAllowedFile(entry.name, ext)) continue;
      try {
        const s = await stat(full);
        if (!s.isFile()) continue;
        if (s.size > MAX_READ_BYTES) continue;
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

// realpath-валидация в resolveInsideRoot.
export function resolveInsideRoot(root, relPath) {
  const rootResolved = path.resolve(root);
  const full = path.resolve(rootResolved, relPath || ".");
  if (!full.startsWith(rootResolved + path.sep) && full !== rootResolved)
    throw new Error("Путь вне выбранной папки");
  // realpath-проверка: если путь существует (или его родитель существует),
  // проверяем, что реальное место не выходит за root.
  // Для несуществующих путей (создание новых файлов) поднимаемся вверх
  // по дереву до ПЕРВОГО существующего предка и проверяем его realpath —
  // иначе симлинк/junction внутри root («link/newdir/file.txt», где
  // link → внешняя папка) обходил бы проверку: lexically путь внутри
  // root, а фактическая запись ушла бы наружу.
  let checkTarget = full;
  try {
    statSync(full);
  } catch {
    // Путь не существует — ищем первого существующего предка.
    let probe = path.dirname(full);
    let found = false;
    while (true) {
      try {
        statSync(probe);
        checkTarget = probe;
        found = true;
        break;
      } catch {
        const parent = path.dirname(probe);
        // Дошли до root (он существует и лексически проверен выше) или
        // до корня файловой системы — существующего предка нет.
        if (parent === probe || probe === rootResolved) break;
        probe = parent;
      }
    }
    if (!found) {
      // Ни одного существующего предка выше root — lexically OK,
      // создадим позже (root сам по себе проверен при validateRoot).
      return full;
    }
  }
  const real = realpathSync(checkTarget);
  if (!isInsideRoot(real, rootResolved)) {
    throw new Error("Симлинк ведёт за пределы выбранной папки");
  }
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

export async function writeFileInRoot(root, relPath, content) {
  const fullPath = resolveInsideRoot(root, relPath);
  const data = String(content ?? "");
  // Проверка размера в байтах, а не в символах.
  const byteLen = Buffer.byteLength(data, "utf-8");
  if (byteLen > MAX_SAVE_BYTES) {
    throw new Error(
      `Содержимое слишком большое: ${(byteLen / 1024 / 1024).toFixed(1)} MB (макс ${(MAX_SAVE_BYTES / 1024 / 1024).toFixed(0)} MB)`,
    );
  }
  await writeFile(fullPath, data, "utf-8");
  return { saved: true, path: relPath, size: byteLen };
}

// ─── Изображения (просмотрщик) ───

const IMAGE_MIME = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".bmp": "image/bmp",
  ".ico": "image/x-icon",
  ".tif": "image/tiff",
  ".tiff": "image/tiff",
};

export function isImagePath(relPath) {
  const ext = path.extname(String(relPath || "")).toLowerCase();
  return Object.prototype.hasOwnProperty.call(IMAGE_MIME, ext);
}

export async function readImageInRoot(root, relPath) {
  const fullPath = resolveInsideRoot(root, relPath);
  const ext = path.extname(fullPath).toLowerCase();
  const mime = IMAGE_MIME[ext];
  if (!mime) {
    throw new Error(`Формат "${ext}" не поддерживается просмотрщиком`);
  }
  const s = await stat(fullPath);
  if (!s.isFile()) throw new Error("Не файл");
  if (s.size > MAX_IMAGE_BYTES) {
    throw new Error(
      `Изображение слишком большое: ${(s.size / 1024 / 1024).toFixed(1)} MB (макс ${(MAX_IMAGE_BYTES / 1024 / 1024).toFixed(0)} MB)`,
    );
  }
  const buf = await readFile(fullPath);
  return {
    dataUrl: `data:${mime};base64,${buf.toString("base64")}`,
    mime,
    size: s.size,
  };
}

// ─── Абсолютные пути (Открыть файл…, внешние вкладки) ───
// whitelist абсолютных путей, полученных ТОЛЬКО
// через реальный диалог выбора файла (pickFile). Публичный IPC
// register-allowed-path удалён; realpath-валидация симлинков добавлена.
const allowedAbsolutePaths = new Set();
// Лимит whitelist'а: иначе множество растёт бесконечно за сессию.
// При превышении вытесняем самые старые записи (Set сохраняет порядок вставки).
const MAX_ALLOWED_ABSOLUTE_PATHS = 500;

export function registerAllowedPath(p) {
  if (!p) return;
  const full = path.resolve(p);
  // LRU: существующую запись переносим в конец, чтобы активные пути не вытеснялись.
  allowedAbsolutePaths.delete(full);
  allowedAbsolutePaths.add(full);
  while (allowedAbsolutePaths.size > MAX_ALLOWED_ABSOLUTE_PATHS) {
    const oldest = allowedAbsolutePaths.values().next().value;
    if (oldest === undefined) break;
    allowedAbsolutePaths.delete(oldest);
  }
}

// realpath-валидация для абсолютных путей.
// Проверка, что путь действительно существует и не является symlink'ом,
// выходящим за разрешённые границы.
async function validateAbsolutePath(absPath) {
  const p = String(absPath || "").trim();
  if (!p) throw new Error("Пустой путь");
  const full = path.resolve(p);
  if (!allowedAbsolutePaths.has(full)) {
    throw new Error("Доступ запрещён. Файл не был выбран через диалог.");
  }
  try {
    const real = await realpath(full);
    if (real !== full) {
      // Путь — симлинк; проверяем, что цель тоже в whitelist.
      if (!allowedAbsolutePaths.has(real)) {
        throw new Error("Симлинк ведёт на неразрешённый путь");
      }
    }
  } catch (e) {
    if (e.code === "ENOENT") {
      throw new Error("Файл не существует");
    }
    throw e;
  }
  return full;
}

export async function readFileAbsolute(absPath) {
  const full = await validateAbsolutePath(absPath);
  const ext = path.extname(full).toLowerCase();
  if (BINARY_EXTENSIONS.has(ext)) {
    throw new Error(`Файл — бинарный (${ext}), не читается как текст.`);
  }
  const s = await stat(full);
  if (!s.isFile()) throw new Error("Не файл");
  if (s.size > MAX_READ_BYTES)
    throw new Error(`Файл слишком большой: ${(s.size / 1024).toFixed(1)} KB`);
  return await readFile(full, "utf-8");
}

export async function readImageAbsolute(absPath) {
  const full = await validateAbsolutePath(absPath);
  const ext = path.extname(full).toLowerCase();
  const mime = IMAGE_MIME[ext];
  if (!mime) {
    throw new Error(`Формат "${ext}" не поддерживается просмотрщиком`);
  }
  const s = await stat(full);
  if (!s.isFile()) throw new Error("Не файл");
  if (s.size > MAX_IMAGE_BYTES) {
    throw new Error(
      `Изображение слишком большое: ${(s.size / 1024 / 1024).toFixed(1)} MB (макс ${(MAX_IMAGE_BYTES / 1024 / 1024).toFixed(0)} MB)`,
    );
  }
  const buf = await readFile(full);
  return {
    dataUrl: `data:${mime};base64,${buf.toString("base64")}`,
    mime,
    size: s.size,
  };
}

export async function writeFileAbsolute(absPath, content) {
  const full = await validateAbsolutePath(absPath);
  const data = String(content ?? "");
  const byteLen = Buffer.byteLength(data, "utf-8");
  if (byteLen > MAX_SAVE_BYTES) {
    throw new Error(
      `Содержимое слишком большое: ${(byteLen / 1024 / 1024).toFixed(1)} MB (макс ${(MAX_SAVE_BYTES / 1024 / 1024).toFixed(0)} MB)`,
    );
  }
  await writeFile(full, data, "utf-8");
  return { saved: true, path: full, size: byteLen };
}

// ─── Мутирующие операции для дерева ───

async function assertNotRoot(root, fullPath) {
  const rootResolved = path.resolve(root);
  if (fullPath === rootResolved) {
    throw new Error("Нельзя выполнить операцию над корнем проекта");
  }
}

async function assertNotExists(fullPath, what) {
  try {
    await stat(fullPath);
    throw new Error(`${what} уже существует`);
  } catch (e) {
    if (e.code === "ENOENT") return;
    throw e;
  }
}

async function assertParentExists(fullPath) {
  try {
    const s = await stat(path.dirname(fullPath));
    if (!s.isDirectory()) throw new Error("Родительская папка не существует");
  } catch (e) {
    if (e.code === "ENOENT")
      throw new Error("Родительская папка не существует");
    throw e;
  }
}

function validateName(relPath) {
  if (!relPath || !String(relPath).trim()) throw new Error("Пустое имя");
  const s = String(relPath);
  if (s.includes("\0")) throw new Error("Недопустимый символ в имени");
}

export async function fsMkdirInRoot(root, relPath) {
  validateName(relPath);
  const full = resolveInsideRoot(root, relPath);
  await assertNotRoot(root, full);
  await assertParentExists(full);
  await assertNotExists(full, "Папка");
  await mkdir(full, { recursive: false });
  return { created: relPath, kind: "folder" };
}

export async function fsCreateFileInRoot(root, relPath, content = "") {
  validateName(relPath);
  const full = resolveInsideRoot(root, relPath);
  await assertNotRoot(root, full);
  await assertParentExists(full);
  await assertNotExists(full, "Файл");
  // Атомарное создание через flag: 'wx' (защита от TOCTOU).
  try {
    await writeFile(full, String(content ?? ""), {
      encoding: "utf-8",
      flag: "wx",
    });
  } catch (e) {
    if (e.code === "EEXIST") throw new Error("Файл уже существует");
    throw e;
  }
  return { created: relPath, kind: "file" };
}

export async function fsRenameInRoot(root, fromRel, toRel) {
  validateName(fromRel);
  validateName(toRel);
  const fromFull = resolveInsideRoot(root, fromRel);
  const toFull = resolveInsideRoot(root, toRel);
  await assertNotRoot(root, fromFull);
  await assertNotRoot(root, toFull);
  try {
    await stat(fromFull);
  } catch (e) {
    if (e.code === "ENOENT")
      throw new Error(`Источник "${fromRel}" не существует`);
    throw e;
  }
  await assertParentExists(toFull);
  await assertNotExists(toFull, "Цель");
  const fromNorm = fromFull + path.sep;
  if (toFull.startsWith(fromNorm)) {
    throw new Error("Нельзя переместить папку внутрь самой себя");
  }
  await renameFs(fromFull, toFull);
  return { from: fromRel, to: toRel };
}

export async function fsDeleteInRoot(root, relPath) {
  validateName(relPath);
  const full = resolveInsideRoot(root, relPath);
  await assertNotRoot(root, full);
  try {
    await stat(full);
  } catch (e) {
    if (e.code === "ENOENT") throw new Error(`"${relPath}" не существует`);
    throw e;
  }
  await rm(full, { recursive: true, force: false });
  return { deleted: relPath };
}

export async function fsCopyInRoot(root, fromRel, toRel) {
  validateName(fromRel);
  validateName(toRel);
  const fromFull = resolveInsideRoot(root, fromRel);
  const toFull = resolveInsideRoot(root, toRel);
  await assertNotRoot(root, toFull);
  let s;
  try {
    s = await stat(fromFull);
  } catch (e) {
    if (e.code === "ENOENT")
      throw new Error(`Источник "${fromRel}" не существует`);
    throw e;
  }
  await assertParentExists(toFull);
  await assertNotExists(toFull, "Цель");
  const fromNorm = fromFull + path.sep;
  if (toFull.startsWith(fromNorm)) {
    throw new Error("Нельзя скопировать папку внутрь самой себя");
  }
  if (s.isDirectory()) {
    await cp(fromFull, toFull, { recursive: true });
  } else {
    await cp(fromFull, toFull);
  }
  return { from: fromRel, to: toRel };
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
  // Лимит стека открытых тегов. При превышении НЕ молча дропаем теги
  // (это искажало бы результат), а останавливаем подсчёт и помечаем
  // файл как непроверяемый (ok:true + note).
  const MAX_OPEN_STACK = 5000;
  let overflow = false;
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
      if (openStack.length >= MAX_OPEN_STACK) {
        overflow = true;
        break;
      }
      openStack.push(tag);
    }
  }
  if (overflow) {
    return {
      ok: true,
      note: `Баланс тегов не проверялся: открытых тегов больше ${MAX_OPEN_STACK}`,
    };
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
    // Асинхронный EPIPE (node --check упал до записи) не должен ронять процесс.
    proc.stdin.on("error", () => {});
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
  return first;
}

export async function syntaxCheck(filePath) {
  const ext = path.extname(filePath).toLowerCase();

  if (JS_EXTENSIONS.has(ext)) {
    return await checkJsSyntax(filePath);
  }

  if (ext === ".json") {
    try {
      const content = await readFile(filePath, "utf-8");
      JSON.parse(content);
      return { ok: true };
    } catch (e) {
      return { ok: false, error: "JSON: " + e.message };
    }
  }

  if (ext === ".html" || ext === ".htm") {
    try {
      const content = await readFile(filePath, "utf-8");
      return checkHtmlBalance(content);
    } catch (e) {
      return { ok: false, error: "HTML: " + e.message };
    }
  }

  if ([".css", ".scss", ".sass", ".less"].includes(ext)) {
    try {
      const content = await readFile(filePath, "utf-8");
      return checkCssBalance(content);
    } catch (e) {
      return { ok: false, error: "CSS: " + e.message };
    }
  }

  return { ok: true };
}
