// sources/js/agent-run.js
// Оркестратор цикла агента: retry, самокоррекция, обрезка контекста,
// выполнение действий (apply_patch / write_file / run_shell / …).
//
// Режимы (taskKind):
//   • chat  — болтовня, внешние данные, уточнения. Без контекста проекта.
//   • ask   — вопрос о проекте/коде. Чтение разрешено, запись — нет.
//   • plan  — спланируй, не меняй. Чтение разрешено, запись — нет.
//   • agent — задача на изменение кода (modify). Полный контекст.
//
// Вынесено в отдельные файлы:
//   • agent-run-queue.js  — очередь доп. сообщений пользователя
//   • agent-run-guards.js — лимиты, пинки, loop detection, isRefusalMessage
//   • agent-context.js    — buildPriorAgentContext, describeLastAction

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

// Единый savedContext для агентских ответов.
// Используется в 4 местах: done с очередью, обычный done, stopReason, catch.
function _makeAgentSavedContext(task, preferredProvider, taskKind) {
  return {
    mode: "agent",
    prompt: task,
    root: currentRoot,
    preferredProvider,
    thinking: getThinking(),
    taskKind,
  };
}

// ═══════════════════════════════════════════════════════════════════
// Классификатор 4 режимов (Chat / Ask / Plan / Agent).
// ═══════════════════════════════════════════════════════════════════

const _CHAT_PATTERNS =
  /^(привет|здравствуй(те)?|хай|hello|hi\b|как\s+дела|как\s+настроение|как\s+жизнь|кто\s+ты|что\s+ты(\s+такое)?|как\s+тебя\s+зовут|спасибо|пока|до\s+свидания|доброе\s+утро|добрый\s+(день|вечер)|спокойной\s+ночи|погода|weather|сколько\s+времени|который\s+час|анекдот|расскажи\s+(шутку|анекдот)|how\s+are\s+you|who\s+are\s+you|thanks|thank\s+you|bye|goodbye|ты\s+предлагаешь|а\s+я\s+думал|я\s+имел\s+в\s+виду|я\s+хотел\s+сказать|то\s+есть\s+ты|ты\s+хочешь\s+сказать)\b/i;

const _PROJECT_KEYWORDS =
  /(проект|файл|код|функци|класс|модул|архитектур|aich|sendmessage|chat\.js|agent\.js|index\.html|package\.json|npm|git|api|сервер|клиент|backend|frontend|метод|переменн|констант|баг|ошибк|стек|логи|запрос|ответ|посмотри|покажи|найди|объясни|что\s+делает|как\s+работает)/i;

const _MODIFY_RE =
  /(добавь|добавить|измени|изменить|исправь|исправить|удали|удалить|перепиши|переписать|создай|создать|замени|заменить|обнови|обновить|внедри|внедрить|реализуй|реализовать|поправь|почини|рефакторинг|рефакторь|\bfix\b|\badd\b|\bcreate\b|\bmodify\b|\bupdate\b|\bchange\b|\bdelete\b|\bremove\b|\bwrite\b|\bpatch\b|\brefactor\b)/i;

const _PLAN_RE =
  /(предложи|предложить|спланируй|спланировать|как\s+лучше|варианты|спроектируй|прикинь|посоветуй|какой\s+вариант|что\s+лучше|план\s+решения|подход)/i;

const _TASK_KIND_LABELS = {
  chat: "💬 Чат",
  ask: "❓ Вопрос",
  plan: "📋 План",
  agent: "🤖 Агент",
};

function _classifyTaskKind(task) {
  const t = String(task || "").trim();
  if (!t) return "agent";

  if (_MODIFY_RE.test(t)) return "agent";
  if (_PLAN_RE.test(t)) return "plan";
  if (_CHAT_PATTERNS.test(t) && !_PROJECT_KEYWORDS.test(t)) return "chat";
  if (_PROJECT_KEYWORDS.test(t)) return "ask";
  if (t.length <= 40) return "chat";
  return "ask";
}

function _markUserMessageTaskKind(taskKind) {
  for (let i = chatHistory.length - 1; i >= 0; i--) {
    const m = chatHistory[i];
    if (m.role === "user" && !m.isPending && !m.taskKind) {
      m.taskKind = taskKind;
      try {
        if (typeof replaceMessageAt === "function") {
          replaceMessageAt(i, m);
        }
      } catch (e) {
        console.warn("[agent-run] replaceMessageAt failed:", e);
      }
      return;
    }
  }
}

async function runAgent(task, preferredProvider, resumeState = null) {
  const resume =
    resumeState &&
    Array.isArray(resumeState.history) &&
    resumeState.task &&
    resumeState.history.length > 0;

  const taskKind = _classifyTaskKind(task);
  const isChatTask = taskKind === "chat";
  const isPlanTask = taskKind === "plan";
  const isAskTask = taskKind === "ask";
  const isModifyTask = taskKind === "agent";
  const isQuestionTask = !isModifyTask;

  _markUserMessageTaskKind(taskKind);

  if (resume) {
    markAllResumableStatesAs("resumed");
  } else {
    markAllResumableStatesAs("abandoned");
  }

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

    if (typeof updatePendingLog === "function") {
      updatePendingLog(assistantMsg);
    } else {
      const idx = chatHistory.indexOf(assistantMsg);
      if (idx >= 0) replaceMessageAt(idx, assistantMsg);
    }
  };

  // ─── Setup limits & context ───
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

  const effectiveMaxNudges = isChatTask ? 1 : isQuestionTask ? 3 : MAX_NUDGES;
  const effectiveIdleLimit = isChatTask ? 1 : isQuestionTask ? 6 : IDLE_LIMIT;
  const effectiveMaxStepsWithoutWrite = isChatTask
    ? 1000
    : isQuestionTask
      ? 1000
      : MAX_STEPS_WITHOUT_WRITE;
  const effectiveMaxTotalReads = isChatTask
    ? 1000
    : isPlanTask
      ? 15
      : isAskTask
        ? 8
        : MAX_TOTAL_READS;

  const startedAt = Date.now();

  // ─── Контекст по режиму ───
  let fullFileMapBlock = "";
  let smallFileMapBlock = "";
  if (isModifyTask) {
    const fileMap = currentFiles
      .slice(0, 60)
      .map((f) => f.path)
      .join("\n");
    fullFileMapBlock = currentFiles.length
      ? `\n\nФайлы проекта (${currentFiles.length}${currentFiles.length > 60 ? ", первые 60" : ""}):\n${fileMap}`
      : '\n\n(Проект пуст — начни с list_dir("."))';
  } else if (isAskTask || isPlanTask) {
    const fileMap = currentFiles
      .slice(0, 10)
      .map((f) => f.path)
      .join("\n");
    smallFileMapBlock = currentFiles.length
      ? `\n\nФайлы проекта (${currentFiles.length}${currentFiles.length > 10 ? ", первые 10" : ""}):\n${fileMap}`
      : "";
  }

  const priorContext = isModifyTask ? buildPriorAgentContext() : "";

  let projectMetaBlock = "";
  if (isModifyTask) {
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
  }

  const ctx = {
    task,
    taskKind,
    isQuestionTask,
    isChatTask,
    isPlanTask,
    isAskTask,
    isModifyTask,
    history: [],
    step: 0,
    writesPerformed: 0,
    readFragments: new Set(),
    fileReadCount: {},
    changedFiles: new Set(),
    lastToolAction: null,
    stopReason: null,
    lastProvider: "",
    lastProviderName: "",
    lastModel: "",
    nudgeCount: 0,
    emptyDoneNudgeCount: 0,
    idleStreak: 0,
    consecutiveErrors: 0,
    stepRetries: 0,
    sameContentNudgeUsed: false,
    totalReads: 0,
    duplicateReadStreak: 0,
    duplicateReadAutoUnblocks: 0,
    cachedDuplicateReadsTotal: 0,
    stepsWithoutWrite: 0,
    retryByKey: {},
    recentKeys: [],
    autoApprove,
    HARD_LIMIT,
    TIME_BUDGET_MS,
    RECON_STEPS,
    MAX_RETRY_PER_ACTION,
    MAX_CONSECUTIVE_ERRORS,
    MAX_STEP_RETRIES,
    MAX_FRAGMENT_READS,
    MAX_TOTAL_READS,
    IDLE_LIMIT,
    MAX_NUDGES,
    MAX_EMPTY_DONE_NUDGES,
    DUPLICATE_READ_PROMPT_AT,
    MAX_STEPS_WITHOUT_WRITE,
    effectiveMaxNudges,
    effectiveIdleLimit,
    effectiveMaxStepsWithoutWrite,
    effectiveMaxTotalReads,
    startedAt,
    disabledProviders: Utils.getDisabledProvidersArray(),
    providerConfigs: getProviderConfigs(),
    updateLog: updateAgentLog,
  };

  try {
    if (resume) {
      ctx.history = resumeState.history.slice();
      ctx.writesPerformed = Number(resumeState.writesPerformed) || 0;
      ctx.readFragments = new Set(
        Array.isArray(resumeState.readFragments)
          ? resumeState.readFragments
          : [],
      );
      ctx.fileReadCount = { ...(resumeState.fileReadCount || {}) };
      if (Array.isArray(resumeState.changedFiles)) {
        for (const p of resumeState.changedFiles) ctx.changedFiles.add(p);
      }

      const changedList = [...ctx.changedFiles];
      const filesNote = changedList.length
        ? `\nУЖЕ ИЗМЕНЕНЫ ФАЙЛЫ: ${changedList.join(", ")}. Не переделывай их, если не требуется.`
        : "";

      const lastActionDesc = describeLastAction(resumeState.lastAction);
      const stopNote = /Зацикливани/i.test(resumeState.stopReason || "")
        ? `\n⚠️ Прошлый стоп («${resumeState.stopReason}») был ЛОЖНОЙ ТРЕВОГОЙ: ` +
          `это разные вызовы (offset/pattern), не зацикливание. ` +
          `НЕ считай это зацикливанием. Продолжай с того же места.`
        : "";

      ctx.history.push({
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
        ctx.readFragments = new Set(
          Array.isArray(mem.readFragments) ? mem.readFragments : [],
        );
        // fileReadCount НЕ восстанавливаем из памяти: счётчики повторов
        // (для guardRepeatedFragments / guardNoProgress) должны начинаться
        // заново в каждом новом сообщении пользователя. Иначе после
        // одного стопа «прочитан N раз» следующий вопрос пользователя
        // стопорится немедленно, ещё до вызова модели (см. лог: стоп на
        // первом же шаге после «сними ограничения»).
      }

      let initialContent;
      if (isChatTask) {
        initialContent = task;
      } else if (isAskTask || isPlanTask) {
        initialContent =
          "Задача: " +
          task +
          smallFileMapBlock +
          (getActiveFile() ? `\n\nОткрытый файл: ${getActiveFile()}` : "");
      } else {
        initialContent =
          priorContext +
          "Задача: " +
          task +
          fullFileMapBlock +
          projectMetaBlock +
          (getActiveFile() ? `\n\nОткрытый файл: ${getActiveFile()}` : "");
      }
      ctx.history = [{ role: "user", content: initialContent }];
    }

    while (true) {
      drainAgentMessageQueue(ctx);

      if (checkHardLimits(ctx)) break;

      let g;
      g = guardNoProgress(ctx);
      if (g === "stop") break;

      g = guardStepsWithoutWrite(ctx);
      if (g === "continue") continue;
      if (g === "stop") break;

      g = guardTotalReads(ctx);
      if (g === "continue") continue;
      if (g === "stop") break;

      g = guardIdleStreak(ctx);
      if (g === "continue") continue;
      if (g === "stop") break;

      g = guardRepeatedFragments(ctx);
      if (g === "stop") break;

      g = guardLoopDetection(ctx);
      if (g === "continue") continue;
      if (g === "stop") break;

      ctx.step++;
      ctx.stepsWithoutWrite++;

      const _modeLabel = _TASK_KIND_LABELS[taskKind] || "Агент";
      startProgressTimer(`${_modeLabel}: шаг ${ctx.step}/${ctx.HARD_LIMIT}`);
      updateAgentLog(`Шаг ${ctx.step}/${ctx.HARD_LIMIT}: Запрос к модели...`);

      const trimmedHistory = Utils.trimHistory(ctx.history);
      const stepThinking = isChatTask
        ? false
        : ctx.step <= ctx.RECON_STEPS
          ? false
          : getThinking();

      const res = await window.ipcCall(
        "agent-step",
        buildAIPayload({
          preferredProvider,
          thinking: stepThinking,
          disabledProviders: ctx.disabledProviders,
          providerConfigs: ctx.providerConfigs,
          root: currentRoot,
          history: trimmedHistory,
          task,
          taskKind,
        }),
      );

      if (!res.ok || !res.data || !res.data.action) {
        stopProgressTimer();
        const errMsg = String(
          res.ok ? "Некорректный ответ от агента" : res.data,
        );
        const isCancelled = /отменено/i.test(errMsg);
        const isInvalidJson = /Модель вернула текст вместо JSON-действия/.test(
          errMsg,
        );
        const isDuplicateRead =
          /уже (был )?прочитан в этой (сессии|сеансе)/i.test(errMsg);
        const isProvidersDown =
          /Все AI-провайдеры недоступны|таймаут|402|429|413|503|502/i.test(
            errMsg,
          );

        if (isCancelled) {
          updateAgentLog("❌ Остановлено пользователем.");
          break;
        }

        if (isDuplicateRead && ctx.nudgeCount < ctx.effectiveMaxNudges) {
          ctx.nudgeCount++;
          updateAgentLog(
            `⚠️ Повторное чтение заблокировано. Пинок ${ctx.nudgeCount}/${ctx.effectiveMaxNudges}.`,
          );
          ctx.history.push({
            role: "user",
            content: `🚨 Ты пытаешься прочитать фрагмент, который УЖЕ у тебя в контексте. НЕ ПЕРЕЧИТЫВАЙ через read_file — используй recall_file. Сейчас же продолжай задачу: "${task}"`,
          });
          if (ctx.step > 0) ctx.step--;
          continue;
        }

        if (isInvalidJson && ctx.nudgeCount < ctx.effectiveMaxNudges) {
          ctx.nudgeCount++;
          updateAgentLog(
            `⚠️ Модель ответила текстом. Требую JSON. Пинок ${ctx.nudgeCount}/${ctx.effectiveMaxNudges}.`,
          );

          const quotedMatch = errMsg.match(
            /Ответ модели:\s*([\s\S]*?)(?:\n\n|$)/,
          );
          const quoted = quotedMatch ? quotedMatch[1].trim().slice(0, 300) : "";
          const quotedBlock = quoted
            ? `\n\nТы написал (первые 300 символов):\n«${quoted}»\n`
            : "";

          if (isQuestionTask) {
            ctx.history.push({
              role: "user",
              content:
                `🚨 ТЫ ОТВЕТИЛ ТЕКСТОМ, А НЕ JSON.${quotedBlock}\n` +
                `Верни РОВНО один валидный JSON-объект: ` +
                `{"action":"done","message":"<твой ответ на вопрос>"}\n` +
                `Начиная с «{» и заканчивая «}». Без \`\`\`json, без пояснений. ` +
                `Вопрос пользователя: "${task}"`,
            });
          } else {
            ctx.history.push({
              role: "user",
              content:
                `🚨 ТЫ ОТВЕТИЛ ТЕКСТОМ, А НЕ JSON.${quotedBlock}\n` +
                `Верни РОВНО один валидный JSON-объект, начиная с «{» и заканчивая «}». ` +
                `Без \`\`\`json, без пояснений, без текста до/после. ` +
                `Например: {"action":"list_dir","path":"."} или ` +
                `{"action":"apply_patch","path":"...","patches":[{"search":"...","replace":"..."}]}. ` +
                `Твоя задача: "${task}"`,
            });
          }
          if (ctx.step > 0) ctx.step--;
          continue;
        }

        if (isProvidersDown && ctx.stepRetries < ctx.MAX_STEP_RETRIES) {
          ctx.stepRetries++;
          const wait =
            ctx.stepRetries === 1
              ? 6000
              : ctx.stepRetries === 2
                ? 12000
                : 20000;
          updateAgentLog(`⚠️ Провайдеры заняты. Жду ${wait / 1000}с...`);
          await new Promise((r) => setTimeout(r, wait));
          if (ctx.step > 0) ctx.step--;
          continue;
        }

        if (ctx.writesPerformed > 0) {
          updateAgentLog(
            `✅ Изменения сохранены (${ctx.writesPerformed} опер.). Финальный ответ не получен — напишите «продолжи» для завершения.`,
          );
          break;
        }

        updateAgentLog("Ошибка агента: " + errMsg);
        break;
      }

      stopProgressTimer();
      ctx.stepRetries = 0;

      ctx.lastProvider = res.data.provider || "";
      ctx.lastProviderName = res.data.providerName || "";
      ctx.lastModel = res.data.model || "";

      const toolAction = res.data.action;
      const agentReasoning = res.data.reasoning || "";
      ctx.lastToolAction = toolAction;

      if (toolAction.action === "done") {
        const emptyMessage = !String(toolAction.message || "").trim();
        const isRefusal = isRefusalMessage(toolAction.message, ctx);

        if (
          isRefusal &&
          !isChatTask &&
          ctx.nudgeCount < ctx.effectiveMaxNudges
        ) {
          ctx.nudgeCount++;
          const refusalKind = isModifyTask
            ? "отказалась выполнять"
            : "отписалась без ответа";
          updateAgentLog(
            `⚠️ Модель ${refusalKind}. Пинок ${ctx.nudgeCount}/${ctx.effectiveMaxNudges}.`,
          );
          ctx.history.push({
            role: "assistant",
            content: JSON.stringify(toolAction),
          });
          if (isModifyTask) {
            ctx.history.push({
              role: "user",
              content: `🚨 У тебя ЕСТЬ доступ к файлам и ЕСТЬ задача: "${task}". НЕ ГОВОРИ 'я не могу' / 'задачи нет' / 'уточните' / 'предоставьте'. ВЫЗОВИ ИНСТРУМЕНТ: {"action":"list_dir","path":"."}`,
            });
          } else {
            ctx.history.push({
              role: "user",
              content: `🚨 Ты получил вопрос, но НЕ ОТВЕТИЛ по существу. НЕ ГОВОРИ 'уточните' / 'не могу' / 'могу предложить'. ХВАТИТ ЧИТАТЬ ФАЙЛЫ. СЕЙЧАС ЖЕ верни done с готовым ответом на вопрос: "${task}"`,
            });
          }
          continue;
        }

        if (
          emptyMessage &&
          ctx.emptyDoneNudgeCount < ctx.MAX_EMPTY_DONE_NUDGES
        ) {
          ctx.emptyDoneNudgeCount++;
          updateAgentLog(
            `⚠️ Пустой done. Пинок ${ctx.emptyDoneNudgeCount}/${ctx.MAX_EMPTY_DONE_NUDGES}.`,
          );
          ctx.history.push({
            role: "assistant",
            content: JSON.stringify(toolAction),
          });
          if (isQuestionTask) {
            ctx.history.push({
              role: "user",
              content: `🚨 Ты вернул done с пустым message. Дай РАЗВЁРНУТЫЙ ответ на вопрос пользователя: "${task}"`,
            });
          } else {
            ctx.history.push({
              role: "user",
              content: `🚨 Ты вернул done с пустым message (попытка ${ctx.emptyDoneNudgeCount}). Опиши КОНКРЕТНО: какие файлы изменены, какие проверки выполнены, что осталось. Без этого задача не считается выполненной.`,
            });
          }
          continue;
        }

        if (emptyMessage) {
          ctx.stopReason =
            "Агент вернул пустой done после нескольких пинков — задача не подтверждена.";
          break;
        }

        if (hasPendingQueuedMessages()) {
          addMessage("assistant", toolAction.message || "Готово.", {
            provider: ctx.lastProvider,
            providerName: ctx.lastProviderName,
            model: ctx.lastModel,
            savedContext: _makeAgentSavedContext(
              task,
              preferredProvider,
              taskKind,
            ),
          });
          ctx.history.push({
            role: "assistant",
            content: JSON.stringify(toolAction),
          });
          updateAgentLog(
            `✓ Шаг ${ctx.step}: Ответ дан. В очереди ${window.agentMessageQueue.length} новых сообщений — продолжаю.`,
          );
          ctx.idleStreak = 0;
          ctx.stepsWithoutWrite = 0;
          ctx.totalReads = 0;
          ctx.nudgeCount = 0;
          ctx.emptyDoneNudgeCount = 0;
          ctx.recentKeys.length = 0;
          continue;
        }

        updateAgentLog(`✓ Шаг ${ctx.step}: Готово.`);
        addMessage("assistant", toolAction.message || "Готово.", {
          provider: ctx.lastProvider,
          providerName: ctx.lastProviderName,
          model: ctx.lastModel,
          savedContext: _makeAgentSavedContext(
            task,
            preferredProvider,
            taskKind,
          ),
        });
        break;
      }

      updateAgentLog(
        `Шаг ${ctx.step}: ${toolAction.action} ${
          toolAction.command
            ? String(toolAction.command).slice(0, 60)
            : toolAction.action === "selftest"
              ? toolAction.only
                ? `[${toolAction.only}]`
                : "[все проверки]"
              : toolAction.path || ""
        }`,
      );
      ctx.history.push({
        role: "assistant",
        content: JSON.stringify(toolAction),
      });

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
          ctx.history.push({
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
        const needSave = !ctx.autoApprove;
        let proceed = true;
        if (needSave) {
          proceed = await showConfirm(
            `В файле ${getActiveFile()} есть несохранённые изменения. Сохранить и продолжить?`,
          );
        }
        if (!proceed) {
          ctx.history.push({
            role: "user",
            content: "Пользователь отклонил действие.",
          });
          continue;
        }
        await saveCurrentFile();
        if (isDirty()) {
          ctx.history.push({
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
          ctx.history.push({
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
      } else if (ctx.autoApprove) {
        allowed = showActionCardAuto(toolAction, agentReasoning);
      } else {
        allowed = await showActionCard(toolAction, agentReasoning);
      }
      if (!allowed) {
        ctx.history.push({
          role: "user",
          content: "Пользователь отклонил действие.",
        });
        continue;
      }

      startProgressTimer("Выполняю");
      const execRes = await window.ipcCall("agent-execute", {
        root: currentRoot,
        toolAction,
        history: ctx.history.map((m) => ({
          role: m.role,
          content:
            typeof m.content === "string" ? m.content.slice(0, 5000) : "",
        })),
        readFragments: Array.from(ctx.readFragments),
      });
      stopProgressTimer();

      if (execRes.ok) {
        const execData = execRes.data || {};
        const execText = String(execData.text || "");
        const execMeta = execData.meta || {};
        const resultText =
          "РЕЗУЛЬТАТ " + toolAction.action + ":\n" + execText.slice(0, 20000);

        let dupNudge = null;

        ctx.duplicateReadStreak = 0;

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
            execMeta,
            execText,
          );
          ctx.history.push({ role: "user", content: resultText });
          if (!ctx.sameContentNudgeUsed) {
            ctx.sameContentNudgeUsed = true;
            ctx.nudgeCount++;
            updateAgentLog("⚠️ Файл перезаписан теми же данными.");
            ctx.history.push({
              role: "user",
              content: `🚨 Ты перезаписал файл ТЕМИ ЖЕ ДАННЫМИ (длина не изменилась: ${execMeta.newLength} симв.). Это НЕ считается обновлением. Перепиши файл с РЕАЛЬНЫМИ изменениями.`,
            });
            continue;
          } else {
            ctx.stopReason =
              "Агент дважды перезаписал файл без реальных изменений.";
            break;
          }
        }

        updateCardStatus(
          toolAction,
          "done",
          execText.slice(0, 300),
          true,
          execMeta,
          execText,
        );
        updateAgentLog(`✓ Шаг ${ctx.step}: Выполнено (${toolAction.action}).`);

        if (toolAction.action === "read_file" && toolAction.path) {
          const fragKey = `${toolAction.path}:${toolAction.offset || 0}`;
          const wasAlreadyRead = (ctx.fileReadCount[fragKey] || 0) >= 1;
          ctx.fileReadCount[fragKey] = (ctx.fileReadCount[fragKey] || 0) + 1;
          ctx.totalReads++;
          ctx.readFragments.add(fragKey);

          // Детектор зацикливания на повторных чтениях (для question-задач).
          // Повторным считаем только реальный дубль того же фрагмента
          // (path:offset уже читался в этой сессии). execMeta.fromCache —
          // это про серверный файловый кэш (I/O), а не про дубль в контексте:
          // прогрессивное чтение файла по фрагментам (offset 0 → 12000 → 24000)
          // возвращает fromCache=true для свежих фрагментов, и раньше это
          // ложно считалось зацикливанием.
          if (wasAlreadyRead) {
            ctx.cachedDuplicateReadsTotal =
              (ctx.cachedDuplicateReadsTotal || 0) + 1;
            // Перед стопом (порог guardNoProgress = 6) даём модели шанс
            // одуматься: пока cachedDuplicateReadsTotal < 6 — пинок
            // «ХВАТИТ ЧИТАТЬ, верни done». Если проигнорирует —
            // guardNoProgress остановит на 6-м.
            if (
              ctx.cachedDuplicateReadsTotal < 6 &&
              ctx.nudgeCount < ctx.effectiveMaxNudges
            ) {
              ctx.nudgeCount++;
              ctx.updateLog(
                `⚠️ Попытка перечитать уже прочитанное (${ctx.cachedDuplicateReadsTotal}/6). Пинок ${ctx.nudgeCount}/${ctx.effectiveMaxNudges}.`,
              );
              dupNudge =
                `🚨 Ты пытаешься ПЕРЕЧИТАТЬ уже прочитанный фрагмент ` +
                `«${toolAction.path}:${toolAction.offset || 0}». ` +
                `У тебя уже ${ctx.readFragments.size} фрагментов в контексте. ` +
                `ХВАТИТ ЧИТАТЬ. СЕЙЧАС ЖЕ верни done с ` +
                `${ctx.isPlanTask ? "планом" : "ответом"} на вопрос: "${ctx.task}"`;
            }
          }
        }

        if (toolAction.action === "grep") {
          ctx.totalReads++;
          ctx.stepsWithoutWrite++;
        }

        if (isWriteAction(toolAction)) {
          ctx.writesPerformed++;
          ctx.totalReads = 0;
          ctx.stepsWithoutWrite = 0;
          ctx.readFragments.clear();
          ctx.fileReadCount = {};
          ctx.cachedDuplicateReadsTotal = 0;
          if (toolAction.path) ctx.changedFiles.add(toolAction.path);
        } else if (
          toolAction.action === "run_shell" ||
          toolAction.action === "verify_syntax" ||
          toolAction.action === "selftest"
        ) {
          ctx.totalReads = 0;
          ctx.stepsWithoutWrite = 0;
        } else if (toolAction.action === "recall_file") {
          // neutral
        }

        if (isCriticalSelfEdit(toolAction)) {
          projectProgressEl.textContent =
            "⚠️ Изменён " + toolAction.path + " — требуется перезапуск (🔄)";
        }
        ctx.history.push({ role: "user", content: resultText });
        if (dupNudge) ctx.history.push({ role: "user", content: dupNudge });
        ctx.consecutiveErrors = 0;
        const retryKey = `${toolAction.action}:${toolAction.path || ""}`;
        ctx.retryByKey[retryKey] = 0;
      } else {
        const errText = String(execRes.data);
        const retryKey = `${toolAction.action}:${toolAction.path || ""}`;
        ctx.retryByKey[retryKey] = (ctx.retryByKey[retryKey] || 0) + 1;
        ctx.consecutiveErrors++;

        const isDuplicateReadExec =
          /уже (был )?прочитан в этой (сессии|сеансе)/i.test(errText);
        if (isDuplicateReadExec) {
          ctx.duplicateReadStreak++;
          if (ctx.duplicateReadStreak >= ctx.DUPLICATE_READ_PROMPT_AT) {
            const targetPath = toolAction.path || "?";
            updateCardStatus(
              toolAction,
              "done",
              "Ошибка: " + errText.slice(0, 200),
              false,
              null,
              errText,
            );

            const autoUnblockLimit = 3;
            const canAutoUnblock =
              ctx.autoApprove &&
              (ctx.duplicateReadAutoUnblocks || 0) < autoUnblockLimit;

            let ok;
            if (canAutoUnblock) {
              ctx.duplicateReadAutoUnblocks =
                (ctx.duplicateReadAutoUnblocks || 0) + 1;
              ok = true;
              updateAgentLog(
                `🔓 Auto-режим: автоснятие блокировки перечитывания «${targetPath}» (${ctx.duplicateReadAutoUnblocks}/${autoUnblockLimit}).`,
              );
            } else {
              updateAgentLog(
                `🔒 Агент ${ctx.duplicateReadStreak} раз(а) хочет перечитать «${targetPath}». Спрашиваю разрешение…`,
              );
              ok = await showConfirm(
                `Агент уже ${ctx.duplicateReadStreak} раз(а) подряд пытается прочитать файл «${targetPath}», ` +
                  `который ранее был прочитан в этой сессии.\n\n` +
                  `По умолчанию повторное чтение заблокировано, чтобы не тратить лимиты. ` +
                  `Но, вероятно, файл изменился, и модели нужно свежее содержимое.\n\n` +
                  `Разрешить перечитать «${targetPath}» один раз?`,
                { type: "warning", title: "Повторное чтение" },
              );
            }

            if (ok) {
              const prefix = targetPath + ":";
              for (const k of [...ctx.readFragments]) {
                if (k.startsWith(prefix)) ctx.readFragments.delete(k);
              }
              for (const k of Object.keys(ctx.fileReadCount)) {
                if (k.startsWith(prefix)) delete ctx.fileReadCount[k];
              }
              ctx.duplicateReadStreak = 0;
              ctx.consecutiveErrors = Math.max(0, ctx.consecutiveErrors - 1);
              ctx.retryByKey[retryKey] = Math.max(
                0,
                (ctx.retryByKey[retryKey] || 1) - 1,
              );
              ctx.history.push({
                role: "user",
                content: canAutoUnblock
                  ? `✅ Auto-режим: блокировка перечитывания «${targetPath}» снята автоматически. Выполняй read_file снова.`
                  : `✅ Пользователь разрешил перечитать «${targetPath}». Блокировка снята, выполняй read_file снова.`,
              });
              if (!canAutoUnblock)
                updateAgentLog(`✅ Пользователь разрешил перечитать.`);
              if (ctx.step > 0) ctx.step--;
              continue;
            } else {
              ctx.stopReason = `Пользователь отклонил перечитывание «${targetPath}».`;
              ctx.history.push({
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
          for (const key of [...ctx.readFragments]) {
            if (key.startsWith(prefix)) ctx.readFragments.delete(key);
          }
          for (const key of Object.keys(ctx.fileReadCount)) {
            if (key.startsWith(prefix)) {
              delete ctx.fileReadCount[key];
            }
          }
        }

        updateCardStatus(
          toolAction,
          "done",
          "Ошибка: " + errText.slice(0, 300),
          false,
          null,
          errText,
        );

        if (ctx.retryByKey[retryKey] >= ctx.MAX_RETRY_PER_ACTION) {
          ctx.stopReason = `Не удалось выполнить "${toolAction.action}" для "${toolAction.path || "?"}" за ${ctx.retryByKey[retryKey]} попытки.`;
          ctx.history.push({
            role: "user",
            content: "ОШИБКА (лимит попыток): " + errText,
          });
          break;
        }

        const attempt = ctx.retryByKey[retryKey];
        let strategyHint = "";
        if (attempt === 1) {
          strategyHint = `\n\n⚠️ ПОПЫТКА ${attempt}/${ctx.MAX_RETRY_PER_ACTION}. Проанализируй ошибку и попробуй СНОВА.`;
        } else if (attempt === 2) {
          let alternative = "";
          if (toolAction.action === "apply_patch") {
            alternative = `\n\n🔄 СМЕНИ СТРАТЕГИЮ: apply_patch не работает. Используй write_file.`;
          } else if (toolAction.action === "write_file") {
            alternative = `\n\n🔄 СМЕНИ СТРАТЕГИЮ: write_file даёт синтаксическую ошибку. Исправь код и отправь снова.`;
          } else if (toolAction.action === "read_file") {
            alternative = `\n\n🔄 СМЕНИ СТРАТЕГИЮ: read_file не работает. Используй recall_file, list_dir или grep.`;
          }
          strategyHint = `\n\n⚠️ ПОПЫТКА ${attempt}/${ctx.MAX_RETRY_PER_ACTION}.${alternative}`;
        } else {
          strategyHint = `\n\n🚨 ПОСЛЕДНЯЯ ПОПЫТКА (${attempt}/${ctx.MAX_RETRY_PER_ACTION}). Используй совершенно другой подход.`;
        }

        updateAgentLog(
          `⚠️ Ошибка "${toolAction.action}" (попытка ${attempt}).`,
        );
        ctx.history.push({
          role: "user",
          content: `ОШИБКА ${toolAction.action}: ${errText}${strategyHint}`,
        });

        if (toolAction.action === "apply_patch") {
          ctx.recentKeys.length = 0;
          if (
            /фрагмент не найден|search слишком короткий|встречается \d+ раз/i.test(
              errText,
            )
          ) {
            ctx.history.push({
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
        // Учитываем root, чтобы не обновить чужую вкладку с тем же именем.
        const tabIdx = openTabs.findIndex(
          (t) => t.root === currentRoot && t.path === toolAction.path,
        );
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
        key += `:${toolAction.path || ""}:${Utils.hashPatches(toolAction.patches)}`;
      } else if (toolAction.action === "write_file") {
        key += `:${toolAction.path || ""}:${Utils.shortHash(toolAction.content)}`;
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
      ctx.recentKeys.push(key);
      if (ctx.recentKeys.length > 10) ctx.recentKeys.shift();

      if (isWriteAction(toolAction) && execRes.ok) {
        ctx.idleStreak = 0;
      } else if (toolAction.action === "run_shell") {
        ctx.idleStreak = 0;
      } else if (
        toolAction.action === "verify_syntax" ||
        toolAction.action === "selftest" ||
        toolAction.action === "recall_file"
      ) {
        // neutral
      } else if (
        toolAction.action === "read_file" ||
        toolAction.action === "list_dir" ||
        toolAction.action === "grep"
      ) {
        if (!ctx.isQuestionTask) ctx.idleStreak++;
      } else {
        ctx.idleStreak++;
      }
    }

    if (ctx.stopReason) {
      updateAgentLog("⏹ " + ctx.stopReason);
      const failMsg = addMessage("assistant", "⏹ " + ctx.stopReason, {
        isError: true,
        savedContext: _makeAgentSavedContext(task, preferredProvider, taskKind),
      });
      failMsg.agentRunState = {
        task,
        history: Utils.trimHistory(ctx.history),
        step: ctx.step,
        writesPerformed: ctx.writesPerformed,
        changedFiles: [...ctx.changedFiles],
        readFragments: [...ctx.readFragments],
        fileReadCount: { ...ctx.fileReadCount },
        lastAction: ctx.lastToolAction,
        status: "in_progress",
        stoppedAt: Date.now(),
        stopReason: ctx.stopReason,
      };
      console.warn("[agent-run] Остановлен:", ctx.stopReason);
    }
  } catch (e) {
    updateAgentLog("Критическая ошибка: " + (e.message || e));
    const crashMsg = addMessage(
      "assistant",
      "Критическая ошибка агента: " + (e.message || e),
      {
        isError: true,
        savedContext: _makeAgentSavedContext(task, preferredProvider, taskKind),
      },
    );
    crashMsg.agentRunState = {
      task,
      history: Utils.trimHistory(ctx.history),
      step: ctx.step,
      writesPerformed: ctx.writesPerformed,
      changedFiles: [...ctx.changedFiles],
      readFragments: [...ctx.readFragments],
      fileReadCount: { ...ctx.fileReadCount },
      lastAction: ctx.lastToolAction,
      status: "in_progress",
      stoppedAt: Date.now(),
      stopReason: "crash: " + (e.message || e),
    };
    console.error("runAgent crashed:", e);
  } finally {
    clearAgentMessageQueue();

    stopProgressTimer();
    agentRunning = false;
    setBusy(false);
    projectProgressEl.textContent = "";
    chatInputEl.focus();

    try {
      window._agentSessionMemory = {
        sessionId: currentSessionId,
        readFragments: [...ctx.readFragments],
        fileReadCount: { ...ctx.fileReadCount },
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
