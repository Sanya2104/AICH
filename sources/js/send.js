// sources/js/send.js
// Отправка сообщения и запуск анализа.

async function sendMessage() {
  if (busy) return;
  const text = chatInputEl.value.trim();
  if (!text) return;
  const preferredProvider = getPreferredProvider();
  const thinking = getThinking();
  const activeFile = getActiveFile();

  if (agentModeEl.checked) {
    if (!currentRoot) {
      addMessage("assistant", "Сначала откройте проект.", { isError: true });
      return;
    }
    await runAgent(text, preferredProvider);
    return;
  }

  addMessage("user", text);
  chatInputEl.value = "";
  resizeChatInput();
  const assistantMsg = addMessage("assistant", "", { isPending: true });
  setBusy(true);
  startProgressTimer(thinking ? "🧠 Думаю…" : "Запрос…");

  let res, action, savedContext;
  try {
    if (activeFile) {
      action = "ask-ai";
      savedContext = {
        mode: "ask",
        prompt: text,
        code: getEditorValue() || "",
        filePath: activeFile,
        preferredProvider,
        thinking,
      };
      res = await window.ipcCall(action, {
        prompt: text,
        code: getEditorValue() || "",
        filePath: activeFile,
        preferredProvider,
        thinking,
      });
    } else if (currentRoot) {
      action = "analyze-project";
      savedContext = {
        mode: "analyze-project",
        prompt: text,
        root: currentRoot,
        preferredProvider,
        thinking,
      };
      res = await window.ipcCall(action, {
        root: currentRoot,
        prompt: text,
        preferredProvider,
        thinking,
      });
    } else {
      action = "ask-ai";
      savedContext = {
        mode: "ask",
        prompt: text,
        code: "",
        filePath: "",
        preferredProvider,
        thinking,
      };
      res = await window.ipcCall(action, {
        prompt: text,
        code: "",
        filePath: "",
        preferredProvider,
        thinking,
      });
    }
  } finally {
    stopProgressTimer();
    setBusy(false);
    projectProgressEl.textContent = "";
  }

  const idx = chatHistory.indexOf(assistantMsg);
  if (idx >= 0) {
    if (!res.ok) {
      const errMsg = String(res.data);
      const isCancelled = /отменено/i.test(errMsg);
      chatHistory[idx] = {
        role: "assistant",
        content: isCancelled ? "Отменено." : "Не удалось:\n" + errMsg,
        isError: true,
        timestamp: Date.now(),
      };
    } else if (action === "ask-ai") {
      const { content, reasoning, provider } = res.data;
      chatHistory[idx] = {
        role: "assistant",
        content,
        reasoning,
        provider,
        timestamp: Date.now(),
        savedContext,
      };
    } else if (action === "analyze-project") {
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
    renderChat();
    saveState();
  }
  chatInputEl.focus();
  playNotificationSound();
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
    if (!confirm("Полный анализ: до 1–2 минут. Запустить?")) return;
  }
  if (text) addMessage("user", text);
  else
    addMessage(
      "user",
      "[" +
        (mode === "full" ? "Полный анализ" : "Быстрый анализ") +
        (thinking ? " + 🧠" : "") +
        "]",
    );
  chatInputEl.value = "";
  resizeChatInput();
  const assistantMsg = addMessage("assistant", "", { isPending: true });
  setBusy(true);
  startProgressTimer("Анализ…");
  const action = mode === "full" ? "analyze-project-full" : "analyze-project";
  let res;
  try {
    res = await window.ipcCall(action, {
      root: currentRoot,
      prompt,
      preferredProvider,
      thinking,
    });
  } finally {
    stopProgressTimer();
    setBusy(false);
    projectProgressEl.textContent = "";
  }
  const idx = chatHistory.indexOf(assistantMsg);
  if (idx >= 0) {
    if (!res.ok) {
      const errMsg = String(res.data);
      const isCancelled = /отменено/i.test(errMsg);
      chatHistory[idx] = {
        role: "assistant",
        content: isCancelled ? "Отменено." : "Не удалось:\n" + errMsg,
        isError: true,
        timestamp: Date.now(),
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
        savedContext: {
          mode: "analyze-project",
          prompt,
          root: currentRoot,
          preferredProvider,
          thinking,
        },
      };
    }
    renderChat();
    saveState();
  }
  chatInputEl.focus();
  playNotificationSound();
}
