// sources/plugins/git/backend/index.js
// Backend плагина Git — перенос sources/server/git.js.
// Регистрирует IPC: git-status, git-diff, git-log, git-commit, git-sync, git-discard.

import { execFile } from "node:child_process";
import { promisify } from "node:util";
import path from "node:path";
import { readFile, stat, open, unlink, rm } from "node:fs/promises";

const execFileP = promisify(execFile);

const GIT_TIMEOUT_MS = 15_000;
const GIT_MAX_BUFFER = 8 * 1024 * 1024;

async function gitRun(root, args) {
  return execFileP("git", ["-c", "core.quotepath=false", ...args], {
    cwd: root,
    windowsHide: true,
    timeout: GIT_TIMEOUT_MS,
    maxBuffer: GIT_MAX_BUFFER,
  });
}

let _gitAvailabilityCache = null;
async function checkGitAvailable() {
  if (_gitAvailabilityCache !== null) return _gitAvailabilityCache;
  try {
    await execFileP("git", ["--version"], { windowsHide: true, timeout: 5000 });
    _gitAvailabilityCache = true;
  } catch {
    _gitAvailabilityCache = false;
  }
  return _gitAvailabilityCache;
}

async function isGitRepo(root) {
  try {
    await gitRun(root, ["rev-parse", "--is-inside-work-tree"]);
    return true;
  } catch {
    return false;
  }
}

async function getBranch(root) {
  try {
    const { stdout } = await gitRun(root, [
      "rev-parse",
      "--abbrev-ref",
      "HEAD",
    ]);
    return stdout.trim() || "(no branch)";
  } catch {
    return "(no commits yet)";
  }
}

async function getGitSyncInfo(root) {
  const info = {
    hasRemote: false,
    hasUpstream: false,
    ahead: 0,
    behind: 0,
    unpushed: 0,
  };
  try {
    const r = await gitRun(root, ["remote"]);
    info.hasRemote = !!r.stdout.trim();
  } catch {
    return info;
  }
  if (!info.hasRemote) return info;
  try {
    const u = await gitRun(root, [
      "rev-parse",
      "--abbrev-ref",
      "--symbolic-full-name",
      "@{u}",
    ]);
    info.hasUpstream = !!u.stdout.trim();
  } catch {
    info.hasUpstream = false;
  }
  try {
    if (info.hasUpstream) {
      const a = await gitRun(root, ["rev-list", "--count", "@{u}..HEAD"]);
      info.ahead = parseInt(a.stdout.trim(), 10) || 0;
      const b = await gitRun(root, ["rev-list", "--count", "HEAD..@{u}"]);
      info.behind = parseInt(b.stdout.trim(), 10) || 0;
    } else {
      const c = await gitRun(root, [
        "rev-list",
        "--count",
        "--all",
        "--not",
        "--remotes",
      ]);
      info.unpushed = parseInt(c.stdout.trim(), 10) || 0;
    }
  } catch {}
  return info;
}

function parsePorcelainStatus(porcelain) {
  const files = [];
  for (const raw of porcelain.split("\n")) {
    if (!raw) continue;
    const xy = raw.slice(0, 2);
    let p = raw.slice(3);
    if (p.includes(" -> ")) p = p.split(" -> ").pop();
    let status;
    if (xy === "??") status = "?";
    else status = xy[0] !== " " ? xy[0] : xy[1];
    files.push({ path: p, status });
  }
  return files;
}

async function applyNumstat(root, files) {
  let stdout;
  try {
    // -M: переименования видны в numstat даже при diff.renames=false.
    stdout = (await gitRun(root, ["diff", "--numstat", "-M", "HEAD"])).stdout;
  } catch {
    return;
  }
  const map = {};
  for (const line of stdout.split("\n")) {
    if (!line) continue;
    const parts = line.split("\t");
    if (parts.length !== 3) continue;
    const stats = {
      additions: parseInt(parts[0], 10) || 0,
      deletions: parseInt(parts[1], 10) || 0,
    };
    // Обычный путь.
    map[parts[2]] = stats;
    // Переименования: numstat отдаёт ключ вида "old => new" (или
    // "dir/{old => new}/file"), а porcelain status использует путь НОВОЙ
    // стороны. Маппим статистику и на новый путь, иначе R-файлы остаются
    // без +/− цифр. Brace-форма: префикс и суффикс {…} склеиваются.
    if (parts[2].includes(" => ")) {
      let newPath = parts[2].slice(parts[2].lastIndexOf(" => ") + 4);
      if (newPath.endsWith("}")) newPath = newPath.slice(0, -1);
      const braceOpen = parts[2].lastIndexOf("{");
      if (braceOpen >= 0) {
        // dir/{old => new}/file → dir/ + new + /file
        const prefix = parts[2].slice(0, braceOpen);
        const suffix = parts[2].slice(parts[2].lastIndexOf(" => ") + 4);
        const suffixPath = suffix.endsWith("}")
          ? suffix.slice(suffix.indexOf("}") + 1)
          : "";
        newPath = prefix + newPath + suffixPath;
      }
      if (newPath && !map[newPath]) map[newPath] = stats;
    }
  }
  for (const f of files) {
    if (map[f.path]) {
      f.additions = map[f.path].additions;
      f.deletions = map[f.path].deletions;
    }
  }
}

async function getGitStatus(root) {
  if (!root) throw new Error("Не указан корень проекта");
  const gitAvailable = await checkGitAvailable();
  const base = {
    isRepo: false,
    branch: "",
    files: [],
    gitAvailable,
    hasRemote: false,
    hasUpstream: false,
    ahead: 0,
    behind: 0,
    unpushed: 0,
  };
  if (!gitAvailable) return base;
  if (!(await isGitRepo(root))) return base;
  const branch = await getBranch(root);
  const { stdout: porcelain } = await gitRun(root, [
    "status",
    "--porcelain",
    "-uall",
  ]);
  const files = parsePorcelainStatus(porcelain);
  await applyNumstat(root, files);
  files.sort((a, b) => a.path.localeCompare(b.path));
  const sync = await getGitSyncInfo(root);
  return {
    isRepo: true,
    branch,
    files,
    gitAvailable: true,
    ...sync,
  };
}

function buildUntrackedDiff(content) {
  if (!content) return "";
  const lines = content.split("\n");
  return (
    `@@ -0,0 +1,${lines.length} @@\n` + lines.map((l) => "+" + l).join("\n")
  );
}

async function getGitDiff(root, relPath) {
  if (!root) throw new Error("Не указан корень проекта");
  if (!relPath) throw new Error("Не указан путь файла");
  if (!(await checkGitAvailable())) return "";
  if (!(await isGitRepo(root))) return "";

  let isTracked = false;
  try {
    await gitRun(root, ["ls-files", "--error-unmatch", "--", relPath]);
    isTracked = true;
  } catch {}

  if (isTracked) {
    for (const args of [
      ["diff", "--no-color", "HEAD", "--", relPath],
      ["diff", "--no-color", "--cached", "--", relPath],
      ["diff", "--no-color", "--", relPath],
    ]) {
      try {
        const { stdout } = await gitRun(root, args);
        if (stdout.trim()) return stdout;
      } catch {}
    }
    return "";
  }

  const fullPath = path.resolve(root, relPath);
  const rootResolved = path.resolve(root);
  if (
    !fullPath.startsWith(rootResolved + path.sep) &&
    fullPath !== rootResolved
  ) {
    throw new Error("Путь вне проекта");
  }
  // Бинарные/огромные файлы не диффим: читаем только заголовок 8 КБ.
  const UNTRACKED_DIFF_MAX_BYTES = 1024 * 1024;
  try {
    const s = await stat(fullPath);
    if (s.size > UNTRACKED_DIFF_MAX_BYTES) {
      return "[бинарный файл: больше 1 МБ — diff не показывается]";
    }
    const fh = await open(fullPath, "r");
    try {
      const head = Buffer.alloc(Math.min(8192, s.size));
      await fh.read(head, 0, head.length, 0);
      if (head.includes(0)) {
        return "[бинарный файл — diff не показывается]";
      }
    } finally {
      await fh.close();
    }
    const content = await readFile(fullPath, "utf-8");
    return buildUntrackedDiff(content);
  } catch {
    return "";
  }
}

async function getGitLog(root, limit = 50) {
  if (!root) throw new Error("Не указан корень проекта");
  if (!(await checkGitAvailable())) return [];
  if (!(await isGitRepo(root))) return [];
  try {
    const { stdout } = await gitRun(root, [
      "log",
      "-n",
      String(limit),
      "--pretty=format:%h|%an|%ar|%s|%d",
    ]);
    if (!stdout.trim()) return [];
    return stdout
      .split("\n")
      .filter(Boolean)
      .map((line) => {
        const parts = line.split("|");
        return {
          hash: parts[0] || "",
          author: parts[1] || "",
          date: parts[2] || "",
          message: parts[3] || "",
          refs: parts[4] || "",
        };
      });
  } catch {
    return [];
  }
}

async function gitCommit(root, message, paths) {
  if (!root) throw new Error("Не указан корень проекта");
  if (!(await checkGitAvailable())) {
    throw new Error(
      "git не установлен в системе. Установите git и добавьте в PATH.",
    );
  }
  if (!(await isGitRepo(root))) {
    throw new Error(
      "Проект не является git-репозиторием. Выполните 'git init' в корне проекта.",
    );
  }
  const msg = String(message || "").trim();
  if (!msg) throw new Error("Пустое сообщение коммита.");
  if (!Array.isArray(paths) || !paths.length) {
    throw new Error("Не выбрано ни одного файла для коммита.");
  }
  const rootResolved = path.resolve(root);
  const cleanPaths = [];
  for (const raw of paths) {
    const p = String(raw || "").trim();
    if (!p) continue;
    const full = path.resolve(rootResolved, p);
    if (!full.startsWith(rootResolved + path.sep) && full !== rootResolved) {
      throw new Error("Путь вне проекта: " + p);
    }
    cleanPaths.push(p);
  }
  if (!cleanPaths.length)
    throw new Error("Не выбрано ни одного валидного файла.");

  try {
    await gitRun(root, ["add", "--", ...cleanPaths]);
  } catch (e) {
    throw new Error(
      "Не удалось добавить файлы в индекс: " +
        ((e.stderr || e.message || "").trim() || e),
    );
  }

  let commitOut = "";
  try {
    const r = await gitRun(root, ["commit", "-m", msg, "--", ...cleanPaths]);
    commitOut = r.stdout || "";
  } catch (e) {
    const errText = (e.stderr || e.message || "").trim();
    if (/nothing to commit/i.test(errText)) {
      throw new Error(
        "Нечего коммитить: в выбранных файлах нет изменений (возможно, уже закоммичены).",
      );
    }
    if (/Please tell me who you are/i.test(errText)) {
      throw new Error(
        "Git не настроен: не указаны user.name / user.email.\n" +
          "Выполните в терминале проекта:\n" +
          '  git config user.name "Ваше Имя"\n' +
          '  git config user.email "you@example.com"',
      );
    }
    if (/Initial commit/i.test(errText) && /nothing/i.test(errText)) {
      throw new Error("Нечего коммитить (пустой репозиторий).");
    }
    throw new Error("Ошибка коммита: " + errText);
  }

  let hash = "";
  try {
    hash = (await gitRun(root, ["rev-parse", "--short", "HEAD"])).stdout.trim();
  } catch {}
  return { ok: true, hash, message: msg, stdout: commitOut };
}

async function gitSync(root) {
  if (!root) throw new Error("Не указан корень проекта");
  if (!(await checkGitAvailable())) {
    throw new Error(
      "git не установлен в системе. Установите git и добавьте в PATH.",
    );
  }
  if (!(await isGitRepo(root))) {
    throw new Error(
      "Проект не является git-репозиторием. Выполните 'git init' в корне проекта.",
    );
  }
  const results = [];

  try {
    const r = await gitRun(root, ["fetch", "--all", "--prune"]);
    results.push("fetch: OK" + (r.stdout ? "\n" + r.stdout.trim() : ""));
  } catch (e) {
    const errText = (e.stderr || e.message || "").trim();
    if (
      /no remote|does not appear to be a git repository|Could not read from remote/i.test(
        errText,
      )
    ) {
      throw new Error(
        "Нет настроенного удалённого репозитория (remote).\n" +
          "Добавьте origin:\n  git remote add origin <url>\n  git push -u origin HEAD",
      );
    }
    throw new Error("git fetch: " + errText);
  }

  let hasUpstream = false;
  try {
    await gitRun(root, [
      "rev-parse",
      "--abbrev-ref",
      "--symbolic-full-name",
      "@{u}",
    ]);
    hasUpstream = true;
  } catch {}

  if (hasUpstream) {
    try {
      const r = await gitRun(root, ["pull", "--rebase"]);
      results.push("pull: OK" + (r.stdout ? "\n" + r.stdout.trim() : ""));
    } catch (e) {
      const errText = (e.stderr || e.message || "").trim();
      if (/CONFLICT|could not apply|Resolve all conflicts/i.test(errText)) {
        try {
          await gitRun(root, ["rebase", "--abort"]);
        } catch {}
        throw new Error(
          "Конфликт при pull --rebase. Rebase прерван, изменения не применены.\n" +
            errText,
        );
      }
      throw new Error("git pull: " + errText);
    }
    try {
      const r = await gitRun(root, ["push"]);
      results.push("push: OK" + (r.stdout ? "\n" + r.stdout.trim() : ""));
    } catch (e) {
      const errText = (e.stderr || e.message || "").trim();
      if (/has no upstream branch|set-upstream/i.test(errText)) {
        const r = await gitRun(root, ["push", "-u", "origin", "HEAD"]);
        results.push(
          "push -u origin HEAD: OK" + (r.stdout ? "\n" + r.stdout.trim() : ""),
        );
      } else {
        throw new Error("git push: " + errText);
      }
    }
  } else {
    try {
      const r = await gitRun(root, ["push", "-u", "origin", "HEAD"]);
      results.push(
        "push -u origin HEAD: OK" + (r.stdout ? "\n" + r.stdout.trim() : ""),
      );
    } catch (e) {
      const errText = (e.stderr || e.message || "").trim();
      if (
        /does not appear to be a git repository|No such remote|origin/i.test(
          errText,
        )
      ) {
        throw new Error(
          "Нет удалённого репозитория origin.\n" +
            "Настройте remote:\n  git remote add origin <url>\n  git push -u origin HEAD\n\n" +
            errText,
        );
      }
      throw new Error("git push: " + errText);
    }
  }

  return { ok: true, output: results.join("\n\n") };
}

// ═══════════════════════════════════════════════════════════════════
// git-discard: откат изменений файла до HEAD
//   • tracked (M / D / R / staged): git reset HEAD -- path → git checkout HEAD -- path
//   • added (A, только в индексе): reset + unlink с диска
//   • untracked (??): unlink с диска
// ═══════════════════════════════════════════════════════════════════
async function gitDiscard(root, relPath) {
  if (!root) throw new Error("Не указан корень проекта");
  if (!relPath) throw new Error("Не указан путь файла");
  if (!(await checkGitAvailable())) {
    throw new Error(
      "git не установлен в системе. Установите git и добавьте в PATH.",
    );
  }
  if (!(await isGitRepo(root))) {
    throw new Error("Проект не является git-репозиторием.");
  }

  const rootResolved = path.resolve(root);
  const fullPath = path.resolve(rootResolved, relPath);
  if (
    !fullPath.startsWith(rootResolved + path.sep) &&
    fullPath !== rootResolved
  ) {
    throw new Error("Путь вне проекта: " + relPath);
  }

  // 1. Снимаем staged-состояние (если файл был add'нут, но не в HEAD).
  //    git reset HEAD -- path безопасен: не трогает рабочую копию,
  //    только убирает файл из индекса (если он там был, но не в HEAD).
  try {
    await gitRun(root, ["reset", "HEAD", "--", relPath]);
  } catch {}

  // 2. Проверяем, tracked ли файл (есть в индексе / в HEAD).
  let tracked = false;
  try {
    await gitRun(root, ["ls-files", "--error-unmatch", "--", relPath]);
    tracked = true;
  } catch {
    tracked = false;
  }

  if (tracked) {
    // Восстановить файл из HEAD (индекс + рабочая копия).
    try {
      await gitRun(root, ["checkout", "HEAD", "--", relPath]);
    } catch (e) {
      const errText = (e.stderr || e.message || "").trim() || String(e);
      throw new Error("git checkout: " + errText);
    }
    return { ok: true, path: relPath, action: "checkout" };
  }

  // 3. Untracked (или был added и мы его только что сняли из индекса):
  //    удаляем с диска, если существует.
  try {
    const s = await stat(fullPath);
    if (s.isDirectory()) {
      await rm(fullPath, { recursive: true, force: false });
    } else {
      await unlink(fullPath);
    }
  } catch (e) {
    if (e.code === "ENOENT") {
      return { ok: true, path: relPath, action: "noop" };
    }
    throw new Error("Не удалось удалить файл: " + (e.message || e));
  }
  return { ok: true, path: relPath, action: "delete" };
}

// ═══════════════════════════════════════════════════════════════════
// git-changed-lines: номера строк НОВОГО файла, изменённые относительно
// HEAD (вариант B: незакоммиченные правки = то, что уйдёт в следующий push).
// Для untracked — все строки файла. Бинарные файлы → [].
// Используется гуттером CodeMirror (полоска слева от номеров строк).
// ═══════════════════════════════════════════════════════════════════
const GIT_MARKED_LINES_MAX = 200000;

async function getGitChangedLines(root, relPath) {
  if (!root) throw new Error("Не указан корень проекта");
  if (!relPath) throw new Error("Не указан путь файла");
  if (!(await checkGitAvailable())) return [];
  if (!(await isGitRepo(root))) return [];

  let tracked = false;
  try {
    await gitRun(root, ["ls-files", "--error-unmatch", "--", relPath]);
    tracked = true;
  } catch {}

  if (!tracked) {
    // Untracked: весь файл считается новым.
    const fullPath = path.resolve(root, relPath);
    const rootResolved = path.resolve(root);
    if (
      !fullPath.startsWith(rootResolved + path.sep) &&
      fullPath !== rootResolved
    ) {
      throw new Error("Путь вне проекта");
    }
    try {
      const content = await readFile(fullPath, "utf-8");
      const total = Math.min(content.split("\n").length, GIT_MARKED_LINES_MAX);
      const out = [];
      for (let i = 1; i <= total; i++) out.push(i);
      return out;
    } catch {
      return [];
    }
  }

  // diff HEAD покрывает и staged, и unstaged изменения рабочей копии.
  let stdout = "";
  try {
    ({ stdout } = await gitRun(root, [
      "diff",
      "--no-color",
      "-U0",
      "HEAD",
      "--",
      relPath,
    ]));
  } catch {
    // Нет коммитов / битый репозиторий — подсветки нет.
    return [];
  }

  const lines = [];
  const hunkRe = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/;
  for (const raw of stdout.split("\n")) {
    const m = raw.match(hunkRe);
    if (!m) continue;
    const start = parseInt(m[1], 10);
    const count = m[2] === undefined ? 1 : parseInt(m[2], 10);
    for (let i = start; i < start + count && lines.length < GIT_MARKED_LINES_MAX; i++) {
      lines.push(i);
    }
  }
  return lines;
}

export default {
  id: "git",
  handlers: {
    "git-status": async (p) => await getGitStatus(p.root),
    "git-diff": async (p) => await getGitDiff(p.root, p.path),
    "git-log": async (p) => await getGitLog(p.root),
    "git-commit": async (p) => await gitCommit(p.root, p.message, p.paths),
    "git-sync": async (p) => await gitSync(p.root),
    "git-discard": async (p) => await gitDiscard(p.root, p.path),
    "git-changed-lines": async (p) => await getGitChangedLines(p.root, p.path),
  },
};
