// sources/server/backups.js
// Работа с .ai-backups: создание, листинг, чтение, восстановление, очистка.
// Никакого IPC, никакого AI.

import path from "path";
import {
  readFile,
  readdir,
  stat,
  mkdir,
  writeFile,
  copyFile,
  access,
  rm,
} from "node:fs/promises";
import { constants as FS_CONST } from "node:fs";
import { BACKUP_DIR, BACKUP_TIMESTAMP_RE, MAX_READ_BYTES } from "./config.js";
import { resolveInsideRoot } from "./fs.js";

function validateTimestamp(timestamp) {
  if (typeof timestamp !== "string" || !BACKUP_TIMESTAMP_RE.test(timestamp))
    throw new Error("Некорректный идентификатор версии");
  return timestamp;
}

function resolveBackupPath(root, relPath, timestamp) {
  validateTimestamp(timestamp);
  const rootResolved = path.resolve(root);
  const full = path.resolve(rootResolved, BACKUP_DIR, timestamp, relPath);
  if (!full.startsWith(rootResolved + path.sep) && full !== rootResolved)
    throw new Error("Путь вне проекта");
  return full;
}

export async function listBackups(root, relPath) {
  if (!relPath) throw new Error("Не указан путь файла");
  const backupsDir = path.join(root, BACKUP_DIR);
  const result = [];
  let entries;
  try {
    entries = await readdir(backupsDir, { withFileTypes: true });
  } catch {
    return result;
  }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    if (!BACKUP_TIMESTAMP_RE.test(entry.name)) continue;
    try {
      const full = path.resolve(backupsDir, entry.name, relPath);
      const rootResolved = path.resolve(root);
      if (!full.startsWith(rootResolved + path.sep)) continue;
      const s = await stat(full);
      if (!s.isFile()) continue;
      result.push({ timestamp: entry.name, size: s.size });
    } catch {}
  }
  result.sort((a, b) => b.timestamp.localeCompare(a.timestamp));
  return result;
}

export async function listAllBackups(root) {
  const backupsDir = path.join(root, BACKUP_DIR);
  const snapshots = [];
  let entries;
  try {
    entries = await readdir(backupsDir, { withFileTypes: true });
  } catch {
    return [];
  }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    if (!BACKUP_TIMESTAMP_RE.test(entry.name)) continue;
    const timestamp = entry.name;
    const snapshotDir = path.join(backupsDir, timestamp);
    const files = [];
    async function walkBackupDir(dir, relBase) {
      let sub;
      try {
        sub = await readdir(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const e of sub) {
        const full = path.join(dir, e.name);
        const rel = relBase ? relBase + "/" + e.name : e.name;
        if (e.isDirectory()) await walkBackupDir(full, rel);
        else if (e.isFile()) {
          try {
            const s = await stat(full);
            files.push({ path: rel, size: s.size });
          } catch {}
        }
      }
    }
    await walkBackupDir(snapshotDir, "");
    if (files.length) {
      files.sort((a, b) => a.path.localeCompare(b.path));
      snapshots.push({ timestamp, files });
    }
  }
  snapshots.sort((a, b) => b.timestamp.localeCompare(a.timestamp));
  return snapshots;
}

export async function readBackup(root, relPath, timestamp) {
  const fullPath = resolveBackupPath(root, relPath, timestamp);
  const s = await stat(fullPath);
  if (!s.isFile()) throw new Error("Версия не найдена");
  if (s.size > MAX_READ_BYTES)
    throw new Error(`Версия слишком большая: ${(s.size / 1024).toFixed(1)} KB`);
  return await readFile(fullPath, "utf-8");
}

export async function backupExistingFile(root, relPath) {
  const fullPath = resolveInsideRoot(root, relPath);
  try {
    await access(fullPath, FS_CONST.F_OK);
  } catch {
    return null;
  }
  const timestamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  const backupPath = path.join(root, BACKUP_DIR, timestamp, relPath);
  await mkdir(path.dirname(backupPath), { recursive: true });
  await copyFile(fullPath, backupPath);
  return backupPath.replace(root + path.sep, "").replace(/\\/g, "/");
}

export async function restoreBackup(root, relPath, timestamp) {
  const content = await readBackup(root, relPath, timestamp);
  const newBackupRel = await backupExistingFile(root, relPath);
  const fullPath = resolveInsideRoot(root, relPath);
  await mkdir(path.dirname(fullPath), { recursive: true });
  await writeFile(fullPath, content, "utf-8");
  return {
    restored: true,
    path: relPath,
    fromTimestamp: timestamp,
    newBackup: newBackupRel,
    size: content.length,
  };
}

async function dirSize(dir) {
  let total = 0;
  try {
    const entries = await readdir(dir, { withFileTypes: true });
    for (const e of entries) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) total += await dirSize(full);
      else {
        try {
          total += (await stat(full)).size;
        } catch {}
      }
    }
  } catch {}
  return total;
}

export async function cleanupBackups(root, options = {}) {
  const maxAgeDays = Math.max(1, Math.min(options.maxAgeDays || 30, 3650));
  const backupsDir = path.join(root, BACKUP_DIR);
  let entries;
  try {
    entries = await readdir(backupsDir, { withFileTypes: true });
  } catch {
    return { removed: 0, kept: 0, freedBytes: 0 };
  }
  const now = Date.now();
  const maxAgeMs = maxAgeDays * 24 * 60 * 60 * 1000;
  let removed = 0,
    kept = 0,
    freedBytes = 0;
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    if (!BACKUP_TIMESTAMP_RE.test(entry.name)) continue;
    const fullDir = path.join(backupsDir, entry.name);
    let ts;
    try {
      const iso = entry.name.replace(/T(\d{2})-(\d{2})-(\d{2})$/, "T$1:$2:$3");
      ts = new Date(iso + "Z").getTime();
    } catch {}
    if (ts && !isNaN(ts) && now - ts > maxAgeMs) {
      try {
        const size = await dirSize(fullDir);
        await rm(fullDir, { recursive: true, force: true });
        removed++;
        freedBytes += size;
      } catch {}
    } else {
      kept++;
    }
  }
  return { removed, kept, freedBytes };
}
