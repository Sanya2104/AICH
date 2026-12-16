// sources/js/send.js
// Единая точка отправки запроса в AI + обёртки.

// Явные команды на сканирование всего проекта. Только при таком намерении
//   запускается analyze-project; обычный вопрос файлов НЕ сканирует.
// ВАЖНО: \w в JS не матчит кириллицу — везде используется [\wа-яё] (флаг i
// покрывает и заглавные буквы).
const PROJECT_SCAN_RE =
  /(?:проанализируй|просканируй|разбери|аудит|сделай|проведи|проверь|изучи)\s+(?:быстрый|полный|краткий|глубокий|общий)?\s*(?:весь|всю|целиком)?\s*(?:проект|исходник|код[\wа-яё]*\s+баз|репозитор)[\wа-яё]*|(?:анализ|аудит|обзор|скан|ревью)[\wа-яё]*(?:\s+[\wа-яё]+)?\s+(?:проект|исходник|код[\wа-яё]*\s+баз|репозитор)[\wа-яё]*|вс[её]му\s+проекту|по\s+всему\s+проекту/i;

// Ключевые слова «продолжить прерванный запуск агента».
//   Срабатывает только в агентном режиме и только если есть
//   agentRunState со status="in_progress" (см. agent-run.js).
const CONTINUE_RE =
  /^\s*(продолжи|продолжай|продолжить|continue|дальше|поехали|погнали)\b/i;

function _disabledProvidersArray() {
  const arr = window.ideSettings?.disabledProviders;
  return Array.isArray(arr) ? arr.slice() : [];
}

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

  let userMsgContext = null;
  if (mode === "ask") {
    userMsgContext = {
      mode: "ask",
      prompt,
      code,
      filePath,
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

  const disabledProviders = _disabledProvidersArray();
  const freeLlmApi = getFreeLlmApiConfig();

  try {
    if (mode === "ask") {
      res = await window.ipcCall(ipcAction, {
        prompt,
        code,
        filePath,
        preferredProvider,
        thinking,
        disabledProviders,
        freeLlmApi,
      });
    } else {
      res = await window.ipcCall(ipcAction, {
        root,
        prompt,
        preferredProvider,
        thinking,
        disabledProviders,
        freeLlmApi,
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
      progressLog: assistantMsg.progressLog,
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
}

async function sendMessage() {
  const text = chatInputEl.value.trim();
  if (!text) return;

  // ─── Очередь доп. сообщений во время работы агента ───
  // Если агент сейчас работает, новое сообщение попадает в очередь:
  //   • отображается в чате с пометкой «⏳ в очереди»
  //   • при завершении текущего шага агента инжектируется в его history
  //     (см. runAgent → блок «Вытягиваем из очереди доп. сообщения»)
  //   • агент получает и учитывает новую информацию в дальнейших планах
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
  const activeFile = getActiveFile();

  if (isAgentEnabled()) {
    if (!currentRoot) {
      addMessage("assistant", "Сначала откройте проект.", { isError: true });
      return;
    }

    // user-сообщение добавляем ЗДЕСЬ (раньше это делал runAgent).
    //   Это позволяет корректно обработать «Продолжи» — пользователь видит
    //   свой текст в чате, а runAgent получает уже резолвленную задачу.
    chatInputEl.value = "";
    resizeChatInput();
    addMessage("user", text);

    // Если это «Продолжи» и есть незавершённый запуск — восстанавливаем.
    if (CONTINUE_RE.test(text)) {
      const resume =
        typeof findResumableAgentState === "function"
          ? findResumableAgentState()
          : null;
      if (resume) {
        await runAgent(resume.task, preferredProvider, resume);
        return;
      }
      // Нет сохранённого состояния — идём обычным путём,
      // runAgent получит «Продолжи» как новую задачу.
    }

    await runAgent(text, preferredProvider);
    return;
  }

  chatInputEl.value = "";
  resizeChatInput();

  // Маршрутизация по намерению:
  // 1. Явная команда «проанализируй проект» → analyze-project (скан файлов).
  // 2. Иначе → ask: при открытом файле прикладывается ТОЛЬКО его код,
  //    проект не сканируется и никаких действий не выполняется.
  // ФИКС: для вкладки-картинки код и filePath НЕ передаём — иначе
  //   getEditorValue() вернёт мусор (содержимое старого textarea).
  const isImage = typeof isActiveTabImage === "function" && isActiveTabImage();
  let mode,
    code = "",
    filePath = "",
    root = "";
  if (currentRoot && PROJECT_SCAN_RE.test(text)) {
    mode = "analyze-project";
    root = currentRoot;
  } else if (activeFile && !isImage) {
    mode = "ask";
    code = getEditorValue() || "";
    filePath = activeFile;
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
    thinking,
    preferredProvider,
    userLabel,
  });
}
