// sources/js/chat.js
// Оркестратор чата: busy-состояние, таймеры прогресса, resize input,
// выбор фрагмента → анализ, отмена, перезапуск, самопроверка.
// Рендер — в chat-render.js, действия — в chat-actions.js,
// markdown — в chat-markdown.js.

// Общее состояние чата. Объявлено здесь (первым), используется
// в chat-render.js (renderChat/renderMessage) и chat-actions.js
// (cancelEditMessage/resendUserMessage/clearChat/summarizeHistory),
// а также в sessions.js (newChat/switchSession/deleteSession).
let editingMessageIdx = -1;

function setBusy(isBusy) {
  busy = isBusy;
  // Во время работы агента разрешаем ввод и отправку — сообщения попадают в очередь.
  const allowInput = !isBusy || agentRunning;
  sendBtn.disabled = !allowInput;
  chatInputEl.disabled = !allowInput;
  if (agentModeSelectEl) {
    const ddBtn = agentModeSelectEl.querySelector(".dd-btn");
    if (ddBtn) ddBtn.disabled = isBusy;
  }
  const ms = getModelSelect();
  if (ms) {
    const ddBtn = ms.querySelector(".dd-btn");
    if (ddBtn) ddBtn.disabled = isBusy;
  }
  if (thinkToggleBtn) thinkToggleBtn.disabled = isBusy;
  quickBtn.disabled = isBusy;
  fullBtn.disabled = isBusy;
  cancelBtn.style.display = isBusy ? "" : "none";
  if (!isBusy) cancelBtn.disabled = false;
  updateSelectionButton();

  // Пульсация на иконке «ИИ» в рельсе, пока busy (агент / чат / regenerate / summary).
  if (typeof setAgentRailRunning === "function") {
    setAgentRailRunning(isBusy);
  }
}

function startProgressTimer(prefix) {
  stopProgressTimer();
  progressStartedAt = Date.now();
  progressTimer = setInterval(() => {
    const s = Math.floor((Date.now() - progressStartedAt) / 1000);
    projectProgressEl.textContent = `${prefix} ${s}с`;
  }, 1000);
}
function stopProgressTimer() {
  if (progressTimer) {
    clearInterval(progressTimer);
    progressTimer = null;
  }
}

function resizeChatInput() {
  chatInputEl.style.height = "auto";
  chatInputEl.style.height =
    Math.min(chatInputEl.scrollHeight, CHAT_INPUT_MAX_HEIGHT) + "px";
  updateTokenCounter();
}

function updateChatAttachChip() {
  const chip = document.getElementById("chatAttachChip");
  if (!chip) return;
  const agentOn = isAgentEnabled();
  const isImage = typeof isActiveTabImage === "function" && isActiveTabImage();
  const f = typeof getActiveFile === "function" ? getActiveFile() : "";
  if (f && !agentOn && !isImage) {
    const name = String(f).split(/[\\/]/).pop();
    chip.textContent = "📎 " + name;
    chip.title =
      "Код файла «" +
      f +
      "» будет передан ИИ вместе с вопросом. Проект не сканируется.";
    chip.style.display = "";
  } else {
    chip.textContent = "";
    chip.style.display = "none";
  }
}

async function cancelAnalysis() {
  if (!busy) return;
  projectProgressEl.textContent = "Отмена…";
  cancelBtn.disabled = true;
  window.ipcCall("cancel-analysis").catch(() => {});
  setTimeout(() => {
    if (busy) {
      cancelBtn.disabled = false;
      projectProgressEl.textContent = "Отмена отправлена — ожидание…";
    }
  }, 4000);
}

async function restartApp() {
  const ok = await showConfirm(
    "Перезапустить AICH? Несохранённые вкладки пропадут.",
  );
  if (!ok) return;
  try {
    restartBtn.disabled = true;
    restartBtn.textContent = "⏳ Перезапуск…";
    await window.ipcCall("restart-app");
  } catch (e) {
    showAlert("Ошибка: " + (e.message || e));
    restartBtn.disabled = false;
    restartBtn.textContent = "🔄 Перезапустить";
  }
}

// ============ Самопроверка AICH ============
async function runSelftestFromUI(only = null) {
  const btn = document.getElementById("selftestBtn");
  if (busy) return;
  try {
    if (btn) {
      btn.disabled = true;
      btn.classList.remove("ok", "fail");
      btn.textContent = "⏳ Проверка…";
    }
    const res = await window.ipcCall("selftest", { only });
    if (btn) {
      btn.textContent = "🔬 Проверить";
      btn.classList.add(res.ok ? "ok" : "fail");
      setTimeout(() => btn.classList.remove("ok", "fail"), 6000);
      btn.disabled = false;
    }
    if (!res.ok) {
      const text = res.data?.text || "Самопроверка не вернула отчёт";
      addMessage("assistant", "🔬 " + text, { isError: true });
      showAlert(text, { title: "Самопроверка AICH — ошибка", type: "error" });
      return;
    }
    const d = res.data || {};
    const groups = (d.groups || []).map((g) => g.name).join(", ");
    const summary =
      `🔬 Самопроверка пройдена — ${d.passed} проверок, ${d.skipped || 0} пропущено.\n\n` +
      `Группы: ${groups}`;
    addMessage(
      "assistant",
      `🔬 **Самопроверка пройдена** — ${d.passed} проверок, ${d.skipped || 0} пропущено.\n\n` +
        "Группы: " +
        groups +
        "\n\nПолный отчёт доступен агенту действием `selftest`.",
    );
    showAlert(summary, { title: "Самопроверка AICH", type: "success" });
  } catch (e) {
    if (btn) {
      btn.disabled = false;
      btn.textContent = "🔬 Проверить";
    }
    showAlert("Самопроверка не запустилась: " + (e.message || e), {
      title: "Самопроверка AICH",
      type: "error",
    });
  }
}

// ============ Selection analyze ============

function updateSelectionButton() {
  if (!selectionAnalyzeBtn) return;
  if (isActiveTabImage()) {
    selectionAnalyzeBtn.disabled = true;
    return;
  }
  let hasSelection = false;
  if (getActiveFile()) {
    if (isCmActive())
      hasSelection = window.cm.instance.getSelection().text.length > 0;
    else hasSelection = codeInput.selectionStart !== codeInput.selectionEnd;
  }
  selectionAnalyzeBtn.disabled = !hasSelection || !getActiveFile() || busy;
}

async function analyzeSelection() {
  if (!getActiveFile() || busy) return;
  if (isActiveTabImage()) return;
  const sel = getEditorSelection();
  if (!sel.text.trim()) {
    showAlert("Выделите фрагмент.");
    return;
  }
  const { startLine, endLine } = getEditorSelectionLineRange();
  const file = getActiveFile();
  const prompt = `Проанализируй фрагмент ${file} (строки ${startLine}–${endLine}). Найди ошибки, объясни и предложи улучшения.`;
  if (typeof switchSection === "function") switchSection("agent");
  await sendCustomMessage(prompt, sel.text, `${file}:${startLine}-${endLine}`);
}
