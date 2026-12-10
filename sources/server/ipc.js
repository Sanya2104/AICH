// sources/server/ipc.js
// IPC-роутер: принимает JSON-сообщения от фронта, вызывает нужный модуль,
// возвращает результат через window.onIpcResponse.

import path from "path";
import { platform } from "node:os";
import { mkdir, writeFile } from "node:fs/promises";
import { exec, spawn } from "node:child_process";
import { promisify } from "node:util";

import { AI_PROVIDERS } from "./config.js";
import {
  isProviderAvailable,
  providerCooldowns,
  askAI,
  summarizeChat,
} from "./ai.js";
import { listFiles, readFileInRoot, resolveInsideRoot } from "./fs.js";
import {
  listBackups,
  listAllBackups,
  readBackup,
  restoreBackup,
  cleanupBackups,
} from "./backups.js";
import { searchInProject } from "./search.js";
import { agentStep, agentExecute } from "./agent.js";
import { analyzeProject, analyzeProjectFull } from "./analysis.js";

const execAsync = promisify(exec);

// Текущая активная задача (для cancel). Одна на всё приложение —
// потому что параллельно идёт только одно действие агента/анализа.
let currentAnalysis = null;

// ─── Кроссплатформенный выбор папки ───

async function pickFolderWindows() {
  const script = `
Add-Type -AssemblyName System.Windows.Forms
$d = New-Object System.Windows.Forms.FolderBrowserDialog
$d.Description = 'Выберите папку проекта'
$d.ShowNewFolderButton = $false
$res = $d.ShowDialog()
if ($res -eq [System.Windows.Forms.DialogResult]::OK) { Write-Output $d.SelectedPath }
`;
  const encoded = Buffer.from(script, "utf16le").toString("base64");
  const { stdout } = await execAsync(
    `powershell -NoProfile -ExecutionPolicy Bypass -EncodedCommand ${encoded}`,
    { windowsHide: true },
  );
  return stdout.trim();
}

async function pickFolderMac() {
  const { stdout } = await execAsync(
    `osascript -e 'POSIX path of (choose folder with prompt "Выберите папку проекта")'`,
  );
  return stdout.trim();
}

async function pickFolderLinux() {
  // Пробуем zenity, потом kdialog
  try {
    const { stdout } = await execAsync(
      `zenity --file-selection --directory --title="Выберите папку проекта"`,
    );
    return stdout.trim();
  } catch {
    try {
      const { stdout } = await execAsync(
        `kdialog --getexistingdirectory ~ "Выберите папку проекта"`,
      );
      return stdout.trim();
    } catch {
      throw new Error(
        "Не удалось открыть диалог выбора папки. Установите zenity или kdialog.",
      );
    }
  }
}

async function pickFolder() {
  const os = platform();
  let folder = "";
  if (os === "win32") folder = await pickFolderWindows();
  else if (os === "darwin") folder = await pickFolderMac();
  else folder = await pickFolderLinux();
  if (!folder) throw new Error("Проект не выбран");
  return folder;
}

// ─── Регистрация IPC ───

export function registerIpcHandlers(webview, appRoot) {
  webview.onIpcMessage(async (message) => {
    let req;
    try {
      req = JSON.parse(message.body.toString());
    } catch {
      return;
    }
    const { id, action, payload } = req;
    if (!id) return;
    const reply = (ok, data) => {
      webview.evaluateScript(
        `window.onIpcResponse && window.onIpcResponse(${id}, ${ok}, ${JSON.stringify(data)})`,
      );
    };
    const progress = (phase, msg) => {
      webview.evaluateScript(
        `window.onIpcProgress && window.onIpcProgress(${id}, ${JSON.stringify(phase)}, ${JSON.stringify(msg)})`,
      );
    };

    try {
      let result;
      switch (action) {
        case "pick-folder":
          result = await pickFolder();
          break;
        case "list-files":
          result = await listFiles(payload.root);
          break;
        case "read-file":
          result = await readFileInRoot(payload.root, payload.path);
          break;
        case "save-file": {
          const relPath = payload.path;
          if (!relPath) throw new Error("Не указан путь для save-file");
          const fullPath = resolveInsideRoot(payload.root, relPath);
          await mkdir(path.dirname(fullPath), { recursive: true });
          const content = String(payload.content ?? "");
          await writeFile(fullPath, content, "utf-8");
          result = { saved: true, path: relPath, size: content.length };
          break;
        }
        case "search-in-project":
          result = await searchInProject(
            payload.root,
            payload.query,
            payload.options || {},
          );
          break;
        case "summarize-chat":
          result = await summarizeChat(
            payload.messages || [],
            payload.preferredProvider || null,
          );
          break;
        case "cleanup-backups":
          result = await cleanupBackups(payload.root, payload.options || {});
          break;
        case "list-backups":
          result = await listBackups(payload.root, payload.path);
          break;
        case "list-all-backups":
          result = await listAllBackups(payload.root);
          break;
        case "read-backup":
          result = await readBackup(
            payload.root,
            payload.path,
            payload.timestamp,
          );
          break;
        case "restore-backup":
          result = await restoreBackup(
            payload.root,
            payload.path,
            payload.timestamp,
          );
          break;
        case "is-self-edit": {
          const isSelf =
            payload.root &&
            path.resolve(payload.root) === path.resolve(appRoot);
          result = { isSelf: !!isSelf, appRoot };
          break;
        }
        case "restart-app": {
          reply(true, { restarting: true });
          setTimeout(() => {
            try {
              const args = process.argv.slice(1);
              const child = spawn(process.execPath, args, {
                detached: true,
                stdio: "ignore",
                cwd: process.cwd(),
                windowsHide: false,
              });
              child.unref();
            } catch (e) {
              console.error("Restart spawn failed:", e);
            }
            setTimeout(() => process.exit(0), 200);
          }, 300);
          return;
        }
        case "ask-ai": {
          const job = { controller: new AbortController(), cancelled: false };
          currentAnalysis = job;
          try {
            result = await askAI(
              payload.prompt,
              payload.code,
              payload.filePath,
              job.controller.signal,
              payload.preferredProvider || null,
              { thinking: !!payload.thinking },
            );
          } finally {
            if (currentAnalysis === job) currentAnalysis = null;
          }
          break;
        }
        case "analyze-project": {
          const job = { controller: new AbortController(), cancelled: false };
          currentAnalysis = job;
          try {
            result = await analyzeProject(
              payload.root,
              payload.prompt,
              progress,
              job.controller.signal,
              payload.preferredProvider || null,
              { thinking: !!payload.thinking },
            );
          } finally {
            if (currentAnalysis === job) currentAnalysis = null;
          }
          break;
        }
        case "analyze-project-full": {
          const job = { controller: new AbortController(), cancelled: false };
          currentAnalysis = job;
          try {
            result = await analyzeProjectFull(
              payload.root,
              payload.prompt,
              progress,
              job.controller.signal,
              payload.preferredProvider || null,
              { thinking: !!payload.thinking },
            );
          } finally {
            if (currentAnalysis === job) currentAnalysis = null;
          }
          break;
        }
        case "cancel-analysis":
          if (currentAnalysis) {
            currentAnalysis.cancelled = true;
            try {
              currentAnalysis.controller.abort();
            } catch {}
          }
          result = { cancelled: true };
          break;
        case "agent-step": {
          const job = { controller: new AbortController(), cancelled: false };
          currentAnalysis = job;
          try {
            result = await agentStep(
              payload.root,
              payload.history,
              payload.preferredProvider || null,
              job.controller.signal,
              { thinking: !!payload.thinking },
            );
          } finally {
            if (currentAnalysis === job) currentAnalysis = null;
          }
          break;
        }
        case "agent-execute":
          result = await agentExecute(
            payload.root,
            payload.toolAction,
            appRoot,
          );
          break;
        case "providers-status":
          result = AI_PROVIDERS.map((p) => ({
            id: p.id,
            name: p.name,
            available: isProviderAvailable(p.id),
            cooldownLeftMs: Math.max(
              0,
              (providerCooldowns.get(p.id) || 0) - Date.now(),
            ),
          }));
          break;
        default:
          throw new Error("Unknown action: " + action);
      }
      reply(true, result);
    } catch (e) {
      reply(false, String(e.message || e));
    }
  });
}
