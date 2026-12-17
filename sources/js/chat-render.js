// sources/js/chat-render.js
// Рендер чата: добавление сообщений, инкрементальные обновления,
// отрисовка user/assistant/agent-card.
// editingMessageIdx объявлена в chat.js (оркестратор).

function addMessage(role, content, opts = {}) {
  const msg = { role, content, timestamp: Date.now(), ...opts };
  chatHistory.push(msg);
  appendMessage(msg);
  saveState();
  return msg;
}

function renderChat() {
  if (editingMessageIdx >= 0) {
    if (
      editingMessageIdx >= 0 &&
      (editingMessageIdx >= chatHistory.length ||
        chatHistory[editingMessageIdx].role !== "user")
    ) {
      editingMessageIdx = -1;
    }
  }

  chatMessagesEl.innerHTML = "";
  if (!chatHistory.length) {
    chatMessagesEl.innerHTML =
      '<div class="chat-empty">Начните диалог с ИИ.</div>';
    return;
  }
  for (let i = 0; i < chatHistory.length; i++) {
    const msg = chatHistory[i];
    let node;
    if (msg.kind === "agent-action") node = renderAgentCard(msg);
    else node = renderMessage(msg, i);
    node.dataset.index = String(i);
    chatMessagesEl.appendChild(node);
  }

  if (editingMessageIdx >= 0) {
    requestAnimationFrame(() => {
      const ta = chatMessagesEl.querySelector(".msg-edit-textarea");
      if (ta) {
        ta.scrollIntoView({ block: "center", behavior: "smooth" });
        ta.focus();
        ta.setSelectionRange(ta.value.length, ta.value.length);
      }
    });
  } else {
    chatMessagesEl.scrollTop = chatMessagesEl.scrollHeight;
  }
}

function appendMessage(msg) {
  const placeholder = chatMessagesEl.querySelector(".chat-empty");
  if (placeholder) placeholder.remove();

  const idx = chatHistory.indexOf(msg);
  let node;
  if (msg.kind === "agent-action") node = renderAgentCard(msg);
  else node = renderMessage(msg, idx);
  node.dataset.index = String(idx);
  chatMessagesEl.appendChild(node);

  if (editingMessageIdx < 0) {
    chatMessagesEl.scrollTop = chatMessagesEl.scrollHeight;
  }
}

function replaceMessageAt(idx, msg) {
  if (idx < 0 || idx >= chatHistory.length) {
    renderChat();
    return;
  }
  const oldNode = chatMessagesEl.querySelector(
    `.chat-message[data-index="${idx}"], .agent-card[data-index="${idx}"]`,
  );
  if (!oldNode) {
    renderChat();
    return;
  }
  let node;
  if (msg.kind === "agent-action") node = renderAgentCard(msg);
  else node = renderMessage(msg, idx);
  node.dataset.index = String(idx);
  oldNode.replaceWith(node);
}

function replaceMessage(msg) {
  const idx = chatHistory.indexOf(msg);
  if (idx < 0) {
    renderChat();
    return;
  }
  replaceMessageAt(idx, msg);
}

function renderMessage(msg, idx) {
  const el = document.createElement("div");
  el.className = "chat-message " + (msg.isError ? "error" : msg.role);

  const hasLogs = msg.progressLog && msg.progressLog.length > 0;

  if (msg.isPending && !hasLogs) el.classList.add("pending");
  if (msg.isSummary) el.classList.add("summary-message");
  if (msg.role === "user" && editingMessageIdx === idx)
    el.classList.add("editing");
  if (msg.isQueued) el.classList.add("queued");

  if (msg.role === "user" && editingMessageIdx === idx) {
    const wrap = document.createElement("div");
    wrap.className = "msg-edit-wrap";

    const ta = document.createElement("textarea");
    ta.className = "msg-edit-textarea";
    ta.value = msg.content;
    const autosize = () => {
      ta.style.height = "auto";
      ta.style.height = Math.min(ta.scrollHeight, 300) + "px";
    };
    ta.addEventListener("input", autosize);
    ta.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        saveEditedMessage(idx, ta.value);
      } else if (e.key === "Escape") {
        e.preventDefault();
        cancelEditMessage();
      }
    });
    wrap.appendChild(ta);

    const actions = document.createElement("div");
    actions.className = "msg-edit-actions";

    const saveBtn = document.createElement("button");
    saveBtn.className = "msg-action-btn primary";
    saveBtn.textContent = "💾 Сохранить и отправить";
    saveBtn.title = "Ctrl+Enter";
    saveBtn.onclick = () => saveEditedMessage(idx, ta.value);
    actions.appendChild(saveBtn);

    const cancelBtnEl = document.createElement("button");
    cancelBtnEl.className = "msg-action-btn";
    cancelBtnEl.textContent = "❌ Отмена";
    cancelBtnEl.title = "Esc";
    cancelBtnEl.onclick = () => cancelEditMessage();
    actions.appendChild(cancelBtnEl);

    wrap.appendChild(actions);
    el.appendChild(wrap);

    requestAnimationFrame(autosize);
    return el;
  }

  const meta = document.createElement("div");
  meta.className = "meta";
  const timeStr = msg.timestamp
    ? new Date(msg.timestamp).toLocaleTimeString("ru-RU", {
        hour: "2-digit",
        minute: "2-digit",
      })
    : "";

  if (msg.role === "assistant" && !msg.isPending) {
    meta.classList.add("meta-top");
    const parts = [];
    if (msg.isError) parts.push("⚠️ Ошибка");
    else parts.push("🤖 AI");
    const modelLabel = msg.model || msg.providerName || msg.provider;
    if (modelLabel) parts.push(modelLabel);
    if (msg.providerName && msg.providerName !== modelLabel)
      parts.push(msg.providerName);
    if (msg.filesUsed && msg.filesUsed.length)
      parts.push(msg.filesUsed.length + " файлов");
    if (msg.reasoning) parts.push("🧠");
    if (msg.isSummary) parts.push("📦 summary");
    const left = document.createElement("span");
    left.className = "meta-left";
    left.textContent = parts.join(" · ");
    const right = document.createElement("span");
    right.className = "meta-time";
    right.textContent = timeStr;
    meta.appendChild(left);
    meta.appendChild(right);
  } else {
    const parts = [msg.role === "user" ? "Вы" : "AI"];
    if (msg.isQueued) parts.push("⏳ в очереди");
    if (timeStr) parts.push(timeStr);
    meta.textContent = parts.join(" · ");
    meta.classList.add("meta-bottom");
  }
  el.appendChild(meta);

  const showReasoning = !(
    window.ideSettings && window.ideSettings.showReasoning === false
  );
  if (msg.reasoning && showReasoning) {
    const details = document.createElement("details");
    details.className = "thinking-block";
    const summary = document.createElement("summary");
    summary.textContent = "💭 Размышления";
    details.appendChild(summary);
    const thinkContent = document.createElement("div");
    thinkContent.className = "thinking-content";
    thinkContent.textContent = msg.reasoning;
    details.appendChild(thinkContent);
    el.appendChild(details);
  }

  const body = document.createElement("div");
  body.className = "content";
  if (msg.role === "user" || msg.isError) {
    body.textContent = msg.content;
  } else {
    body.innerHTML = renderMarkdown(msg.content);
    body.querySelectorAll("pre code").forEach((block) => {
      if (window.hljs && !block.classList.contains("hljs")) {
        try {
          hljs.highlightElement(block);
        } catch {}
      }
    });
    enhanceCodeBlocks(body);
  }

  if (hasLogs) {
    const logWrap = document.createElement("details");
    logWrap.className = "progress-log-details";
    if (msg.isPending) logWrap.open = true;

    const summary = document.createElement("summary");
    summary.className = "progress-log-summary";
    const stepCount = msg.progressLog.length;
    summary.textContent = msg.isPending
      ? `🛠 Выполняется… (${stepCount} шагов)`
      : `🛠 История шагов (${stepCount})`;
    logWrap.appendChild(summary);

    const listWrap = document.createElement("div");
    listWrap.className = "progress-log";

    const showAll = !msg.isPending;
    const displayLogs = showAll ? msg.progressLog : msg.progressLog.slice(-5);

    if (!showAll && msg.progressLog.length > 5) {
      const hiddenInfo = document.createElement("div");
      hiddenInfo.className = "progress-item hidden-info";
      hiddenInfo.innerHTML = `<span>… скрыто ${msg.progressLog.length - 5} предыдущих шагов</span>`;
      listWrap.appendChild(hiddenInfo);
    }

    displayLogs.forEach((step, i) => {
      const isLast = i === displayLogs.length - 1;
      const isActive = msg.isPending && isLast;

      const item = document.createElement("div");
      item.className = "progress-item " + (isActive ? "active" : "done");

      if (isActive) {
        const spinner = document.createElement("div");
        spinner.className = "spinner";
        item.appendChild(spinner);
      } else {
        const check = document.createElement("span");
        check.className = "check";
        check.textContent = "✓";
        item.appendChild(check);
      }

      const text = document.createElement("span");
      text.textContent = step.text;
      item.appendChild(text);
      listWrap.appendChild(item);
    });

    logWrap.appendChild(listWrap);
    body.appendChild(logWrap);
  }

  el.appendChild(body);

  if (msg.filesUsed && msg.filesUsed.length) {
    const fu = document.createElement("div");
    fu.className = "files-used";
    fu.textContent = "📁 " + msg.filesUsed.join(", ");
    el.appendChild(fu);
  }

  if (msg.role === "user" && !msg.isPending && idx >= 0) {
    const actions = document.createElement("div");
    actions.className = "msg-actions msg-actions-top";

    const resendBtn = document.createElement("button");
    resendBtn.className = "msg-action-btn";
    resendBtn.textContent = "↻ Повторить";
    resendBtn.title = "Отправить этот запрос ещё раз";
    resendBtn.onclick = () => resendUserMessage(idx);
    actions.appendChild(resendBtn);

    const copyBtn = document.createElement("button");
    copyBtn.className = "msg-action-btn";
    copyBtn.textContent = "📋 Копировать";
    copyBtn.title = "Скопировать текст в буфер обмена";
    copyBtn.onclick = async () => {
      try {
        await navigator.clipboard.writeText(msg.content);
        copyBtn.textContent = "✓";
        setTimeout(() => (copyBtn.textContent = "📋 Копировать"), 1200);
      } catch {}
    };
    actions.appendChild(copyBtn);

    const editBtn = document.createElement("button");
    editBtn.className = "msg-action-btn";
    editBtn.textContent = "✏️ Редактировать";
    editBtn.title = "Изменить текст и отправить заново";
    editBtn.onclick = () => {
      if (busy) return;
      editingMessageIdx = idx;
      renderChat();
    };
    actions.appendChild(editBtn);

    el.appendChild(actions);
  }

  if (
    msg.role === "assistant" &&
    !msg.isPending &&
    !msg.isError &&
    !msg.isSummary &&
    idx >= 0
  ) {
    const actions = document.createElement("div");
    actions.className = "msg-actions msg-actions-top";

    const copyBtn = document.createElement("button");
    copyBtn.className = "msg-action-btn";
    copyBtn.textContent = "📋 Копировать";
    copyBtn.onclick = async () => {
      try {
        await navigator.clipboard.writeText(msg.content);
        copyBtn.textContent = "✓";
        setTimeout(() => (copyBtn.textContent = "📋 Копировать"), 1200);
      } catch {}
    };
    actions.appendChild(copyBtn);

    const regenBtn = document.createElement("button");
    regenBtn.className = "msg-action-btn";
    regenBtn.textContent = "↻ Регенерировать";
    regenBtn.onclick = () => regenerateMessage(idx);
    actions.appendChild(regenBtn);

    const contBtn = document.createElement("button");
    contBtn.className = "msg-action-btn";
    contBtn.textContent = "⏵ Продолжить";
    contBtn.onclick = () => continueMessage(idx);
    actions.appendChild(contBtn);

    el.appendChild(actions);
  }
  return el;
}
