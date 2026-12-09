// sources/server/fs.js
// Файловые операции: обход директорий, чтение, ignore-фильтр, syntax-check.
// Никакого IPC, никакого AI.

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
  JS_EXTENSIONS,
} from "./config.js";

// ─── .aiignore matcher ───
// Парсит .aiignore в стиле gitignore: поддерживает `**`, `*`, `?`, `/` в конце
// (только папки), `!negation` (раз-игнорировать). Last match wins — как в git.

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

    // Экранируем спецсимволы regex, потом обрабатываем глобы.
    // ** → матчит любое кол-во сегментов (включая /)
    // *  → матчит что угодно КРОМЕ /
    // ?  → один символ кроме /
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
      // Без слэша в начале и без слэша в паттерне — матчим на любом уровне
      pattern = new RegExp("(?:^|/)" + withGlobs + (isDir ? "(?:/.*)?$" : "$"));
    }
    rules.push({ pattern, negated });
  }

  return (relPath) => {
    // Gitignore: последнее совпадение побеждает.
    // Но: если папка игнорируется, файлы внутри неё тоже игнорируются,
    // даже если есть `!` для конкретного файла — это упрощение,
    // но 99% случаев работает как ожидается.
    let ignored = false;
    for (const rule of rules) {
      if (rule.pattern.test(relPath)) {
        ignored = !rule.negated;
      }
    }
    return ignored;
  };
}

// ─── Рекурсивный обход ───

async function walkDir(dir, root, depth, counter, isIgnored, visited) {
  if (depth > MAX_DEPTH || counter.count >= MAX_FILES) return [];

  // Защита от симлинков: читаем realpath и не заходим дважды.
  let realDir;
  try {
    realDir = await realpath(dir);
  } catch {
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

    // ВАЖНО: пропускаем только dot-ДИРЕКТОРИИ (.git, .idea, .vscode),
    // но НЕ dot-файлы (.env, .aiignore, .gitignore — они полезны).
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
        if (counter.count >= MAX_FILES) break;
        results.push({ path: rel, size: s.size });
        counter.count++;
      } catch {}
    }
  }
  return results;
}

// ─── Публичный API ───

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
  const s = await stat(fullPath);
  if (!s.isFile()) throw new Error("Не файл");
  if (s.size > MAX_READ_BYTES)
    throw new Error(`Файл слишком большой: ${(s.size / 1024).toFixed(1)} KB`);
  return await readFile(fullPath, "utf-8");
}

export async function syntaxCheck(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  if (!JS_EXTENSIONS.has(ext)) return { ok: true };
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
