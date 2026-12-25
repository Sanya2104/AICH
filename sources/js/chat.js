// sources/js/chat.js
// Оркестратор чата: busy-состояние, таймеры прогресса, resize input,
// выбор фрагмента → анализ, отмена, перезапуск, самопроверка,
// чипы вложения файлов и поповер 📎.

// Общее состояние чата.
let editingMessageIdx = -1;

let _attachPopoverEl = null;

function setBusy(isBusy) {
  busy = isBusy;
  // Поле ввода НЕ блокируем: пользователь может печатать во время генерации.
  // Отправка при busy: агент — в очередь (agentMessageQueue), ask — подсказка.
  sendBtn.disabled = false;
  chatInputEl.disabled = false;
  if (accessSelectEl) {
    const ddBtn = accessSelectEl.querySelector(".dd-btn");
    if (ddBtn) ddBtn.disabled = isBusy;
  }
  if (reasoningSelectEl) {
    const ddBtn = reasoningSelectEl.querySelector(".dd-btn");
    if (ddBtn) ddBtn.disabled = isBusy;
  }
  const ms = getModelSelect();
  if (ms) {
    const ddBtn = ms.querySelector(".dd-btn");
    if (ddBtn) ddBtn.disabled = isBusy;
  }
  quickBtn.disabled = isBusy;
  fullBtn.disabled = isBusy;
  // Кнопка «Отправить» ↔ «Отмена» на месте (справа в toolbar).
  if (sendBtn) sendBtn.style.display = isBusy ? "none" : "";
  cancelBtn.style.display = isBusy ? "" : "none";
  if (!isBusy) cancelBtn.disabled = false;
  updateSelectionButton();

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

// ─── Чипы вложений ───

function _attachBasename(path) {
  return String(path).split(/[\\/]/).pop() || String(path);
}

function _makeAttachmentChip({ path, isActive, isDetached }) {
  const name = _attachBasename(path);

  const chip = document.createElement("span");
  chip.className = "chat-attach-chip" + (isDetached ? " detached" : "");

  const label = document.createElement("span");
  label.className = "chat-attach-label";
  // Имя файла экранируем — приходит с диска, XSS через имя невозможно допустить.
  label.innerHTML =
    '<i class="ti ti-paperclip"></i> ' + Utils.escapeHtml(name);
  label.title = isDetached
    ? `Файл «${path}» откреплён. Кликните, чтобы прикрепить.`
    : `Файл «${path}» прикреплён. Нажмите × чтобы открепить.`;
  if (isActive) {
    label.style.cursor = "pointer";
    label.addEventListener("click", () => {
      if (isDetached) attachFileToChat(path);
      else detachFileFromChat(path);
    });
  }
  chip.appendChild(label);

  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "chat-attach-btn";
  if (isDetached) {
    btn.textContent = "Прикрепить";
    btn.title = "Прикрепить файл обратно к чату";
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      attachFileToChat(path);
    });
  } else {
    btn.innerHTML = '<i class="ti ti-x"></i>';
    btn.title = isActive
      ? "Открепить активный файл (не отправлять его код с вопросом)"
      : "Открепить файл";
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      if (isActive) detachFileFromChat(path);
      else detachFileManualOnly(path);
    });
  }
  chip.appendChild(btn);

  return chip;
}

function updateChatAttachChip() {
  const chip = document.getElementById("chatAttachChip");
  if (!chip) return;

  // Чип показывается ВСЕГДА (в т.ч. в агент-режиме — вложения уходят
  // агенту через opts.files). Поповер 📎 здесь НЕ закрываем: раньше
  // closeAttachFilesPopover() убивал его при первом переключении файла.

  const activeFile = typeof getActiveFile === "function" ? getActiveFile() : "";
  const isImage = typeof isActiveTabImage === "function" && isActiveTabImage();

  const attachments =
    typeof getChatAttachments === "function" ? getChatAttachments() : [];
  const activeAttached = attachments.find((a) => a.isActive);
  const activeDetached = !!(activeFile && !isImage && !activeAttached);
  const manualOnly = attachments.filter((a) => !a.isActive);

  chip.innerHTML = "";

  if (!activeFile || isImage) {
    if (!manualOnly.length) {
      chip.style.display = "none";
      return;
    }
    chip.style.display = "";
    for (const att of manualOnly) {
      chip.appendChild(
        _makeAttachmentChip({
          path: att.path,
          isActive: false,
          isDetached: false,
        }),
      );
    }
    return;
  }

  chip.style.display = "";

  chip.appendChild(
    _makeAttachmentChip({
      path: activeFile,
      isActive: true,
      isDetached: activeDetached,
    }),
  );

  for (const att of manualOnly) {
    chip.appendChild(
      _makeAttachmentChip({
        path: att.path,
        isActive: false,
        isDetached: false,
      }),
    );
  }
}

// ─── Поповер 📎 ───

function toggleAttachFilesPopover() {
  if (_attachPopoverEl) closeAttachFilesPopover();
  else openAttachFilesPopover();
}

// Алиас для кнопки «+» в новом тулбаре.
function openAttachPopover() {
  openAttachFilesPopover();
}

function openAttachFilesPopover() {
  closeAttachFilesPopover();

  const btn = document.getElementById("attachBtn");
  if (!btn) return;

  const textTabs = openTabs.filter((t) => t.kind !== "image");
  const activeFile = typeof getActiveFile === "function" ? getActiveFile() : "";

  const pop = document.createElement("div");
  pop.className = "chat-attach-popover";
  pop.id = "chatAttachPopover";

  const header = document.createElement("div");
  header.className = "chat-attach-popover-header";
  header.textContent = "Прикрепить файлы";
  pop.appendChild(header);

  // ─── Секция: быстрые действия ───
  const actions = document.createElement("div");
  actions.className = "chat-attach-popover-actions";

  // Кнопка «Внешние файлы…» (диалог выбора).
  const externalBtn = document.createElement("button");
  externalBtn.type = "button";
  externalBtn.className = "chat-attach-action";
  externalBtn.innerHTML = '<i class="ti ti-folder-open"></i> Внешние файлы…';
  externalBtn.title = "Выбрать файлы вне проекта";
  externalBtn.onclick = () => {
    closeAttachFilesPopover();
    if (typeof pickFile === "function") pickFile();
  };
  actions.appendChild(externalBtn);

  // Кнопка «Активный файл» (если открыт).
  if (activeFile) {
    const activeBtn = document.createElement("button");
    activeBtn.type = "button";
    activeBtn.className = "chat-attach-action";
    const isAttached = !isFileDetachedFromChat(activeFile);
    // Подпись соответствует СОСТОЯНИЮ: прикреплён → «прикреплён», откреплён → «откреплён».
    activeBtn.innerHTML = isAttached
      ? '<i class="ti ti-file-text"></i> Активный файл (прикреплён)'
      : '<i class="ti ti-file-text"></i> Активный файл (откреплён)';
    activeBtn.title = activeFile;
    activeBtn.onclick = () => {
      if (isFileDetachedFromChat(activeFile)) attachFileToChat(activeFile);
      else detachFileFromChat(activeFile);
      closeAttachFilesPopover();
    };
    actions.appendChild(activeBtn);
  }
  pop.appendChild(actions);

  // ─── Секция: файлы проекта (открытые вкладки) ───
  if (textTabs.length) {
    const listHeader = document.createElement("div");
    listHeader.className = "chat-attach-popover-section";
    listHeader.textContent = "Открытые вкладки";
    pop.appendChild(listHeader);

    const list = document.createElement("div");
    list.className = "chat-attach-popover-list";

    for (const tab of textTabs) {
      const isActive = tab.path === activeFile;

      const item = document.createElement("label");
      item.className = "chat-attach-popover-item";

      const cb = document.createElement("input");
      cb.type = "checkbox";
      if (isActive) {
        cb.checked = !isFileDetachedFromChat(tab.path);
      } else {
        cb.checked = manualChatAttachments.has(tab.path);
      }
      cb.addEventListener("change", () => {
        if (isActive) {
          if (cb.checked) attachFileToChat(tab.path);
          else detachFileFromChat(tab.path);
        } else {
          if (cb.checked) attachFileManualOnly(tab.path);
          else detachFileManualOnly(tab.path);
        }
      });

      const info = document.createElement("span");
      info.className = "chat-attach-popover-info";

      const name = document.createElement("span");
      name.className = "chat-attach-popover-name";
      name.textContent = _attachBasename(tab.path);

      const pathEl = document.createElement("span");
      pathEl.className = "chat-attach-popover-path";
      pathEl.textContent = tab.path;
      pathEl.title = tab.path;

      info.appendChild(name);
      info.appendChild(pathEl);
      item.appendChild(cb);
      item.appendChild(info);
      list.appendChild(item);
    }
    pop.appendChild(list);
  } else if (!currentRoot) {
    const empty = document.createElement("div");
    empty.className = "chat-attach-popover-empty";
    empty.textContent = "Проект не открыт — доступны только внешние файлы";
    pop.appendChild(empty);
  }

  pop.style.visibility = "hidden";
  document.body.appendChild(pop);

  const rect = btn.getBoundingClientRect();
  const popW = pop.offsetWidth;
  const popH = pop.offsetHeight;
  const left = Math.max(8, Math.min(rect.left, window.innerWidth - popW - 8));
  let top = rect.top - popH - 6;
  if (top < 8) top = rect.bottom + 6;
  pop.style.top = top + "px";
  pop.style.left = left + "px";
  pop.style.visibility = "";

  _attachPopoverEl = pop;

  setTimeout(() => {
    document.addEventListener("mousedown", _attachPopoverOutside, true);
    document.addEventListener("keydown", _attachPopoverKey, true);
  }, 0);
}

function _attachPopoverOutside(e) {
  if (!_attachPopoverEl) return;
  if (_attachPopoverEl.contains(e.target)) return;
  const btn = document.getElementById("attachBtn");
  if (btn && btn.contains(e.target)) return;
  closeAttachFilesPopover();
}

function _attachPopoverKey(e) {
  if (e.key === "Escape") {
    e.preventDefault();
    closeAttachFilesPopover();
  }
}

function closeAttachFilesPopover() {
  if (_attachPopoverEl) {
    try {
      _attachPopoverEl.remove();
    } catch {}
    _attachPopoverEl = null;
  }
  document.removeEventListener("mousedown", _attachPopoverOutside, true);
  document.removeEventListener("keydown", _attachPopoverKey, true);
}

async function cancelAnalysis() {
  if (!busy) return;
  projectProgressEl.textContent = "Отмена…";
  cancelBtn.disabled = true;
  // Останавливаем и локального агента: серверную отмену делает
  // cancel-job (trогает и analysis-, и ask-задачи; agent-step убивает
  // stopAgent() своим cancel-job kinds:["agent"]).
  // stopAgent() идемпотентен (ставит флаг + abort контроллера).
  try {
    if (typeof window.stopAgent === "function") window.stopAgent();
  } catch {}
  // 1) Локально разрываем ожидание чатового запроса. Без этого, если
  // сервер не ответил (завис/упал/потерял ответ), UI оставался в busy
  // навсегда — «Стоп» выглядел как неработающая кнопка.
  let aborted = 0;
  try {
    if (typeof window.ipcAbortPending === "function") {
      aborted = window.ipcAbortPending();
    }
  } catch {}
  // 2) Серверную задачу тоже гасим (иначе жжёт токены дальше).
  window.ipcCall("cancel-job", { kinds: ["analysis", "ask"] }).catch(() => {});
  if (aborted > 0) {
    // Ждём, пока finally отправки снимет busy, и восстанавливаем кнопку.
    setTimeout(() => {
      if (cancelBtn.disabled) cancelBtn.disabled = false;
      if (busy) projectProgressEl.textContent = "Отмена отправлена — ожидание…";
    }, 1500);
    return;
  }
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
    restartBtn.innerHTML = '<i class="ti ti-refresh"></i> Перезапустить';
  }
}

// ============ Selftest moved to plugin sources/plugins/selftest/ ============
// UI-вызов самопроверки теперь в плагине selftest (кнопка #selftestBtn,
// модалка отчёта). Ядро больше не выводит результат в чат.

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
