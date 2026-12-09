// sources/js/chat.js
// Чат: рендер сообщений, регенерация, продолжение, кастомные запросы, summary.
// Плюс — общие утилиты: setBusy, таймер прогресса, resizeChatInput,
// cancelAnalysis, restartApp (они нужны чату и живут здесь).

function setBusy(isBusy) {
  busy = isBusy;
  sendBtn.disabled = isBusy;
  chatInputEl.disabled = isBusy;
  modelSelectEl.disabled = isBusy;
  agentModeEl.disabled = isBusy;
  if (autoApproveEl) autoApproveEl.disabled = isBusy;
  thinkModeEl.disabled = isBusy;
  quickBtn.disabled = isBusy;
  fullBtn.disabled = isBusy;
  cancelBtn.style.display = isBusy ? "" : "none";
  if (!isBusy) cancelBtn.disabled = false;
  updateSelectionButton();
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

async function cancelAnalysis() {
  if (!busy) return;
  projectProgressEl.textContent = "Отмена…";
  cancelBtn.disabled = true;
  try {
    await window.ipcCall("cancel-analysis");
  } catch {}
}

async function restartApp() {
  if (!confirm("Перезапустить AICH? Несохранённые вкладки пропадут.")) return;
  try {
    restartBtn.disabled = true;
    restartBtn.textContent = "⏳ Перезапуск…";
    await window.ipcCall("restart-app");
  } catch (e) {
    alert("Ошибка: " + (e.message || e));
    restartBtn.disabled = false;
    restartBtn.textContent = "🔄 Перезапустить";
  }
}

// ============ Selection analyze ============

function updateSelectionButton() {
  if (!selectionAnalyzeBtn) return;
  let hasSelection = false;
  if (viewMode === "edit" && getActiveFile()) {
    if (isCmActive())
      hasSelection = window.cm.instance.getSelection().text.length > 0;
    else hasSelection = codeInput.selectionStart !== codeInput.selectionEnd;
  }
  selectionAnalyzeBtn.disabled = !hasSelection || !getActiveFile() || busy;
}

async function analyzeSelection() {
  if (!getActiveFile() || busy) return;
  if (viewMode !== "edit") {
    alert("Переключитесь в режим редактирования.");
    return;
  }
  const sel = getEditorSelection();
  if (!sel.text.trim()) {
    alert("Выделите фрагмент.");
    return;
  }
  const { startLine, endLine } = getEditorSelectionLineRange();
  const file = getActiveFile();
  const prompt = `Проанализируй фрагмент ${file} (строки ${startLine}–${endLine}). Найди ошибки, объясни и предложи улучшения.`;
  editorModal.classList.remove("open");
  await sendCustomMessage(prompt, sel.text, `${file}:${startLine}-${endLine}`);
}

// ============ Markdown render ============

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function renderMarkdown(text) {
  if (!text) return "";

  // ─── 1. Код-блоки → плейсхолдеры ───
  const codeBlocks = [];
  let src = text.replace(/```(\w*)\n?([\s\S]*?)```/g, (_, lang, code) => {
    const l = lang.toLowerCase();
    let highlighted = escapeHtml(code);
    if (l && hljs.getLanguage(l)) {
      try {
        highlighted = hljs.highlight(code, { language: l }).value;
      } catch {}
    }
    const lineCount = code.split("\n").length;
    const cls = l ? `hljs language-${l}` : "hljs";
    const inner = `<pre><code class="${cls}">${highlighted}</code></pre>`;
    let block;
    if (lineCount > COLLAPSE_CODE_LINES) {
      block = `<details class="code-block-details" open><summary>Код · ${lineCount} строк · ${l || "plaintext"}</summary>${inner}</details>`;
    } else {
      block = inner;
    }
    const idx = codeBlocks.length;
    codeBlocks.push(block);
    return `\x00CODE${idx}\x00`;
  });

  // ─── 2. Экранируем HTML ───
  src = escapeHtml(src);

  // ─── 3. Inline-код `code` ───
  src = src.replace(/`([^`\n]+)`/g, '<code class="inline-code">$1</code>');

  // ─── 4. Построчный парсер (заголовки, списки, цитаты, hr) ───
  const lines = src.split("\n");
  const out = [];
  let listMode = null; // "ul" | "ol" | null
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
    // Только плейсхолдер кода (и, может, пробелы)
    if (/^\s*(\x00CODE\d+\x00\s*)+$/.test(line)) {
      closeList();
      flushQuote();
      out.push(line);
      continue;
    }

    // Цитата
    const bq = line.match(/^&gt;\s?(.*)$/);
    if (bq) {
      closeList();
      quoteBuf.push(bq[1]);
      continue;
    }
    flushQuote();

    // HR
    if (/^---+$/.test(line.trim())) {
      closeList();
      out.push("<hr>");
      continue;
    }

    // Заголовки
    const h = line.match(/^(#{1,6})\s+(.+)$/);
    if (h) {
      closeList();
      const lvl = h[1].length;
      out.push(`<h${lvl}>${h[2]}</h${lvl}>`);
      continue;
    }

    // UL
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

    // OL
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

  // ─── 5. Inline-стили ───
  src = src.replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>");
  src = src.replace(/(?<!\*)\*([^*\n]+)\*(?!\*)/g, "<em>$1</em>");
  src = src.replace(/(?<!\w)_([^_\n]+)_(?!\w)/g, "<em>$1</em>");
  src = src.replace(
    /\[([^\]]+)\]\(([^)\s]+)\)/g,
    '<a href="$2" target="_blank" rel="noopener">$1</a>',
  );

  // ─── 6. Возвращаем код-блоки ───
  for (let i = 0; i < codeBlocks.length; i++) {
    src = src.replace(`\x00CODE${i}\x00`, codeBlocks[i]);
  }

  return src;
}

// ============ Render ============

function addMessage(role, content, opts = {}) {
  const msg = { role, content, timestamp: Date.now(), ...opts };
  chatHistory.push(msg);
  renderChat();
  saveState();
  return msg;
}

function renderChat() {
  chatMessagesEl.innerHTML = "";
  if (!chatHistory.length) {
    chatMessagesEl.innerHTML = '<div class="chat-empty">Начните диалог.</div>';
    return;
  }
  for (let i = 0; i < chatHistory.length; i++) {
    const msg = chatHistory[i];
    if (msg.kind === "agent-action")
      chatMessagesEl.appendChild(renderAgentCard(msg));
    else chatMessagesEl.appendChild(renderMessage(msg, i));
  }
  chatMessagesEl.scrollTop = chatMessagesEl.scrollHeight;
}

function renderMessage(msg, idx) {
  const el = document.createElement("div");
  el.className = "chat-message " + (msg.isError ? "error" : msg.role);
  if (msg.isPending) el.classList.add("pending");
  if (msg.isSummary) el.classList.add("summary-message");
  const meta = document.createElement("div");
  meta.className = "meta";
  const who = msg.role === "user" ? "Вы" : "AI";
  const time = new Date(msg.timestamp).toLocaleTimeString();
  const extras = [];
  if (msg.filesUsed && msg.filesUsed.length)
    extras.push(msg.filesUsed.length + " файлов");
  if (msg.provider) extras.push(msg.provider);
  if (msg.reasoning) extras.push("🧠");
  if (msg.isSummary) extras.push("📦 summary");
  meta.textContent = `${who} · ${time}${extras.length ? " · " + extras.join(" · ") : ""}`;
  el.appendChild(meta);

  if (msg.reasoning) {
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
    // Plain text — без Markdown
    body.textContent = msg.content;
  } else {
    // Markdown для ответов AI
    body.innerHTML = renderMarkdown(msg.content);
    // На случай, если hljs не подсветил — добиваем вручную
    body.querySelectorAll("pre code").forEach((block) => {
      if (window.hljs && !block.classList.contains("hljs")) {
        try {
          hljs.highlightElement(block);
        } catch {}
      }
    });
  }
  el.appendChild(body);

  if (msg.filesUsed && msg.filesUsed.length) {
    const fu = document.createElement("div");
    fu.className = "files-used";
    fu.textContent = "Использованы: " + msg.filesUsed.join(", ");
    el.appendChild(fu);
  }

  if (
    msg.role === "assistant" &&
    !msg.isPending &&
    !msg.isError &&
    !msg.isSummary &&
    idx >= 0
  ) {
    const actions = document.createElement("div");
    actions.className = "msg-actions";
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
    el.appendChild(actions);
  }
  return el;
}

// ============ Regenerate / Continue / Custom ============

async function regenerateMessage(idx) {
  if (busy) return;
  const msg = chatHistory[idx];
  if (!msg || msg.role !== "assistant") return;
  const ctx = msg.savedContext;
  if (!ctx) {
    alert("Контекст потерян.");
    return;
  }
  msg.isPending = true;
  msg.content = "";
  msg.reasoning = "";
  msg.isError = false;
  renderChat();
  setBusy(true);
  projectProgressEl.textContent = ctx.thinking ? "Размышляю…" : "";
  try {
    let res;
    if (ctx.mode === "ask" || !ctx.mode) {
      res = await window.ipcCall("ask-ai", {
        prompt: ctx.prompt,
        code: ctx.code || "",
        filePath: ctx.filePath || "",
        preferredProvider: ctx.preferredProvider,
        thinking: ctx.thinking,
      });
    } else if (ctx.mode === "analyze-project") {
      res = await window.ipcCall("analyze-project", {
        root: ctx.root,
        prompt: ctx.prompt,
        preferredProvider: ctx.preferredProvider,
        thinking: ctx.thinking,
      });
    } else res = { ok: false, data: "Неизвестный режим" };
    if (res.ok) {
      const r = res.data;
      if (r.content !== undefined) {
        msg.content = r.content;
        msg.reasoning = r.reasoning || "";
        msg.provider = r.provider;
        msg.filesUsed = r.filesUsed;
      } else if (r.answer !== undefined) {
        msg.content = r.answer;
        msg.reasoning = r.reasoning || "";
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
    renderChat();
    saveState();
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

async function sendCustomMessage(prompt, code, filePath, opts = {}) {
  if (busy) return;
  const preferredProvider = getPreferredProvider();
  const thinking = getThinking();
  if (!opts.silentUser) addMessage("user", prompt);
  const assistantMsg = addMessage("assistant", "", { isPending: true });
  setBusy(true);
  projectProgressEl.textContent = thinking ? "Размышляю…" : "";
  try {
    const res = await window.ipcCall("ask-ai", {
      prompt,
      code: code || "",
      filePath: filePath || "",
      preferredProvider,
      thinking,
    });
    const idx = chatHistory.indexOf(assistantMsg);
    if (idx < 0) return;
    if (!res.ok) {
      chatHistory[idx] = {
        role: "assistant",
        content: "Не удалось: " + res.data,
        isError: true,
        timestamp: Date.now(),
      };
    } else {
      const { content, reasoning, provider } = res.data;
      chatHistory[idx] = {
        role: "assistant",
        content,
        reasoning,
        provider,
        timestamp: Date.now(),
        savedContext: {
          mode: "ask",
          prompt,
          code,
          filePath,
          preferredProvider,
          thinking,
        },
      };
    }
    renderChat();
    saveState();
  } finally {
    setBusy(false);
    projectProgressEl.textContent = "";
  }
}

// ============ Summarize / Clear ============

async function summarizeHistory() {
  if (busy) return;
  if (chatHistory.length < SUMMARY_KEEP_LAST + 2) {
    alert("Мало сообщений.");
    return;
  }
  const keepFrom = chatHistory.length - SUMMARY_KEEP_LAST;
  const toSummarize = chatHistory
    .slice(0, keepFrom)
    .filter(
      (m) => (m.role === "user" || m.role === "assistant") && !m.isPending,
    );
  if (toSummarize.length < 2) {
    alert("Нечего сжимать.");
    return;
  }
  if (!confirm(`Сжать ${toSummarize.length} сообщений?`)) return;
  setBusy(true);
  projectProgressEl.textContent = "Сжимаю…";
  try {
    const res = await window.ipcCall("summarize-chat", {
      messages: toSummarize.map((m) => ({ role: m.role, content: m.content })),
      preferredProvider: getPreferredProvider(),
    });
    if (!res.ok) {
      alert("Ошибка: " + res.data);
      return;
    }
    const summaryText = String(res.data || "").trim();
    if (!summaryText) {
      alert("Пустой ответ.");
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
    renderChat();
    saveState();
  } catch (e) {
    alert("Ошибка: " + (e.message || e));
  } finally {
    setBusy(false);
    projectProgressEl.textContent = "";
  }
}

function clearChat() {
  if (agentRunning) {
    alert("Дождитесь агента.");
    return;
  }
  if (!chatHistory.length) return;
  if (!confirm("Очистить чат?")) return;
  chatHistory.length = 0;
  renderChat();
  saveState();
}
