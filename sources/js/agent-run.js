// sources/js/agent-run.js
// Цикл агента: retry, самокоррекция, обрезка контекста,
// защита от зацикливания и пустых done.
// Хелперы контекста/истории (trimHistoryForModel, buildPriorAgentContext,
// describeLastAction, _shortHash, _hashPatches) — в agent-context.js.

// ─── Утилиты state ───

function _disabledProvidersArray() {
  const arr = window.ideSettings?.disabledProviders;
  return Array.isArray(arr) ? arr.slice() : [];
}

function findResumableAgentState() {
  for (let i = chatHistory.length - 1; i >= 0; i--) {
    const m = chatHistory[i];
    if (m && m.agentRunState && m.agentRunState.status === "in_progress") {
      return m.agentRunState;
    }
  }
  return null;
}

function markAllResumableStatesAs(status) {
  for (const m of chatHistory) {
    if (m && m.agentRunState && m.agentRunState.status === "in_progress") {
      m.agentRunState.status = status;
    }
  }
}

// ─── Классификация типа задачи ───
// От неё зависит поведение агента: на "привет" / "какая погода?" агент НЕ
// должен читать файлы проекта. На "добавь кнопку" — должен.
//
// Эвристика:
//   • "вопросные" стартовые слова → question
//   • модифицирующие глаголы → modify
//   • по умолчанию → question (безопаснее: не заставлять агента менять код)

const _TASK_QUESTION_START_RE =
  /^(как|что|зачем|почему|где|когда|кто|какой|какая|какое|какие|сколько|можно\s+ли|стоит\s+ли|помоги\s+понять|объясни|расскажи|help|how|what|why|where|when|who|which|can\s+you|could\s+you|please\s+explain)/i;

const _TASK_MODIFY_RE =
  /(добавь|добавить|измени|изменить|исправь|исправить|удали|удалить|перепиши|переписать|создай|создать|замени|заменить|обнови|обновить|внедри|внедрить|реализуй|реализовать|поправь|почини|рефакторинг|рефакторь|\bfix\b|\badd\b|\bcreate\b|\bmodify\b|\bupdate\b|\bchange\b|\bdelete\b|\bremove\b|\bwrite\b|\bpatch\b|\brefactor\b)/i;

function _classifyTaskKind(task) {
  const t = String(task || "").trim();
  if (!t) return "modify";
  if (_TASK_QUESTION_START_RE.test(t)) return "question";
  if (_TASK_MODIFY_RE.test(t)) return "modify";
  // Короткий вопрос без модифицирующих глаголов → question
  return "question";
}

async function runAgent(task, preferredProvider, resumeState = null) {
  const resume =
    resumeState &&
    Array.isArray(resumeState.history) &&
    resumeState.task &&
    resumeState.history.length > 0;

  // Тип задачи (см. _classifyTaskKind). От него зависят:
  //   • формулировка task-напоминания в agent.js;
  //   • лимиты пинков (для question — снижены);
  //   • реакция на "не могу" (для question — валидный ответ, не отказ).
  const taskKind = _classifyTaskKind(task);
  const isQuestionTask = taskKind === "question";

  if (resume) {
    markAllResumableStatesAs("resumed");
  } else {
    markAllResumableStatesAs("abandoned");
  }

  // ВАЖНО: agentRunning выставляем ДО setBusy(true), чтобы setBusy разрешил
  // ввод в chatInput во время работы агента (для очереди доп. сообщений).
  agentRunning = true;
  setBusy(true);

  const assistantMsg = addMessage("assistant", "", {
    isPending: true,
    progressLog: [],
  });

  const updateAgentLog = (text) => {
    if (!assistantMsg.progressLog) assistantMsg.progressLog = [];
    const last = assistantMsg.progressLog[assistantMsg.progressLog.length - 1];
    if (last && last.text === text) return;

    assistantMsg.progressLog.push({ text });
    if (assistantMsg.progressLog.length > 50) assistantMsg.progressLog.shift();

    const idx = chatHistory.indexOf(assistantMsg);
    if (idx >= 0) replaceMessageAt(idx, assistantMsg);
  };

  let stopReason = null;
  let lastProvider = "";
  let lastProviderName = "";
  let lastModel = "";

  let history = [];
  let step = 0;
  let writesPerformed = 0;
  let readFragments = new Set();
  let fileReadCount = {};
  const changedFiles = new Set();
  let lastToolAction = null;

  try {
    const autoApprove = getAutoApprove();
    const HARD_LIMIT = getAgentHardLimit();
    const TIME_BUDGET_MS = Math.max(
      300_000,
      Math.min(5_400_000, HARD_LIMIT * 60_000),
    );
    const RECON_STEPS = 5;
    const MAX_RETRY_PER_ACTION = 3;
    const MAX_CONSECUTIVE_ERRORS = 15;
    const MAX_STEP_RETRIES = 4;
    const MAX_FRAGMENT_READS = 8;
    const MAX_TOTAL_READS = 20;
    const IDLE_LIMIT = 14;
    const MAX_NUDGES = 12;
    const MAX_EMPTY_DONE_NUDGES = 3;
    const DUPLICATE_READ_PROMPT_AT = 2;
    const MAX_STEPS_WITHOUT_WRITE = 10;

    // Эффективные лимиты для question-задач: агент отвечает на вопрос
    // ("привет", "какая погода?"), не должен упорно читать файлы и получать
    // 12 пинков "используй apply_patch".
    const effectiveMaxNudges = isQuestionTask ? 3 : MAX_NUDGES;
    const effectiveIdleLimit = isQuestionTask ? 6 : IDLE_LIMIT;
    const effectiveMaxStepsWithoutWrite = isQuestionTask
      ? 1000
      : MAX_STEPS_WITHOUT_WRITE;
    const effectiveMaxTotalReads = isQuestionTask ? 1000 : MAX_TOTAL_READS;

    const startedAt = Date.now();
    const fileMap = currentFiles
      .slice(0, 60)
      .map((f) => f.path)
      .join("\n");
    const fileMapBlock = currentFiles.length
      ? `\n\nФайлы проекта (${currentFiles.length}${currentFiles.length > 60 ? ", первые 60" : ""}):\n${fileMap}`
      : '\n\n(Проект пуст — начни с list_dir("."))';

    const priorContext = buildPriorAgentContext();

    let projectMetaBlock = "";
    try {
      const npmRes = await window.ipcCall("npm-scripts-list", {
        root: currentRoot,
      });
      if (npmRes.ok && npmRes.data) {
        const d = npmRes.data;
        const lines = [];
        if (d.packageManager)
          lines.push(`Пакетный менеджер: ${d.packageManager}`);
        const scripts = Array.isArray(d.scripts) ? d.scripts : [];
        if (scripts.length) {
          const pm = d.packageManager || "npm";
          lines.push(
            `npm-скрипты (запускай через run_shell: "${pm} run <name>"):`,
          );
          for (const s of scripts.slice(0, 20)) {
            lines.push(`  • ${s.name} → ${s.command}`);
          }
          if (scripts.length > 20) {
            lines.push(`  … и ещё ${scripts.length - 20}`);
          }
        } else if (d.found) {
          lines.push("В package.json нет npm-скриптов.");
        }
        if (lines.length) {
          projectMetaBlock =
            "\n\n📦 СВЕДЕНИЯ О ПРОЕКТЕ (используй для проверки/сборки):\n" +
            lines.join("\n");
        }
      }
    } catch {}

    if (resume) {
      history = resumeState.history.slice();
      step = 0;
      writesPerformed = Number(resumeState.writesPerformed) || 0;
      readFragments = new Set(
        Array.isArray(resumeState.readFragments)
          ? resumeState.readFragments
          : [],
      );
      fileReadCount = { ...(resumeState.fileReadCount || {}) };
      if (Array.isArray(resumeState.changedFiles)) {
        for (const p of resumeState.changedFiles) changedFiles.add(p);
      }

      const changedList = [...changedFiles];
      const filesNote = changedList.length
        ? `\nУЖЕ ИЗМЕНЕНЫ ФАЙЛЫ: ${changedList.join(", ")}. Не переделывай их, если не требуется.`
        : "";

      const lastActionDesc = describeLastAction(resumeState.lastAction);
      const stopNote = /Зацикливани/i.test(resumeState.stopReason || "")
        ? `\n⚠️ Прошлый стоп («${resumeState.stopReason}») был ЛОЖНОЙ ТРЕВОГОЙ: ` +
          `это разные вызовы (offset/pattern), не зацикливание. ` +
          `НЕ считай это зацикливанием. Продолжай с того же места.`
        : "";

      history.push({
        role: "user",
        content:
          `▶️ ПРОДОЛЖЕНИЕ ПОСЛЕ СБОЯ («${resumeState.stopReason || "?"}»).\n` +
          `ТВОЯ ЗАДАЧА ОСТАЁТСЯ ПРЕЖНЕЙ: "${task}".\n` +
          `В прошлой сессии ты сделал ${resumeState.step || 0} шагов и ${resumeState.writesPerformed || 0} изменений файлов.${filesNote}\n` +
          `ПОСЛЕДНЕЕ ДЕЙСТВИЕ: ${lastActionDesc}.\n` +
          `Продолжай С ТОГО ЖЕ МЕСТА — НЕ начинай с нуля, не задавай вопросы, не говори «задачи нет».` +
          stopNote +
          `\nУже прочитанные файлы (${Array.isArray(resumeState.readFragments) ? resumeState.readFragments.length : 0} фрагментов) НЕ ПЕРЕЧИТЫВАЙ — используй recall_file.\n` +
          `Если задача была «продолжай» без конкретики — действуй по плану из истории: ` +
          `смотри последние действия и продолжай с того, что не завершено. ` +
          `Если нечего продолжать — верни done с кратким отчётом, что уже сделано.`,
      });
    } else {
      const mem = window._agentSessionMemory;
      if (mem && mem.sessionId === currentSessionId) {
        readFragments = new Set(
          Array.isArray(mem.readFragments) ? mem.readFragments : [],
        );
        fileReadCount = { ...(mem.fileReadCount || {}) };
      }

      history = [
        {
          role: "user",
          content:
            priorContext +
            "Задача: " +
            task +
            fileMapBlock +
            projectMetaBlock +
            (getActiveFile() ? `\n\nОткрытый файл: ${getActiveFile()}` : ""),
        },
      ];
    }

    let finished = false;
    let nudgeCount = 0;
    let emptyDoneNudgeCount = 0;
    let idleStreak = 0;
    let consecutiveErrors = 0;
    let stepRetries = 0;
    let sameContentNudgeUsed = false;
    let totalReads = 0;
    let duplicateReadStreak = 0;
    let stepsWithoutWrite = 0;
    const retryByKey = {};
    const recentKeys = [];
    const disabledProviders = _disabledProvidersArray();
    const freeLlmApi = getFreeLlmApiConfig();

    while (!finished) {
      // ─── Вытягиваем из очереди доп. сообщения пользователя, отправленные
      //     во время работы агента, и инжектируем их в history.
      //     Это происходит ПЕРЕД запросом к модели на текущем шаге, чтобы
      //     модель увидела новую информацию и учла её в планировании.
      if (
        Array.isArray(window.agentMessageQueue) &&
        window.agentMessageQueue.length
      ) {
        for (const q of window.agentMessageQueue) {
          history.push({
            role: "user",
            content: `📨 ДОПОЛНЕНИЕ ОТ ПОЛЬЗОВАТЕЛЯ (получено во время твоей работы; учти в своих дальнейших действиях и планах):\n${q.text}`,
          });
          // Снимаем с сообщения в chatHistory пометку «в очереди»
          if (q.msgRef) {
            q.msgRef.isQueued = false;
            const qIdx = chatHistory.indexOf(q.msgRef);
            if (qIdx >= 0) replaceMessageAt(qIdx, q.msgRef);
          }
          updateAgentLog(
            `📨 Получено доп. сообщение: "${String(q.text).slice(0, 80)}"`,
          );
        }
        window.agentMessageQueue.length = 0;
      }

      if (step >= HARD_LIMIT) {
        stopReason = `Достигнут потолок шагов (${HARD_LIMIT}).`;
        break;
      }
      if (Date.now() - startedAt > TIME_BUDGET_MS) {
        stopReason = `Таймаут агента (${Math.round(TIME_BUDGET_MS / 60000)} мин).`;
        break;
      }
      if (consecutiveErrors >= MAX_CONSECUTIVE_ERRORS) {
        stopReason = `Агент получил ${consecutiveErrors} ошибок подряд без успеха.`;
        break;
      }

      // Пинки "шагов без записи" — только для modify-задач.
      if (
        stepsWithoutWrite >= effectiveMaxStepsWithoutWrite &&
        writesPerformed === 0
      ) {
        if (nudgeCount < effectiveMaxNudges) {
          nudgeCount++;
          updateAgentLog(
            `⚠️ ${stepsWithoutWrite} шагов без записи. Требую план + действие. Пинок ${nudgeCount}/${effectiveMaxNudges}.`,
          );
          history.push({
            role: "user",
            content:
              `🚨 Ты сделал ${stepsWithoutWrite} шагов (read/grep/list_dir) и НЕ СДЕЛАЛ НИ ОДНОГО ИЗМЕНЕНИЯ.\n\n` +
              `СЕЙЧАС ЖЕ:\n` +
              `1. В reasoning сформулируй КОРОТКИЙ ПЛАН: какие файлы менять и что именно (1–2 предложения на файл).\n` +
              `2. Следующим действием вызови apply_patch или write_file для ПЕРВОГО пункта плана.\n` +
              `3. Если задача требует только чтения — верни done с ответом.\n\n` +
              `НЕ ЧИТАЙ БОЛЬШЕ ФАЙЛОВ. У тебя уже достаточно информации в контексте.`,
          });
          stepsWithoutWrite = 0;
          recentKeys.length = 0;
          continue;
        } else {
          stopReason = `Агент ${stepsWithoutWrite} шагов не делал изменений.`;
          break;
        }
      }

      if (totalReads >= effectiveMaxTotalReads && writesPerformed === 0) {
        if (nudgeCount < effectiveMaxNudges) {
          nudgeCount++;
          updateAgentLog(
            `⚠️ Прочитано ${totalReads} фрагментов. Требую действие. Пинок ${nudgeCount}/${effectiveMaxNudges}.`,
          );
          history.push({
            role: "user",
            content: `🚨 Ты прочитал уже ${totalReads} фрагментов и до сих пор НЕ СДЕЛАЛ НИ ОДНОГО ИЗМЕНЕНИЯ. ХВАТИТ ЧИТАТЬ. СЕЙЧАС ЖЕ используй apply_patch или write_file. Если задача требует только чтения — верни done с ответом.`,
          });
          totalReads = 0;
          recentKeys.length = 0;
          continue;
        } else {
          stopReason = `Агент прочитал ${totalReads} фрагментов, но ничего не изменил.`;
          break;
        }
      }

      if (idleStreak >= effectiveIdleLimit) {
        if (nudgeCount < effectiveMaxNudges) {
          nudgeCount++;
          updateAgentLog(
            `⚠️ ${idleStreak} шагов без изменений. Пинок ${nudgeCount}/${effectiveMaxNudges}.`,
          );
          history.push({
            role: "user",
            content: `🚨 Ты сделал ${idleStreak} шагов без реальных изменений. Если задача требует изменения файла — СЕЙЧАС ЖЕ используй apply_patch или write_file. Если задача была только на чтение — верни done с ответом.`,
          });
          idleStreak = 0;
          recentKeys.length = 0;
          continue;
        } else {
          stopReason = `Агент ${effectiveIdleLimit} шагов ничего не менял.`;
          break;
        }
      }

      const repeatedFragments = Object.entries(fileReadCount).filter(
        ([_, c]) => c >= MAX_FRAGMENT_READS,
      );
      if (repeatedFragments.length && writesPerformed === 0) {
        const [fragment, count] = repeatedFragments[0];
        stopReason = `Фрагмент "${fragment}" прочитан ${count} раз(а), но ни одного изменения.`;
        break;
      }

      if (recentKeys.length >= AGENT_LOOP_WINDOW) {
        const tail = recentKeys.slice(-AGENT_LOOP_WINDOW);
        if (tail.every((k) => k === tail[0])) {
          const isReadSameFile = tail[0].startsWith("read_file:");
          if (isReadSameFile && nudgeCount < effectiveMaxNudges) {
            nudgeCount++;
            const file = tail[0].split(":")[1];
            updateAgentLog(
              `⚠️ Зацикливание на read_file("${file}"). Пинок ${nudgeCount}/${effectiveMaxNudges}.`,
            );
            history.push({
              role: "user",
              content: `🚨 Ты несколько раз подряд читаешь "${file}". НЕ ЧИТАЙ СНОВА через read_file. Используй recall_file или переходи к apply_patch.`,
            });
            recentKeys.length = 0;
            continue;
          }
          stopReason = `Зацикливание на "${tail[0]}".`;
          break;
        }
      }

      step++;
      stepsWithoutWrite++;
      startProgressTimer(
        (autoApprove ? "⚡ " : "") + `Агент: шаг ${step}/${HARD_LIMIT}`,
      );

      updateAgentLog(`Шаг ${step}/${HARD_LIMIT}: Запрос к модели...`);

      const trimmedHistory = trimHistoryForModel(history);

      const stepThinking = step <= RECON_STEPS ? false : getThinking();

      const res = await window.ipcCall("agent-step", {
        root: currentRoot,
        history: trimmedHistory,
        preferredProvider,
        thinking: stepThinking,
        task,
        // taskKind: "modify" | "question". От него зависит текст напоминания
        // в agent.js (для вопросов — «НЕ читай файлы, сразу done»).
        taskKind,
        disabledProviders,
        freeLlmApi,
      });

      if (!res.ok || !res.data || !res.data.action) {
        stopProgressTimer();
        const errMsg = String(
          res.ok ? "Некорректный ответ от агента" : res.data,
        );
        const isCancelled = /отменено/i.test(errMsg);
        const isInvalidJson = /Модель вернула текст вместо JSON-действия/.test(
          errMsg,
        );
        const isDuplicateRead = /уже прочитан в этом сеансе/i.test(errMsg);
        const isProvidersDown =
          /Все AI-провайдеры недоступны|таймаут|402|429|413|503|502/i.test(
            errMsg,
          );

        if (isCancelled) {
          updateAgentLog("❌ Остановлено пользователем.");
          finished = true;
          break;
        }

        if (isDuplicateRead && nudgeCount < effectiveMaxNudges) {
          nudgeCount++;
          updateAgentLog(
            `⚠️ Повторное чтение заблокировано. Пинок ${nudgeCount}/${effectiveMaxNudges}.`,
          );
          history.push({
            role: "user",
            content: `🚨 Ты пытаешься прочитать фрагмент, который УЖЕ у тебя в контексте. НЕ ПЕРЕЧИТЫВАЙ через read_file — используй recall_file. Сейчас же продолжай задачу: "${task}"`,
          });
          if (step > 0) step--;
          continue;
        }

        if (isInvalidJson && nudgeCount < effectiveMaxNudges) {
          nudgeCount++;
          updateAgentLog(
            `⚠️ Модель ответила текстом. Требую JSON. Пинок ${nudgeCount}/${effectiveMaxNudges}.`,
          );
          if (isQuestionTask) {
            history.push({
              role: "user",
              content: `🚨 Ты ответил обычным текстом. Верни JSON-объект: {"action":"done","message":"<твой ответ на вопрос>"}`,
            });
          } else {
            history.push({
              role: "user",
              content: `🚨 Ты ответил обычным текстом. Ты ОБЯЗАН вернуть JSON-объект. Начни с вызова: {"action":"list_dir","path":"."}. Твоя задача: "${task}"`,
            });
          }
          if (step > 0) step--;
          continue;
        }

        if (isProvidersDown && stepRetries < MAX_STEP_RETRIES) {
          stepRetries++;
          const wait =
            stepRetries === 1 ? 6000 : stepRetries === 2 ? 12000 : 20000;
          updateAgentLog(`⚠️ Провайдеры заняты. Жду ${wait / 1000}с...`);
          await new Promise((r) => setTimeout(r, wait));
          if (step > 0) step--;
          continue;
        }

        if (writesPerformed > 0) {
          updateAgentLog(
            `✅ Изменения сохранены (${writesPerformed} опер.). Финальный ответ не получен — напишите «продолжи» для завершения.`,
          );
          finished = true;
          break;
        }

        updateAgentLog("Ошибка агента: " + errMsg);
        finished = true;
        break;
      }

      stopProgressTimer();
      stepRetries = 0;

      lastProvider = res.data.provider || "";
      lastProviderName = res.data.providerName || "";
      lastModel = res.data.model || "";

      const toolAction = res.data.action;
      const agentReasoning = res.data.reasoning || "";
      lastToolAction = toolAction;

      if (toolAction.action === "done") {
        const emptyMessage = !String(toolAction.message || "").trim();
        const lowerMsg = String(toolAction.message || "").toLowerCase();

        const isRefusal =
          lowerMsg.includes("не могу") ||
          lowerMsg.includes("пришлите") ||
          lowerMsg.includes("нет доступа") ||
          lowerMsg.includes("разрешите") ||
          lowerMsg.includes("can't") ||
          lowerMsg.includes("cannot") ||
          lowerMsg.includes("не указана задача") ||
          lowerMsg.includes("нет описания") ||
          lowerMsg.includes("уточните") ||
          lowerMsg.includes("не описана") ||
          lowerMsg.includes("не знаю") ||
          lowerMsg.includes("задачи нет") ||
          lowerMsg.includes("предоставьте") ||
          lowerMsg.includes("необходимо уточнить") ||
          lowerMsg.includes("требуется больше") ||
          lowerMsg.includes("не хватает данных") ||
          lowerMsg.includes("я не вижу") ||
          lowerMsg.includes("файлы не прикреплены") ||
          lowerMsg.includes("нет файлов") ||
          lowerMsg.includes("нужен доступ") ||
          lowerMsg.includes("нужно больше информации") ||
          lowerMsg.includes("дополнительную информацию") ||
          lowerMsg.includes("недостаточно данных") ||
          lowerMsg.includes("не имею возможности") ||
          lowerMsg.includes("без доступа");

        // ⚠️ Для question-задач "не могу получить погоду — я AI без
        //     интернета" — это ВАЛИДНЫЙ ответ, а не отказ. Не пинаем.
        if (isRefusal && !isQuestionTask && nudgeCount < effectiveMaxNudges) {
          nudgeCount++;
          updateAgentLog(
            `⚠️ Модель отказалась. Пинок ${nudgeCount}/${effectiveMaxNudges}.`,
          );
          history.push({
            role: "assistant",
            content: JSON.stringify(toolAction),
          });
          history.push({
            role: "user",
            content: `🚨 У тебя ЕСТЬ доступ к файлам и ЕСТЬ задача: "${task}". НЕ ГОВОРИ 'я не могу' / 'задачи нет' / 'уточните' / 'предоставьте'. ВЫЗОВИ ИНСТРУМЕНТ: {"action":"list_dir","path":"."}`,
          });
          continue;
        }

        if (emptyMessage && emptyDoneNudgeCount < MAX_EMPTY_DONE_NUDGES) {
          emptyDoneNudgeCount++;
          updateAgentLog(
            `⚠️ Пустой done. Пинок ${emptyDoneNudgeCount}/${MAX_EMPTY_DONE_NUDGES}.`,
          );
          history.push({
            role: "assistant",
            content: JSON.stringify(toolAction),
          });
          if (isQuestionTask) {
            history.push({
              role: "user",
              content: `🚨 Ты вернул done с пустым message. Дай РАЗВЁРНУТЫЙ ответ на вопрос пользователя: "${task}"`,
            });
          } else {
            history.push({
              role: "user",
              content: `🚨 Ты вернул done с пустым message (попытка ${emptyDoneNudgeCount}). Опиши КОНКРЕТНО: какие файлы изменены, какие проверки выполнены, что осталось. Без этого задача не считается выполненной.`,
            });
          }
          continue;
        }

        if (emptyMessage) {
          stopReason =
            "Агент вернул пустой done после нескольких пинков — задача не подтверждена.";
          break;
        }

        // ✅ FIX: если пользователь отправил дополнительные сообщения
        //    ПОКА агент работал (они в очереди) — НЕ завершаемся.
        //    Показываем done-ответ в чат, добавляем его в history (чтобы
        //    модель видела свой предыдущий ответ), сбрасываем счётчики и
        //    уходим на следующую итерацию — в её начале очередь выльется
        //    в history как user-сообщения, и модель их обработает.
        //
        //    Сценарий: задача «пересылай мне сообщения обратно», агент
        //    ответил «Понял, жду первое», а пользователь уже прислал
        //    «1», «2», ..., «лох» во время ответа. Без этого фикса они
        //    терялись (finally чистил очередь).
        if (
          Array.isArray(window.agentMessageQueue) &&
          window.agentMessageQueue.length > 0
        ) {
          addMessage("assistant", toolAction.message || "Готово.", {
            provider: lastProvider,
            providerName: lastProviderName,
            model: lastModel,
          });
          history.push({
            role: "assistant",
            content: JSON.stringify(toolAction),
          });
          updateAgentLog(
            `✓ Шаг ${step}: Ответ дан. В очереди ${window.agentMessageQueue.length} новых сообщений — продолжаю.`,
          );
          // Сброс счётчиков — новая порция информации = свежий старт.
          idleStreak = 0;
          stepsWithoutWrite = 0;
          totalReads = 0;
          nudgeCount = 0;
          emptyDoneNudgeCount = 0;
          recentKeys.length = 0;
          continue;
        }

        updateAgentLog(`✓ Шаг ${step}: Готово.`);
        addMessage("assistant", toolAction.message || "Готово.", {
          provider: lastProvider,
          providerName: lastProviderName,
          model: lastModel,
        });
        finished = true;
        break;
      }

      updateAgentLog(
        `Шаг ${step}: ${toolAction.action} ${
          toolAction.command
            ? String(toolAction.command).slice(0, 60)
            : toolAction.action === "selftest"
              ? toolAction.only
                ? `[${toolAction.only}]`
                : "[все проверки]"
              : toolAction.path || ""
        }`,
      );
      history.push({ role: "assistant", content: JSON.stringify(toolAction) });

      let readOnlyApproved = false;
      if (isAgentReadOnly() && isMutatingAction(toolAction)) {
        const what =
          toolAction.action === "run_shell"
            ? `выполнить команду:\n\n$ ${String(toolAction.command || "")}`
            : `${toolAction.action === "write_file" ? "записать" : "изменить"} файл:\n\n${toolAction.path || ""}`;
        updateAgentLog(
          "⛔ Требуется разрешение пользователя (режим «Только чтение»)",
        );
        const ok = await showConfirm(
          `Включён режим «Только чтение».\n\n` +
            `Агент хочет ${what}\n\n` +
            `Разрешить эту операцию разово? (Режим «Только чтение» останется включённым.)`,
          { type: "error", title: "Требуется разрешение" },
        );
        if (!ok) {
          updateAgentLog("⛔ Пользователь отклонил операцию");
          history.push({
            role: "user",
            content:
              `Пользователь отклонил действие «${toolAction.action}» ` +
              `${toolAction.path || toolAction.command || ""} ` +
              `(режим «Только чтение»). Не повторяй его. ` +
              `Предложи изменения текстом или предложи включить другой режим доступа.`,
          });
          continue;
        }
        readOnlyApproved = true;
        updateAgentLog("✅ Разрешено пользователем разово");
      }

      if (
        isWriteAction(toolAction) &&
        toolAction.path === getActiveFile() &&
        isDirty()
      ) {
        const needSave = !autoApprove;
        let proceed = true;
        if (needSave) {
          proceed = await showConfirm(
            `В файле ${getActiveFile()} есть несохранённые изменения. Сохранить и продолжить?`,
          );
        }
        if (!proceed) {
          history.push({
            role: "user",
            content: "Пользователь отклонил действие.",
          });
          continue;
        }
        await saveCurrentFile();
        if (isDirty()) {
          history.push({
            role: "user",
            content: "Не удалось сохранить. Отменено.",
          });
          continue;
        }
      }

      if (isCriticalSelfEdit(toolAction)) {
        const canProceed = await showConfirm(
          `⚠️ Агент хочет изменить ${toolAction.path} — часть самого AICH.\n\n` +
            `• После применения потребуется перезапуск (🔄)\n\n` +
            `Режим «⚡ Без подтверждений» НЕ отключает это подтверждение.\n\nПродолжить?`,
          { type: "error", title: "Изменение критичного файла" },
        );
        if (!canProceed) {
          history.push({
            role: "user",
            content: "Пользователь отклонил изменение критичного файла.",
          });
          continue;
        }
      }

      let allowed;
      if (readOnlyApproved) {
        allowed = showActionCardAuto(
          toolAction,
          agentReasoning,
          "✅ Разрешено разово",
        );
      } else if (autoApprove) {
        allowed = showActionCardAuto(toolAction, agentReasoning);
      } else {
        allowed = await showActionCard(toolAction, agentReasoning);
      }
      if (!allowed) {
        history.push({
          role: "user",
          content: "Пользователь отклонил действие.",
        });
        continue;
      }

      startProgressTimer("Выполняю");
      const execRes = await window.ipcCall("agent-execute", {
        root: currentRoot,
        toolAction,
        history: history.map((m) => ({
          role: m.role,
          content:
            typeof m.content === "string" ? m.content.slice(0, 5000) : "",
        })),
        readFragments: Array.from(readFragments),
      });
      stopProgressTimer();

      if (execRes.ok) {
        const execData = execRes.data || {};
        const execText = String(execData.text || "");
        const execMeta = execData.meta || {};
        const resultText =
          "РЕЗУЛЬТАТ " + toolAction.action + ":\n" + execText.slice(0, 20000);

        duplicateReadStreak = 0;

        if (
          toolAction.action === "write_file" &&
          execMeta.oldLength != null &&
          execMeta.newLength === execMeta.oldLength
        ) {
          updateCardStatus(
            toolAction,
            "done",
            "⚠️ Перезаписано теми же данными (" +
              execMeta.newLength +
              " симв.)",
            false,
          );
          history.push({ role: "user", content: resultText });
          if (!sameContentNudgeUsed) {
            sameContentNudgeUsed = true;
            nudgeCount++;
            updateAgentLog("⚠️ Файл перезаписан теми же данными.");
            history.push({
              role: "user",
              content: `🚨 Ты перезаписал файл ТЕМИ ЖЕ ДАННЫМИ (длина не изменилась: ${execMeta.newLength} симв.). Это НЕ считается обновлением. Перепиши файл с РЕАЛЬНЫМИ изменениями.`,
            });
            continue;
          } else {
            stopReason =
              "Агент дважды перезаписал файл без реальных изменений.";
            break;
          }
        }

        updateCardStatus(toolAction, "done", execText.slice(0, 300), true);
        updateAgentLog(`✓ Шаг ${step}: Выполнено (${toolAction.action}).`);

        if (toolAction.action === "read_file" && toolAction.path) {
          const fragKey = `${toolAction.path}:${toolAction.offset || 0}`;
          fileReadCount[fragKey] = (fileReadCount[fragKey] || 0) + 1;
          totalReads++;
          readFragments.add(fragKey);
        }

        if (toolAction.action === "grep") {
          totalReads++;
          stepsWithoutWrite++;
        }

        if (isWriteAction(toolAction)) {
          writesPerformed++;
          totalReads = 0;
          stepsWithoutWrite = 0;
          readFragments.clear();
          fileReadCount = {};
          if (toolAction.path) changedFiles.add(toolAction.path);
        } else if (
          toolAction.action === "run_shell" ||
          toolAction.action === "verify_syntax" ||
          toolAction.action === "selftest"
        ) {
          totalReads = 0;
          stepsWithoutWrite = 0;
        } else if (toolAction.action === "recall_file") {
          // neutral
        }

        if (isCriticalSelfEdit(toolAction)) {
          projectProgressEl.textContent =
            "⚠️ Изменён " + toolAction.path + " — требуется перезапуск (🔄)";
        }
        history.push({ role: "user", content: resultText });
        consecutiveErrors = 0;
        const retryKey = `${toolAction.action}:${toolAction.path || ""}`;
        retryByKey[retryKey] = 0;
      } else {
        const errText = String(execRes.data);
        const retryKey = `${toolAction.action}:${toolAction.path || ""}`;
        retryByKey[retryKey] = (retryByKey[retryKey] || 0) + 1;
        consecutiveErrors++;

        const isDuplicateReadExec = /уже прочитан в этом сеансе/i.test(errText);
        if (isDuplicateReadExec) {
          duplicateReadStreak++;
          if (duplicateReadStreak >= DUPLICATE_READ_PROMPT_AT) {
            const targetPath = toolAction.path || "?";
            updateCardStatus(
              toolAction,
              "done",
              "Ошибка: " + errText.slice(0, 200),
              false,
            );
            updateAgentLog(
              `🔒 Агент ${duplicateReadStreak} раз(а) хочет перечитать «${targetPath}». Спрашиваю разрешение…`,
            );
            const ok = await showConfirm(
              `Агент уже ${duplicateReadStreak} раз(а) подряд пытается прочитать файл «${targetPath}», ` +
                `который ранее был прочитан в этой сессии.\n\n` +
                `По умолчанию повторное чтение заблокировано, чтобы не тратить лимиты. ` +
                `Но, вероятно, файл изменился, и модели нужно свежее содержимое.\n\n` +
                `Разрешить перечитать «${targetPath}» один раз?`,
              { type: "warning", title: "Повторное чтение" },
            );
            if (ok) {
              const prefix = targetPath + ":";
              for (const k of [...readFragments]) {
                if (k.startsWith(prefix)) readFragments.delete(k);
              }
              for (const k of Object.keys(fileReadCount)) {
                if (k.startsWith(prefix)) delete fileReadCount[k];
              }
              duplicateReadStreak = 0;
              consecutiveErrors = Math.max(0, consecutiveErrors - 1);
              retryByKey[retryKey] = Math.max(
                0,
                (retryByKey[retryKey] || 1) - 1,
              );
              history.push({
                role: "user",
                content: `✅ Пользователь разрешил перечитать «${targetPath}». Блокировка снята, выполняй read_file снова.`,
              });
              updateAgentLog(`✅ Пользователь разрешил перечитать.`);
              if (step > 0) step--;
              continue;
            } else {
              stopReason = `Пользователь отклонил перечитывание «${targetPath}».`;
              history.push({
                role: "user",
                content: `ОШИБКА: пользователь отклонил перечитывание «${targetPath}». Прекращаю попытки.`,
              });
              break;
            }
          }
        }

        if (
          toolAction.action === "apply_patch" &&
          toolAction.path &&
          /фрагмент не найден|search слишком короткий|встречается \d+ раз/i.test(
            errText,
          )
        ) {
          const prefix = toolAction.path + ":";
          for (const key of [...readFragments]) {
            if (key.startsWith(prefix)) readFragments.delete(key);
          }
          for (const key of Object.keys(fileReadCount)) {
            if (key.startsWith(prefix)) {
              delete fileReadCount[key];
            }
          }
        }

        updateCardStatus(
          toolAction,
          "done",
          "Ошибка: " + errText.slice(0, 300),
          false,
        );

        if (retryByKey[retryKey] >= MAX_RETRY_PER_ACTION) {
          stopReason = `Не удалось выполнить "${toolAction.action}" для "${toolAction.path || "?"}" за ${retryByKey[retryKey]} попытки.`;
          history.push({
            role: "user",
            content: "ОШИБКА (лимит попыток): " + errText,
          });
          break;
        }

        const attempt = retryByKey[retryKey];
        let strategyHint = "";
        if (attempt === 1) {
          strategyHint = `\n\n⚠️ ПОПЫТКА ${attempt}/${MAX_RETRY_PER_ACTION}. Проанализируй ошибку и попробуй СНОВА.`;
        } else if (attempt === 2) {
          let alternative = "";
          if (toolAction.action === "apply_patch") {
            alternative = `\n\n🔄 СМЕНИ СТРАТЕГИЮ: apply_patch не работает. Используй write_file.`;
          } else if (toolAction.action === "write_file") {
            alternative = `\n\n🔄 СМЕНИ СТРАТЕГИЮ: write_file даёт синтаксическую ошибку. Исправь код и отправь снова.`;
          } else if (toolAction.action === "read_file") {
            alternative = `\n\n🔄 СМЕНИ СТРАТЕГИЮ: read_file не работает. Используй recall_file, list_dir или grep.`;
          }
          strategyHint = `\n\n⚠️ ПОПЫТКА ${attempt}/${MAX_RETRY_PER_ACTION}.${alternative}`;
        } else {
          strategyHint = `\n\n🚨 ПОСЛЕДНЯЯ ПОПЫТКА (${attempt}/${MAX_RETRY_PER_ACTION}). Используй совершенно другой подход.`;
        }

        updateAgentLog(
          `⚠️ Ошибка "${toolAction.action}" (попытка ${attempt}).`,
        );
        history.push({
          role: "user",
          content: `ОШИБКА ${toolAction.action}: ${errText}${strategyHint}`,
        });

        if (toolAction.action === "apply_patch") {
          recentKeys.length = 0;
          if (
            /фрагмент не найден|search слишком короткий|встречается \d+ раз/i.test(
              errText,
            )
          ) {
            history.push({
              role: "user",
              content:
                `🔓 Блокировка чтения для «${toolAction.path}» снята. ` +
                `Сейчас же перечитай файл:\n` +
                `  {"action":"read_file","path":"${toolAction.path}","offset":0}\n` +
                `и запатчь его заново с search, ТОЧНО скопированным из вывода read_file (2-3 строки контекста).`,
            });
          }
        }
        continue;
      }

      if (isWriteAction(toolAction) && toolAction.path) {
        const tabIdx = openTabs.findIndex((t) => t.path === toolAction.path);
        if (tabIdx >= 0) {
          const tab = openTabs[tabIdx];
          const wasActive = tabIdx === activeTabIndex;
          const userHadChanges = tab.isDirty;
          try {
            const readRes = await window.ipcCall("read-file", {
              root: currentRoot,
              path: toolAction.path,
            });
            if (readRes.ok) {
              if (userHadChanges) {
                // Не перезаписываем
              } else {
                tab.content = readRes.data;
                tab.isDirty = false;
                if (wasActive) {
                  setEditorValue(readRes.data, toolAction.path);
                  updateContextUI();
                }
                renderTabBar();
                renderFileList();
              }
            }
          } catch {}
        }
        if (toolAction.action === "write_file") {
          const listRes = await window.ipcCall("list-files", {
            root: currentRoot,
          });
          if (listRes.ok) {
            currentFiles = listRes.data;
            fileCountEl.textContent = `${currentFiles.length} файлов`;
            renderFileList();
          }
        }
      }

      let key = toolAction.action;
      if (
        toolAction.action === "read_file" ||
        toolAction.action === "recall_file"
      ) {
        key += `:${toolAction.path || ""}:${toolAction.offset || 0}`;
      } else if (toolAction.action === "grep") {
        key += `:${toolAction.pattern || ""}:${toolAction.path || ""}:${toolAction.context ?? 1}`;
      } else if (toolAction.action === "apply_patch") {
        key += `:${toolAction.path || ""}:${_hashPatches(toolAction.patches)}`;
      } else if (toolAction.action === "write_file") {
        key += `:${toolAction.path || ""}:${_shortHash(toolAction.content)}`;
      } else if (toolAction.action === "list_dir") {
        key += `:${toolAction.path || ""}`;
      } else if (toolAction.action === "verify_syntax") {
        key += `:${toolAction.path || ""}`;
      } else if (toolAction.action === "run_shell") {
        key += `:${String(toolAction.command || "").slice(0, 120)}`;
      } else if (toolAction.action === "selftest") {
        key += `:${toolAction.only || "all"}`;
      } else {
        key += `:${toolAction.path || ""}`;
      }

      recentKeys.push(key);
      if (recentKeys.length > 10) recentKeys.shift();

      if (isWriteAction(toolAction) && execRes.ok) {
        idleStreak = 0;
      } else if (toolAction.action === "run_shell") {
        idleStreak = 0;
      } else if (
        toolAction.action === "verify_syntax" ||
        toolAction.action === "selftest"
      ) {
        // neutral
      } else if (toolAction.action === "recall_file") {
        // neutral
      } else if (
        toolAction.action === "read_file" ||
        toolAction.action === "list_dir" ||
        toolAction.action === "grep"
      ) {
        idleStreak++;
      } else {
        idleStreak++;
      }
    }

    if (stopReason) {
      updateAgentLog("⏹ " + stopReason);
      const failMsg = addMessage("assistant", "⏹ " + stopReason, {
        isError: true,
      });
      failMsg.agentRunState = {
        task,
        history: trimHistoryForModel(history),
        step,
        writesPerformed,
        changedFiles: [...changedFiles],
        readFragments: [...readFragments],
        fileReadCount: { ...fileReadCount },
        lastAction: lastToolAction,
        status: "in_progress",
        stoppedAt: Date.now(),
        stopReason,
      };
      console.warn("[agent-run] Остановлен:", stopReason);
    }
  } catch (e) {
    updateAgentLog("Критическая ошибка: " + (e.message || e));
    const crashMsg = addMessage(
      "assistant",
      "Критическая ошибка агента: " + (e.message || e),
      { isError: true },
    );
    crashMsg.agentRunState = {
      task,
      history: trimHistoryForModel(history),
      step,
      writesPerformed,
      changedFiles: [...changedFiles],
      readFragments: [...readFragments],
      fileReadCount: { ...fileReadCount },
      lastAction: lastToolAction,
      status: "in_progress",
      stoppedAt: Date.now(),
      stopReason: "crash: " + (e.message || e),
    };
    console.error("runAgent crashed:", e);
  } finally {
    // Снимаем пометку "в очереди" со всех оставшихся сообщений (агент
    // завершился или упал — они уже не будут обработаны в этом запуске).
    if (
      Array.isArray(window.agentMessageQueue) &&
      window.agentMessageQueue.length
    ) {
      for (const q of window.agentMessageQueue) {
        if (q.msgRef) q.msgRef.isQueued = false;
      }
      window.agentMessageQueue.length = 0;
    }

    stopProgressTimer();
    agentRunning = false;
    setBusy(false);
    projectProgressEl.textContent = "";
    chatInputEl.focus();

    try {
      window._agentSessionMemory = {
        sessionId: currentSessionId,
        readFragments: [...readFragments],
        fileReadCount: { ...fileReadCount },
        savedAt: Date.now(),
      };
    } catch {}

    const idx = chatHistory.indexOf(assistantMsg);
    if (idx >= 0) {
      chatHistory.splice(idx, 1);
    }
    renderChat();

    saveState();
    playNotificationSound();

    // Показываем бейдж на рельсе ИИ, если пользователь сейчас не на секции
    // "agent". Индикатор снимается при переходе в секцию (switchSection).
    if (
      typeof currentSection !== "undefined" &&
      currentSection !== "agent" &&
      typeof showAgentRailBadge === "function"
    ) {
      showAgentRailBadge();
    }
  }
}

window.findResumableAgentState = findResumableAgentState;
