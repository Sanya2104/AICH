// sources/server/git.js
// Git: чтение статуса, diff и истории через системный git.
// Только чтение. Никаких изменений в репозитории.

import { execFile } from "node:child_process";
import { promisify } from "node:util";
import path from "node:path";
import { readFile } from "node:fs/promises";

const execFileP = promisify(execFile);

const GIT_TIMEOUT_MS = 15_000;
const GIT_MAX_BUFFER = 8 * 1024 * 1024;

async function gitRun(root, args) {
  return execFileP("git", args, {
    cwd: root,
    windowsHide: true,
    timeout: GIT_TIMEOUT_MS,
    maxBuffer: GIT_MAX_BUFFER,
  });
}

// ★ ФИКС №24: отдельно проверяем наличие git в PATH.
//    Иначе «git не установлен» маскируется под «не репозиторий».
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
    // Пустой репозиторий без коммитов
    return "(no commits yet)";
  }
}

function parsePorcelainStatus(porcelain) {
  const files = [];
  for (const raw of porcelain.split("\n")) {
    if (!raw) continue;
    const xy = raw.slice(0, 2);
    let p = raw.slice(3);
    // rename: "old -> new"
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
  // Пытаемся получить статистику добавленных/удалённых строк относительно HEAD.
  // Если HEAD нет (пустой репо) — молча выходим.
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

  // ★ ФИКС №24: различаем «git не установлен» и «не репозиторий».
  const gitAvailable = await checkGitAvailable();
  if (!gitAvailable) {
    return {
      isRepo: false,
      branch: "",
      files: [],
      gitAvailable: false,
    };
  }

  if (!(await isGitRepo(root))) {
    return { isRepo: false, branch: "", files: [], gitAvailable: true };
  }

  const branch = await getBranch(root);

  const { stdout: porcelain } = await gitRun(root, [
    "status",
    "--porcelain",
    "-uall",
  ]);
  const files = parsePorcelainStatus(porcelain);

  await applyNumstat(root, files);

  // Сортируем по пути для стабильности
  files.sort((a, b) => a.path.localeCompare(b.path));

  return { isRepo: true, branch, files, gitAvailable: true };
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

  if (!(await checkGitAvailable())) {
    return "";
  }

  if (!(await isGitRepo(root))) {
    return "";
  }

  // Проверяем, отслеживается ли файл
  let isTracked = false;
  try {
    await gitRun(root, ["ls-files", "--error-unmatch", "--", relPath]);
    isTracked = true;
  } catch {
    isTracked = false;
  }

  if (isTracked) {
    // Сначала diff рабочего дерева против HEAD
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

    // Fallback: diff staged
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

    // Fallback: diff unstaged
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

  // Untracked — читаем файл и показываем как сплошные добавления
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
