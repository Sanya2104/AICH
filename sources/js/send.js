// sources/js/send.js
// Единая точка отправки запроса в AI + обёртки (обычный вопрос,
// анализ проекта, кастомный запрос).

/**
 * Основной исполнитель чат-запроса.
 * Создаёт pending-сообщение ассистента, ждёт IPC, обновляет сообщение.
 *
 * @param {object} opts
 * @param {"ask"|"analyze-project"|"analyze-project-full"} opts.mode
 * @param {string} opts.prompt
 * @param {string} [opts.code]
 * @param {string} [opts.filePath]
 * @param {string} [opts.root]
 * @param {boolean} [opts.thinking]
 * @param {string|null} [opts.preferredProvider]
 * @param {string|null} [opts.userLabel] — если задан, добавляет user-сообщение
 */
async function runChatRequest(opts) {
  const {
    mode,
    prompt,
    code = "",
    filePath = "",
    root,
    thinking = false,
    preferredProvider = null,
    userLabel = null,
  } = opts;

  if (busy) return;

  if (userLabel) addMessage("user", userLabel);

  const assistantMsg = addMessage("assistant", "", { isPending: true });
  setBusy(true);
  startProgressTimer(thinking ? "🧠 Думаю…" : "Запрос…");

  let res;
  let savedContext;
  const ipcAction =
    mode === "analyze-project"
      ? "analyze-project"
      : mode === "analyze-project-full"
        ? "analyze-project-full"
        : "ask-ai";

  if (mode === "ask") {
    savedContext = {
      mode: "ask",
      prompt,
      code,
      filePath,
      preferredProvider,
      thinking,
    };
  } else {
    // ★ ФИКС: сохраняем реальный mode, чтобы «Регенерировать» не путал
    //    full-анализ с быстрым (analyze-project) и не падал с «Неизвестный режим».
    savedContext = {
      mode:
        mode === "analyze-project-full"
          ? "analyze-project-full"
          : "analyze-project",
      prompt,
      root,
      preferredProvider,
      thinking,
    };
  }

  try {
    if (mode === "ask") {
      res = await window.ipcCall(ipcAction, {
        prompt,
        code,
        filePath,
        preferredProvider,
        thinking,
      });
    } else {
      res = await window.ipcCall(ipcAction, {
        root,
        prompt,
        preferredProvider,
        thinking,
      });
    }
  } catch (e) {
    res = { ok: false, data: e.message || String(e) };
  } finally {
    stopProgressTimer();
    setBusy(false);
    projectProgressEl.textContent = "";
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
    };
  } else if (mode === "ask") {
    const { content, reasoning, provider } = res.data;
    chatHistory[idx] = {
      role: "assistant",
      content,
      reasoning,
      provider,
      timestamp: Date.now(),
      savedContext,
    };
  } else {
    const { answer, reasoning, filesUsed } = res.data;
    usedFiles = new Set(filesUsed || []);
    renderFileList();
    chatHistory[idx] = {
      role: "assistant",
      content: answer,
      reasoning,
      filesUsed: [...usedFiles],
      timestamp: Date.now(),
      savedContext,
    };
  }

  replaceMessageAt(idx, chatHistory[idx]);
  saveState();
  chatInputEl.focus();
  playNotificationSound();
}

// ============ Отправка обычного сообщения ============
async function sendMessage() {
  if (busy) return;
  const text = chatInputEl.value.trim();
  if (!text) return;

  const preferredProvider = getPreferredProvider();
  const thinking = getThinking();
  const activeFile = getActiveFile();

  // Агент
  if (agentModeEl.checked) {
    if (!currentRoot) {
      addMessage("assistant", "Сначала откройте проект.", { isError: true });
      return;
    }
    await runAgent(text, preferredProvider);
    return;
  }

  chatInputEl.value = "";
  resizeChatInput();

  let mode, code, filePath, root;
  if (activeFile) {
    mode = "ask";
    code = getEditorValue() || "";
    filePath = activeFile;
  } else if (currentRoot) {
    mode = "analyze-project";
    root = currentRoot;
  } else {
    mode = "ask";
  }

  await runChatRequest({
    mode,
    prompt: text,
    code,
    filePath,
    root,
    thinking,
    preferredProvider,
    userLabel: text,
  });
}

// ============ Анализ проекта (кнопки Быстрый / Полный) ============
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
    if (!confirm("Полный анализ: до 1–2 минут. Запустить?")) return;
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

// ============ Кастомный запрос ============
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
    thinking,
    preferredProvider,
    userLabel,
  });
}
