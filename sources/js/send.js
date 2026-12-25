// sources/js/send.js
// Единая точка отправки запроса в AI + обёртки.

const PROJECT_SCAN_RE =
  /(?:проанализируй|просканируй|разбери|аудит|сделай|проведи|проверь|изучи)\s+(?:быстрый|полный|краткий|глубокий|общий)?\s*(?:весь|всю|целиком)?\s*(?:проект|исходник|код[\wа-яё]*\s+баз|репозитор)[\wа-яё]*|(?:анализ|аудит|обзор|скан|ревью)[\wа-яё]*(?:\s+[\wа-яё]+)?\s+(?:проект|исходник|код[\wа-яё]*\s+баз|репозитор)[\wа-яё]*|вс[её]му\s+проекту|по\s+всему\s+проекту/i;

const CONTINUE_RE =
  /^\s*(продолжи|продолжай|продолжить|continue|дальше|поехали|погнали)\b/i;

// Дебаунс для быстрых запросов (500мс).
let lastSendTime = 0;
let lastSendText = "";
const SEND_DEBOUNCE_MS = 500;

// ─── Определение режима чата ───
function isAgentModeActive() {
  return typeof isAgentEnabled === "function" && isAgentEnabled();
}

// Режим конкретного сообщения/контекста: "agent" | "ask" | "analyze-*"
function resolveContextMode(ctx, fallbackMessages) {
  if (ctx && ctx.mode) return ctx.mode;
  const hasAgentAction = Array.isArray(fallbackMessages)
    ? fallbackMessages.some((m) => m && m.kind === "agent-action")
    : false;
  return hasAgentAction ? "agent" : "ask";
}

async function runChatRequest(opts) {
  // Стабильность: проверка пустого prompt
  if (!opts || !opts.prompt || !String(opts.prompt).trim()) return;
  if (busy) return;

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
  startProgressTimer(thinking ? "Думаю…" : "Запрос…");
  // Статус-бар: режим запроса (ask / analyze).
  if (typeof setStatusBarRequest === "function") {
    setStatusBarRequest(mode === "ask" ? "ask" : "analyze");
  }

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
      mode,
      prompt,
      root,
      preferredProvider,
      thinking,
    };
  }

  // Авто-продолжение: сервер сигнализирует finish_reason=length — ответ
  // оборван по лимиту токенов. После завершения первого стрима докидываем
  // остаток следующим запросом и доклеиваем к ТОМУ ЖЕ сообщению.
  const AUTO_CONTINUE_MAX_ROUNDS = 3;
  let autoContinueRound = 0;
  let truncatedSeen = false;
  let prevContentForContinue = "";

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
      } else if (typeof replaceMessageAt === "function") {
        replaceMessageAt(chatHistory.indexOf(assistantMsg), assistantMsg);
      }
      if (assistantMsg._revealedLen < total) {
        scheduleUpdate();
      }
    }, interval);
  };

  const onProgress = (phase, msg) => {
    if (phase === "truncated") {
      // Сервер сообщил finish_reason=length: текущий стрим оборван.
      // Копим контент для следующего раунда авто-продолжения; сам
      // запуск продолжения происходит после завершения ipcCall.
      truncatedSeen = true;
      prevContentForContinue = assistantMsg.content || "";
      return;
    }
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

  // Таймеры ответа объявлены ВНЕ блока try: `let` внутри try не виден в
  // finally (отдельная область видимости) → ReferenceError в самом конце
  // каждого запроса, до setBusy(false). Из-за этого busy залипал, ответ
  // не подставлялся в сообщение, а «Стоп» выглядел неработающим.
  let timeoutTimer = null;
  let timeoutPoll = null; // poll-интервал: чистится и в finally (иначе течёт вечно)
  let timedOut = false;

  try {
    const common = buildAIPayload({ preferredProvider, thinking });

    // Лимит истории: последние 20 сообщений для экономии токенов
    // (общий хелпер — используется и в regenerateMessage).
    const historyMessages = buildHistoryMessages();

    // Тайм-аут stream-ответа — режимозависимый + сбрасывается на прогрессе.
    // Полный анализ идёт минутами: жёсткий 60-сек таймер убивал его раньше.
    const timeoutBaseMs = getModeTimeoutMs(mode);
    let timeoutMs = timeoutBaseMs;
    const restartTimeout = () => {
      if (timeoutTimer) clearTimeout(timeoutTimer);
      timeoutTimer = setTimeout(() => {
        timedOut = true;
      }, timeoutMs);
    };
    restartTimeout();
    const timeoutPromise = new Promise((_, reject) => {
      const poll = setInterval(() => {
        if (!timedOut) return;
        clearInterval(poll);
        timeoutPoll = null;
        reject(
          new Error(
            `Тайм-аут ответа (${Math.round(timeoutMs / 1000)} сек без прогресса)`,
          ),
        );
      }, 500);
      timeoutPoll = poll;
    });

    if (mode === "ask") {
      const payload = {
        ...common,
        prompt,
        code,
        filePath,
        stream: true,
        messages: historyMessages,
      };
      if (Array.isArray(files) && files.length) {
        payload.files = files;
      }
      // ═══ Цикл авто-продолжения ═══
      // Сервер сигнализирует «truncated» (finish_reason=length) — после
      // завершения текущего стрима дорашиваем остаток следующим запросом
      // с обрезанным хвостом предыдущего ответа. Лимит раундов 3.
      for (;;) {
        truncatedSeen = false;
        const ipcOpts = {
          // Тайм-аут режима (idle-с сбросом на прогресс): без него
          // дефолтные 120 с core-ipc убивали длинные стримы и анализ.
          timeout: timeoutBaseMs,
          // «Стоп» разрывает это ожидание локально (ipcAbortPending),
          // не дожидаясь ответа сервера.
          cancelable: true,
          onProgress: (phase, msg) => {
            // Любой прогресс = сервер жив: сбрасываем idle-таймер
            // (включая stream-дельты — они тоже прогресс).
            if (phase) restartTimeout();
            onProgress(phase, msg);
          },
        };
        if (autoContinueRound === 0) {
          res = await Promise.race([
            window.ipcCall(ipcAction, payload, ipcOpts),
            timeoutPromise,
          ]);
        } else {
          // Раунд продолжения: просим модель продолжить с обрыва.
          // Хвост previousAnswer укорачиваем (последние ~600 симв.) —
          // модели достаточно контекста стыка, токены не тратим зря.
          const tail = prevContentForContinue.slice(-600);
          const contPayload = {
            ...common,
            prompt:
              "Предыдущий ответ был обрезан по лимиту токенов на полуслове. " +
              "Продолжи его С МЕСТА ОБРЫВА, не повторяя уже написанное. " +
              "Начни сразу с середины предложения, без вступлений " +
              "«продолжаю»/«конечно» и прочего мусора.\n\n" +
              "Обрыв на:\n…\n" +
              tail,
            code: "",
            filePath: "",
            stream: true,
            // История без текущего неполного ответа: сам ответ лежит
            // в assistantMsg, а не в chatHistory — дублей нет.
            messages: [],
          };
          res = await Promise.race([
            window.ipcCall("ask-ai", contPayload, ipcOpts),
            timeoutPromise,
          ]);
          // Клеем continuation к уже показанному тексту того же сообщения.
          if (res.ok && String(res.data.content || "")) {
            assistantMsg.content =
              (assistantMsg.content || "") + res.data.content;
            scheduleUpdate();
          }
        }
        // Не было сигнала «оборвано» или лимит раундов — выходим.
        if (!truncatedSeen || autoContinueRound >= AUTO_CONTINUE_MAX_ROUNDS) {
          break;
        }
        autoContinueRound++;
        startProgressTimer("Продолжаю ответ…");
      }
    } else {
      res = await Promise.race([
        window.ipcCall(
          ipcAction,
          {
            ...common,
            root,
            prompt,
            stream: true,
            messages: historyMessages,
          },
          {
            timeout: timeoutBaseMs,
            // «Стоп» разрывает это ожидание локально (ipcAbortPending).
            cancelable: true,
            onProgress: (phase, msg) => {
              // Любой прогресс = сервер жив: сбрасываем idle-таймер
              // (включая stream-дельты — они тоже прогресс).
              if (phase) restartTimeout();
              onProgress(phase, msg);
            },
          },
        ),
        timeoutPromise,
      ]);
    }
  } catch (e) {
    res = { ok: false, data: e.message || String(e) };
    // При таймауте отменяем серверную работу — иначе job продолжает жечь
    // токены после того, как пользователь уже увидел ошибку.
    // ask-задачи имеют kind:"ask" — cancel-analysis их НЕ трогает,
    // поэтому отменяем через универсальный cancel-job по kind.
    if (/Тайм-аут ответа/i.test(String(e && e.message))) {
      try {
        const kinds = mode === "ask" ? ["ask"] : ["analysis"];
        window.ipcCall("cancel-job", { kinds }).catch(() => {});
      } catch {}
    }
  } finally {
    if (timeoutTimer) clearTimeout(timeoutTimer);
    // Poll-интервал таймаута очищаем всегда — при успешном завершении
    // он иначе крутился бы вечно (утечка).
    if (timeoutPoll) {
      clearInterval(timeoutPoll);
      timeoutPoll = null;
    }
    stopProgressTimer();
    // Стабильность: всегда сбрасываем busy после завершения
    setBusy(false);
    if (typeof setStatusBarRequest === "function") setStatusBarRequest("");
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
    // Тайм-аут IPC приходит как resolve({ok:false}), а не reject — в catch
    // выше он не попадает. Гасим серверную задачу, иначе анализ продолжает
    // жечь токены после того, как пользователь уже увидел ошибку.
    if (!isCancelled && /IPC тайм-аут/i.test(errMsg)) {
      try {
        window.ipcCall("cancel-job", {
          kinds: mode === "ask" ? ["ask"] : ["analysis"],
        }).catch(() => {});
      } catch {}
    }
    // Частичный результат (текст, уже стримившийся до отмены/таймаута)
    // сохраняем — кнопки «Копировать» и «Продолжить» у ошибочного сообщения
    // будут работать с ним, а не с пустотой.
    const partialText = String(assistantMsg.content || "").trim();
    chatHistory[idx] = {
      role: "assistant",
      content: isCancelled ? "Отменено." : "Не удалось:\n" + errMsg,
      isError: true,
      timestamp: Date.now(),
      progressLog: assistantMsg.progressLog,
      savedContext,
      ...(partialText
        ? { partialResult: partialText, partialReasoning: String(assistantMsg.reasoning || "") }
        : {}),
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

  // Дебаунс: подавляем только дубль идентичного текста в пределах окна.
  const now = Date.now();
  if (now - lastSendTime < SEND_DEBOUNCE_MS && text === lastSendText) {
    return;
  }
  lastSendTime = now;
  lastSendText = text;

  if (busy) {
    if (agentRunning) {
      // Вложения к очереди дополнений: чтобы файлы доехали до агента
      // (drainAgentMessageQueue прильёт их в content).
      const qFiles =
        typeof getChatAttachments === "function"
          ? getChatAttachments()
              .map((a) => a && a.path)
              .filter(Boolean)
          : [];
      const msg = addMessage("user", text, { isQueued: true });
      if (!Array.isArray(window.agentMessageQueue)) {
        window.agentMessageQueue = [];
      }
      window.agentMessageQueue.push({
        text,
        msgRef: msg,
        files: qFiles.length ? qFiles : undefined,
      });
      chatInputEl.value = "";
      resizeChatInput();
      return;
    }
    // busy без агента — ask-стрим: поле ввода разблокировано, но сообщение
    // молча терялось. Показываем явную подсказку в прогресс-строке.
    try {
      if (projectProgressEl)
        projectProgressEl.textContent =
          "Дождитесь завершения текущего ответа…";
    } catch {}
    return;
  }

  const preferredProvider = getPreferredProvider();
  const thinking = getThinking();

  // ── Режим «Агент»: определяется по текущему agentMode ──
  if (isAgentModeActive()) {
    if (!currentRoot) {
      addMessage("assistant", "Сначала откройте проект.", { isError: true });
      return;
    }

    chatInputEl.value = "";
    resizeChatInput();
    // Вложения из поля ввода (📎): список путей уходит агенту как контекст
    // (opts.files → блок «Прикреплённые файлы» в первом сообщении; читать —
    // через read_file). Счётчик токенов (updateTokenCounter) их учитывает
    // через getChatAttachments — не трогаем.
    const attachments =
      typeof getChatAttachments === "function" ? getChatAttachments() : [];
    const attachedPaths = attachments.map((a) => a.path);
    addMessage("user", text, {
      savedContext: {
        mode: "agent",
        prompt: text,
        root: currentRoot,
        preferredProvider,
        thinking,
        ...(attachedPaths.length ? { files: attachedPaths } : {}),
      },
    });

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

    await runAgent(text, preferredProvider, null, { files: attachedPaths });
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
      (thinking ? " + размышление" : "") +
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
