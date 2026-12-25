// sources/js/chat-render.js
// Рендер чата: добавление сообщений, инкрементальные обновления,
// отрисовка user/assistant/agent-turn.

// Параметры «печатающего» стриминга.
// _INTERVAL — как часто тикаем; _REVEAL — сколько символов раскрываем
// за тик (базово). Итог: ~75 симв/с — эффект набора текста.
// Используется в send.js / chat-actions.js через typeof.
const STREAM_RENDER_INTERVAL_MS = 40;
const STREAM_REVEAL_CHARS = 3;

// Inline-контейнеры, внутрь которых вставляем курсор (без новой строки).
const _CURSOR_INLINE_HOSTS = new Set([
  "P",
  "LI",
  "H1",
  "H2",
  "H3",
  "H4",
  "H5",
  "H6",
  "STRONG",
  "EM",
]);

// Сколько символов реально показать в данный момент.
// Если _revealedLen не задан — показываем всё (обратная совместимость).
function _revealedContent(m) {
  if (!m) return "";
  const full = m.content || "";
  if (typeof m._revealedLen !== "number") return full;
  return full.slice(0, m._revealedLen);
}

// Насколько вырастет _revealedLen за один тик.
// Базово — STREAM_REVEAL_CHARS; если буфер сильно отстаёт от
// показанного — шаг растёт, чтобы длинные ответы не «висели».
function _nextRevealLen(total, cur) {
  const behind = total - cur;
  if (behind <= 0) return cur;
  let step = STREAM_REVEAL_CHARS;
  if (behind > 50) step = 6;
  if (behind > 150) step = 12;
  if (behind > 400) step = 25;
  return Math.min(total, cur + step);
}

function addMessage(role, content, opts = {}) {
  const msg = { role, content, timestamp: Date.now(), ...opts };
  chatHistory.push(msg);
  if (role === "assistant") {
    const prev = chatHistory[chatHistory.length - 2];
    if (prev && prev.kind === "agent-action") {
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

function _maybeScrollToBottom() {
  const el = chatMessagesEl;
  if (!el) return;
  const isNearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 100;
  if (isNearBottom) el.scrollTop = el.scrollHeight;
}

// Курсор стриминга — простая вертикальная палочка.
// Стили (цвет по теме) — в chat.css (.streaming-cursor) и themes.css
// (light-вариант цвета). Здесь — только класс + анимация через
// Web Animations API (пульсация opacity).
function _makeStreamingCursor() {
  const cursor = document.createElement("span");
  cursor.className = "streaming-cursor";
  cursor.textContent = "|";
  if (cursor.animate) {
    cursor.animate([{ opacity: 1 }, { opacity: 0.2 }, { opacity: 1 }], {
      duration: 1000,
      iterations: Infinity,
    });
  }
  return cursor;
}

// Вставляет курсор внутрь последнего блочного элемента (p/li/заголовок),
// чтобы он не добавлял новую строку и не дёргал layout.
// Если последний элемент — pre / ul / table / div.code-block-inner —
// курсор добавляется после него (на новой строке, это допустимо).
function _attachCursor(container, cursor) {
  const last = container.lastElementChild;
  if (last && _CURSOR_INLINE_HOSTS.has(last.tagName)) {
    last.appendChild(cursor);
  } else {
    container.appendChild(cursor);
  }
}

function _appendCursorTo(container) {
  if (!container) return;
  container.querySelectorAll(".streaming-cursor").forEach((c) => c.remove());
  const cursor = _makeStreamingCursor();
  _attachCursor(container, cursor);
}

// Рендер pending-блока (лог шагов / «Думает…» / стриминг-контент).
// Во время стриминга намеренно не вызываем hljs/enhanceCodeBlocks —
// это будет сделано один раз в renderMessage() на финале.
// Блоку проставляется data-pending-id (стабильный id сообщения) —
// updatePendingLog найдёт именно этот блок, а не «последний».
let _pendingDomIdSeq = 0;
function _renderPendingBlock(m) {
  const pendingDiv = document.createElement("div");
  pendingDiv.className = "turn-pending";
  if (!m._pendingDomId) m._pendingDomId = "pd_" + ++_pendingDomIdSeq;
  pendingDiv.dataset.pendingId = m._pendingDomId;

  // Стриминг: показываем уже полученный (и уже раскрытый) текст.
  if (m._streaming && (m.content || m.reasoning)) {
    const showReasoning = !(
      window.ideSettings && window.ideSettings.showReasoning === false
    );

    if (m.reasoning && showReasoning) {
      const det = document.createElement("details");
      det.className = "thinking-block streaming-reasoning";
      if (m._thinkingOpen) det.open = true;
      det.addEventListener("toggle", () => {
        m._thinkingOpen = det.open;
      });
      const sum = document.createElement("summary");
      sum.innerHTML = '<i class="ti ti-message-circle"></i> Размышления';
      det.appendChild(sum);
      const tc = document.createElement("div");
      tc.className = "thinking-content";
      tc.textContent = m.reasoning;
      det.appendChild(tc);
      pendingDiv.appendChild(det);
    }

    const textDiv = document.createElement("div");
    textDiv.className = "content turn-text streaming-text";
    const revealed = _revealedContent(m);
    if (revealed) {
      textDiv.innerHTML = renderMarkdown(revealed);
    }
    _appendCursorTo(textDiv);
    pendingDiv.appendChild(textDiv);
    return pendingDiv;
  }

  if (m.progressLog && m.progressLog.length) {
    const det = document.createElement("details");
    det.className = "progress-log-details";
    if (m._progressLogOpen) det.open = true;
    det.addEventListener("toggle", () => {
      m._progressLogOpen = det.open;
    });
    const sum = document.createElement("summary");
    sum.className = "progress-log-summary";
    sum.innerHTML = `<i class="ti ti-tool"></i> Выполняется… (${m.progressLog.length} шагов)`;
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
        check.innerHTML = '<i class="ti ti-check"></i>';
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

// Точечное обновление pending-блока.
// Стриминг: обновляем только .streaming-text (без replaceWith всего
// pendingDiv) + восстанавливаем scroll, чтобы не было «прыжков».
// Сохраняем/восстанавливаем scroll внутри <pre>.
// Курсор переиспользуется (не пересоздаётся) — пульсация не сбивается.
// Не-стриминг (лог шагов / «Думает…»): как раньше — replace блока.
//
// ВАЖНО: ищем `.turn-pending` напрямую — комбинация классов
// `.chat-message.agent-turn.pending-turn` может отсутствовать,
// что раньше приводило к fallback → replaceMessageAt → пересозданию
// всего блока на каждом тике (мигание из-за animation: msg-in).
function updatePendingLog(pendingMsg) {
  // Ищем блок именно переданного pending-сообщения (по data-pending-id);
  // fallback — последний .turn-pending (старые сообщения без атрибута).
  let pendingDiv = null;
  if (pendingMsg && pendingMsg._pendingDomId) {
    pendingDiv = chatMessagesEl.querySelector(
      `.turn-pending[data-pending-id="${pendingMsg._pendingDomId}"]`,
    );
  }
  if (!pendingDiv) {
    const pendingDivs = chatMessagesEl.querySelectorAll(".turn-pending");
    pendingDiv =
      pendingDivs.length > 0 ? pendingDivs[pendingDivs.length - 1] : null;
  }
  if (!pendingDiv) {
    const idx = chatHistory.indexOf(pendingMsg);
    if (idx >= 0) replaceMessageAt(idx, pendingMsg);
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

  // ─── Стриминг: обновляем in-place ───
  if (pendingMsg._streaming && (pendingMsg.content || pendingMsg.reasoning)) {
    let streamWrap = pendingDiv.querySelector(".streaming-text");

    if (!streamWrap) {
      // Первый переход «спиннер → стриминг» — перестраиваем один раз.
      pendingDiv.innerHTML = "";
      const showReasoning = !(
        window.ideSettings && window.ideSettings.showReasoning === false
      );
      if (pendingMsg.reasoning && showReasoning) {
        const det = document.createElement("details");
        det.className = "thinking-block streaming-reasoning";
        if (pendingMsg._thinkingOpen) det.open = true;
        det.addEventListener("toggle", () => {
          pendingMsg._thinkingOpen = det.open;
        });
        const sum = document.createElement("summary");
        sum.innerHTML = '<i class="ti ti-message-circle"></i> Размышления';
        det.appendChild(sum);
        const tc = document.createElement("div");
        tc.className = "thinking-content";
        tc.textContent = pendingMsg.reasoning || "";
        det.appendChild(tc);
        pendingDiv.appendChild(det);
      }
      streamWrap = document.createElement("div");
      streamWrap.className = "content turn-text streaming-text";
      pendingDiv.appendChild(streamWrap);
    } else {
      const rContent = pendingDiv.querySelector(
        ".streaming-reasoning .thinking-content",
      );
      if (rContent) rContent.textContent = pendingMsg.reasoning || "";
    }

    // Сохраняем скролл внутри <pre>, чтобы не сбрасывался при пересборке.
    const preScrolls = [];
    streamWrap.querySelectorAll("pre").forEach((pre) => {
      preScrolls.push({ left: pre.scrollLeft, top: pre.scrollTop });
    });

    // Сохраняем курсор, чтобы не пересоздавать (анимация не сбивается).
    const savedCursor = streamWrap.querySelector(".streaming-cursor");
    if (savedCursor) savedCursor.remove();

    // Показываем только раскрытую часть (эффект «печатания»).
    streamWrap.innerHTML = renderMarkdown(_revealedContent(pendingMsg));

    // Восстанавливаем скролл <pre> (для тех, что остались).
    streamWrap.querySelectorAll("pre").forEach((pre, i) => {
      const s = preScrolls[i];
      if (s) {
        pre.scrollLeft = s.left;
        pre.scrollTop = s.top;
      }
    });

    // Возвращаем курсор: тот же элемент (плавно) или новый (первый раз).
    if (savedCursor) {
      _attachCursor(streamWrap, savedCursor);
    } else {
      _appendCursorTo(streamWrap);
    }

    // Подсветка кода и кнопки копирования — отложены до финала.
    restoreScroll();
    return;
  }

  // ─── Не-стриминг: replace блока (лог шагов / Думает…) ───
  const newPending = _renderPendingBlock(pendingMsg);
  pendingDiv.replaceWith(newPending);
  restoreScroll();
}

function renderChat() {
  if (
    editingMessageIdx >= 0 &&
    (editingMessageIdx >= chatHistory.length ||
      chatHistory[editingMessageIdx].role !== "user")
  ) {
    editingMessageIdx = -1;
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

function _getUserAttachedFiles(msg) {
  const ctx = msg && msg.savedContext;
  if (!ctx) return [];
  if (Array.isArray(ctx.files) && ctx.files.length) {
    return ctx.files
      .map((f) => (typeof f === "string" ? f : f && f.path))
      .filter(Boolean);
  }
  if (ctx.filePath) {
    return String(ctx.filePath)
      .split(/,\s*/)
      .map((s) => s.trim())
      .filter(Boolean);
  }
  return [];
}

const _USER_MODE_LABELS = {
  chat: "Чат",
  ask: "Вопрос",
  plan: "План",
  agent: "Агент",
};

function renderMessage(msg, idx) {
  const el = document.createElement("div");
  el.className = "chat-message " + (msg.isError ? "error" : msg.role);

  const hasLogs = msg.progressLog && msg.progressLog.length > 0;

  if (msg.isPending && !hasLogs && !msg._streaming) el.classList.add("pending");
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
    saveBtn.innerHTML = '<i class="ti ti-device-floppy"></i> Сохранить и отправить';
    saveBtn.title = "Ctrl+Enter";
    saveBtn.onclick = () => saveEditedMessage(idx, ta.value);
    actions.appendChild(saveBtn);

    const cancelBtnEl = document.createElement("button");
    cancelBtnEl.className = "msg-action-btn";
    cancelBtnEl.innerHTML = '<i class="ti ti-x"></i> Отмена';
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
    if (msg.isError) parts.push("Ошибка");
    else parts.push("AI");
    const modelLabel = msg.model || msg.providerName || msg.provider;
    if (modelLabel) parts.push(modelLabel);
    if (msg.providerName && msg.providerName !== modelLabel)
      parts.push(msg.providerName);
    if (msg.filesUsed && msg.filesUsed.length)
      parts.push(msg.filesUsed.length + " файлов");
    if (msg.reasoning) parts.push("размышления");
    if (msg.isSummary) parts.push("summary");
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
    if (msg.isQueued) parts.push("в очереди");
    if (msg.role === "user" && msg.taskKind) {
      const lbl = _USER_MODE_LABELS[msg.taskKind];
      if (lbl) parts.push(lbl);
    }
    if (timeStr) parts.push(timeStr);
    meta.textContent = parts.join(" · ");
    meta.classList.add("meta-bottom");
  }
  el.appendChild(meta);

  if (msg.role === "user") {
    const attached = _getUserAttachedFiles(msg);
    if (attached.length) {
      const attWrap = document.createElement("div");
      attWrap.className = "chat-msg-attachments";
      for (const p of attached) {
        const chip = document.createElement("span");
        chip.className = "chat-msg-attachment";
        const name = String(p).split(/[\\/]/).pop() || String(p);
        // Имя файла экранируем — приходит из savedContext сообщения.
        chip.innerHTML = '<i class="ti ti-paperclip"></i> ' + Utils.escapeHtml(name);
        chip.title = p;
        attWrap.appendChild(chip);
      }
      el.appendChild(attWrap);
    }
  }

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
    summary.innerHTML = '<i class="ti ti-message-circle"></i> Размышления';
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
    summary.innerHTML = msg.isPending
      ? `<i class="ti ti-tool"></i> Выполняется… (${stepCount} шагов)`
      : `<i class="ti ti-tool"></i> История шагов (${stepCount})`;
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
        check.innerHTML = '<i class="ti ti-check"></i>';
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
    fu.innerHTML =
      '<i class="ti ti-folder"></i> ' +
      msg.filesUsed.map((f) => Utils.escapeHtml(String(f))).join(", ");
    el.appendChild(fu);
  }

  if (msg.role === "user" && !msg.isPending && idx >= 0) {
    const actions = document.createElement("div");
    actions.className = "msg-actions msg-actions-top";

    const resendBtn = document.createElement("button");
    resendBtn.className = "msg-action-btn";
    resendBtn.innerHTML = '<i class="ti ti-refresh"></i> Повторить';
    resendBtn.title = "Отправить этот запрос ещё раз";
    resendBtn.onclick = () => resendUserMessage(idx);
    actions.appendChild(resendBtn);

    const copyBtn = document.createElement("button");
    copyBtn.className = "msg-action-btn";
    copyBtn.innerHTML = '<i class="ti ti-clipboard"></i> Копировать';
    copyBtn.title = "Скопировать текст в буфер обмена";
    copyBtn.onclick = async () => {
      try {
        await navigator.clipboard.writeText(msg.content);
        copyBtn.innerHTML = '<i class="ti ti-check"></i>';
        setTimeout(() => (copyBtn.innerHTML = '<i class="ti ti-clipboard"></i> Копировать'), 1200);
      } catch {}
    };
    actions.appendChild(copyBtn);

    const editBtn = document.createElement("button");
    editBtn.className = "msg-action-btn";
    editBtn.innerHTML = '<i class="ti ti-pencil"></i> Редактировать';
    editBtn.title = "Изменить текст и отправить заново";
    editBtn.onclick = () => {
      if (busy) return;
      editingMessageIdx = idx;
      renderChat();
    };
    actions.appendChild(editBtn);

    el.appendChild(actions);
  }

  if (msg.role === "assistant" && !msg.isPending && !msg.isSummary && idx >= 0) {
    // Кнопки для ошибочных сообщений: если частичный результат стрима
    // сохранился (отмена/таймаут), даём «Копировать» и «Продолжить».
    if (msg.isError) {
      const hasPartial =
        typeof msg.partialResult === "string" && msg.partialResult.length > 0;
      const ctxMode = msg.savedContext && msg.savedContext.mode;
      const canContinue = hasPartial || ctxMode === "analyze-project" || ctxMode === "analyze-project-full";
      if (hasPartial || canContinue) {
        const actions = document.createElement("div");
        actions.className = "msg-actions msg-actions-top";

        if (hasPartial) {
          const copyBtn = document.createElement("button");
          copyBtn.className = "msg-action-btn";
          copyBtn.innerHTML = '<i class="ti ti-clipboard"></i> Копировать';
          copyBtn.title = "Скопировать частичный результат в буфер обмена";
          copyBtn.onclick = async () => {
            try {
              await navigator.clipboard.writeText(msg.partialResult);
              copyBtn.innerHTML = '<i class="ti ti-check"></i>';
              setTimeout(() => (copyBtn.innerHTML = '<i class="ti ti-clipboard"></i> Копировать'), 1200);
            } catch {}
          };
          actions.appendChild(copyBtn);
        }

        if (canContinue) {
          const contBtn = document.createElement("button");
          contBtn.className = "msg-action-btn";
          contBtn.innerHTML = '<i class="ti ti-player-play"></i> Продолжить';
          contBtn.title =
            ctxMode === "agent"
              ? "Продолжить задачу агента"
              : ctxMode && ctxMode.startsWith("analyze")
                ? "Перезапустить анализ (частичные находки будут учтены)"
                : "Продолжить ответ";
          contBtn.onclick = () => continueMessage(idx);
          actions.appendChild(contBtn);
        }

        el.appendChild(actions);
      }
      return el;
    }

    const actions = document.createElement("div");
    actions.className = "msg-actions msg-actions-top";

    const copyBtn = document.createElement("button");
    copyBtn.className = "msg-action-btn";
    copyBtn.innerHTML = '<i class="ti ti-clipboard"></i> Копировать';
    copyBtn.onclick = async () => {
      try {
        await navigator.clipboard.writeText(msg.content);
        copyBtn.innerHTML = '<i class="ti ti-check"></i>';
        setTimeout(() => (copyBtn.innerHTML = '<i class="ti ti-clipboard"></i> Копировать'), 1200);
      } catch {}
    };
    actions.appendChild(copyBtn);

    const regenBtn = document.createElement("button");
    regenBtn.className = "msg-action-btn";
    regenBtn.innerHTML = '<i class="ti ti-refresh"></i> Регенерировать';
    regenBtn.onclick = () => regenerateMessage(idx);
    actions.appendChild(regenBtn);

    const contBtn = document.createElement("button");
    contBtn.className = "msg-action-btn";
    contBtn.innerHTML = '<i class="ti ti-player-play"></i> Продолжить';
    contBtn.onclick = () => continueMessage(idx);
    actions.appendChild(contBtn);

    // «Откатить ход» — для финальных сообщений агента с изменёнными файлами.
    if (
      msg.agentTurnResult &&
      Array.isArray(msg.agentTurnResult.changedFiles) &&
      msg.agentTurnResult.changedFiles.length
    ) {
      const revertBtn = document.createElement("button");
      revertBtn.className = "msg-action-btn";
      if (msg.agentTurnResult.reverted) {
        revertBtn.disabled = true;
        revertBtn.innerHTML = '<i class="ti ti-check"></i> Ход откатан';
      } else {
        revertBtn.innerHTML =
          '<i class="ti ti-arrow-back-up"></i> Откатить ход';
        revertBtn.title =
          "Вернуть файлы, изменённые агентом в этом ходе, " +
          "к состоянию до его выполнения";
        revertBtn.onclick = () => revertAgentTurn(idx, revertBtn);
      }
      actions.appendChild(revertBtn);
    }

    el.appendChild(actions);
  }
  return el;
}
