// sources/plugins/terminal/frontend/index.js
// Плагин Terminal — встроенный терминал.
// Перенесено из sources/js/terminal.js. При инициализации:
//   • биндит обработчики внутри секции, которую вставил plugin-registry
//   • регистрируется в AICH.plugins
//   • прогресс получает через onProgress(phase="terminal-output")

const TERMINAL_HISTORY_KEY = "aich.terminalHistory.v1";
const TERMINAL_HISTORY_MAX = 100;
const TERMINAL_OUTPUT_MAX = 500 * 1024;

let terminalCurrentRun = null;
let terminalHistory = [];
let terminalHistoryIndex = -1;
let terminalInputBuffer = "";
let terminalBytes = 0;
let terminalDocListenersAttached = false;

function loadTerminalHistory() {
  try {
    const raw = localStorage.getItem(TERMINAL_HISTORY_KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr.filter((x) => typeof x === "string") : [];
  } catch {
    return [];
  }
}

function saveTerminalHistory() {
  try {
    localStorage.setItem(
      TERMINAL_HISTORY_KEY,
      JSON.stringify(terminalHistory.slice(-TERMINAL_HISTORY_MAX)),
    );
  } catch {}
}

function appendTerminalOutput(text, cls) {
  const out = document.getElementById("terminalOutput");
  if (!out) return;

  if (out.querySelector(".terminal-empty")) {
    out.textContent = "";
    terminalBytes = 0;
  }

  const s = String(text ?? "");
  terminalBytes += s.length;
  if (terminalBytes > TERMINAL_OUTPUT_MAX) {
    if (terminalBytes - s.length <= TERMINAL_OUTPUT_MAX) {
      const notice = document.createElement("span");
      notice.className = "terminal-notice";
      notice.textContent =
        "\n[вывод обрезан — превышен лимит видимой области]\n";
      out.appendChild(notice);
    }
    out.scrollTop = out.scrollHeight;
    return;
  }

  const span = document.createElement("span");
  if (cls) span.className = cls;
  span.textContent = s;
  out.appendChild(span);
  out.scrollTop = out.scrollHeight;
}

function setTerminalRunning(isRunning) {
  const runBtn = document.getElementById("terminalRunBtn");
  const stopBtn = document.getElementById("terminalStopBtn");
  if (runBtn) runBtn.disabled = isRunning || !currentRoot;
  if (stopBtn) {
    stopBtn.style.display = isRunning ? "" : "none";
    if (isRunning) {
      stopBtn.disabled = false;
      stopBtn.textContent = "■ Остановить";
    }
  }
}

function updateTerminalCwd() {
  const cwdEl = document.getElementById("terminalCwd");
  if (cwdEl) {
    cwdEl.textContent = currentRoot || "—";
    cwdEl.title = currentRoot || "";
  }
  const input = document.getElementById("terminalInput");
  const runBtn = document.getElementById("terminalRunBtn");
  const hasRoot = !!currentRoot;
  if (input) input.disabled = !hasRoot;
  if (runBtn && !terminalCurrentRun) runBtn.disabled = !hasRoot;
}

function clearTerminalOutput() {
  const out = document.getElementById("terminalOutput");
  if (out) out.innerHTML = '<div class="terminal-empty">Очищено</div>';
  terminalBytes = 0;
}

async function copyTextToClipboard(text) {
  if (
    navigator.clipboard &&
    typeof navigator.clipboard.writeText === "function"
  ) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {}
  }
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.top = "-9999px";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    const ok = document.execCommand("copy");
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}

async function copyTerminalOutput() {
  const out = document.getElementById("terminalOutput");
  if (!out || terminalBytes <= 0) return;
  const text = out.textContent || "";
  if (!text) return;

  const btn = document.getElementById("terminalCopyBtn");
  const ok = await copyTextToClipboard(text);
  if (btn) {
    const orig = btn.dataset.origLabel || btn.textContent;
    btn.dataset.origLabel = orig;
    btn.textContent = ok ? "✅ Скопировано" : "⚠️ Ошибка";
    btn.disabled = true;
    setTimeout(() => {
      btn.textContent = orig;
      btn.disabled = false;
    }, 1500);
  }
}

// ─── История команд (панель) ────────────────────────────────────

function renderTerminalHistory() {
  const list = document.getElementById("terminalHistoryList");
  if (!list) return;
  list.textContent = "";

  if (!terminalHistory.length) {
    const empty = document.createElement("div");
    empty.className = "terminal-history-empty";
    empty.textContent = "История пуста";
    list.appendChild(empty);
    return;
  }

  // Показываем последние сверху
  for (let i = terminalHistory.length - 1; i >= 0; i--) {
    const cmd = terminalHistory[i];
    const row = document.createElement("div");
    row.className = "terminal-history-item";

    const cmdBtn = document.createElement("button");
    cmdBtn.type = "button";
    cmdBtn.className = "terminal-history-cmd";
    cmdBtn.textContent = cmd;
    cmdBtn.title = "Вставить в поле ввода";
    cmdBtn.addEventListener("click", () => {
      const input = document.getElementById("terminalInput");
      if (input) {
        input.value = cmd;
        try {
          input.focus();
          input.setSelectionRange(cmd.length, cmd.length);
        } catch {}
      }
      closeTerminalHistory();
    });

    const delBtn = document.createElement("button");
    delBtn.type = "button";
    delBtn.className = "terminal-history-del";
    delBtn.title = "Удалить команду из истории";
    delBtn.innerHTML = '<i class="ti ti-x"></i>';
    delBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      deleteTerminalHistoryItem(i);
    });

    row.appendChild(cmdBtn);
    row.appendChild(delBtn);
    list.appendChild(row);
  }
}

function deleteTerminalHistoryItem(index) {
  if (index < 0 || index >= terminalHistory.length) return;
  terminalHistory.splice(index, 1);
  terminalHistoryIndex = -1;
  saveTerminalHistory();
  renderTerminalHistory();
}

function clearAllTerminalHistory() {
  terminalHistory = [];
  terminalHistoryIndex = -1;
  saveTerminalHistory();
  renderTerminalHistory();
}

function openTerminalHistory() {
  const panel = document.getElementById("terminalHistoryPanel");
  if (!panel) return;
  renderTerminalHistory();
  panel.style.display = "";
}

function closeTerminalHistory() {
  const panel = document.getElementById("terminalHistoryPanel");
  if (panel) panel.style.display = "none";
}

function toggleTerminalHistory() {
  const panel = document.getElementById("terminalHistoryPanel");
  if (!panel) return;
  if (panel.style.display === "none") openTerminalHistory();
  else closeTerminalHistory();
}

function refreshHistoryIfOpen() {
  const panel = document.getElementById("terminalHistoryPanel");
  if (panel && panel.style.display !== "none") renderTerminalHistory();
}

function attachTerminalDocListeners() {
  if (terminalDocListenersAttached) return;
  terminalDocListenersAttached = true;

  document.addEventListener("click", (e) => {
    const panel = document.getElementById("terminalHistoryPanel");
    if (!panel || panel.style.display === "none") return;
    if (panel.contains(e.target)) return;
    const btn = document.getElementById("terminalHistoryBtn");
    if (btn && (btn === e.target || btn.contains(e.target))) return;
    closeTerminalHistory();
  });

  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    const panel = document.getElementById("terminalHistoryPanel");
    if (panel && panel.style.display !== "none") closeTerminalHistory();
  });
}

// ─── Выполнение команды ─────────────────────────────────────────

async function runTerminalCommand() {
  if (!currentRoot) {
    showAlert("Сначала откройте проект.");
    return;
  }
  if (terminalCurrentRun) {
    showAlert(
      "Команда уже выполняется. Дождитесь завершения или остановите её.",
    );
    return;
  }
  const input = document.getElementById("terminalInput");
  if (!input) return;
  const cmd = input.value.trim();
  if (!cmd) return;

  terminalHistory.push(cmd);
  if (terminalHistory.length > TERMINAL_HISTORY_MAX) terminalHistory.shift();
  saveTerminalHistory();
  terminalHistoryIndex = -1;
  terminalInputBuffer = "";
  refreshHistoryIfOpen();
  input.value = "";

  appendTerminalOutput("$ " + cmd + "\n", "terminal-cmd-echo");

  const runId = "term_" + Date.now();
  terminalCurrentRun = { runId, cmd };

  window._onTerminalOutput = (id, text) => {
    if (!terminalCurrentRun || terminalCurrentRun.runId !== runId) return;
    appendTerminalOutput(String(text ?? ""));
  };

  setTerminalRunning(true);
  try {
    const res = await window.ipcCall("terminal-run", {
      root: currentRoot,
      command: cmd,
    });
    if (!res.ok) {
      appendTerminalOutput(
        "\n[ошибка] " + String(res.data || "") + "\n",
        "terminal-error",
      );
    }
  } catch (e) {
    appendTerminalOutput(
      "\n[ошибка] " + (e.message || e) + "\n",
      "terminal-error",
    );
  } finally {
    if (terminalCurrentRun && terminalCurrentRun.runId === runId) {
      terminalCurrentRun = null;
      window._onTerminalOutput = null;
      setTerminalRunning(false);
      updateTerminalCwd();
      if (
        typeof currentSection !== "undefined" &&
        currentSection === "terminal"
      ) {
        try {
          input.focus();
        } catch {}
      }
    }
  }
}

async function stopTerminalCommand() {
  if (!terminalCurrentRun) return;
  const stopBtn = document.getElementById("terminalStopBtn");
  if (stopBtn) {
    stopBtn.disabled = true;
    stopBtn.textContent = "⏳ Остановка…";
  }
  try {
    window.ipcCall("terminal-stop").catch(() => {});
  } catch {}
}

function initTerminalInput() {
  const input = document.getElementById("terminalInput");
  if (!input) return;
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      runTerminalCommand();
      return;
    }
    if (e.key === "ArrowUp") {
      if (!terminalHistory.length) return;
      e.preventDefault();
      if (terminalHistoryIndex === -1) {
        terminalInputBuffer = input.value;
        terminalHistoryIndex = terminalHistory.length - 1;
      } else if (terminalHistoryIndex > 0) {
        terminalHistoryIndex--;
      }
      input.value = terminalHistory[terminalHistoryIndex] || "";
      setTimeout(() => {
        try {
          input.setSelectionRange(input.value.length, input.value.length);
        } catch {}
      }, 0);
      return;
    }
    if (e.key === "ArrowDown") {
      if (terminalHistoryIndex === -1) return;
      e.preventDefault();
      if (terminalHistoryIndex < terminalHistory.length - 1) {
        terminalHistoryIndex++;
        input.value = terminalHistory[terminalHistoryIndex] || "";
      } else {
        terminalHistoryIndex = -1;
        input.value = terminalInputBuffer || "";
      }
      setTimeout(() => {
        try {
          input.setSelectionRange(input.value.length, input.value.length);
        } catch {}
      }, 0);
      return;
    }
  });
}

function initTerminal() {
  terminalHistory = loadTerminalHistory();
  initTerminalInput();

  const runBtn = document.getElementById("terminalRunBtn");
  if (runBtn) runBtn.addEventListener("click", runTerminalCommand);

  const stopBtn = document.getElementById("terminalStopBtn");
  if (stopBtn) stopBtn.addEventListener("click", stopTerminalCommand);

  const copyBtn = document.getElementById("terminalCopyBtn");
  if (copyBtn) copyBtn.addEventListener("click", copyTerminalOutput);

  const clearBtn = document.getElementById("terminalClearBtn");
  if (clearBtn) clearBtn.addEventListener("click", clearTerminalOutput);

  const historyBtn = document.getElementById("terminalHistoryBtn");
  if (historyBtn) historyBtn.addEventListener("click", toggleTerminalHistory);

  const historyClearAll = document.getElementById("terminalHistoryClearAll");
  if (historyClearAll)
    historyClearAll.addEventListener("click", clearAllTerminalHistory);

  attachTerminalDocListeners();

  updateTerminalCwd();

  const rp = document.getElementById("rootPath");
  if (rp && window.MutationObserver) {
    try {
      const mo = new MutationObserver(() => {
        try {
          updateTerminalCwd();
        } catch {}
      });
      mo.observe(rp, { childList: true, subtree: true, characterData: true });
    } catch {}
  }
}

// Экспорт глобалов (для palette / внешнего кода)
window.updateTerminalCwd = updateTerminalCwd;

// ─── Self-init на загрузке скрипта ───
// Guard от повторной загрузки entry при reloadPlugin: слушатели элементов
// секции не должны навешиваться дважды (DOM секции переживает перезагрузку).
if (!window.__terminalInited) {
  window.__terminalInited = true;
  try {
    initTerminal();
  } catch (e) {
    console.warn("[terminal] init failed:", e);
  }
}

// ─── Регистрация плагина ───
if (window.AICH && window.AICH.plugins) {
  window.AICH.plugins.register("terminal", {
    progressPhases: ["terminal-output"],
    onProgress(_phase, id, msg) {
      if (typeof window._onTerminalOutput === "function") {
        try {
          window._onTerminalOutput(id, msg);
        } catch {}
      }
    },
    async onActivate() {
      try {
        updateTerminalCwd();
      } catch {}
    },
    // Аналог stopAll у npm-scripts: при закрытии проекта снимаем выполняемую
    // команду (backend job) и сбрасываем UI-флаги, иначе процесс продолжает
    // писаться в буфер мёртвой сессии.
    onProjectClosed() {
      if (terminalCurrentRun) {
        try {
          window.ipcCall("terminal-stop").catch(() => {});
        } catch {}
        terminalCurrentRun = null;
        window._onTerminalOutput = null;
        setTerminalRunning(false);
      }
      try {
        updateTerminalCwd();
      } catch {}
    },
    paletteCommands: [
      {
        label: '<i class="ti ti-terminal-2"></i> Терминал',
        action: () => {
          if (typeof window.switchSection === "function") {
            window.switchSection("terminal");
          }
        },
      },
    ],
  });
}
