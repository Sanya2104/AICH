// sources/server/watcher.js
// Отслеживание изменений в файловой системе проекта через fs.watch.
// Debounce + фильтр служебных путей (.git, node_modules, .data и т.п.).
// События уходят на фронт через webview.evaluateScript → window.onFileChanged.

import { watch } from "node:fs";
import path from "node:path";
import { IGNORE_DIRS } from "./config.js";

let activeWatcher = null;
let activeRoot = null;
let debounceTimer = null;
let pendingFullRefresh = false;
const pendingPaths = new Set();

// Debounce с жёстким потолком (max-wait): при непрерывных изменениях
// простое продление таймера голодало бы бесконечно. Первый事件 ставит
// метку времени, последующие события продлевают flush только до
// MAX_WAIT_MS, по достижении которого flush выполняется принудительно.
const DEBOUNCE_MS = 400;
const MAX_WAIT_MS = 2000;
let firstEventAt = 0;

// Служебные/скрытые/игнорируемые пути.
function shouldIgnorePath(rel) {
  if (!rel) return true;
  const parts = rel.split("/");
  for (const p of parts) {
    if (!p) continue;
    if (p.startsWith(".")) return true;
    if (IGNORE_DIRS.has(p)) return true;
  }
  return false;
}

function flushChanges(webview) {
  if (!webview) return;
  const hasFull = pendingFullRefresh;
  const paths = [...pendingPaths];
  pendingFullRefresh = false;
  pendingPaths.clear();
  debounceTimer = null;
  firstEventAt = 0;
  if (!hasFull && !paths.length) return;
  try {
    // hasFull → null (фронт делает полный refresh всех вкладок)
    // иначе    → массив относительных путей
    const payload = hasFull ? null : paths;
    webview.evaluateScript(
      `window.onFileChanged && window.onFileChanged(${JSON.stringify(payload)})`,
    );
  } catch (e) {
    console.warn("[watcher] evaluateScript failed:", e.message);
  }
}

export function startProjectWatcher(webview, root) {
  stopProjectWatcher();
  if (!root) return;
  try {
    activeRoot = path.resolve(root);
    activeWatcher = watch(
      activeRoot,
      { recursive: true },
      (eventType, filename) => {
        const rel = filename ? String(filename).replace(/\\/g, "/") : "";
        if (!rel) {
          // Платформа не дала filename — считаем, что изменилось «всё».
          pendingFullRefresh = true;
        } else {
          if (shouldIgnorePath(rel)) return;
          pendingPaths.add(rel);
        }
        if (debounceTimer) clearTimeout(debounceTimer);
        if (!firstEventAt) firstEventAt = Date.now();
        // Продление только до жёсткого потолка MAX_WAIT_MS.
        const elapsed = Date.now() - firstEventAt;
        const delay = Math.max(
          0,
          Math.min(DEBOUNCE_MS, MAX_WAIT_MS - elapsed),
        );
        debounceTimer = setTimeout(() => flushChanges(webview), delay);
      },
    );
    activeWatcher.on("error", (e) => {
      console.warn("[watcher] error:", e.message);
    });
  } catch (e) {
    // На некоторых платформах recursive fs.watch может быть недоступен —
    // не падаем, просто не будет автообновления (кнопка «Обновить» остаётся).
    console.warn("[watcher] start failed:", e.message);
    activeWatcher = null;
    activeRoot = null;
  }
}

export function stopProjectWatcher() {
  if (activeWatcher) {
    try {
      activeWatcher.close();
    } catch {}
    activeWatcher = null;
  }
  activeRoot = null;
  if (debounceTimer) {
    clearTimeout(debounceTimer);
    debounceTimer = null;
  }
  firstEventAt = 0;
  pendingFullRefresh = false;
  pendingPaths.clear();
}

export function getWatcherRoot() {
  return activeRoot;
}
