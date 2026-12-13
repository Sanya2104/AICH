// sources/js/chat.js
// Чат: рендер (инкрементальный), регенерация, продолжение, повтор/редактирование
// запроса пользователя, кастомные запросы, summary, звук, экспорт истории.

let editingMessageIdx = -1;

function setBusy(isBusy) {
  busy = isBusy;
  sendBtn.disabled = isBusy;
  chatInputEl.disabled = isBusy;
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
}

function _disabledProvidersArray() {
  const arr = window.ideSettings?.disabledProviders;
  return Array.isArray(arr) ? arr.slice() : [];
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

// Чип контекста: показывает, какой открытый файл будет передан ИИ.
// В агентном режиме файл не прикладывается — чип скрыт.
// ФИКС: для картинок чип НЕ показываем — код картинки ИИ не передаётся
//   (getEditorValue() вернул бы содержимое старого textarea).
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
// Ручной запуск встроенной самопроверки из тулбара. Результат — в чат,
// чтобы отчёт был виден и сохранёлся в истории сессии.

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
    }
    if (!res.ok) {
      addMessage(
        "assistant",
        "🔬 " + (res.data?.text || "Самопроверка не вернула отчёт"),
        { isError: true },
      );
      return;
    }
    const d = res.data || {};
    addMessage(
      "assistant",
      `🔬 **Самопроверка пройдена** — ${d.passed} проверок, ${d.skipped || 0} пропущено.\n\n` +
        "Группы: " +
        (d.groups || []).map((g) => g.name).join(", ") +
        "\n\nПолный отчёт доступен агенту действием `selftest`.",
    );
  } catch (e) {
    if (btn) {
      btn.disabled = false;
      btn.textContent = "🔬 Проверить";
    }
    showAlert("Самопроверка не запустилась: " + (e.message || e));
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

// ============ Markdown render ============

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function safeMarkdownUrl(url) {
  const u = String(url || "").trim();
  if (!u) return null;
  // Запрещаем кавычки/пробелы/управляющие символы: url уже прошёл escapeHtml,
  // но &quot; внутри href="..." браузер декодирует обратно в кавычку.
  if (
    /[\s"'<>`\u0000-\u001f\u007f]/.test(u) ||
    /&quot;|&#39;|&lt;|&gt;/i.test(u)
  )
    return null;
  if (/^data:image\/(png|jpeg|jpg|gif|webp);/i.test(u)) return u;
  if (/^(https?:|mailto:)/i.test(u)) return u;
  if (u.startsWith("#")) return u;
  return null;
}

function renderMarkdown(text) {
  if (!text) return "";

  const codeBlocks = [];
  let src = text.replace(/```(\w*)\n?([\s\S]*?)```/g, (_, lang, code) => {
    const l = lang.toLowerCase();
    let highlighted = escapeHtml(code);
    if (l && hljs.getLanguage(l)) {
      try {
        highlighted = hljs.highlight(code, { language: l }).value;
      } catch {}
    }
    const cls = l ? `hljs language-${l}` : "hljs";
    const inner = `<pre><code class="${cls}">${highlighted}</code></pre>`;
    const idx = codeBlocks.length;
    codeBlocks.push(inner);
    return `\x00CODE${idx}\x00`;
  });

  src = escapeHtml(src);
  src = src.replace(/`([^`\n]+)`/g, '<code class="inline-code">$1</code>');

  const lines = src.split("\n");
  const out = [];
  let listMode = null;
  let quoteBuf = [];

  const closeList = () => {
    if (listMode) {
      out.push(`</${listMode}>`);
      listMode = null;
    }
  };
  const flushQuote = () => {
    if (quoteBuf.length) {
      out.push(`<blockquote>${quoteBuf.join("<br>")}</blockquote>`);
      quoteBuf = [];
    }
  };

  for (const line of lines) {
    if (/^\s*(\x00CODE\d+\x00\s*)+$/.test(line)) {
      closeList();
      flushQuote();
      out.push(line);
      continue;
    }
    const bq = line.match(/^&gt;\s?(.*)$/);
    if (bq) {
      closeList();
      quoteBuf.push(bq[1]);
      continue;
    }
    flushQuote();
    if (/^---+$/.test(line.trim())) {
      closeList();
      out.push("<hr>");
      continue;
    }
    const h = line.match(/^(#{1,6})\s+(.+)$/);
    if (h) {
      closeList();
      const lvl = h[1].length;
      out.push(`<h${lvl}>${h[2]}</h${lvl}>`);
      continue;
    }
    const ul = line.match(/^[-*+]\s+(.+)$/);
    if (ul) {
      if (listMode !== "ul") {
        closeList();
        out.push("<ul>");
        listMode = "ul";
      }
      out.push(`<li>${ul[1]}</li>`);
      continue;
    }
    const ol = line.match(/^\d+\.\s+(.+)$/);
    if (ol) {
      if (listMode !== "ol") {
        closeList();
        out.push("<ol>");
        listMode = "ol";
      }
      out.push(`<li>${ol[1]}</li>`);
      continue;
    }
    closeList();
    if (line.trim() === "") continue;
    out.push(`<p>${line}</p>`);
  }
  closeList();
  flushQuote();

  src = out.join("\n");
  src = src.replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>");
  src = src.replace(/(?<!\*)\*([^*\n]+)\*(?!\*)/g, "<em>$1</em>");
  src = src.replace(/(?<!\w)_([^_\n]+)_(?!\w)/g, "<em>$1</em>");

  src = src.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (_, altText, rawUrl) => {
    const safe = safeMarkdownUrl(rawUrl);
    if (!safe)
      return `<span class="xml-placeholder" title="${xmlEscapeAttr(rawUrl)}">[img: ${xmlEscapeHtml(altText || "no alt")}]</span>`;
    return `<img src="${safe}" alt="${xmlEscapeAttr(altText)}" style="max-width: 100%; border-radius: 4px; margin: 8px 0; display: block;">`;
  });

  src = src.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, linkText, rawUrl) => {
    const safe = safeMarkdownUrl(rawUrl);
    if (!safe) return `[${linkText}](${rawUrl})`;
    return `<a href="${safe}" target="_blank" rel="noopener noreferrer">${linkText}</a>`;
  });

  for (let i = 0; i < codeBlocks.length; i++) {
    const block = codeBlocks[i];
    // Функция-заменитель обязательна: в строке-заменителе $&, $', $$, $1
    // интерпретируются спец. образом и портят код с $-последовательностями.
    src = src.replace(`\x00CODE${i}\x00`, () => block);
  }

  return src;
}

// Обходит все <pre> внутри контейнера, добавляет заголовок с языком
// и кнопку «Копировать». Оборачивает в .code-block-inner.
function enhanceCodeBlocks(container) {
  if (!container) return;
  container.querySelectorAll("pre").forEach((pre) => {
    if (pre.parentElement?.classList.contains("code-block-inner")) return;
    const code = pre.querySelector("code");
    if (!code) return;

    let lang = "code";
    const m = code.className.match(/language-([a-z0-9_+-]+)/i);
    if (m) lang = m[1].toLowerCase();

    const lineCount = code.textContent.split("\n").length;

    const inner = document.createElement("div");
    inner.className = "code-block-inner";

    const head = document.createElement("div");
    head.className = "code-block-head";

    const langEl = document.createElement("span");
    langEl.className = "cb-lang";
    langEl.textContent = `${lang}${lineCount > 1 ? " · " + lineCount + " стр." : ""}`;

    const copyBtn = document.createElement("button");
    copyBtn.type = "button";
    copyBtn.className = "cb-copy";
    copyBtn.textContent = "Копировать";
    copyBtn.onclick = async (e) => {
      e.stopPropagation();
      try {
        await navigator.clipboard.writeText(code.textContent);
        copyBtn.textContent = "✓ Скопировано";
        setTimeout(() => {
          copyBtn.textContent = "Копировать";
        }, 1500);
      } catch {
        try {
          const ta = document.createElement("textarea");
          ta.value = code.textContent;
          ta.style.position = "fixed";
          ta.style.left = "-9999px";
          document.body.appendChild(ta);
          ta.select();
          document.execCommand("copy");
          document.body.removeChild(ta);
          copyBtn.textContent = "✓ Скопировано";
          setTimeout(() => {
            copyBtn.textContent = "Копировать";
          }, 1500);
        } catch {
          copyBtn.textContent = "✗ Ошибка";
          setTimeout(() => {
            copyBtn.textContent = "Копировать";
          }, 1500);
        }
      }
    };

    head.appendChild(langEl);
    head.appendChild(copyBtn);
    inner.appendChild(head);

    pre.parentNode.insertBefore(inner, pre);
    inner.appendChild(pre);
  });
}

// ============ Инкрементальный рендер ============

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

  // --- Inline-редактор для user ---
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

  // --- Мета-строка: тихий подвал в стиле Koda ---
  // Assistant: «🤖 AI · model · Provider ————— время» (время справа)
  // User: «Вы · время»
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
    if (timeStr) parts.push(timeStr);
    meta.textContent = parts.join(" · ");
    meta.classList.add("meta-bottom");
  }
  el.appendChild(meta);

  // --- Thinking block (💭 Размышления) ---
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

  // --- Основной контент ---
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

  // --- Progress log (🛠 Шаги) ---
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

  // --- Файлы ---
  if (msg.filesUsed && msg.filesUsed.length) {
    const fu = document.createElement("div");
    fu.className = "files-used";
    fu.textContent = "📁 " + msg.filesUsed.join(", ");
    el.appendChild(fu);
  }

  // --- Кнопки действий (сверху; под сообщением — только тихая мета-строка) ---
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

function cancelEditMessage() {
  editingMessageIdx = -1;
  renderChat();
}

async function resendUserMessage(idx) {
  if (busy) return;
  const msg = chatHistory[idx];
  if (!msg || msg.role !== "user") return;
  const text = String(msg.content || "").trim();
  if (!text && !msg.savedContext) return;

  const hasFollowing = chatHistory.length > idx + 1;
  if (hasFollowing) {
    const ok = await showConfirm(
      "Повторить запрос?\n\nВсе ответы после этого сообщения будут удалены из текущего чата, и запрос выполнится заново.",
    );
    if (!ok) return;
  }

  const ctx = msg.savedContext;

  chatHistory.splice(idx);
  editingMessageIdx = -1;
  renderChat();
  saveState();

  if (
    ctx &&
    (ctx.mode === "analyze-project" ||
      ctx.mode === "analyze-project-full" ||
      ctx.mode === "ask")
  ) {
    await runChatRequest({
      mode: ctx.mode,
      prompt: ctx.prompt,
      code: ctx.code,
      filePath: ctx.filePath,
      root: ctx.root,
      thinking: ctx.thinking,
      preferredProvider: ctx.preferredProvider,
      userLabel: msg.content,
    });
    return;
  }

  chatInputEl.value = text;
  resizeChatInput();
  chatInputEl.focus();
  await sendMessage();
}

async function saveEditedMessage(idx, newText) {
  if (busy) return;
  const text = String(newText || "").trim();
  if (!text) {
    showAlert("Текст не может быть пустым.");
    return;
  }
  const msg = chatHistory[idx];
  if (!msg || msg.role !== "user") {
    editingMessageIdx = -1;
    renderChat();
    return;
  }

  if (text === String(msg.content || "").trim()) {
    editingMessageIdx = -1;
    renderChat();
    return;
  }

  const hasFollowing = chatHistory.length > idx + 1;
  if (hasFollowing) {
    const ok = await showConfirm(
      "Сохранить изменения?\n\nВсе ответы после этого сообщения будут удалены, и запрос выполнится заново с новым текстом.",
    );
    if (!ok) return;
  }

  chatHistory.splice(idx);
  editingMessageIdx = -1;
  renderChat();
  saveState();

  chatInputEl.value = text;
  resizeChatInput();
  chatInputEl.focus();
  await sendMessage();
}

async function regenerateMessage(idx) {
  if (busy) return;
  const msg = chatHistory[idx];
  if (!msg || msg.role !== "assistant") return;
  const ctx = msg.savedContext;
  if (!ctx) {
    showAlert("Контекст потерян.");
    return;
  }
  msg.isPending = true;
  msg.content = "";
  msg.reasoning = "";
  msg.isError = false;
  msg.progressLog = [];
  replaceMessageAt(idx, msg);
  setBusy(true);
  projectProgressEl.textContent = ctx.thinking ? "Размышляю…" : "";
  const disabledProviders = _disabledProvidersArray();
  try {
    let res;
    const mode = ctx.mode || "ask";
    if (mode === "ask") {
      res = await window.ipcCall("ask-ai", {
        prompt: ctx.prompt,
        code: ctx.code || "",
        filePath: ctx.filePath || "",
        preferredProvider: ctx.preferredProvider,
        thinking: ctx.thinking,
        disabledProviders,
      });
    } else if (mode === "analyze-project") {
      res = await window.ipcCall("analyze-project", {
        root: ctx.root,
        prompt: ctx.prompt,
        preferredProvider: ctx.preferredProvider,
        thinking: ctx.thinking,
        disabledProviders,
      });
    } else if (mode === "analyze-project-full") {
      res = await window.ipcCall("analyze-project-full", {
        root: ctx.root,
        prompt: ctx.prompt,
        preferredProvider: ctx.preferredProvider,
        thinking: ctx.thinking,
        disabledProviders,
      });
    } else {
      res = { ok: false, data: "Неизвестный режим: " + mode };
    }
    if (res.ok) {
      const r = res.data;
      if (r.content !== undefined) {
        msg.content = r.content;
        msg.reasoning = r.reasoning || "";
        msg.provider = r.provider;
        msg.providerName = r.providerName || "";
        msg.model = r.model || "";
        msg.filesUsed = r.filesUsed;
      } else if (r.answer !== undefined) {
        msg.content = r.answer;
        msg.reasoning = r.reasoning || "";
        msg.provider = r.provider;
        msg.providerName = r.providerName || "";
        msg.model = r.model || "";
        msg.filesUsed = r.filesUsed;
      }
    } else {
      msg.content = "Ошибка: " + res.data;
      msg.isError = true;
    }
  } catch (e) {
    msg.content = "Ошибка: " + (e.message || e);
    msg.isError = true;
  } finally {
    msg.isPending = false;
    setBusy(false);
    projectProgressEl.textContent = "";
    replaceMessageAt(idx, msg);
    saveState();
    playNotificationSound();
  }
}

async function continueMessage(idx) {
  if (busy) return;
  const msg = chatHistory[idx];
  if (!msg || msg.role !== "assistant") return;
  const ctx = msg.savedContext || { prompt: "", code: "", filePath: "" };
  const continuePrompt = `Продолжи предыдущий ответ. Не повторяй написанное. Предыдущий ответ:\n\n${msg.content}`;
  addMessage("user", "[Продолжить]");
  await sendCustomMessage(continuePrompt, ctx.code || "", ctx.filePath || "", {
    silentUser: true,
  });
}

async function summarizeHistory() {
  if (busy) return;
  if (chatHistory.length < SUMMARY_KEEP_LAST + 2) {
    showAlert("Мало сообщений.");
    return;
  }
  const keepFrom = chatHistory.length - SUMMARY_KEEP_LAST;
  const toSummarize = chatHistory
    .slice(0, keepFrom)
    .filter(
      (m) => (m.role === "user" || m.role === "assistant") && !m.isPending,
    );
  if (toSummarize.length < 2) {
    showAlert("Нечего сжимать.");
    return;
  }
  const ok = await showConfirm(`Сжать ${toSummarize.length} сообщений?`);
  if (!ok) return;
  setBusy(true);
  projectProgressEl.textContent = "Сжимаю…";
  try {
    const res = await window.ipcCall("summarize-chat", {
      messages: toSummarize.map((m) => ({ role: m.role, content: m.content })),
      preferredProvider: getPreferredProvider(),
      disabledProviders: _disabledProvidersArray(),
    });
    if (!res.ok) {
      showAlert("Ошибка: " + res.data);
      return;
    }
    const summaryText = String(res.data || "").trim();
    if (!summaryText) {
      showAlert("Пустой ответ.");
      return;
    }
    const summaryMsg = {
      role: "assistant",
      content: `📦 **Сжатая история** (${toSummarize.length}):\n\n${summaryText}`,
      timestamp: Date.now(),
      isSummary: true,
    };
    const keepMessages = chatHistory.slice(keepFrom);
    chatHistory.length = 0;
    chatHistory.push(summaryMsg, ...keepMessages);
    editingMessageIdx = -1;
    renderChat();
    saveState();
  } catch (e) {
    showAlert("Ошибка: " + (e.message || e));
  } finally {
    setBusy(false);
    projectProgressEl.textContent = "";
    playNotificationSound();
  }
}

async function clearChat() {
  if (agentRunning) {
    showAlert("Дождитесь агента.");
    return;
  }
  if (!chatHistory.length) return;
  const ok = await showConfirm("Очистить чат?");
  if (!ok) return;
  chatHistory.length = 0;
  editingMessageIdx = -1;
  renderChat();
  saveState();
}

function formatMessageForExport(msg, idx) {
  const lines = [];
  const sep = "─".repeat(70);
  lines.push(sep);

  if (msg.kind === "agent-action") {
    const flags = [msg.status];
    if (msg.isError) flags.push("ERROR");
    lines.push(`[${idx + 1}] AGENT-ACTION · ${flags.join(" · ")}`);
    if (msg.startedAt && msg.elapsedMs != null) {
      lines.push(
        `Time: ${new Date(msg.startedAt).toISOString()} · duration=${msg.elapsedMs}ms`,
      );
    }
    lines.push(`Action: ${msg.toolAction?.action || "?"}`);
    if (msg.toolAction?.path) lines.push(`Path: ${msg.toolAction.path}`);
    if (msg.toolAction?.pattern)
      lines.push(`Pattern: ${msg.toolAction.pattern}`);
    if (msg.toolAction?.offset !== undefined && msg.toolAction?.offset !== 0)
      lines.push(`Offset: ${msg.toolAction.offset}`);
    if (msg.reasoning && String(msg.reasoning).trim()) {
      lines.push(`Reasoning:`);
      lines.push(msg.reasoning);
    }
    if (
      Array.isArray(msg.toolAction?.patches) &&
      msg.toolAction.patches.length
    ) {
      lines.push(`Patches (${msg.toolAction.patches.length}):`);
      msg.toolAction.patches.forEach((p, i) => {
        lines.push(`  ─── patch #${i + 1} ───`);
        lines.push(`  SEARCH:`);
        lines.push(
          String(p.search || "")
            .split("\n")
            .map((l) => "    " + l)
            .join("\n"),
        );
        lines.push(`  REPLACE:`);
        lines.push(
          String(p.replace || "")
            .split("\n")
            .map((l) => "    " + l)
            .join("\n"),
        );
      });
    }
    if (msg.toolAction?.content) {
      const c = String(msg.toolAction.content);
      lines.push(`Content (${c.length} chars):`);
      lines.push(c.length > 5000 ? c.slice(0, 5000) + "\n... (обрезано)" : c);
    }
    if (msg.resultText) {
      lines.push(`Result: ${msg.resultText}`);
    }
    return lines.join("\n");
  }

  const flags = [];
  if (msg.isError) flags.push("ERROR");
  if (msg.isPending) flags.push("PENDING");
  if (msg.isSummary) flags.push("SUMMARY");
  if (msg.provider) flags.push(`provider=${msg.provider}`);
  if (msg.providerName) flags.push(`providerName=${msg.providerName}`);
  if (msg.model) flags.push(`model=${msg.model}`);
  if (msg.filesUsed?.length) flags.push(`files=${msg.filesUsed.length}`);

  const ts = msg.timestamp ? new Date(msg.timestamp).toISOString() : "?";
  lines.push(
    `[${idx + 1}] ${String(msg.role || "?").toUpperCase()} · ${ts}${flags.length ? " · " + flags.join(" · ") : ""}`,
  );
  if (msg.reasoning && String(msg.reasoning).trim()) {
    lines.push(`Reasoning:`);
    lines.push(msg.reasoning);
  }
  if (msg.filesUsed?.length) {
    lines.push(`Files: ${msg.filesUsed.join(", ")}`);
  }
  lines.push(`Content:`);
  lines.push(String(msg.content ?? ""));
  return lines.join("\n");
}

async function copyFullChatHistory() {
  if (!chatHistory.length) {
    showAlert("Чат пуст — нечего копировать.");
    return;
  }

  const header = [];
  header.push("═".repeat(70));
  header.push("AICH — Полная история чата (для отладки)");
  header.push("═".repeat(70));
  header.push(`Сессия:     ${sessionNameEl?.textContent || "(без имени)"}`);
  header.push(`Проект:     ${currentRoot || "(не открыт)"}`);
  header.push(`Модель:     ${getModel()}`);
  header.push(
    `Режимы:     agent=${getAgentMode()}, think=${thinkingEnabled ? "on" : "off"}, maxSteps=${getAgentHardLimit()}`,
  );
  header.push(`Активный:   ${getActiveFile() || "(нет)"}`);
  header.push(`Сообщений:  ${chatHistory.length}`);
  header.push(`Экспорт:    ${new Date().toISOString()}`);
  header.push(`Версия:     AICH v1.0`);
  header.push("");

  const body = chatHistory.map((m, i) => formatMessageForExport(m, i));
  const footer = ["", "═".repeat(70), "Конец истории", "═".repeat(70)];
  const text = [...header, ...body, ...footer].join("\n");

  const btn = document.getElementById("copyHistoryBtn");
  const original = btn ? btn.textContent : "";

  try {
    await navigator.clipboard.writeText(text);
    if (btn) {
      btn.textContent = "✓";
      btn.title = "Скопировано в буфер обмена";
      setTimeout(() => {
        btn.textContent = original;
        btn.title = "Скопировать всю историю чата (для отладки)";
      }, 1500);
    }
    return;
  } catch (e) {
    console.warn("clipboard.writeText failed:", e);
  }

  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.left = "-9999px";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(ta);
    if (ok) {
      if (btn) {
        btn.textContent = "✓";
        setTimeout(() => (btn.textContent = original), 1500);
      }
      return;
    }
  } catch (e) {
    console.warn("execCommand copy failed:", e);
  }

  try {
    const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `aich-chat-${Date.now()}.txt`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    if (btn) {
      btn.textContent = "💾";
      setTimeout(() => (btn.textContent = original), 1500);
    }
  } catch (e) {
    showAlert("Не удалось скопировать или скачать: " + (e.message || e));
  }
}
