// sources/js/npm-scripts.js
// Блок команд package.json в сайдбаре проекта + запуск скриптов
// через IPC. Вывод стримится в модалку через onIpcProgress с phase="npm-output".

const NPM_OPEN_KEY = "aich.npmScriptsOpen";
const NPM_OUTPUT_MAX = 500 * 1024; // 500 KB лога

let npmScriptsState = { scripts: [], packageManager: null, found: false };
let npmScriptsOpen = (() => {
  try {
    const v = localStorage.getItem(NPM_OPEN_KEY);
    if (v === null) return true;
    return v === "1";
  } catch {
    return true;
  }
})();
let npmCurrentRun = null;

function escapeHtmlLocal(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function applyNpmScriptsOpen() {
  const section = document.getElementById("npmScriptsSection");
  if (!section) return;
  section.classList.toggle("collapsed", !npmScriptsOpen);
  const arrow = document.getElementById("npmScriptsArrow");
  if (arrow) arrow.textContent = npmScriptsOpen ? "▼" : "▶";
}

function toggleNpmScripts() {
  npmScriptsOpen = !npmScriptsOpen;
  applyNpmScriptsOpen();
  try {
    localStorage.setItem(NPM_OPEN_KEY, npmScriptsOpen ? "1" : "0");
  } catch {}
}

async function loadNpmScripts() {
  applyNpmScriptsOpen();
  const listEl = document.getElementById("npmScriptsList");
  if (!listEl) return;

  if (!currentRoot) {
    npmScriptsState = { scripts: [], packageManager: null, found: false };
    renderNpmScriptsList();
    return;
  }

  listEl.innerHTML = '<div class="npm-scripts-empty">Загрузка…</div>';
  try {
    const res = await window.ipcCall("npm-scripts-list", { root: currentRoot });
    if (!res.ok) {
      listEl.innerHTML =
        '<div class="npm-scripts-empty npm-scripts-error">Ошибка: ' +
        escapeHtmlLocal(String(res.data)) +
        "</div>";
      return;
    }
    npmScriptsState = res.data || { scripts: [], found: false };
    renderNpmScriptsList();
  } catch (e) {
    listEl.innerHTML =
      '<div class="npm-scripts-empty npm-scripts-error">Ошибка: ' +
      escapeHtmlLocal(String(e.message || e)) +
      "</div>";
  }
}

function renderNpmScriptsList() {
  const listEl = document.getElementById("npmScriptsList");
  const countEl = document.getElementById("npmScriptsCount");
  if (!listEl) return;

  const { scripts, found, packageManager, error } = npmScriptsState;
  const list = Array.isArray(scripts) ? scripts : [];

  if (countEl) countEl.textContent = list.length ? String(list.length) : "";

  if (error) {
    listEl.innerHTML =
      '<div class="npm-scripts-empty npm-scripts-error">' +
      escapeHtmlLocal(error) +
      "</div>";
    return;
  }
  if (!found) {
    listEl.innerHTML =
      '<div class="npm-scripts-empty">package.json не найден</div>';
    return;
  }
  if (!list.length) {
    listEl.innerHTML =
      '<div class="npm-scripts-empty">Нет скриптов в package.json</div>';
    return;
  }

  listEl.innerHTML = "";
  for (const s of list) {
    const item = document.createElement("div");
    item.className = "npm-script-item";
    item.title = s.command || "";

    const nameEl = document.createElement("span");
    nameEl.className = "npm-script-name";
    nameEl.textContent = s.name;
    item.appendChild(nameEl);

    const cmdEl = document.createElement("span");
    cmdEl.className = "npm-script-cmd";
    cmdEl.textContent = s.command || "";
    item.appendChild(cmdEl);

    const runBtn = document.createElement("button");
    runBtn.className = "npm-script-run-btn";
    runBtn.textContent = "▶";
    runBtn.title = `Запустить: ${packageManager || "npm"} run ${s.name}`;
    runBtn.onclick = (e) => {
      e.stopPropagation();
      runNpmScript(s.name);
    };
    item.appendChild(runBtn);

    item.onclick = () => runNpmScript(s.name);
    listEl.appendChild(item);
  }
}

function clearNpmScripts() {
  npmScriptsState = { scripts: [], packageManager: null, found: false };
  renderNpmScriptsList();
}

async function runNpmScript(name) {
  if (!currentRoot || !name) return;
  if (npmCurrentRun) {
    showAlert(
      "Уже выполняется другая команда. Дождитесь завершения или остановите её.",
    );
    return;
  }

  const modal = document.getElementById("npmRunModal");
  const titleEl = document.getElementById("npmRunTitle");
  const outEl = document.getElementById("npmRunOutput");
  const stopBtn = document.getElementById("npmRunStopBtn");
  if (!modal || !outEl) return;

  outEl.textContent = "";
  if (titleEl) titleEl.textContent = `Выполнение: ${name}`;
  if (stopBtn) {
    stopBtn.style.display = "";
    stopBtn.disabled = false;
    stopBtn.textContent = "❌ Остановить";
  }
  modal.classList.add("open");

  const runId = "npm_" + Date.now();
  npmCurrentRun = { runId, name };

  const scrollDown = () => {
    outEl.scrollTop = outEl.scrollHeight;
  };

  window._onNpmOutput = (id, text) => {
    if (!npmCurrentRun || npmCurrentRun.runId !== runId) return;
    const t = String(text ?? "");
    if (!t) return;
    const cur = outEl.textContent || "";
    if (cur.length + t.length > NPM_OUTPUT_MAX) {
      outEl.textContent = cur.slice(-(NPM_OUTPUT_MAX - t.length)) + t;
    } else {
      outEl.textContent = cur + t;
    }
    scrollDown();
  };

  try {
    const res = await window.ipcCall("npm-run-script", {
      root: currentRoot,
      name,
    });
    if (res.ok) {
      const data = res.data || {};
      if (data.stopped) {
        outEl.textContent += "\n[остановлено пользователем]\n";
      } else if (data.exitCode === 0) {
        outEl.textContent += "\n✓ Завершено успешно (exit 0)\n";
      } else {
        outEl.textContent += `\n✗ Завершено с кодом ${data.exitCode ?? "?"}\n`;
      }
    } else {
      const msg = String(res.data || "");
      if (/остановлено|abort/i.test(msg)) {
        outEl.textContent += "\n[остановлено]\n";
      } else {
        outEl.textContent += `\n[ошибка] ${msg}\n`;
      }
    }
  } catch (e) {
    outEl.textContent += `\n[ошибка] ${e.message || e}\n`;
  } finally {
    if (npmCurrentRun && npmCurrentRun.runId === runId) {
      npmCurrentRun = null;
      window._onNpmOutput = null;
      if (stopBtn) stopBtn.style.display = "none";
      scrollDown();
    }
  }
}

async function stopNpmRun() {
  if (!npmCurrentRun) return;
  const runId = npmCurrentRun.runId;

  const outEl = document.getElementById("npmRunOutput");
  const stopBtn = document.getElementById("npmRunStopBtn");
  if (stopBtn) {
    stopBtn.disabled = true;
    stopBtn.textContent = "⏳ Остановка...";
  }

  try {
    // Отправляем команду на бэкенд, но не блокируем UI
    window.ipcCall("npm-stop-script").catch(() => {});
  } catch {}

  // Принудительно сбрасываем UI через 1 сек, если процесс завис
  setTimeout(() => {
    if (npmCurrentRun && npmCurrentRun.runId === runId) {
      npmCurrentRun = null;
      window._onNpmOutput = null;
      if (stopBtn) {
        stopBtn.style.display = "none";
        stopBtn.disabled = false;
        stopBtn.textContent = "❌ Остановить";
      }
      if (outEl) outEl.textContent += "\n[процесс принудительно отключён]\n";
    }
  }, 1000);
}

async function closeNpmRunModal() {
  const modal = document.getElementById("npmRunModal");

  if (npmCurrentRun) {
    const ok = await showConfirm(
      "Команда ещё выполняется. Остановить её и закрыть?",
    );
    if (!ok) return;

    // Мгновенно очищаем состояние и закрываем модалку
    npmCurrentRun = null;
    window._onNpmOutput = null;
    if (modal) modal.classList.remove("open");

    try {
      window.ipcCall("npm-stop-script").catch(() => {});
    } catch {}
    return;
  }

  if (modal) modal.classList.remove("open");
}

function stopAllNpmRuns() {
  if (npmCurrentRun) {
    window.ipcCall("npm-stop-script").catch(() => {});
    npmCurrentRun = null;
    window._onNpmOutput = null;
  }
}

window.toggleNpmScripts = toggleNpmScripts;
window.loadNpmScripts = loadNpmScripts;
window.clearNpmScripts = clearNpmScripts;
window.runNpmScript = runNpmScript;
window.stopNpmRun = stopNpmRun;
window.closeNpmRunModal = closeNpmRunModal;
window.stopAllNpmRuns = stopAllNpmRuns;
