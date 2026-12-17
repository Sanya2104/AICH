// sources/server/selftest.js
// Встроенная самопроверка AICH. Работает БЕЗ окна (headless).
// Группы: syntax, assets, dom-contract, css, config, fs, search,
// npm, git, agent, plugins, boot.

import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

import {
  AI_PROVIDERS,
  MAX_READ_BYTES,
  MAX_SAVE_BYTES,
  IGNORE_DIRS,
  RUN_SHELL_BLOCKED_RE,
} from "./config.js";
import {
  listFiles,
  resolveInsideRoot,
  readFileInRoot,
  writeFileInRoot,
  fsCreateFileInRoot,
  fsDeleteInRoot,
} from "./fs.js";
import { searchInProject, replaceInFile } from "./search.js";
import { listNpmScripts } from "./npm.js";
import { getGitStatus } from "./git.js";
import { extractAction } from "./agent.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const APP_ROOT = path.resolve(__dirname, "..", "..");

// ─── Каркас ────────────────────────────────────────────────────────────────

class Report {
  constructor() {
    this.groups = [];
  }
  group(name) {
    const g = { name, checks: [] };
    this.groups.push(g);
    return {
      check: (name, ok, detail) =>
        g.checks.push({ name, ok: !!ok, detail: detail || "" }),
      skip: (name, reason) =>
        g.checks.push({ name, ok: true, skipped: true, detail: reason }),
      throw: async (name, fn) => {
        try {
          // await — на случай, если проверка использует динамический import
          const detail = await fn();
          g.checks.push({
            name,
            ok: detail === true || detail === undefined,
            detail: typeof detail === "string" ? detail : "",
          });
        } catch (e) {
          g.checks.push({ name, ok: false, detail: e.message });
        }
      },
    };
  }
  summarize() {
    let passed = 0,
      failed = 0,
      skipped = 0;
    const failures = [];
    for (const g of this.groups) {
      for (const c of g.checks) {
        if (c.skipped) skipped++;
        else if (c.ok) passed++;
        else {
          failed++;
          failures.push(`${g.name} → ${c.name}: ${c.detail}`);
        }
      }
    }
    return {
      ok: failed === 0,
      passed,
      failed,
      skipped,
      failures,
      groups: this.groups,
    };
  }
}

// ─── Утилиты ───────────────────────────────────────────────────────────────

function nodeCheck(file) {
  return new Promise((resolve) => {
    const p = spawn(process.execPath, ["--check", file], {
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let err = "";
    p.stderr.on("data", (c) => (err += c.toString()));
    p.on("error", (e) => resolve({ ok: false, err: e.message }));
    p.on("close", (code) =>
      resolve({ ok: code === 0, err: err.trim().split("\n")[0] || "" }),
    );
  });
}

function collectFiles(dir, ext, out = []) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const e of entries) {
    if (IGNORE_DIRS.has(e.name) || e.name.startsWith(".")) continue;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) collectFiles(full, ext, out);
    else if (e.isFile() && e.name.endsWith(ext)) out.push(full);
  }
  return out;
}

function collectJsFiles(dir, out = []) {
  return collectFiles(dir, ".js", out);
}
function collectCssFiles(dir, out = []) {
  return collectFiles(dir, ".css", out);
}
function collectHtmlFiles(dir, out = []) {
  return collectFiles(dir, ".html", out);
}

async function makeSandbox() {
  const dataDir = path.join(APP_ROOT, ".data");
  try {
    await fsp.mkdir(dataDir, { recursive: true });
  } catch {}
  const dir = await fsp.mkdtemp(path.join(dataDir, "selftest-"));
  return dir;
}

async function removeSandbox(dir) {
  try {
    await fsp.rm(dir, { recursive: true, force: true });
  } catch {}
}

// ─── Проверки ──────────────────────────────────────────────────────────────

async function checkSyntax(r) {
  const g = r.group("syntax");
  const files = [
    path.join(APP_ROOT, "index.js"),
    ...collectJsFiles(path.join(APP_ROOT, "sources")),
  ];
  const bad = [];
  for (const f of files) {
    const res = await nodeCheck(f);
    if (!res.ok) bad.push(`${path.relative(APP_ROOT, f)}: ${res.err}`);
  }
  g.check(
    `node --check (${files.length} файлов)`,
    bad.length === 0,
    bad.slice(0, 5).join(" | "),
  );
}

async function checkAssets(r) {
  const g = r.group("assets");
  let html;
  try {
    html = await fsp.readFile(path.join(APP_ROOT, "index.html"), "utf-8");
  } catch (e) {
    g.check("index.html читается", false, e.message);
    return;
  }
  g.check("index.html читается", true);

  // Все локальные src/href должны существовать
  const refs = [];
  for (const m of html.matchAll(/(?:src|href)="([^"]+)"/g)) {
    const u = m[1];
    if (/^(https?:|data:|app:|mailto:|#|javascript:)/i.test(u)) continue;
    refs.push(u.split("?")[0].split("#")[0]);
  }
  const missing = [];
  for (const ref of refs) {
    if (!ref) continue;
    if (!fs.existsSync(path.resolve(APP_ROOT, ref))) missing.push(ref);
  }
  g.check(
    `локальные ресурсы (${refs.length})`,
    missing.length === 0,
    missing.slice(0, 5).join(", "),
  );

  // Версии кэша ?v=N — только числа (иначе WebView отдаст старый кэш)
  const badVer = [];
  for (const m of html.matchAll(/[?&]v=([^"\s]+)/g)) {
    if (!/^\d+$/.test(m[1])) badVer.push(m[0]);
  }
  g.check("версии ?v=N числовые", badVer.length === 0, badVer.join(", "));

  // Баланс <script>/<style>
  const openScript = (html.match(/<script\b/g) || []).length;
  const closeScript = (html.match(/<\/script>/g) || []).length;
  g.check(
    "<script> сбалансированы",
    openScript === closeScript,
    `${openScript} vs ${closeScript}`,
  );
}

async function checkDomContract(r) {
  const g = r.group("dom-contract");
  let html;
  try {
    html = await fsp.readFile(path.join(APP_ROOT, "index.html"), "utf-8");
  } catch {
    g.skip("DOM-контракт", "index.html недоступен");
    return;
  }
  const htmlIds = new Set();
  for (const m of html.matchAll(/\bid="([^"]+)"/g)) htmlIds.add(m[1]);

  // id из plugin-html (sources/plugins/**/*.html) — тоже валидные.
  const pluginHtml = collectHtmlFiles(
    path.join(APP_ROOT, "sources", "plugins"),
  );
  for (const f of pluginHtml) {
    try {
      const src = fs.readFileSync(f, "utf-8");
      for (const m of src.matchAll(/\bid="([^"]+)"/g)) htmlIds.add(m[1]);
    } catch {}
  }

  // JS — все файлы под sources/ (включая плагины)
  const jsFiles = collectJsFiles(path.join(APP_ROOT, "sources"));

  const dynamicIds = new Set();
  for (const f of jsFiles) {
    const src = fs.readFileSync(f, "utf-8");
    for (const m of src.matchAll(/\bid\s*=\s*["'`]([A-Za-z][\w-]*)["'`]/g))
      dynamicIds.add(m[1]);
    for (const m of src.matchAll(/\.id\s*=\s*["'`]([A-Za-z][\w-]*)["'`]/g))
      dynamicIds.add(m[1]);
    for (const m of src.matchAll(
      /\b(?:makeNumberRow|makeRangeRow|makeSelectRow|makeRow|makeToggleRow)\(\s*"([A-Za-z][\w-]*)"/g,
    ))
      dynamicIds.add(m[1]);
    for (const m of src.matchAll(
      /\bsetAttribute\(\s*"id"\s*,\s*"([A-Za-z][\w-]*)"/g,
    ))
      dynamicIds.add(m[1]);
  }

  const usedIds = new Map();
  for (const f of jsFiles) {
    const src = fs.readFileSync(f, "utf-8");
    for (const m of src.matchAll(/getElementById\(\s*"([^"]+)"\s*\)/g)) {
      if (!usedIds.has(m[1])) usedIds.set(m[1], path.basename(f));
    }
    for (const m of src.matchAll(
      /querySelector(?:All)?\(\s*"#([A-Za-z][\w-]*)"/g,
    )) {
      if (!usedIds.has(m[1])) usedIds.set(m[1], path.basename(f));
    }
  }
  const missing = [];
  for (const [id, file] of usedIds) {
    if (htmlIds.has(id) || dynamicIds.has(id)) continue;
    missing.push(`${id} (${file})`);
  }
  g.check(
    `id из JS есть в HTML/plugin-html или создаются динамически (${usedIds.size} проверено)`,
    missing.length === 0,
    missing.slice(0, 8).join(", "),
  );
}

async function checkCss(r) {
  const g = r.group("css");
  const files = collectCssFiles(path.join(APP_ROOT, "sources"));
  const problems = [];
  for (const f of files) {
    const src = fs.readFileSync(f, "utf-8");
    // игнорируем содержимое url(...) и комментариев
    const clean = src
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/url\([^)]*\)/g, "url()");
    const open = (clean.match(/\{/g) || []).length;
    const close = (clean.match(/\}/g) || []).length;
    const name = path.relative(APP_ROOT, f);
    if (open !== close) problems.push(`${name}: скобок ${open}/ vs ${close}/}`);
    if (!src.trim()) problems.push(`${name}: пустой файл`);
  }
  g.check(
    `CSS (${files.length} файлов)`,
    problems.length === 0,
    problems.slice(0, 5).join(" | "),
  );
}

async function checkConfig(r) {
  const g = r.group("config");
  await g.throw("AI_PROVIDERS — массив", () => {
    if (!Array.isArray(AI_PROVIDERS)) return "AI_PROVIDERS не массив";
    if (!AI_PROVIDERS.length) return "AI_PROVIDERS пуст";
    const ids = new Set();
    const bad = [];
    for (const p of AI_PROVIDERS) {
      if (!p.id) bad.push("запись без id");
      else if (ids.has(p.id)) bad.push(`дубль id: ${p.id}`);
      else ids.add(p.id);
      if (!p.name) bad.push(`${p.id}: нет name`);
      if (p.id !== "freellmapi" && !p.endpoint)
        bad.push(`${p.id}: нет endpoint`);
      if (typeof p.priority !== "number")
        bad.push(`${p.id}: priority не число`);
    }
    if (bad.length) return bad.slice(0, 5).join("; ");
    return true;
  });
  await g.throw("константы лимитов", () => {
    if (!(MAX_READ_BYTES > 0)) return "MAX_READ_BYTES не задан";
    if (!(MAX_SAVE_BYTES > 0)) return "MAX_SAVE_BYTES не задан";
    if (!(IGNORE_DIRS instanceof Set) || !IGNORE_DIRS.size)
      return "IGNORE_DIRS пуст";
    return true;
  });
  await g.throw("RUN_SHELL_BLOCKED_RE блокирует опасное", () => {
    const dangerous = [
      "rm -rf /",
      "rm -rf / --no-preserve-root",
      ":(){ :|:& };:",
    ];
    const leaked = dangerous.filter((c) => !RUN_SHELL_BLOCKED_RE.test(c));
    if (leaked.length) return "не блокируется: " + leaked.join(", ");
    return true;
  });
  // Промпт агента должен перечислять ВСЕ действия, которые реально умеет agentExecute.
  // Рассинхронизация = модель шлёт действие, которое сервер отвергает.
  await g.throw("промпт перечисляет все действия агента", async () => {
    const { AGENT_SYSTEM_PROMPT } = await import("./config.js");
    const known = [
      "read_file",
      "recall_file",
      "list_dir",
      "grep",
      "run_shell",
      "apply_patch",
      "write_file",
      "verify_syntax",
      "selftest",
      "done",
    ];
    const missing = known.filter((a) => !AGENT_SYSTEM_PROMPT.includes(a));
    if (missing.length) return "не описаны в промпте: " + missing.join(", ");
    return true;
  });
  await g.throw("AGENT_SYSTEM_PROMPT не пустой", async () => {
    const { AGENT_SYSTEM_PROMPT } = await import("./config.js");
    if (typeof AGENT_SYSTEM_PROMPT !== "string") return "не строка";
    if (AGENT_SYSTEM_PROMPT.length < 500)
      return "подозрительно короткий: " + AGENT_SYSTEM_PROMPT.length;
    return true;
  });
}

async function checkFs(r) {
  const g = r.group("fs");
  const sandbox = await makeSandbox();
  try {
    await fsp.writeFile(path.join(sandbox, "a.txt"), "hello", "utf-8");
    await fsp.mkdir(path.join(sandbox, "sub"), { recursive: true });
    await fsp.writeFile(
      path.join(sandbox, "sub", "b.js"),
      "const x=1;",
      "utf-8",
    );

    const list = await listFiles(sandbox);
    const paths = list.map((f) => f.path).sort();
    g.check(
      "listFiles находит файлы",
      paths.includes("a.txt") && paths.includes("sub/b.js"),
      paths.join(", "),
    );

    const content = await readFileInRoot(sandbox, "a.txt");
    g.check("readFileInRoot читает", content === "hello", content);

    await writeFileInRoot(sandbox, "a.txt", "world");
    g.check(
      "writeFileInRoot пишет",
      (await readFileInRoot(sandbox, "a.txt")) === "world",
    );

    let traversalBlocked = false;
    try {
      resolveInsideRoot(sandbox, "../../etc/passwd");
    } catch {
      traversalBlocked = true;
    }
    g.check("resolveInsideRoot блокирует ../", traversalBlocked);

    let binaryBlocked = false;
    try {
      await fsp.writeFile(path.join(sandbox, "img.png"), "x");
      await readFileInRoot(sandbox, "img.png");
    } catch {
      binaryBlocked = true;
    }
    g.check("бинарные файлы не читаются как текст", binaryBlocked);

    await fsCreateFileInRoot(sandbox, "new/c.txt", "c").catch(async (e) => {
      // родитель должен существовать — создаём и повторяем
      if (/Родительская папка/.test(e.message)) {
        await fsp.mkdir(path.join(sandbox, "new"), { recursive: true });
        await fsCreateFileInRoot(sandbox, "new/c.txt", "c");
      } else throw e;
    });
    g.check(
      "создание файла с каталогом",
      fs.existsSync(path.join(sandbox, "new", "c.txt")),
    );

    let dupBlocked = false;
    try {
      await fsCreateFileInRoot(sandbox, "new/c.txt", "c");
    } catch {
      dupBlocked = true;
    }
    g.check("дубликат файла отклоняется", dupBlocked);

    await fsDeleteInRoot(sandbox, "new");
    g.check("удаление каталога", !fs.existsSync(path.join(sandbox, "new")));
  } finally {
    await removeSandbox(sandbox);
  }
}

async function checkSearch(r) {
  const g = r.group("search");
  const sandbox = await makeSandbox();
  try {
    await fsp.writeFile(
      path.join(sandbox, "code.js"),
      "const alpha = 1;\nconst beta = 2;\n// alpha again\n",
      "utf-8",
    );
    const res = await searchInProject(sandbox, "alpha");
    g.check(
      "по нахождению 2 совпадения",
      res.results.length === 2,
      `найдено ${res.results.length}`,
    );

    const re = await searchInProject(sandbox, "al..a", { useRegex: true });
    g.check(
      "поиск регулярным выражением",
      re.results.length === 2,
      `найдено ${re.results.length}`,
    );

    const rep = await replaceInFile(sandbox, "code.js", "alpha", "ALPHA");
    g.check("замена в файле", rep.count === 2, `count=${rep.count}`);
    const after = await readFileInRoot(sandbox, "code.js");
    g.check(
      "запись после замены",
      after.includes("ALPHA") && !after.includes("alpha"),
    );

    // Замена не должна ломать $-последовательности в не-regex режиме
    await replaceInFile(sandbox, "code.js", "ALPHA", "$&1");
    const afterDollar = await readFileInRoot(sandbox, "code.js");
    g.check(
      "$ не интерпретируется в обычном режиме",
      afterDollar.includes("$&1"),
      afterDollar.split("\n")[0],
    );
  } finally {
    await removeSandbox(sandbox);
  }
}

async function checkNpm(r) {
  const g = r.group("npm");
  const info = await listNpmScripts(APP_ROOT);
  g.check("package.json читается", info.found, info.error || "");
  if (!info.found) return;
  g.check(
    "есть скрипт start",
    info.scripts.some((s) => s.name === "start"),
    info.scripts.map((s) => s.name).join(", "),
  );
  g.check(
    "есть скрипт test (самопроверка)",
    info.scripts.some((s) => s.name === "test"),
    'добавьте "test" в package.json',
  );
}

async function checkGit(r) {
  const g = r.group("git");
  try {
    await fsp.access(path.join(APP_ROOT, ".git"));
  } catch {
    g.skip("git status", "проект не в git — пропущено");
    return;
  }
  try {
    const st = await getGitStatus(APP_ROOT);
    g.check(
      "git status отвечает",
      st && typeof st === "object",
      st && st.error ? st.error : "",
    );
  } catch (e) {
    g.check("git status отвечает", false, e.message);
  }
}

async function checkAgent(r) {
  const g = r.group("agent");
  await g.throw("извлечение действия из чистого JSON", () => {
    const a = extractAction('{"action":"read_file","path":"index.html"}');
    if (!a || a.action !== "read_file") return "не распознал read_file";
    return true;
  });
  await g.throw("извлечение действия из markdown-обёртки", () => {
    const a = extractAction(
      'Вот результат:\n```json\n{"action":"done","message":"ok"}\n```\nГотово.',
    );
    if (!a || a.action !== "done") return "не распознал done в ```json";
    return true;
  });
  await g.throw("отказ на мусор", () => {
    try {
      const a = extractAction("просто текст без действия");
      return a && a.action ? "мусор принят за действие: " + a.action : true;
    } catch (e) {
      // Ожидаемое поведение — явная ошибка, а не тихое действие
      if (/вернула текст вместо JSON/.test(e.message)) return true;
      throw e;
    }
  });
  await g.throw("формы recall_file с offset/limit парсятся", () => {
    const a = extractAction(
      '{"action":"recall_file","path":"sources/js/chat.js","offset":12000,"limit":12000}',
    );
    if (!a || a.action !== "recall_file") return "не распознал recall_file";
    if (a.offset !== 12000) return "offset потерян: " + a.offset;
    if (a.limit !== 12000) return "limit потерян: " + a.limit;
    return true;
  });
}

async function checkPlugins(r) {
  const g = r.group("plugins");
  let registry;
  try {
    registry = await import("./plugin-registry.js");
    await registry.ensurePluginsLoaded();
  } catch (e) {
    g.check("plugin-registry загружен", false, e.message);
    return;
  }
  g.check("plugin-registry загружен", true);

  const manifests = registry.listPluginManifests();
  g.check(
    `плагинов найдено (${manifests.length})`,
    manifests.length > 0,
    manifests.length === 0 ? "sources/plugins/ пуст или без манифестов" : "",
  );

  const bad = [];
  for (const m of manifests) {
    if (!m.id) bad.push("manifest без id");
    else {
      if (!m.name) bad.push(`${m.id}: нет name`);
      if (!m.section) bad.push(`${m.id}: нет section`);
    }
  }
  g.check("манифесты валидны", bad.length === 0, bad.slice(0, 5).join("; "));

  const missing = [];
  for (const m of manifests) {
    const dir = path.join(APP_ROOT, "sources", "plugins", m.id);
    const files = [
      ...(m.styles || []),
      m.html,
      ...(Array.isArray(m.entry) ? m.entry : [m.entry]),
      m.backend,
    ].filter(Boolean);
    for (const rel of files) {
      const full = path.join(dir, rel);
      if (!fs.existsSync(full)) missing.push(`${m.id}: ${rel}`);
    }
  }
  g.check(
    "файлы плагинов существуют",
    missing.length === 0,
    missing.slice(0, 5).join(", "),
  );

  // Проверка IPC-коллизий: манифест объявляет ipcActions, backend их реализует.
  // Утилита: список уже занятых ядром actions (ключевые, чтобы не гонять switch)
  const CORE_ACTIONS = new Set([
    "pick-folder",
    "pick-file",
    "close-app",
    "list-files",
    "read-file",
    "read-image",
    "read-absolute-file",
    "read-absolute-image",
    "save-absolute-file",
    "save-file",
    "fs-mkdir",
    "fs-create-file",
    "fs-rename",
    "fs-delete",
    "fs-copy",
    "watch-project",
    "unwatch-project",
    "search-in-project",
    "replace-in-file",
    "replace-in-project",
    "summarize-chat",
    "is-self-edit",
    "restart-app",
    "ask-ai",
    "analyze-project",
    "analyze-project-full",
    "cancel-analysis",
    "agent-step",
    "agent-execute",
    "git-status",
    "git-diff",
    "git-log",
    "git-commit",
    "git-sync",
    "npm-scripts-list",
    "npm-run-script",
    "npm-stop-script",
    "selftest",
    "providers-status",
    "providers-ping",
    "ai-logs-get",
    "ai-logs-clear",
    "plugins-list",
    "plugin-file",
  ]);
  const collisions = [];
  for (const m of manifests) {
    for (const act of m.ipcActions || []) {
      if (CORE_ACTIONS.has(act)) collisions.push(`${m.id}: ${act}`);
    }
  }
  g.check(
    "ipcActions не пересекаются с ядром",
    collisions.length === 0,
    collisions.join(", "),
  );
}

async function checkBoot(r) {
  const g = r.group("boot");
  // Серверные модули должны импортироваться без окна — это аварийный путь восстановления
  const mods = [
    "./config.js",
    "./ai.js",
    "./fs.js",
    "./search.js",
    "./npm.js",
    "./git.js",
    "./agent.js",
    "./analysis.js",
    "./watcher.js",
    "./plugin-registry.js",
  ];
  const bad = [];
  for (const m of mods) {
    try {
      await import(new URL(m, import.meta.url).href);
    } catch (e) {
      bad.push(`${m}: ${e.message}`);
    }
  }
  g.check(
    "импорт server-модулей без WebView",
    bad.length === 0,
    bad.slice(0, 3).join(" | "),
  );
  // agentMaxSteps живёт в настройках IDE и создаётся динамически — проверим, что рендер-функция на месте
  g.check(
    "динамический рендер настроек ИИ",
    fs.existsSync(path.join(APP_ROOT, "sources", "js", "ide-settings.js")),
  );
}

// ─── Публичный API ─────────────────────────────────────────────────────────

export async function runSelftest(options = {}) {
  const r = new Report();
  const steps = [
    ["syntax", checkSyntax],
    ["assets", checkAssets],
    ["dom-contract", checkDomContract],
    ["css", checkCss],
    ["config", checkConfig],
    ["fs", checkFs],
    ["search", checkSearch],
    ["npm", checkNpm],
    ["git", checkGit],
    ["agent", checkAgent],
    ["plugins", checkPlugins],
    ["boot", checkBoot],
  ];
  const only = options.only ? String(options.only).split(",") : null;
  for (const [name, fn] of steps) {
    if (only && !only.includes(name)) continue;
    try {
      await fn(r);
    } catch (e) {
      const g = r.group(name);
      g.check("проверка завершилась без исключения", false, e.message);
    }
  }
  return r.summarize();
}

// ─── Читаемый вывод ────────────────────────────────────────────────────────

export function formatSelftest(report) {
  const lines = [];
  for (const g of report.groups) {
    lines.push(`▌ ${g.name}`);
    for (const c of g.checks) {
      if (c.skipped) lines.push(`  ○ ${c.name} — пропущено (${c.detail})`);
      else if (c.ok) lines.push(`  ✓ ${c.name}`);
      else lines.push(`  ✗ ${c.name}${c.detail ? " — " + c.detail : ""}`);
    }
  }
  lines.push("");
  lines.push(
    `Итого: ${report.passed} пройдено, ${report.failed} провалено, ${report.skipped} пропущено.`,
  );
  if (!report.ok) {
    lines.push("");
    lines.push("ПРОВАЛЫ:");
    for (const f of report.failures) lines.push("  • " + f);
  }
  return lines.join("\n");
}
