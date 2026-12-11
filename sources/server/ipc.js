// sources/server/ipc.js
// IPC-роутер. ВАЖНО: onIpcMessage — НЕблокирующий, чтобы cancel-analysis
// проходил даже во время висящих agent-step/analyze.

import path from "path";
import { platform } from "node:os";
import { mkdir, writeFile, stat } from "node:fs/promises";
import { exec, spawn } from "node:child_process";
import { promisify } from "node:util";

import { AI_PROVIDERS, MAX_SAVE_BYTES } from "./config.js";
import {
  isProviderAvailable,
  providerCooldowns,
  askAI,
  summarizeChat,
} from "./ai.js";
import { listFiles, readFileInRoot, resolveInsideRoot } from "./fs.js";
import { searchInProject } from "./search.js";
import { getGitStatus, getGitDiff } from "./git.js";
import { agentStep, agentExecute } from "./agent.js";
import { analyzeProject, analyzeProjectFull } from "./analysis.js";

const execAsync = promisify(exec);

let currentAnalysis = null;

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

// ★ ФИКС №21: единая валидация корня проекта.
async function validateRoot(rawRoot) {
  const root = String(rawRoot || "").trim();
  if (!root) throw new Error("Не указан корень проекта");
  const resolved = path.resolve(root);
  let s;
  try {
    s = await stat(resolved);
  } catch (e) {
    throw new Error("Корень проекта недоступен: " + e.message);
  }
  if (!s.isDirectory()) throw new Error("Корень проекта не является папкой");
  return resolved;
}

// ─── Обработка одного сообщения ───

async function processIpcMessage(req, webview, appRoot) {
  const { id, action, payload } = req;
  const reply = (ok, data) => {
    try {
      webview.evaluateScript(
        `window.onIpcResponse && window.onIpcResponse(${id}, ${ok}, ${JSON.stringify(data)})`,
      );
    } catch (e) {
      console.error("[IPC] reply failed:", e.message);
    }
  };
  const progress = (phase, msg) => {
    try {
      webview.evaluateScript(
        `window.onIpcProgress && window.onIpcProgress(${id}, ${JSON.stringify(phase)}, ${JSON.stringify(msg)})`,
      );
    } catch {}
  };

  try {
    let result;
    switch (action) {
      case "pick-folder":
        result = await pickFolder();
        break;
      case "list-files": {
        // ★ ФИКС №21: валидируем root, как в read-file/save-file.
        const root = await validateRoot(payload.root);
        result = await listFiles(root);
        break;
      }
      case "read-file":
        result = await readFileInRoot(payload.root, payload.path);
        break;
      case "save-file": {
        const relPath = payload.path;
        if (!relPath) throw new Error("Не указан путь для save-file");
        const fullPath = resolveInsideRoot(payload.root, relPath);
        await mkdir(path.dirname(fullPath), { recursive: true });
        const content = String(payload.content ?? "");
        if (content.length > MAX_SAVE_BYTES) {
          throw new Error(
            `Содержимое слишком большое: ${(content.length / 1024 / 1024).toFixed(1)} MB (макс ${(MAX_SAVE_BYTES / 1024 / 1024).toFixed(0)} MB)`,
          );
        }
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
      case "is-self-edit": {
        const isSelf =
          payload.root && path.resolve(payload.root) === path.resolve(appRoot);
        result = { isSelf: !!isSelf, appRoot };
        break;
      }
      case "restart-app": {
        reply(true, { restarting: true });
        setTimeout(() => {
          try {
            // ★ ФИКС №23: pkg/SEA-aware. В упакованном бинаре argv[1] уже не
            //    скрипт, а внутренние аргументы рантайма. Для pkg и SEA —
            //    запускаем просто execPath без аргументов.
            const isPkg = typeof process.pkg !== "undefined";
            const isSEA = !!(process.versions && process.versions.sea);
            const args = isPkg || isSEA ? [] : process.argv.slice(1);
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
        console.log("[IPC] cancel-analysis received");
        if (currentAnalysis) {
          currentAnalysis.cancelled = true;
          try {
            currentAnalysis.controller.abort();
          } catch {}
        }
        result = { cancelled: true };
        break;
      case "agent-step": {
        console.log("[IPC] agent-step START");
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
          console.log("[IPC] agent-step OK");
        } catch (e) {
          console.error("[IPC] agent-step ERROR:", e.message);
          throw e;
        } finally {
          if (currentAnalysis === job) currentAnalysis = null;
        }
        break;
      }
      case "agent-execute": {
        const job = { controller: new AbortController(), cancelled: false };
        currentAnalysis = job;
        try {
          result = await agentExecute(
            payload.root,
            payload.toolAction,
            appRoot,
            job.controller.signal,
          );
        } finally {
          if (currentAnalysis === job) currentAnalysis = null;
        }
        break;
      }
      case "git-status":
        result = await getGitStatus(payload.root);
        break;
      case "git-diff":
        result = await getGitDiff(payload.root, payload.path);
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
}

// ─── Регистрация IPC ───

export function registerIpcHandlers(webview, appRoot) {
  webview.onIpcMessage((message) => {
    let req;
    try {
      req = JSON.parse(message.body.toString());
    } catch {
      return;
    }
    if (!req.id) return;

    processIpcMessage(req, webview, appRoot).catch((e) => {
      console.error("[IPC] uncaught:", e);
    });
  });
}
