// sources/server/git.js
// Git: чтение статуса, diff, история коммитов + коммит + синхронизация.

import { execFile } from "node:child_process";
import { promisify } from "node:util";
import path from "node:path";
import { readFile } from "node:fs/promises";

const execFileP = promisify(execFile);

const GIT_TIMEOUT_MS = 15_000;
const GIT_MAX_BUFFER = 8 * 1024 * 1024;

async function gitRun(root, args) {
  // core.quotepath=false — отключает восьмеричное экранирование
  // не-ASCII путей (например, кириллицы) и лишние кавычки в выводе git.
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
    await execFileP("git", ["--version"], {
      windowsHide: true,
      timeout: 5000,
    });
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
    const b = stdout.trim();
    return b || "(no branch)";
  } catch {
    return "(no commits yet)";
  }
}

// ═══ Состояние синхронизации с remote ═══
// Возвращает { hasRemote, hasUpstream, ahead, behind, unpushed }.
//   ahead    — коммиты впереди upstream (при hasUpstream).
//   behind   — коммиты позади upstream (при hasUpstream).
//   unpushed — коммиты, не достижимые из любых remote-tracking веток
//              (при hasRemote, но без upstream) — первый push.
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
      // Есть remote, но текущая ветка не имеет upstream —
      // считаем все локальные коммиты, не лежащие ни в одной
      // remote-tracking ветке (первый push -u origin HEAD).
      const c = await gitRun(root, [
        "rev-list",
        "--count",
        "--all",
        "--not",
        "--remotes",
      ]);
      info.unpushed = parseInt(c.stdout.trim(), 10) || 0;
    }
  } catch {
    // best effort
  }

  return info;
}

function parsePorcelainStatus(porcelain) {
  const files = [];
  for (const raw of porcelain.split("\n")) {
    if (!raw) continue;
    const xy = raw.slice(0, 2);
    let p = raw.slice(3);
    if (p.includes(" -> ")) {
      p = p.split(" -> ").pop();
    }
    let status;
    if (xy === "??") {
      status = "?";
    } else {
      const x = xy[0];
      const y = xy[1];
      status = x !== " " ? x : y;
    }
    files.push({ path: p, status });
  }
  return files;
}

async function applyNumstat(root, files) {
  let stdout;
  try {
    const r = await gitRun(root, ["diff", "--numstat", "HEAD"]);
    stdout = r.stdout;
  } catch {
    return;
  }
  const map = {};
  for (const line of stdout.split("\n")) {
    if (!line) continue;
    const parts = line.split("\t");
    if (parts.length !== 3) continue;
    const additions = parseInt(parts[0], 10);
    const deletions = parseInt(parts[1], 10);
    map[parts[2]] = {
      additions: Number.isFinite(additions) ? additions : 0,
      deletions: Number.isFinite(deletions) ? deletions : 0,
    };
  }
  for (const f of files) {
    if (map[f.path]) {
      f.additions = map[f.path].additions;
      f.deletions = map[f.path].deletions;
    }
  }
}

export async function getGitStatus(root) {
  if (!root) throw new Error("Не указан корень проекта");

  const gitAvailable = await checkGitAvailable();
  if (!gitAvailable) {
    return {
      isRepo: false,
      branch: "",
      files: [],
      gitAvailable: false,
      hasRemote: false,
      hasUpstream: false,
      ahead: 0,
      behind: 0,
      unpushed: 0,
    };
  }

  if (!(await isGitRepo(root))) {
    return {
      isRepo: false,
      branch: "",
      files: [],
      gitAvailable: true,
      hasRemote: false,
      hasUpstream: false,
      ahead: 0,
      behind: 0,
      unpushed: 0,
    };
  }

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
    hasRemote: sync.hasRemote,
    hasUpstream: sync.hasUpstream,
    ahead: sync.ahead,
    behind: sync.behind,
    unpushed: sync.unpushed,
  };
}

function buildUntrackedDiff(content) {
  if (!content) return "";
  const lines = content.split("\n");
  const header = `@@ -0,0 +1,${lines.length} @@`;
  const body = lines.map((l) => "+" + l).join("\n");
  return header + "\n" + body;
}

export async function getGitDiff(root, relPath) {
  if (!root) throw new Error("Не указан корень проекта");
  if (!relPath) throw new Error("Не указан путь файла");

  if (!(await checkGitAvailable())) return "";
  if (!(await isGitRepo(root))) return "";

  let isTracked = false;
  try {
    await gitRun(root, ["ls-files", "--error-unmatch", "--", relPath]);
    isTracked = true;
  } catch {
    isTracked = false;
  }

  if (isTracked) {
    try {
      const { stdout } = await gitRun(root, [
        "diff",
        "--no-color",
        "HEAD",
        "--",
        relPath,
      ]);
      if (stdout.trim()) return stdout;
    } catch {}

    try {
      const { stdout } = await gitRun(root, [
        "diff",
        "--no-color",
        "--cached",
        "--",
        relPath,
      ]);
      if (stdout.trim()) return stdout;
    } catch {}

    try {
      const { stdout } = await gitRun(root, [
        "diff",
        "--no-color",
        "--",
        relPath,
      ]);
      if (stdout.trim()) return stdout;
    } catch {}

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

  try {
    const content = await readFile(fullPath, "utf-8");
    return buildUntrackedDiff(content);
  } catch {
    return "";
  }
}

export async function getGitLog(root, limit = 50) {
  if (!root) throw new Error("Не указан корень проекта");
  if (!(await checkGitAvailable())) return [];
  if (!(await isGitRepo(root))) return [];

  try {
    const { stdout } = await gitRun(root, [
      "log",
      `-n`,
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

// ═══ КОММИТ ═══
export async function gitCommit(root, message, paths) {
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
  if (!cleanPaths.length) {
    throw new Error("Не выбрано ни одного валидного файла для коммита.");
  }

  try {
    await gitRun(root, ["add", "--", ...cleanPaths]);
  } catch (e) {
    const errText = (e.stderr || e.message || "").trim();
    throw new Error("Не удалось добавить файлы в индекс: " + errText);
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
    const { stdout } = await gitRun(root, ["rev-parse", "--short", "HEAD"]);
    hash = stdout.trim();
  } catch {}

  return { ok: true, hash, message: msg, stdout: commitOut };
}

// ═══ СИНХРОНИЗАЦИЯ ═══
export async function gitSync(root) {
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
  } catch {
    hasUpstream = false;
  }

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
