// sources/server/agent-tools-smart.js
// Умные инструменты Token Saver для агента AICH (ядро, не плагин):
//   smart_read    — кэширующее чтение: unchanged / diff / outline / slice;
//   code_outline  — структура файла или папки без тела кода;
//   smart_search  — компактный поиск с кэшем повторных запросов («cached»);
//   token_stats   — сводка сэкономленных символов.
// Регистрация через tool-registry.registerTool — switch-диспетчер
// agentExecute (agent-tools.js) при добавлении инструментов НЕ меняется.
// Состояние: .data/token-saver-reads.json (сигнатуры файлов между сессиями),
// .data/token-stats.json (накопительная статистика).

import path from "node:path";
import { stat, mkdir, readFile, writeFile } from "node:fs/promises";
import { registerTool, _toolSchema, _strProp } from "./tool-registry.js";
import { listFiles, resolveInsideRoot, readFileInRoot } from "./fs.js";

// ═══ Константы ═══
const TS_MAX_SERVED = 12_000; // бюджет одного ответа инструмента
const TS_BIG_CHARS = 30_000; // больше → в auto-режиме отдаём outline вместо текста
const TS_BIG_LINES = 600;
const DIFF_MAX_CHARS = 8_000;
const SEARCH_MAX_MATCHES = 60;
const SEARCH_MAX_LINE_LEN = 200;
const SEARCH_MAX_FILES_SCANNED = 1500;
const MEM_CACHE_MAX_FILES = 30;
const OUTLINE_DEFAULT_SYMBOLS = 120;
const RECENT_MAX = 30;

// ═══ Состояние и статистика ═══
const memReadCache = new Map(); // relPath -> { content, lines, ext, sig }
let readSignatures = null; // загруженный .data/token-saver-reads.json
let statsData = null; // накопленная статистика .data/token-stats.json
let persistTimer = null;
// appRoot последнего вызова — для отложенной записи статистики.
let dataDirFromCtx = "";

function dataDir(appRoot) {
  return path.join(appRoot || process.cwd(), ".data");
}

async function loadState(appRoot) {
  const dir = dataDir(appRoot);
  await mkdir(dir, { recursive: true }).catch(() => {});
  if (!readSignatures) {
    try {
      readSignatures = JSON.parse(
        await readFile(path.join(dir, "token-saver-reads.json"), "utf-8"),
      );
    } catch {
      readSignatures = {};
    }
  }
  if (!statsData) {
    try {
      statsData = JSON.parse(
        await readFile(path.join(dir, "token-stats.json"), "utf-8"),
      );
      if (!statsData || typeof statsData !== "object" || !statsData.tools) {
        throw new Error("bad stats");
      }
    } catch {
      statsData = { tools: {}, recent: [], updatedAt: 0 };
    }
  }
}

function schedulePersist(appRoot) {
  if (persistTimer) return;
  persistTimer = setTimeout(async () => {
    persistTimer = null;
    try {
      const dir = dataDir(appRoot);
      await mkdir(dir, { recursive: true });
      await writeFile(
        path.join(dir, "token-stats.json"),
        JSON.stringify(statsData),
      ).catch(() => {});
    } catch {}
  }, 1500);
  // ВАЖНО: без unref — иначе при короткоживущем процессе отложенная запись
  // статистики не успевает произойти и данные теряются.
}

async function saveSignatures(appRoot) {
  try {
    const dir = dataDir(appRoot);
    await mkdir(dir, { recursive: true });
    // Не раздуваем файл: держим максимум 400 записей.
    const keys = Object.keys(readSignatures);
    if (keys.length > 400) {
      for (const k of keys.slice(0, keys.length - 400)) delete readSignatures[k];
    }
    await writeFile(
      path.join(dir, "token-saver-reads.json"),
      JSON.stringify(readSignatures),
    ).catch(() => {});
  } catch {}
}

function recordStat(tool, savedChars, servedChars, cachedHit = false, detail = "") {
  if (!statsData) return;
  const t = statsData.tools[tool] || {
    calls: 0,
    savedChars: 0,
    servedChars: 0,
    cacheHits: 0,
  };
  t.calls++;
  t.savedChars += Math.max(0, Math.round(savedChars));
  t.servedChars += Math.max(0, Math.round(servedChars));
  if (cachedHit) t.cacheHits++;
  statsData.tools[tool] = t;
  // Журнал последних вызовов (для token_stats / будущего UI).
  const list = Array.isArray(statsData.recent) ? statsData.recent : [];
  list.unshift({
    tool,
    detail: String(detail || "").slice(0, 240),
    savedChars: Math.max(0, Math.round(savedChars)),
    at: Date.now(),
  });
  if (list.length > RECENT_MAX) list.length = RECENT_MAX;
  statsData.recent = list;
  statsData.updatedAt = Date.now();
  schedulePersist(dataDirFromCtx);
}

// Внешняя запись использования инструмента (обёртка agentExecute в
// agent-tools.js): статистика для ВСЕХ инструментов, кроме умных —
// они пишут статистику внутри себя. У обычных saved=0 (они не экономят),
// учитываются только вызовы и выданные символы.
export async function recordToolUsage(appRoot, tool, servedChars, detail = "") {
  dataDirFromCtx = appRoot || "";
  await loadState(appRoot);
  recordStat(
    String(tool || "unknown"),
    0,
    servedChars,
    false,
    String(detail || "").slice(0, 240),
  );
}

// ═══ Утилиты рендера ═══
function splitLines(text) {
  const norm = String(text == null ? "" : text).replace(/\r\n?/g, "\n");
  if (!norm.length) return { norm: "", lines: [] };
  const lines = norm.split("\n");
  if (lines.length && lines[lines.length - 1] === "") lines.pop();
  return { norm, lines };
}

function isCommentLine(line, ext) {
  const t = line.trim();
  if (!t) return false;
  const pyLike =
    "py rb sh bash zsh fish pl pm r yml yaml toml ini cfg conf properties dockerfile makefile cmake tf hcl mjs cjs jsx tsx ts js json5 mdc md".split(
      " ",
    );
  if (pyLike.includes(ext)) {
    if (t.startsWith("#!")) return false;
    return t.startsWith("#");
  }
  if (ext === "sql" || ext === "lua") return t.startsWith("--");
  if (["html", "htm", "xml", "svg", "vue", "svelte"].includes(ext)) {
    return t.startsWith("<!--");
  }
  if (["css", "scss", "sass", "less"].includes(ext)) {
    return t.startsWith("/*") || t.startsWith("*");
  }
  if (ext === "smali") return t.startsWith("#");
  return t.startsWith("//") || t.startsWith("/*");
}

// Компактный рендер строк: «N|текст», пустые строки пропускаются.
// Возвращает { text, chars, nextLine } — nextLine = первая непоказанная строка.
function renderLines(lines, startIdx, endIdx, opts = {}) {
  const out = [];
  let chars = 0;
  const maxChars = opts.maxChars || TS_MAX_SERVED;
  const stripBlank = opts.stripBlankLines !== false;
  const stripComments = opts.stripComments === true;
  const ext = opts.ext || "";
  let nextLine = -1;
  for (let i = startIdx; i <= endIdx && i < lines.length; i++) {
    const line = lines[i];
    if (stripBlank && line.trim() === "") continue;
    if (stripComments && isCommentLine(line, ext)) continue;
    const piece = i + 1 + "|" + line;
    if (chars + piece.length + 1 > maxChars) {
      nextLine = i + 1;
      break;
    }
    out.push(piece);
    chars += piece.length + 1;
  }
  return { text: out.join("\n"), chars, nextLine };
}

// ═══ Outline: паттерны символов по расширениям ═══
const OUTLINE_STOP = new Set(
  "if for while switch catch return function await new else typeof super this case do try with throw delete void yield import export from const let var class def func fun fn async".split(
    " ",
  ),
);

function outlinePatterns(ext) {
  const js = [
    /^\s*(?:export\s+)?(?:default\s+)?(?:declare\s+)?(?:abstract\s+)?(?:async\s+)?function\*?\s+([A-Za-z_$][\w$]*)/,
    /^\s*(?:export\s+)?(?:default\s+)?(?:declare\s+)?(?:abstract\s+)?class\s+([A-Za-z_$][\w$]*)/,
    /^\s*(?:export\s+)?(?:declare\s+)?interface\s+([A-Za-z_$][\w$]*)/,
    /^\s*(?:export\s+)?(?:declare\s+)?type\s+([A-Za-z_$][\w$]*)\s*[=<]/,
    /^\s*(?:export\s+)?(?:declare\s+)?(?:const\s+)?enum\s+([A-Za-z_$][\w$]*)/,
    /^\s*(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*=>/,
    /^\s*(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s+)?function/,
    /^\s{2,}(?:(?:public|private|protected|static|async|readonly|override|get|set)\s+)*([A-Za-z_$][\w$]*)\s*\([^)]*\)\s*(?::\s*[^{]+)?\{\s*$/,
  ];
  const py = [/^\s*(?:async\s+)?def\s+([A-Za-z_]\w*)\s*\(/, /^\s*class\s+([A-Za-z_]\w*)/];
  const jvm = [
    /^\s*(?:(?:public|private|protected|internal|static|final|abstract|open|override|suspend|sealed|data|inline|operator|infix|tailrec|external|lateinit|const)\s+)*(?:fun|class|interface|object|enum\s+class|data\s+class|sealed\s+class|record)\s+([A-Za-z_]\w*)/,
    /^\s*(?:(?:public|private|protected|static|final|abstract|synchronized|native|default)\s+)+[\w<>\[\],.? ]+\s+([A-Za-z_]\w*)\s*\([^;]*\)\s*(?:throws [\w, .]+)?\{/,
  ];
  const go = [
    /^\s*func\s+(?:\([^)]*\)\s*)?([A-Za-z_]\w*)\s*\(/,
    /^\s*type\s+([A-Za-z_]\w*)\s+(?:struct|interface)\b/,
  ];
  const rust = [
    /^\s*(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?(?:unsafe\s+)?(?:const\s+)?(?:fn|struct|enum|trait|impl)\s+([A-Za-z_]\w*)/,
  ];
  const cpp = [
    /^\s*(?:(?:static|inline|virtual|extern|const|unsigned|signed|long|short|struct|enum|class)\s+)*[A-Za-z_][\w:<>*&]*\s+([A-Za-z_]\w*)\s*\([^;]*\)\s*(?:const\s*)?\{/,
    /^\s*(?:class|struct|enum|namespace)\s+([A-Za-z_]\w*)/,
  ];
  const css = [/^([#.@:a-zA-Z][^{]*)\{/];
  const fallback = [
    /^\s*(?:export\s+)?(?:async\s+)?(?:function|class|def|func|fun|fn|interface|struct|enum|type|object)\s+([A-Za-z_]\w*)/,
  ];
  if ("js jsx ts tsx mjs cjs vue svelte astro".split(" ").includes(ext)) return js;
  if (ext === "py") return py;
  if ("kt kts java scala groovy".split(" ").includes(ext)) return jvm;
  if (ext === "go") return go;
  if (ext === "rs") return rust;
  if ("c h cc cpp cxx hpp hh m mm".split(" ").includes(ext)) return cpp;
  if ("css scss sass less".split(" ").includes(ext)) return css;
  return fallback;
}

function outlineSymbols(lines, ext, maxSymbols) {
  const items = [];
  let truncated = false;
  const limit = maxSymbols || OUTLINE_DEFAULT_SYMBOLS;
  // smali обрабатываем отдельно (.class / .method).
  if (ext === "smali") {
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (!line || line.length > 400) continue;
      const t = line.trim();
      if (t.startsWith(".class")) {
        const name = t
          .replace(/^\.class\s+(?:(?:public|final|synthetic|abstract)\s+)*/, "")
          .replace(/;$/, "");
        items.push({ line: i + 1, text: ".class " + name });
        if (items.length >= limit) truncated = true;
        continue;
      }
      if (t.startsWith(".method")) {
        let rest = t.slice(8);
        rest = rest.replace(/\(.*$/, "");
        const parts = rest.trim().split(/\s+/);
        let name = parts.pop() || "";
        if (!name || /^[<(]/.test(name)) name = "<init>";
        items.push({ line: i + 1, text: ".method " + name });
        if (items.length >= limit) truncated = true;
        continue;
      }
    }
    return { items, truncated };
  }
  const patterns = outlinePatterns(ext);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line || line.length > 400) continue;
    for (let p = 0; p < patterns.length; p++) {
      const m = patterns[p].exec(line);
      if (!m) continue;
      const name = m[1] || m[2];
      if (!name || OUTLINE_STOP.has(name)) break;
      const text = line.trim().replace(/\s+/g, " ").slice(0, 150);
      items.push({ line: i + 1, text });
      if (items.length >= limit) truncated = true;
      break;
    }
    if (truncated) break;
  }
  return { items, truncated };
}

function buildFileOutline(relPath, lines, ext, opts = {}) {
  const sym = outlineSymbols(lines, ext, opts.maxSymbols);
  const out = [];
  out.push(`Структура ${relPath}: ${lines.length} строк.`);
  for (const it of sym.items) out.push(`L${it.line}: ${it.text}`);
  if (sym.truncated) out.push(`… (показаны первые ${sym.items.length} символов)`);
  if (!sym.items.length) out.push("(структурных символов не найдено)");
  return out.join("\n");
}

// ═══ Diff (общий префикс/суффикс + один центральный блок изменений) ═══
function diffLines(oldLines, newLines) {
  let p = 0;
  const minLen = Math.min(oldLines.length, newLines.length);
  while (p < minLen && oldLines[p] === newLines[p]) p++;
  let q = 0;
  while (
    q < minLen - p &&
    oldLines[oldLines.length - 1 - q] === newLines[newLines.length - 1 - q]
  ) {
    q++;
  }
  const aMid = oldLines.slice(p, oldLines.length - q);
  const bMid = newLines.slice(p, newLines.length - q);
  if (!aMid.length && !bMid.length) return null; // идентичны
  const out = [`@@ изменение около строки ${p + 1} @@`];
  let chars = out[0].length;
  let dropped = 0;
  const pushLine = (prefix, n, line) => {
    const piece = prefix + n + "|" + line.slice(0, 300);
    if (chars + piece.length + 1 > DIFF_MAX_CHARS) {
      dropped++;
      return false;
    }
    out.push(piece);
    chars += piece.length + 1;
    return true;
  };
  for (let i = 0; i < aMid.length; i++) {
    if (!pushLine("-", p + i + 1, aMid[i])) break;
  }
  for (let i = 0; i < bMid.length; i++) {
    if (!pushLine("+", p + i + 1, bMid[i])) break;
  }
  if (dropped > 0) out.push(`… (опущено строк: ${dropped})`);
  return out.join("\n");
}
// ═══ Инструменты ═══

async function fileSig(root, relPath) {
  const full = resolveInsideRoot(root, relPath);
  const s = await stat(full);
  return `${s.mtimeMs}:${s.size}`;
}

function rememberContent(relPath, entry) {
  memReadCache.set(relPath, entry);
  // LRU-эвикция по вставке (Map порядок = порядок вставки).
  while (memReadCache.size > MEM_CACHE_MAX_FILES) {
    const oldest = memReadCache.keys().next().value;
    memReadCache.delete(oldest);
  }
}

async function toolSmartRead(root, action, ctx) {
  dataDirFromCtx = ctx.appRoot || "";
  await loadState(ctx.appRoot);
  const relPath = String(action.path || "").trim();
  if (!relPath) throw new Error("smart_read: укажите path.");
  const mode = ["auto", "full", "slice", "outline"].includes(action.mode)
    ? action.mode
    : "auto";
  const content = await readFileInRoot(root, relPath);
  const { lines, norm } = splitLines(content);
  const ext = path.extname(relPath).toLowerCase().replace(/^\./, "");
  const rawLen = norm.length;
  const naive = Math.min(rawLen, TS_MAX_SERVED); // сколько стоил бы обычный read_file
  let sig = null;
  try {
    sig = await fileSig(root, relPath);
  } catch {}

  const finish = (text, meta = {}, savedOverride = null) => {
    recordStat(
      "smart_read",
      savedOverride !== null ? savedOverride : naive - text.length,
      text.length,
      !!meta.unchanged,
      meta.unchanged
        ? "unchanged · " + relPath
        : meta.diff
          ? "diff · " + relPath
          : meta.outline
            ? "outline · " + relPath
            : "read · " + relPath,
    );
    return {
      text,
      meta: { action: "smart_read", path: relPath, ...meta },
    };
  };

  // ── unchanged: сигнатура совпала с прошлым чтением (даже из другой сессии) ──
  if (sig && readSignatures[relPath] === sig && mode !== "outline") {
    return finish(
      `[unchanged] ${relPath}: файл не изменялся с прошлого чтения (${lines.length} строк, ${rawLen} симв.). ` +
        `Содержимое уже есть в истории диалога — не читай заново. Для точного среза используй mode=slice с start/end.`,
      { unchanged: true },
      naive, // экономия ≈ весь «наивный» объём минус короткий ответ
    );
  }

  // ── diff: есть прошлое содержимое в памяти текущей сессии ──
  const cached = memReadCache.get(relPath);
  if (
    cached &&
    cached.content !== undefined &&
    mode !== "outline" &&
    mode !== "slice"
  ) {
    const diff = diffLines(cached.lines, lines);
    if (diff && diff.trim()) {
      const header =
        `[diff] ${relPath}: изменения с прошлого чтения. Формат: -старая строка / +новая строка (N|номер).\n`;
      return finish(header + diff, { diff: true });
    }
    // содержимое идентично, но mtime изменился → как unchanged
    return finish(
      `[unchanged] ${relPath}: содержимое не отличается от прошлого чтения (${lines.length} строк).`,
      { unchanged: true },
      naive,
    );
  }

  // ── outline ──
  if (
    mode === "outline" ||
    (mode === "auto" && (rawLen > TS_BIG_CHARS || lines.length > TS_BIG_LINES))
  ) {
    const outlineText = buildFileOutline(relPath, lines, ext, {
      maxSymbols: Number(action.maxSymbols) || OUTLINE_DEFAULT_SYMBOLS,
    });
    if (sig) readSignatures[relPath] = sig;
    rememberContent(relPath, { content, lines, ext, sig });
    await saveSignatures(ctx.appRoot);
    return finish(
      outlineText +
        `\n\n→ Точечный текст: smart_read mode=slice с start/end (всего строк ${lines.length}), полный — mode=full.`,
      { outline: true },
      naive - outlineText.length,
    );
  }

  // ── slice ──
  if (mode === "slice") {
    const start = Math.max(1, Number(action.start) || 1);
    const end = Math.min(lines.length, Number(action.end) || start + 400);
    const r = renderLines(lines, start - 1, end - 1, { ext });
    if (sig) readSignatures[relPath] = sig;
    rememberContent(relPath, { content, lines, ext, sig });
    await saveSignatures(ctx.appRoot);
    let text = `${relPath}, строки ${start}–${end} (всего ${lines.length}):\n${r.text}`;
    if (r.nextLine > 0 && r.nextLine <= end) {
      text += `\n\n⚠️ Бюджет символов: показаны строки до ${r.nextLine - 1}. Продолжение: mode=slice start=${r.nextLine}.`;
    }
    return finish(text, { slice: true });
  }

  // ── full / auto (обычный файл) ──
  const r = renderLines(lines, 0, lines.length - 1, { ext });
  if (sig) readSignatures[relPath] = sig;
  rememberContent(relPath, { content, lines, ext, sig });
  await saveSignatures(ctx.appRoot);
  let text = `${relPath} (${lines.length} строк, формат N|номер; пустые строки пропущены):\n${r.text}`;
  if (r.nextLine > 0) {
    text += `\n\n⚠️ Показаны строки до ${r.nextLine - 1} из ${lines.length} (бюджет ${TS_MAX_SERVED} симв.). Продолжение: mode=slice start=${r.nextLine}.`;
  } else {
    text += `\n\n✓ Файл показан полностью.`;
  }
  return finish(text, { full: r.nextLine <= 0 });
}

async function toolCodeOutline(root, action, ctx) {
  dataDirFromCtx = ctx.appRoot || "";
  await loadState(ctx.appRoot);
  const rel = String(action.path || ".").trim() || ".";
  const abs = resolveInsideRoot(root, rel);
  const st = await stat(abs);
  const naiveCost = 2_000; // грубая оценка: list_dir + первое чтение вместо outline

  if (st.isFile()) {
    const content = await readFileInRoot(root, rel);
    const { lines } = splitLines(content);
    const ext = path.extname(rel).toLowerCase().replace(/^\./, "");
    const text =
      buildFileOutline(rel, lines, ext, {
        maxSymbols: Number(action.maxSymbols) || OUTLINE_DEFAULT_SYMBOLS,
      }) +
      `\n\n→ Тело: read_file (или smart_read mode=slice для среза строк).`;
    recordStat(
      "code_outline",
      naiveCost - text.length,
      text.length,
      false,
      "outline · " + rel,
    );
    return { text, meta: { action: "code_outline", path: rel, outline: true } };
  }

  // Папка: компактная карта проекта (до 150 записей) + символы для файлов ≤200 КБ.
  const files = await listFiles(root);
  const prefix =
    rel === "." ? "" : rel.replace(/\\/g, "/").replace(/\/$/, "") + "/";
  const inScope = files.filter((f) => !prefix || f.path.startsWith(prefix));
  const out = [];
  let entries = 0;
  for (const f of inScope) {
    if (entries >= 150) {
      out.push(`… и ещё ${inScope.length - entries} файлов`);
      break;
    }
    const ext = path.extname(f.path).toLowerCase().replace(/^\./, "");
    let extra = "";
    if (f.size <= 200_000 && ext) {
      try {
        const content = await readFileInRoot(root, f.path);
        const { lines } = splitLines(content);
        const n = outlineSymbols(lines, ext, 999).items.length;
        if (n) extra = ` — ${n} симв.`;
      } catch {}
    }
    out.push(`${f.path} (${Math.round(f.size / 1024)} КБ${extra})`);
    entries++;
  }
  const text = `Карта ${rel} (${inScope.length} файлов):\n` + out.join("\n");
  recordStat(
    "code_outline",
    naiveCost * inScope.length - text.length,
    text.length,
    false,
    "карта · " + rel + " (" + inScope.length + " файлов)",
  );
  return { text, meta: { action: "code_outline", path: rel, dir: true } };
}
async function toolSmartSearch(root, action, ctx) {
  dataDirFromCtx = ctx.appRoot || "";
  await loadState(ctx.appRoot);
  const pattern = String(action.pattern || "");
  if (!pattern.trim()) throw new Error("smart_search: укажите pattern.");
  if (pattern.length > 500)
    throw new Error("smart_search: pattern слишком длинный (> 500 симв.)");
  // ReDoS-предохранители (те же, что у grep).
  if (/\((?:\?[:=!])?[^)]*[+*][^)]*\)[+*{]/.test(pattern)) {
    throw new Error("smart_search: потенциально опасная конструкция в pattern. Упростите.");
  }
  const flags = action.caseSensitive === true ? "" : "i";
  let re;
  try {
    re = new RegExp(pattern, flags);
  } catch (e) {
    throw new Error("Некорректная регулярка: " + e.message);
  }
  const sub = String(action.path || ".").replace(/\\/g, "/").replace(/\/$/, "");
  const matchers = (list) => {
    const items = String(list || "")
      .split(",")
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
    if (!items.length) return null;
    return (p) =>
      items.some((m) => p.toLowerCase().endsWith(m) || p.toLowerCase().includes(m));
  };
  const inc = matchers(action.include);
  const exc = matchers(action.exclude);
  const limit = Math.min(Number(action.limit) || SEARCH_MAX_MATCHES, 200);

  const cacheKey = [
    root,
    pattern,
    sub,
    action.include || "",
    action.exclude || "",
    limit,
    flags,
  ].join("\u0001");
  if (!toolSmartSearch._cache) toolSmartSearch._cache = new Map();
  const cache = toolSmartSearch._cache;

  const files = await listFiles(root);
  const candidates = files.filter((f) => {
    if (sub !== "." && !f.path.startsWith(sub + "/")) return false;
    if (inc && !inc(f.path)) return false;
    if (exc && exc(f.path)) return false;
    return true;
  });

  // Отпечаток набора файлов (path:size:mtime) для кэша.
  const fpParts = [];
  const matches = [];
  const perFile = new Map();
  let scanned = 0;
  for (const f of candidates) {
    if (scanned >= SEARCH_MAX_FILES_SCANNED || matches.length >= limit) break;
    let sigPart = `${f.path}:${f.size}`;
    try {
      const s = await stat(resolveInsideRoot(root, f.path));
      sigPart += `:${s.mtimeMs}`;
    } catch {}
    fpParts.push(sigPart);
    let content;
    try {
      content = await readFileInRoot(root, f.path);
    } catch {
      continue;
    }
    scanned++;
    const lines = content.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      if (!re.test(lines[i])) continue;
      if (!perFile.has(f.path)) perFile.set(f.path, []);
      perFile.get(f.path).push({
        lineNo: i + 1,
        text: lines[i].slice(0, SEARCH_MAX_LINE_LEN),
      });
      if (matches.length + perFile.size > limit) break;
    }
  }
  for (const [, arr] of perFile) {
    for (const m of arr.slice(0, limit)) {
      if (matches.length >= limit) break;
      matches.push(m);
    }
  }

  const fingerprint = fpParts.join("|");
  const cachedEntry = cache.get(cacheKey);
  if (cachedEntry && cachedEntry.fingerprint === fingerprint) {
    recordStat(
      "smart_search",
      cachedEntry.naiveChars,
      cachedEntry.text.length,
      true,
      "/" + pattern.slice(0, 60) + " · кэш",
    );
    return {
      text: "[cached] " + cachedEntry.text,
      meta: { action: "smart_search", cached: true, matches: cachedEntry.count },
    };
  }

  // Группировка по файлам.
  const grouped = new Map();
  for (const [p, arr] of perFile) {
    for (const m of arr) {
      if (!grouped.has(p)) grouped.set(p, []);
      grouped.get(p).push({ path: p, ...m });
    }
  }
  const body = [];
  for (const [p, arr] of grouped) {
    body.push(`### ${p} (${arr.length})`);
    for (const m of arr) body.push(`L${m.lineNo}: ${m.text}`);
  }
  let text =
    `smart_search "${pattern}" → ${matches.length} совпадений в ${grouped.size} файлах (просканировано ${scanned}):\n` +
    (body.length ? body.join("\n") : "(совпадений нет)") +
    (matches.length >= limit
      ? `\n\n⚠️ Достигнут лимит ${limit} совпадений — уточните pattern/path/include/exclude.`
      : "");
  // Оценка «наивной» стоимости полного grep-вывода (для статистики).
  const naiveChars = matches.length * (SEARCH_MAX_LINE_LEN + 10) + 200;
  cache.set(cacheKey, { fingerprint, text, count: matches.length, naiveChars });
  recordStat(
    "smart_search",
    Math.max(0, naiveChars - text.length),
    text.length,
    false,
    "/" + pattern.slice(0, 60) + " · " + matches.length + " совп.",
  );
  return { text, meta: { action: "smart_search", matches: matches.length } };
}

function toolTokenStats(action, ctx) {
  dataDirFromCtx = ctx.appRoot || "";
  void loadState(ctx.appRoot);
  const tools = (statsData && statsData.tools) || {};
  const names = Object.keys(tools);
  if (!names.length) {
    return {
      text: "Token Stats: данные пока пусты — инструменты smart_read/smart_search/code_outline ещё не вызывались.",
      meta: { action: "token_stats" },
    };
  }
  const lines = ["Token Stats (накопительно):"];
  let totalSaved = 0;
  let totalServed = 0;
  for (const n of names) {
    const t = tools[n];
    totalSaved += t.savedChars;
    totalServed += t.servedChars;
    lines.push(
      `${n}: вызовов ${t.calls}, сэкономлено ~${(t.savedChars / 1000).toFixed(1)}К симв., выдано ${(t.servedChars / 1000).toFixed(1)}К` +
        (t.cacheHits ? `, кэш-хитов ${t.cacheHits}` : ""),
    );
  }
  const eff =
    totalSaved + totalServed > 0
      ? Math.round((totalSaved / (totalSaved + totalServed)) * 100)
      : 0;
  lines.push(`Итого: сэкономлено ~${(totalSaved / 1000).toFixed(1)}К симв.; эффективность ${eff}%`);
  return { text: lines.join("\n"), meta: { action: "token_stats" } };
}

// ═══ Регистрация инструментов ═══
const _P = _strProp;

registerTool({
  name: "smart_read",
  schema: _toolSchema(
    "smart_read",
    "Кэширующее чтение файла ВМЕСТО read_file: повторное чтение неизменённого файла вернёт «unchanged» почти без токенов; изменённый — только diff; большой файл (auto) — структуру; точный срез — mode=slice со start/end (строки 1-based). Формат текста «N|строка», пустые строки пропускаются.",
    {
      path: _P("Путь файла относительно корня проекта"),
      mode: {
        type: "string",
        description: "auto (по умолчанию) | full | slice | outline",
      },
      start: { type: "number", description: "Первая строка среза (mode=slice)" },
      end: { type: "number", description: "Последняя строка среза (mode=slice)" },
      maxSymbols: { type: "number", description: "Лимит символов в outline" },
    },
    ["path"],
  ),
  run: toolSmartRead,
  validate: (a) => {
    if (!a || typeof a.path !== "string" || !a.path.trim()) {
      throw new Error('smart_read: поле path обязательно и должно быть непустой строкой.');
    }
  },
});

registerTool({
  name: "code_outline",
  schema: _toolSchema(
    "code_outline",
    "Структура файла (классы/функции/методы с номерами строк) БЕЗ тела кода. Перед чтением большого файла неизвестного размера — сначала этот инструмент. Для папки — компактная карта файлов.",
    {
      path: _P("Файл или папка (по умолчанию корень)"),
      maxSymbols: { type: "number", description: "Лимит символов (по умолчанию 120)" },
    },
  ),
  run: toolCodeOutline,
  validate: (a) => {
    if (a && a.path != null && typeof a.path !== "string") {
      throw new Error("code_outline: поле path должно быть строкой.");
    }
  },
});

registerTool({
  name: "smart_search",
  schema: _toolSchema(
    "smart_search",
    "Компактный поиск по содержимому ВМЕСТО grep: лимит совпадений, обрезка длинных строк, группировка по файлам. Повторный запрос при неизменных файлах вернёт «cached» почти без токенов.",
    {
      pattern: _P("Регулярное выражение или подстрока"),
      path: _P("Папка/файл поиска (по умолчанию корень)"),
      include: _P("Включить файлы (через запятую: суффиксы/подстроки, напр. .js,.css)"),
      exclude: _P("Исключить файлы (через запятую)"),
      limit: { type: "number", description: "Лимит совпадений (≤200, по умолчанию 60)" },
      caseSensitive: { type: "boolean", description: "Учитывать регистр" },
    },
    ["pattern"],
  ),
  run: toolSmartSearch,
  validate: (a) => {
    if (!a || typeof a.pattern !== "string" || !a.pattern.trim()) {
      throw new Error("smart_search: поле pattern обязательно и должно быть непустой строкой.");
    }
  },
});

registerTool({
  name: "token_stats",
  schema: _toolSchema(
    "token_stats",
    "Сводка экономии токенов Token Saver: вызовы, сэкономленные и выданные символы, кэш-хиты, эффективность %.",
    {},
  ),
  run: (root, action, ctx) => {
    void root;
    void action;
    return Promise.resolve(toolTokenStats(action, ctx));
  },
});