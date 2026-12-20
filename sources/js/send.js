// sources/js/send.js
// Единая точка отправки запроса в AI + обёртки.

const PROJECT_SCAN_RE =
  /(?:проанализируй|просканируй|разбери|аудит|сделай|проведи|проверь|изучи)\s+(?:быстрый|полный|краткий|глубокий|общий)?\s*(?:весь|всю|целиком)?\s*(?:проект|исходник|код[\wа-яё]*\s+баз|репозитор)[\wа-яё]*|(?:анализ|аудит|обзор|скан|ревью)[\wа-яё]*(?:\s+[\wа-яё]+)?\s+(?:проект|исходник|код[\wа-яё]*\s+баз|репозитор)[\wа-яё]*|вс[её]му\s+проекту|по\s+всему\s+проекту/i;

const CONTINUE_RE =
  /^\s*(продолжи|продолжай|продолжить|continue|дальше|поехали|погнали)\b/i;

async function runChatRequest(opts) {
  const {
    mode,
    prompt,
    code = "",
    filePath = "",
    files = null,
    root,
    thinking = false,
    preferredProvider = null,
    userLabel = null,
  } = opts;

  if (busy) return;

  let userMsgContext = null;
  if (mode === "ask") {
    userMsgContext = {
      mode: "ask",
      prompt,
      code,
      filePath,
      files,
      preferredProvider,
      thinking,
    };
  } else {
    userMsgContext = { mode, prompt, root, preferredProvider, thinking };
  }

  if (userLabel) {
    addMessage("user", userLabel, { savedContext: userMsgContext });
  }

  const assistantMsg = addMessage("assistant", "", {
    isPending: true,
    progressLog: [],
  });
  setBusy(true);
  startProgressTimer(thinking ? "🧠 Думаю…" : "Запрос…");

  let res;
  let savedContext;

  let ipcAction = "ask-ai";
  if (mode === "analyze-project") ipcAction = "analyze-project";
  else if (mode === "analyze-project-full") ipcAction = "analyze-project-full";

  if (mode === "ask") {
    savedContext = {
      mode: "ask",
      prompt,
      code,
      filePath,
      files,
      preferredProvider,
      thinking,
    };
  } else {
    savedContext = {
      mode: mode,
      prompt,
      root,
      preferredProvider,
      thinking,
    };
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
      const total = (assistantMsg.content || "").length;
      const cur =
        typeof assistantMsg._revealedLen === "number"
          ? assistantMsg._revealedLen
          : 0;
      if (cur >= total) return;
      const next =
        typeof _nextRevealLen === "function"
          ? _nextRevealLen(total, cur)
          : Math.min(total, cur + 3);
      if (next <= cur) return;
      assistantMsg._revealedLen = next;
      if (typeof updatePendingLog === "function") {
        updatePendingLog(assistantMsg);
      }
      if (assistantMsg._revealedLen < total) {
        scheduleUpdate();
      }
    }, interval);
  };
  const onProgress = (phase, msg) => {
    if (phase !== "stream" || !msg || typeof msg !== "object") return;
    if (msg.reset) {
      assistantMsg.content = "";
      assistantMsg.reasoning = "";
      assistantMsg._streaming = false;
      assistantMsg._revealedLen = 0;
    } else {
      if (msg.contentDelta) {
        assistantMsg.content = (assistantMsg.content || "") + msg.contentDelta;
        assistantMsg._streaming = true;
        if (typeof assistantMsg._revealedLen !== "number") {
          assistantMsg._revealedLen = 0;
        }
      }
      if (msg.reasoningDelta) {
        if (thinking) {
          assistantMsg.reasoning =
            (assistantMsg.reasoning || "") + msg.reasoningDelta;
          assistantMsg._streaming = true;
        }
      }
    }
    scheduleUpdate();
  };

  try {
    const common = buildAIPayload({ preferredProvider, thinking });
    if (mode === "ask") {
      const payload = {
        ...common,
        prompt,
        code,
        filePath,
        stream: true,
      };
      if (Array.isArray(files) && files.length) {
        payload.files = files;
      }
      res = await window.ipcCall(ipcAction, payload, { onProgress });
    } else {
      res = await window.ipcCall(
        ipcAction,
        {
          ...common,
          root,
          prompt,
          stream: true,
        },
        { onProgress },
      );
    }
  } catch (e) {
    res = { ok: false, data: e.message || String(e) };
  } finally {
    stopProgressTimer();
    setBusy(false);
    projectProgressEl.textContent = "";
    if (pendingUpdate) {
      clearTimeout(pendingUpdate);
      pendingUpdate = null;
    }
  }

  const idx = chatHistory.indexOf(assistantMsg);
  if (idx < 0) return;

  if (!res.ok) {
    const errMsg = String(res.data);
    const isCancelled = /отменено/i.test(errMsg);
    chatHistory[idx] = {
      role: "assistant",
      content: isCancelled ? "Отменено." : "Не удалось:\n" + errMsg,
      isError: true,
      timestamp: Date.now(),
      progressLog: assistantMsg.progressLog,
      savedContext,
    };
  } else if (mode === "ask") {
    const { content, reasoning, provider, providerName, model } = res.data;
    chatHistory[idx] = {
      role: "assistant",
      content,
      reasoning,
      provider,
      providerName,
      model,
      timestamp: Date.now(),
      savedContext,
      progressLog: assistantMsg.progressLog,
    };
  } else {
    const { answer, reasoning, provider, providerName, model } = res.data;
    let filesUsed = res.data.filesUsed;
    if (!Array.isArray(filesUsed)) filesUsed = [];

    usedFiles = new Set(filesUsed);
    renderFileList();
    chatHistory[idx] = {
      role: "assistant",
      content: answer,
      reasoning,
      provider,
      providerName,
      model,
      filesUsed,
      timestamp: Date.now(),
      savedContext,
      progressLog: assistantMsg.progressLog,
    };
  }

  replaceMessageAt(idx, chatHistory[idx]);
  saveState();

  if (
    typeof commandPalette === "undefined" ||
    !commandPalette.classList.contains("open")
  ) {
    if (
      typeof structureModal === "undefined" ||
      !structureModal.classList.contains("open")
    ) {
      chatInputEl.focus();
    }
  }

  playNotificationSound();

  if (
    typeof currentSection !== "undefined" &&
    currentSection !== "agent" &&
    typeof showAgentRailBadge === "function"
  ) {
    showAgentRailBadge();
  }
}

async function sendMessage() {
  const text = chatInputEl.value.trim();
  if (!text) return;

  if (busy) {
    if (agentRunning) {
      const msg = addMessage("user", text, { isQueued: true });
      if (!Array.isArray(window.agentMessageQueue)) {
        window.agentMessageQueue = [];
      }
      window.agentMessageQueue.push({ text, msgRef: msg });
      chatInputEl.value = "";
      resizeChatInput();
      return;
    }
    return;
  }

  const preferredProvider = getPreferredProvider();
  const thinking = getThinking();

  if (isAgentEnabled()) {
    if (!currentRoot) {
      addMessage("assistant", "Сначала откройте проект.", { isError: true });
      return;
    }

    chatInputEl.value = "";
    resizeChatInput();
    addMessage("user", text);

    if (CONTINUE_RE.test(text)) {
      const resume =
        typeof findResumableAgentState === "function"
          ? findResumableAgentState()
          : null;
      if (resume) {
        await runAgent(resume.task, preferredProvider, resume);
        return;
      }
    }

    await runAgent(text, preferredProvider);
    return;
  }

  chatInputEl.value = "";
  resizeChatInput();

  const attachments =
    typeof getChatAttachments === "function" ? getChatAttachments() : [];

  let mode,
    code = "",
    filePath = "",
    files = null,
    root = "";

  if (currentRoot && PROJECT_SCAN_RE.test(text)) {
    mode = "analyze-project";
    root = currentRoot;
  } else if (attachments.length) {
    mode = "ask";
    if (attachments.length === 1) {
      code = attachments[0].content;
      filePath = attachments[0].path;
    } else {
      files = attachments.map((a) => ({
        path: a.path,
        content: a.content,
      }));
      filePath = attachments.map((a) => a.path).join(", ");
    }
  } else {
    mode = "ask";
  }

  await runChatRequest({
    mode,
    prompt: text,
    code,
    filePath,
    files,
    root,
    thinking,
    preferredProvider,
    userLabel: text,
  });
}

async function runProjectAnalysis(mode) {
  if (busy) return;
  if (!currentRoot) {
    addMessage("assistant", "Сначала откройте проект.", { isError: true });
    return;
  }
  const text = chatInputEl.value.trim();
  const preferredProvider = getPreferredProvider();
  const thinking = getThinking();

  const defaultPrompts = {
    quick: "Проанализируй проект: найди проблемы, баги и слабые места",
    full: "Проведи полный анализ всех файлов проекта: найди проблемы, баги, проблемы архитектуры",
  };
  const prompt = text || defaultPrompts[mode];

  if (mode === "full") {
    const ok = await showConfirm("Полный анализ: до 1–2 минут. Запустить?");
    if (!ok) return;
  }

  const userLabel =
    text ||
    "[" +
      (mode === "full" ? "Полный анализ" : "Быстрый анализ") +
      (thinking ? " + 🧠" : "") +
      "]";

  chatInputEl.value = "";
  resizeChatInput();

  await runChatRequest({
    mode: mode === "full" ? "analyze-project-full" : "analyze-project",
    prompt,
    root: currentRoot,
    thinking,
    preferredProvider,
    userLabel,
  });
}

async function sendCustomMessage(prompt, code, filePath, opts = {}) {
  if (busy) return;
  const preferredProvider = getPreferredProvider();
  const thinking = getThinking();
  const userLabel = opts.silentUser ? null : prompt;
  await runChatRequest({
    mode: "ask",
    prompt,
    code,
    filePath,
    files: opts.files || null,
    thinking,
    preferredProvider,
    userLabel,
  });
}
