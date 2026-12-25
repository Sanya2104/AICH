// sources/js/chat-actions.js
// Действия над сообщениями: повтор/редактирование user-сообщения,
// регенерация, продолжение, summary, очистка, экспорт истории.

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
      files: ctx.files || null,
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

  let ctx = msg.savedContext;

  if (!ctx) {
    let userIdx = idx - 1;
    while (userIdx >= 0 && chatHistory[userIdx].role !== "user") userIdx--;
    if (userIdx < 0) {
      showAlert("Контекст потерян.");
      return;
    }
    const userMsg = chatHistory[userIdx];
    const promptText = String(userMsg.content || "").trim();
    if (!promptText) {
      showAlert("Контекст потерян.");
      return;
    }
    const between = chatHistory.slice(userIdx + 1, idx);
    // Режим определяется по фактическим действиям в истории,
    // а НЕ по текущему agentMode (иначе ask-ответы становятся агентскими)
    const resolvedMode = resolveContextMode(null, between);
    ctx = {
      mode: resolvedMode,
      prompt: promptText,
      root: currentRoot,
      preferredProvider: null,
      thinking: getThinking(),
    };
  }

  if (ctx.mode === "agent") {
    let userIdx = idx - 1;
    while (userIdx >= 0 && chatHistory[userIdx].role !== "user") userIdx--;
    if (userIdx < 0) {
      showAlert("Контекст потерян.");
      return;
    }

    if (chatHistory.length > idx + 1) {
      const ok = await showConfirm(
        "Регенерировать ответ агента?\n\nВсе сообщения после соответствующего запроса будут удалены.",
      );
      if (!ok) return;
    }

    chatHistory.splice(userIdx + 1);
    editingMessageIdx = -1;
    renderChat();
    saveState();

    try {
      await runAgent(
        ctx.prompt,
        ctx.preferredProvider || getPreferredProvider(),
      );
    } catch (e) {
      console.error("regenerate agent failed:", e);
    }
    return;
  }

  msg.isPending = true;
  msg.content = "";
  msg.reasoning = "";
  msg.isError = false;
  msg.progressLog = [];
  msg._streaming = false;
  msg._revealedLen = 0;
  replaceMessageAt(idx, msg);
  setBusy(true);
  projectProgressEl.textContent = ctx.thinking ? "Размышляю…" : "";
  // Статус-бар: режим регенерации (ask / analyze).
  if (typeof setStatusBarRequest === "function") {
    setStatusBarRequest(ctx.mode === "ask" ? "ask" : "analyze");
  }

  let pendingUpdate = null;
  const scheduleUpdate = () => {
    if (pendingUpdate) return;
    const interval =
      typeof STREAM_RENDER_INTERVAL_MS === "number"
        ? STREAM_RENDER_INTERVAL_MS
        : 40;
    pendingUpdate = setTimeout(() => {
      pendingUpdate = null;
      const total = (msg.content || "").length;
      const cur = typeof msg._revealedLen === "number" ? msg._revealedLen : 0;
      if (cur >= total) return;
      const next =
        typeof _nextRevealLen === "function"
          ? _nextRevealLen(total, cur)
          : Math.min(total, cur + 3);
      if (next <= cur) return;
      msg._revealedLen = next;
      if (typeof updatePendingLog === "function") {
        updatePendingLog(msg);
      } else if (typeof replaceMessageAt === "function") {
        replaceMessageAt(idx, msg);
      }
      if (msg._revealedLen < total) {
        scheduleUpdate();
      }
    }, interval);
  };
  const onProgress = (phase, data) => {
    if (phase !== "stream" || !data || typeof data !== "object") return;
    if (data.reset) {
      msg.content = "";
      msg.reasoning = "";
      msg._streaming = false;
      msg._revealedLen = 0;
    } else {
      if (data.contentDelta) {
        msg.content = (msg.content || "") + data.contentDelta;
        msg._streaming = true;
        if (typeof msg._revealedLen !== "number") {
          msg._revealedLen = 0;
        }
      }
      if (data.reasoningDelta) {
        if (ctx.thinking) {
          msg.reasoning = (msg.reasoning || "") + data.reasoningDelta;
          msg._streaming = true;
        }
      }
    }
    scheduleUpdate();
  };

  try {
    let res;
    const mode = ctx.mode || "ask";
    // История и режимозависимый тайм-аут — общие с runChatRequest
    // (иначе analyze-project-full получал дефолтные 120 с IPC и умирал).
    const historyMessages = buildHistoryMessages();
    const ipcOpts = {
      timeout: getModeTimeoutMs(mode),
      // «Стоп» разрывает это ожидание локально (ipcAbortPending).
      cancelable: true,
      onProgress,
    };
    const payload = buildAIPayload({
      preferredProvider: ctx.preferredProvider,
      thinking: ctx.thinking,
    });
    if (mode === "ask") {
      const askPayload = {
        ...payload,
        prompt: ctx.prompt,
        code: ctx.code || "",
        filePath: ctx.filePath || "",
        stream: true,
        messages: historyMessages,
      };
      if (Array.isArray(ctx.files) && ctx.files.length) {
        askPayload.files = ctx.files;
      }
      res = await window.ipcCall("ask-ai", askPayload, ipcOpts);
    } else if (mode === "analyze-project") {
      res = await window.ipcCall(
        "analyze-project",
        {
          ...payload,
          root: ctx.root,
          prompt: ctx.prompt,
          stream: true,
          messages: historyMessages,
        },
        ipcOpts,
      );
    } else if (mode === "analyze-project-full") {
      res = await window.ipcCall(
        "analyze-project-full",
        {
          ...payload,
          root: ctx.root,
          prompt: ctx.prompt,
          stream: true,
          messages: historyMessages,
        },
        ipcOpts,
      );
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
    if (pendingUpdate) {
      clearTimeout(pendingUpdate);
      pendingUpdate = null;
    }
    msg.isPending = false;
    msg._streaming = false;
    setBusy(false);
    if (typeof setStatusBarRequest === "function") setStatusBarRequest("");
    projectProgressEl.textContent = "";
    replaceMessageAt(idx, msg);
    saveState();
    playNotificationSound();

    if (
      typeof currentSection !== "undefined" &&
      currentSection !== "agent" &&
      typeof showAgentRailBadge === "function"
    ) {
      showAgentRailBadge();
    }
  }
}

async function continueMessage(idx) {
  if (busy) return;
  const msg = chatHistory[idx];
  if (!msg || msg.role !== "assistant") return;
  const ctx = msg.savedContext;

  // Продолжение анализа после отмены/таймаута: перезапускаем исходный
  // analyze-запрос (кнопка «Повторить» делает то же, но здесь акцент на
  // частичных данных — они сохраняются в partialResult и подставляются
  // в промпт как «уже собрано»).
  if (ctx && (ctx.mode === "analyze-project" || ctx.mode === "analyze-project-full")) {
    const partial = String(msg.partialResult || "").trim();
    let prompt = String(ctx.prompt || "");
    if (partial) {
      prompt +=
        "\n\nВНИМАНИЕ: предыдущий запуск был прерван. Уже собранный частично " +
        "текст (его можно использовать, но НЕ повторять дословно):\n" +
        partial.slice(0, 6000);
    }
    await runChatRequest({
      mode: ctx.mode,
      prompt,
      root: ctx.root || currentRoot,
      thinking: ctx.thinking,
      preferredProvider: ctx.preferredProvider,
      userLabel: "⏵ Продолжить анализ" + (partial ? " (с учётом частичных данных)" : ""),
    });
    return;
  }

  // Ошибочное ask-сообщение без savedContext (старые сессии): пробуем
  // продолжить хотя бы частичным текстом.
  if (msg.isError && !ctx) {
    const partial = String(msg.partialResult || "").trim();
    if (!partial) return;
    const continuePrompt =
      "Продолжи прерванный ответ. Не повторяй написанное. Начни сразу с середины мысли.\n\nУже написанное:\n" +
      partial.slice(-4000);
    addMessage("user", "[Продолжить]");
    await sendCustomMessage(continuePrompt, "", "", { silentUser: true });
    return;
  }

  if (ctx && ctx.mode === "agent") {
    let state = null;
    for (let i = chatHistory.length - 1; i >= 0; i--) {
      const m = chatHistory[i];
      if (m && m.agentRunState && m.agentRunState.task === ctx.prompt) {
        state = m.agentRunState;
        break;
      }
    }
    if (state) {
      await runAgent(state.task, getPreferredProvider(), state);
      return;
    }
    await runAgent(
      `Продолжи предыдущую задачу: ${ctx.prompt}`,
      getPreferredProvider(),
    );
    return;
  }

  const ctxFallback = ctx || { prompt: "", code: "", filePath: "" };
  const continuePrompt = `Продолжи предыдущий ответ. Не повторяй написанное. Предыдущий ответ:\n\n${msg.content}`;
  addMessage("user", "[Продолжить]");
  await sendCustomMessage(
    continuePrompt,
    ctxFallback.code || "",
    ctxFallback.filePath || "",
    { silentUser: true, files: ctxFallback.files || null },
  );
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
  // Статус-бар: режим сжатия истории.
  if (typeof setStatusBarRequest === "function") setStatusBarRequest("summarize");
  try {
    const res = await window.ipcCall(
      "summarize-chat",
      buildAIPayload({
        messages: toSummarize.map((m) => ({
          role: m.role,
          content: m.content,
        })),
      }),
    );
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
    if (typeof setStatusBarRequest === "function") setStatusBarRequest("");
    projectProgressEl.textContent = "";
    playNotificationSound();

    if (
      typeof currentSection !== "undefined" &&
      currentSection !== "agent" &&
      typeof showAgentRailBadge === "function"
    ) {
      showAgentRailBadge();
    }
  }
}

async function clearChat() {
  if (busy) {
    showAlert("Дождитесь завершения текущего запроса.");
    return;
  }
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
  if (msg.isQueued) flags.push("QUEUED");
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
      btn.innerHTML = '<i class="ti ti-check"></i>';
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
        btn.innerHTML = '<i class="ti ti-check"></i>';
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
      btn.innerHTML = '<i class="ti ti-device-floppy"></i>';
      setTimeout(() => (btn.textContent = original), 1500);
    }
  } catch (e) {
    showAlert("Не удалось скопировать или скачать: " + (e.message || e));
  }
}
