// sources/js/core-storage.js
// Глобальное сохранение состояния (aich.state.v1) + восстановление сессии.
// saveState() — debounced (300ms), с flushSaveState() для beforeunload.

const STORAGE_KEY = "aich.state.v1";
const SAVE_STATE_DEBOUNCE_MS = 300;

let _saveStateTimer = null;

function _saveStateRaw() {
  try {
    saveCurrentChat();
    const state = {
      version: 1,
      savedAt: Date.now(),
      currentRoot,
      activeFile: getActiveFile(),
      openTabs: openTabs.map((t) => ({
        path: t.path,
        cursor: typeof t.cursor === "number" ? t.cursor : 0,
        kind: t.kind || "text",
        root: typeof t.root === "string" && t.root ? t.root : null,
      })),
      model: getModel(),
      accessMode,
      reasoningLevel,
      autoApprove: autoApproveEnabled,
      thinkMode: thinkingEnabled,
      agentMaxSteps: getAgentHardLimit(),
      currentSessionId,
      sidebarWidth: savedSidebarWidth,
      agentSessionsWidth: savedAgentSessionsWidth,
      agentStatusHeight: savedAgentStatusHeight,
      agentLogsHeight: savedAgentLogsHeight,
    };
    const json = JSON.stringify(state);
    if (json.length > STATE_SAVE_MAX_BYTES) {
      console.warn(
        "saveState: state превышает " +
          (STATE_SAVE_MAX_BYTES / 1024 / 1024).toFixed(1) +
          " MB — пропуск записи",
      );
      return;
    }
    localStorage.setItem(STORAGE_KEY, json);
  } catch (e) {
    console.warn("Save state:", e);
  }
}

function saveState() {
  if (_saveStateTimer) clearTimeout(_saveStateTimer);
  _saveStateTimer = setTimeout(() => {
    _saveStateTimer = null;
    _saveStateRaw();
  }, SAVE_STATE_DEBOUNCE_MS);
}

function flushSaveState() {
  if (_saveStateTimer) {
    clearTimeout(_saveStateTimer);
    _saveStateTimer = null;
  }
  _saveStateRaw();
}

window.addEventListener("beforeunload", flushSaveState);

function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const state = JSON.parse(raw);
    if (!state || state.version !== 1) return null;
    return state;
  } catch {
    return null;
  }
}

async function restoreSession() {
  const saved = loadState();

  if (saved && saved.currentSessionId) {
    const sessions = loadSessions();
    if (sessions.find((s) => s.id === saved.currentSessionId)) {
      currentSessionId = saved.currentSessionId;
    }
  }
  if (!currentSessionId) {
    ensureCurrentSession();
  }

  const messages = loadSessionMessages(currentSessionId);
  if (messages.length) {
    chatHistory.length = 0;
    for (const m of messages) {
      if (m && m.kind === "agent-action" && m.status === "pending") {
        m.status = "denied";
        m.resultText = "Прервано перезапуском";
      } else if (m && m.role === "assistant" && m.isPending) {
        m.isPending = false;
        m.isError = true;
        if (!String(m.content || "").trim()) {
          m.content = "(прервано перезапуском)";
        }
      }
      if (m && m.isQueued) delete m.isQueued;
      chatHistory.push(m);
    }
    renderChat();
  }

  renderSessionsList();

  const sessions = loadSessions();
  const cur = sessions.find((s) => s.id === currentSessionId);
  if (cur && sessionNameEl) sessionNameEl.textContent = cur.name;

  if (!saved) return;

  if (Number.isFinite(saved.sidebarWidth) && saved.sidebarWidth > 0) {
    const w = Math.max(220, Math.min(600, saved.sidebarWidth));
    savedSidebarWidth = w;
    if (projectSidebarEl) projectSidebarEl.style.width = w + "px";
  }
  if (
    Number.isFinite(saved.agentSessionsWidth) &&
    saved.agentSessionsWidth > 0
  ) {
    const w = Math.max(180, Math.min(400, saved.agentSessionsWidth));
    savedAgentSessionsWidth = w;
    const el = document.getElementById("agentSessions");
    if (el) el.style.width = w + "px";
  }
  if (Number.isFinite(saved.agentStatusHeight) && saved.agentStatusHeight > 0) {
    savedAgentStatusHeight = saved.agentStatusHeight;
  }
  if (Number.isFinite(saved.agentLogsHeight) && saved.agentLogsHeight > 0) {
    savedAgentLogsHeight = saved.agentLogsHeight;
  }

  const ms = getModelSelect();
  if (
    ms &&
    saved.model &&
    [...ms.querySelectorAll(".dd-item")].some(
      (o) => o.dataset.value === saved.model,
    )
  ) {
    ms.dataset.model = saved.model;
    applyModelUI();
  }
  if (saved.agentMaxSteps) {
    const el = document.getElementById("agentMaxSteps");
    if (el) el.value = String(saved.agentMaxSteps);
  }
  if (["read", "sandbox", "full"].includes(saved.accessMode)) {
    setAccessMode(saved.accessMode);
  } else if (["read", "sandbox", "full"].includes(saved.agentMode)) {
    // Legacy: agentMode → accessMode.
    setAccessMode(saved.agentMode === "read" ? "read" : saved.agentMode === "sandbox" ? "sandbox" : "full");
  } else if (["off", "ask"].includes(saved.agentMode) || saved.agentMode === true) {
    setAccessMode("full");
  }
  if (typeof saved.reasoningLevel === "string") {
    setReasoningLevel(saved.reasoningLevel);
  }
  // Флаг «Без подтверждений» (задаётся при выборе режима доступа).
  if (typeof saved.autoApprove === "boolean") {
    autoApproveEnabled = saved.autoApprove;
  }
  if (saved.thinkMode) {
    thinkingEnabled = true;
    if (typeof updateReasoningUI === "function") updateReasoningUI();
  } else if (saved.thinkMode === false) {
    // Симметрично save: явный false тоже восстанавливаем (reasoningLevel
    // и showReasoning хранятся отдельно и выше/в ideSettings).
    thinkingEnabled = false;
    if (typeof updateReasoningUI === "function") updateReasoningUI();
  }

  if (saved.currentRoot) {
    try {
      await loadRoot(saved.currentRoot, { silent: true });
    } catch (e) {
      console.warn("Restore project:", e);
    }
  }

  const wantedTabs = Array.isArray(saved.openTabs)
    ? saved.openTabs
    : saved.activeFile
      ? [{ path: saved.activeFile, cursor: 0 }]
      : [];

  const cursorMap = new Map();
  for (const t of wantedTabs) {
    // Ключ курсора — root + "::" + path.
    if (t && t.path && typeof t.cursor === "number") {
      cursorMap.set((t.root || "") + "::" + t.path, t.cursor);
    }
  }

  for (const t of wantedTabs) {
    if (!t || !t.path) continue;
    if (t.root === null) {
      // Внешние файлы НЕ восстанавливаются автоматически.
      continue;
    }
    if (!saved.currentRoot) continue;
    if (typeof t.root === "string" && t.root && t.root !== saved.currentRoot)
      continue;
    const stillExists = currentFiles.some((f) => f.path === t.path);
    if (!stillExists) continue;
    await openFile(t.path);
  }

  for (const tab of openTabs) {
    const ck = (tab.root || "") + "::" + tab.path;
    if (cursorMap.has(ck)) tab.cursor = cursorMap.get(ck);
  }

  if (saved.activeFile) {
    // Учитываем root при поиске вкладки.
    const idx = openTabs.findIndex(
      (x) => x.root === saved.currentRoot && x.path === saved.activeFile,
    );
    if (idx >= 0) {
      activeTabIndex = idx;
      restoreTabState(idx);
      updateContextUI();
      renderTabBar();
      saveState();
    }
  }

  // Прерванный ход агента: восстанавливаем prompt «Возобновить ход?» —
  // раньше агентский in_progress-стейт молча оставался в истории, и
  // пользователю приходилось вручную печатать «продолжи».
  try {
    if (typeof findResumableAgentState === "function") {
      const resume = findResumableAgentState();
      if (resume && String(resume.task || "").trim()) {
        addMessage(
          "assistant",
          '<i class="ti ti-player-pause"></i> Обнаружен прерванный ход агента. Нажмите Enter / «Продолжить», чтобы возобновить задачу.',
          { isError: false },
        );
        chatInputEl.value = "продолжи";
        resizeChatInput();
      }
    }
  } catch {}
}
