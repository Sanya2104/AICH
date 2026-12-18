// sources/js/chat-render.js
// Рендер чата: добавление сообщений, инкрементальные обновления,
// отрисовка user/assistant/agent-turn.

function addMessage(role, content, opts = {}) {
  const msg = { role, content, timestamp: Date.now(), ...opts };
  chatHistory.push(msg);
  if (role === "assistant") {
    const prev = chatHistory[chatHistory.length - 2];
    if (prev && prev.kind === "agent-action") {
      // Тёрн уже существует — пересоздаём только его, не весь чат.
      const idx = chatHistory.indexOf(msg);
      replaceMessageAt(idx, msg);
    } else {
      appendMessage(msg);
    }
  } else {
    appendMessage(msg);
  }
  saveState();
  return msg;
}

function _findTurnBounds(idx) {
  if (idx < 0 || idx >= chatHistory.length) return null;
  const cur = chatHistory[idx];
  if (!cur || cur.role === "user") return null;
  if (cur.kind !== "agent-action" && cur.role !== "assistant") return null;

  let start = idx;
  let end = idx;
  while (start > 0) {
    const p = chatHistory[start - 1];
    if (p.role === "user") break;
    if (p.kind === "agent-action" || p.role === "assistant") start--;
    else break;
  }
  while (end + 1 < chatHistory.length) {
    const n = chatHistory[end + 1];
    if (n.role === "user") break;
    if (n.kind === "agent-action" || n.role === "assistant") end++;
    else break;
  }

  let hasAction = false;
  let hasPendingAssistant = false;
  for (let k = start; k <= end; k++) {
    if (chatHistory[k].kind === "agent-action") hasAction = true;
    if (chatHistory[k].role === "assistant" && chatHistory[k].isPending)
      hasPendingAssistant = true;
  }
  if (!hasAction && !hasPendingAssistant) return null;
  return { start, end };
}

// Плавный автоскролл: только если пользователь внизу.
function _maybeScrollToBottom() {
  const el = chatMessagesEl;
  if (!el) return;
  const isNearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 100;
  if (isNearBottom) el.scrollTop = el.scrollHeight;
}

// Рендер pending-блока (лог шагов или «Думает…»).
// Используется и в renderAgentTurn (agent-ui.js), и в updatePendingLog.
function _renderPendingBlock(m) {
  const pendingDiv = document.createElement("div");
  pendingDiv.className = "turn-pending";
  if (m.progressLog && m.progressLog.length) {
    const det = document.createElement("details");
    det.className = "progress-log-details";
    // Сохраняем «открыт/закрыт» через msg._progressLogOpen —
    // переживает и updatePendingLog, и полный ререндер тёрна.
    if (m._progressLogOpen) det.open = true;
    det.addEventListener("toggle", () => {
      m._progressLogOpen = det.open;
    });
    const sum = document.createElement("summary");
    sum.className = "progress-log-summary";
    sum.textContent = `🛠 Выполняется… (${m.progressLog.length} шагов)`;
    det.appendChild(sum);

    const list = document.createElement("div");
    list.className = "progress-log";

    const displayLogs = m.progressLog.slice(-5);
    if (m.progressLog.length > 5) {
      const hiddenInfo = document.createElement("div");
      hiddenInfo.className = "progress-item hidden-info";
      hiddenInfo.innerHTML = `<span>… скрыто ${m.progressLog.length - 5} предыдущих шагов</span>`;
      list.appendChild(hiddenInfo);
    }
    displayLogs.forEach((step, i) => {
      const isLast = i === displayLogs.length - 1;
      const isActive = m.isPending && isLast;
      const itemEl = document.createElement("div");
      itemEl.className = "progress-item " + (isActive ? "active" : "done");
      if (isActive) {
        const spinner = document.createElement("div");
        spinner.className = "spinner";
        itemEl.appendChild(spinner);
      } else {
        const check = document.createElement("span");
        check.className = "check";
        check.textContent = "✓";
        itemEl.appendChild(check);
      }
      const textEl = document.createElement("span");
      textEl.textContent = step.text;
      itemEl.appendChild(textEl);
      list.appendChild(itemEl);
    });

    det.appendChild(list);
    pendingDiv.appendChild(det);
  } else {
    const line = document.createElement("div");
    line.className = "turn-pending-line";
    line.innerHTML = '<span class="spinner"></span> Думает…';
    pendingDiv.appendChild(line);
  }
  return pendingDiv;
}

// Точечное обновление pending-лога: заменяем только .turn-pending
// внутри существующего тёрна, без пересоздания всего тёрна.
// Если тёрна или pending-блока нет — fallback на replaceMessageAt.
function updatePendingLog(pendingMsg) {
  const turnEl = chatMessagesEl.querySelector(
    ".chat-message.agent-turn.pending-turn",
  );
  if (!turnEl) {
    const idx = chatHistory.indexOf(pendingMsg);
    if (idx >= 0) replaceMessageAt(idx, pendingMsg);
    return;
  }
  const pendingDiv = turnEl.querySelector(".turn-pending");
  if (!pendingDiv) {
    const idx = chatHistory.indexOf(pendingMsg);
    if (idx >= 0) replaceMessageAt(idx, pendingMsg);
    return;
  }
  const newPending = _renderPendingBlock(pendingMsg);
  pendingDiv.replaceWith(newPending);
  _maybeScrollToBottom();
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

  let i = 0;
  while (i < chatHistory.length) {
    const msg = chatHistory[i];
    if (msg.role === "user") {
      const node = renderMessage(msg, i);
      node.dataset.index = String(i);
      chatMessagesEl.appendChild(node);
      i++;
      continue;
    }
    if (msg.kind === "agent-action" || msg.role === "assistant") {
      const items = [];
      let j = i;
      while (j < chatHistory.length) {
        const m = chatHistory[j];
        if (m.role === "user") break;
        if (m.kind === "agent-action" || m.role === "assistant") {
          items.push({ msg: m, index: j });
          j++;
        } else break;
      }
      const hasAction = items.some((it) => it.msg.kind === "agent-action");
      const hasPendingAssistant = items.some(
        (it) => it.msg.role === "assistant" && it.msg.isPending,
      );
      if (hasAction || hasPendingAssistant) {
        const node = renderAgentTurn(items);
        node.dataset.index = String(i);
        chatMessagesEl.appendChild(node);
        i = j;
        continue;
      } else {
        for (const it of items) {
          const node = renderMessage(it.msg, it.index);
          node.dataset.index = String(it.index);
          chatMessagesEl.appendChild(node);
        }
        i = j;
        continue;
      }
    }
    const node = renderMessage(msg, i);
    node.dataset.index = String(i);
    chatMessagesEl.appendChild(node);
    i++;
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
  const isPendingAssistant = msg.role === "assistant" && msg.isPending;
  if (msg.kind === "agent-action" || isPendingAssistant) {
    // Pending-ассистента рендерим сразу как тёрн, чтобы updatePendingLog
    // мог делать точечные обновления с первого же шага.
    node = renderAgentTurn([{ msg, index: idx }]);
  } else {
    node = renderMessage(msg, idx);
  }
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

  const prevScrollTop = chatMessagesEl.scrollTop;
  const wasNearBottom =
    chatMessagesEl.scrollHeight -
      chatMessagesEl.scrollTop -
      chatMessagesEl.clientHeight <
    100;

  const restoreScroll = () => {
    if (wasNearBottom) {
      chatMessagesEl.scrollTop = chatMessagesEl.scrollHeight;
    } else {
      chatMessagesEl.scrollTop = prevScrollTop;
    }
  };

  const bounds = _findTurnBounds(idx);
  if (bounds) {
    const oldTurn = chatMessagesEl.querySelector(
      `.chat-message.agent-turn[data-index="${bounds.start}"]`,
    );
    if (oldTurn) {
      const items = [];
      for (let k = bounds.start; k <= bounds.end; k++) {
        items.push({ msg: chatHistory[k], index: k });
      }
      const newTurn = renderAgentTurn(items);
      newTurn.dataset.index = String(bounds.start);
      oldTurn.replaceWith(newTurn);
      restoreScroll();
      return;
    }
    renderChat();
    return;
  }

  const oldNode = chatMessagesEl.querySelector(
    `.chat-message[data-index="${idx}"]`,
  );
  if (!oldNode) {
    renderChat();
    return;
  }
  const node = renderMessage(msg, idx);
  node.dataset.index = String(idx);
  oldNode.replaceWith(node);
  restoreScroll();
}

function replaceMessage(msg) {
  const idx = chatHistory.indexOf(msg);
  if (idx < 0) {
    renderChat();
    return;
  }
  replaceMessageAt(idx, msg);
}

// Лейблы режима для бейджа на user-сообщении.
// Дублируется из agent-run.js — чтобы chat-render.js не зависел от него.
const _USER_MODE_LABELS = {
  chat: "💬 Чат",
  ask: "❓ Вопрос",
  plan: "📋 План",
  agent: "🤖 Агент",
};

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
    // Бейдж режима: «Вы · 💬 Чат · 19:15» или «Вы · 🤖 Агент · 19:15».
    if (msg.role === "user" && msg.taskKind) {
      const lbl = _USER_MODE_LABELS[msg.taskKind];
      if (lbl) parts.push(lbl);
    }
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
    if (msg._thinkingOpen) details.open = true;
    details.addEventListener("toggle", () => {
      msg._thinkingOpen = details.open;
    });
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
    if (msg._progressLogOpen) logWrap.open = true;
    logWrap.addEventListener("toggle", () => {
      msg._progressLogOpen = logWrap.open;
    });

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
