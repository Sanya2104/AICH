// sources/js/agent-run.js
// Оркестратор цикла агента v2 — «как часы».
//
// Архитектура (образец Claude Code / Cursor):
//   • Чистый resilient-цикл: агент работает, пока не вернёт done или
//     не исчерпает мягкий лимит шагов/таймаут. НИКАКИХ guard-стопов
//     (нет guardNoProgress / guardTotalReads / guardIdleStreak /
//     guardRepeatedFragments / guardLoopDetection / пинков).
//   • События через onEvent (opts.onEvent) — UI рисует прогресс/план/
//     кнопки подтверждения плана и стопа.
//   • План задачи (опц.): opts.planMode → агент сначала строит план,
//     ждёт подтверждения, потом выполняет.
//   • Чекпоинты: состояние сохраняется в msg.agentRunState после
//     каждого шага → резюме/продолжение после сбоя.
//   • Стоп: stopAgent() (пауза — внутреннее состояние _agentControl.paused,
//     ставится режимом плана и снимается approveAgentPlan()).
//   • Очередь доп. сообщений: window.agentMessageQueue вливается
//     в историю на каждом шаге (agent-run-queue.js).
//
// Режимы (taskKind): chat / ask / plan / agent — классификатор
// _classifyTaskKind оставлен (определяет контекст и промпт), но НЕ
// ограничивает цикл guard-ами.
//
// Вынесено в отдельные файлы:
//   • agent-run-queue.js  — очередь доп. сообщений пользователя
//   • agent-run-guards.js — checkHardLimits (единственная оставшаяся
//     защита: мягкий лимит шагов + таймаут + подряд ошибок)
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
// Определяет контекст/промпт, но НЕ режет цикл guard-ами.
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
  chat: "Чат",
  ask: "Вопрос",
  plan: "План",
  agent: "Агент",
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

// ═══════════════════════════════════════════════════════════════════
// Управление запуском: стоп / продолжение.
// ═══════════════════════════════════════════════════════════════════
const _agentControl = {
  paused: false,
  stopRequested: false,
  abortController: null,
  planApproveCallback: null,
};

// Пауза между шагами: цикл ждёт стопа (stopAgent()) или снятия паузы
// (approveAgentPlan() / таймаут ожидания плана).
function _waitIfPaused(ctx) {
  return new Promise((resolve) => {
    const check = () => {
      if (_agentControl.stopRequested) {
        resolve("stop");
        return;
      }
      if (!_agentControl.paused) {
        resolve("ok");
        return;
      }
      setTimeout(check, 150);
    };
    check();
  });
}

function stopAgent() {
  _agentControl.stopRequested = true;
  _agentControl.paused = false;
  try {
    if (_agentControl.abortController) {
      _agentControl.abortController.abort();
    }
  } catch {}
  // Разблокируем карточки подтверждения: их Promise резолвится только
  // кнопками «Разрешить/Отклонить» — без этого цикл агента вечно висел
  // на await showActionCard(...) после стопа.
  try {
    for (const m of chatHistory) {
      if (
        m &&
        m.kind === "agent-action" &&
        m.status === "pending" &&
        typeof m.resolve === "function"
      ) {
        const r = m.resolve;
        m.resolve = null;
        try {
          r(false);
        } catch {}
      }
    }
  } catch {}
  // Обрываем in-flight агентский шаг на сервере: abortController здесь
  // к ipcCall не подключён, без cancel-job стоп ждал бы окончания
  // запроса к провайдеру (до таймаута шага).
  try {
    if (typeof window.ipcCall === "function") {
      window.ipcCall("cancel-job", { kinds: ["agent"] }).catch(() => {});
    }
  } catch {}
}

// Подтверждение плана (кнопка «✅ Принять план» в UI).
// Снимает паузу, чтобы _waitIfPaused вернулся в цикл.
function approveAgentPlan() {
  _agentControl.paused = false;
  // Снимаем paused-состояние панели агента.
  try {
    if (typeof AGENT_PANEL_STATE === "object" && AGENT_PANEL_STATE) {
      AGENT_PANEL_STATE.paused = false;
    }
    if (typeof _renderAgentStatusBar === "function") _renderAgentStatusBar();
  } catch {}
  if (typeof _agentControl.planApproveCallback === "function") {
    _agentControl.planApproveCallback();
  }
}

// Событие → UI. onEvent из opts или глобальный обработчик окна.
function _emit(event, onEvent) {
  try {
    if (typeof onEvent === "function") onEvent(event);
  } catch (e) {
    console.warn("[agent-run] onEvent:", e);
  }
  try {
    const w = window;
    // Глобальный обработчик UI (agent-ui.js) — панель прогресса/плана.
    if (typeof w.handleAgentEvent === "function") {
      w.handleAgentEvent(event);
    }
    // Альтернативный канал событий (если используется).
    if (w && w.AICH && w.AICH.agentEvents && typeof w.AICH.agentEvents.emit === "function") {
      w.AICH.agentEvents.emit(event);
    }
  } catch {}
}

// ═══════════════════════════════════════════════════════════════════
// runAgent — главный цикл.
// Сигнатура обратно совместима: (task, preferredProvider, resumeState).
// 4-й аргумент opts (опц.): { onEvent, planMode, maxSteps, timeBudgetMs, files }.
// files — список прикреплённых из чата путей (передаётся модели как контекст).
// ═══════════════════════════════════════════════════════════════════

async function runAgent(task, preferredProvider, resumeState = null, opts = {}) {
  const onEvent = opts.onEvent || null;
  // Режим плана: из opts ИЛИ из глобального переключателя UI
  // (window.agentPlanModeEnabled — чекбокс «📋 Режим плана» в панели).
  // ВАЖНО: план-режим применяется ТОЛЬКО к задачам на изменение кода
  // (modify). Для вопросов/болтовни/план-запросов план не нужен — иначе
  // модель на запросе «привет» могла бы строить план вместо ответа.
  const planModeRequested = !!opts.planMode || !!window.agentPlanModeEnabled;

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

  // План-режим активен только для modify-задач (изменение кода).
  // Для chat/ask/plan-задач план не подмешивается — модель отвечает
  // напрямую, не строится plan-цикл.
  const planMode = planModeRequested && isModifyTask;

  _markUserMessageTaskKind(taskKind);

  if (resume) {
    markAllResumableStatesAs("resumed");
  } else {
    markAllResumableStatesAs("abandoned");
  }

  // Сброс управления запуска.
  _agentControl.paused = false;
  _agentControl.stopRequested = false;
  _agentControl.abortController = new AbortController();

  agentRunning = true;
  setBusy(true);
  // Статус-бар: режим агента.
  if (typeof setStatusBarRequest === "function") setStatusBarRequest("agent");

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
  const HARD_LIMIT = Number(opts.maxSteps) > 0
    ? Number(opts.maxSteps)
    : getAgentHardLimit();
  const TIME_BUDGET_MS = Number(opts.timeBudgetMs) > 0
    ? Number(opts.timeBudgetMs)
    : Math.max(1_800_000, Math.min(5_400_000, HARD_LIMIT * 60_000));
  const MAX_RETRY_PER_ACTION = 3;
  const MAX_CONSECUTIVE_ERRORS = 20;
  const RECON_STEPS = 5;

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
    isChatTask,
    isPlanTask,
    isAskTask,
    isModifyTask,
    history: [],
    step: 0,
    readsPerformed: 0,
    writesPerformed: 0,
    readFragments: new Set(),
    fileReadCount: {},
    changedFiles: new Set(),
    lastToolAction: null,
    stopReason: null,
    lastProvider: "",
    lastProviderName: "",
    lastModel: "",
    consecutiveErrors: 0,
    startedAt,
    HARD_LIMIT,
    TIME_BUDGET_MS,
    MAX_RETRY_PER_ACTION,
    MAX_CONSECUTIVE_ERRORS,
    RECON_STEPS,
    disabledProviders: Utils.getDisabledProvidersArray(),
    providerConfigs: getProviderConfigs(),
    nativeTools: false,
    updateLog: updateAgentLog,
    plan: null,
    planMode,
    planApproved: !planMode,
  };

  try {
    if (resume) {
      ctx.history = resumeState.history.slice();
      ctx.writesPerformed = Number(resumeState.writesPerformed) || 0;
      ctx.readsPerformed = Number(resumeState.readsPerformed) || 0;
      ctx.readFragments = new Set(
        Array.isArray(resumeState.readFragments)
          ? resumeState.readFragments
          : [],
      );
      ctx.fileReadCount = { ...(resumeState.fileReadCount || {}) };
      if (Array.isArray(resumeState.changedFiles)) {
        for (const p of resumeState.changedFiles) ctx.changedFiles.add(p);
      }
      if (Array.isArray(resumeState.plan)) {
        ctx.plan = resumeState.plan;
        // Панель плана: показываем восстановленный план как индикатор
        // прогресса (ход уже подтверждён — без кнопок «Принять»).
        _emit({ type: "plan_restored", steps: ctx.plan }, onEvent);
      }

      const changedList = [...ctx.changedFiles];
      const filesNote = changedList.length
        ? `\nУЖЕ ИЗМЕНЕНЫ ФАЙЛЫ: ${changedList.join(", ")}. Не переделывай их, если не требуется.`
        : "";

      const lastActionDesc = describeLastAction(resumeState.lastAction);

      ctx.history.push({
        role: "user",
        content:
          `▶️ ПРОДОЛЖЕНИЕ ПОСЛЕ СБОЯ («${resumeState.stopReason || "?"}»).\n` +
          `ТВОЯ ЗАДАЧА ОСТАЁТСЯ ПРЕЖНЕЙ: "${task}".\n` +
          `В прошлой сессии ты сделал ${resumeState.step || 0} шагов и ${resumeState.writesPerformed || 0} изменений файлов.${filesNote}\n` +
          `ПОСЛЕДНЕЕ ДЕЙСТВИЕ: ${lastActionDesc}.\n` +
          `Продолжай С ТОГО ЖЕ МЕСТА — НЕ начинай с нуля, не задавай вопросы, не говори «задачи нет».` +
          `\nУже прочитанные файлы (${Array.isArray(resumeState.readFragments) ? resumeState.readFragments.length : 0} фрагментов) НЕ ПЕРЕЧИТЫВАЙ — используй recall_file.` +
          `\nЕсли нечего продолжать — верни done с кратким отчётом, что уже сделано.`,
      });
    } else {
      const mem = window._agentSessionMemory;
      if (mem && mem.sessionId === currentSessionId) {
        ctx.readFragments = new Set(
          Array.isArray(mem.readFragments) ? mem.readFragments : [],
        );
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

      // Файлы, прикреплённые из поля ввода чата (📎): передаём список —
      // агент может прочитать их через read_file.
      const attachedFiles = Array.isArray(opts.files)
        ? opts.files
            .map((f) => (typeof f === "string" ? f : f && f.path))
            .filter(Boolean)
        : [];
      if (attachedFiles.length) {
        initialContent +=
          "\n\nПрикреплённые файлы (прочитай их через read_file, если нужны для задачи):\n" +
          attachedFiles.join("\n");
      }

      // Режим плана: просим сначала план, без действий.
      if (planMode) {
        initialContent +=
          "\n\n═══ РЕЖИМ ПЛАНА ═══\n" +
          "Сначала построй КРАТКИЙ ПЛАН решения задачи (список шагов: какие файлы читать/менять, что именно). " +
          "Верни его как {\"action\":\"plan\",\"steps\":[\"шаг 1\",\"шаг 2\",…]}. НЕ выполняй действия — дождись подтверждения пользователя.";
      }

      ctx.history = [{ role: "user", content: initialContent }];
    }

    // Метка начала хода: сервер фиксирует границы снапшотов файлов,
    // чтобы кнопка «Откатить ход» могла вернуть файлы к состоянию до хода.
    let turnMarkId = null;
    try {
      const markRes = await window.ipcCall("agent-mark-turn", {
        root: currentRoot,
      });
      if (markRes && markRes.ok && markRes.data && markRes.data.meta) {
        turnMarkId = markRes.data.meta.markId || null;
      }
    } catch {}

    // ─── Главный resilient-цикл ───
    while (true) {
      drainAgentMessageQueue(ctx);

      // Пауза / стоп между шагами.
      const pauseResult = await _waitIfPaused(ctx);
      if (pauseResult === "stop") {
        ctx.stopReason = "Остановлено пользователем.";
        break;
      }

      // Мягкие лимиты (единственные защиты).
      if (checkHardLimits(ctx)) break;

      ctx.step++;

      const _modeLabel = _TASK_KIND_LABELS[taskKind] || "Агент";
      startProgressTimer(`${_modeLabel}: шаг ${ctx.step}/${ctx.HARD_LIMIT}`);
      updateAgentLog(`Шаг ${ctx.step}/${ctx.HARD_LIMIT}: Запрос к модели...`);
      _emit(
        { type: "step", step: ctx.step, total: ctx.HARD_LIMIT },
        onEvent,
      );
      _emit(
        {
          type: "progress",
          read: ctx.readsPerformed,
          written: ctx.writesPerformed,
          elapsedMs: Date.now() - startedAt,
        },
        onEvent,
      );

      const trimmedHistory = Utils.trimHistory(ctx.history);
      // Умеренный reasoning: полный thinking в агент-цикле даёт 60-сек
      // ответы модели → цепочка обрывов «Модель вернула текст вместо
      // JSON» и срабатывание MAX_CONSECUTIVE_ERRORS. Thinking включается
      // только на поздних шагах (после RECON_STEPS) и только если
      // пользователь включил размышление.
      const stepThinking = isChatTask
        ? false
        : ctx.step <= ctx.RECON_STEPS
          ? false
          : getThinking();

      // Прямые IPC-вызовы без Promise.race-таймеров: agent-step имеет
      // встроенный idle-таймер провайдера; внешний жёсткий таймер только
      // резал долгие размышления. Если IPC-слой сам отвалится — поймает
      // catch ниже и превратит в мягкую ошибку (без стопа).
      let res;
      try {
        res = await window.ipcCall(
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
          { timeout: 300_000 },
        );
      } catch (ipcErr) {
        res = { ok: false, data: ipcErr?.message || String(ipcErr) };
      }

      if (!res.ok || !res.data || !res.data.action) {
        stopProgressTimer();
        const errMsg = String(
          res.ok ? "Некорректный ответ от агента" : res.data,
        );
        const isCancelled = /отменено/i.test(errMsg);

        if (isCancelled) {
          updateAgentLog("❌ Остановлено пользователем.");
          ctx.stopReason = "Остановлено пользователем.";
          break;
        }

        // Мягкая коррекция: модель ответила текстом / не JSON — один
        // напоминательный push в историю, БЕЗ счётчиков пинков и стопов.
        ctx.consecutiveErrors++;
        if (ctx.consecutiveErrors >= ctx.MAX_CONSECUTIVE_ERRORS) {
          ctx.stopReason = `Агент получил ${ctx.consecutiveErrors} ошибок подряд.`;
          break;
        }
        updateAgentLog(`⚠️ Некорректный ответ (${ctx.consecutiveErrors}/${ctx.MAX_CONSECUTIVE_ERRORS}).`);
        const quotedMatch = errMsg.match(/Ответ модели:\s*([\s\S]*?)(?:\n\n|$)/);
        const quoted = quotedMatch ? quotedMatch[1].trim().slice(0, 300) : "";
        const quotedBlock = quoted
          ? `\n\nТы написал (первые 300 символов):\n«${quoted}»\n`
          : "";
        ctx.history.push({
          role: "user",
          content:
            `⚠️ Ответ не распознан как JSON-действие.${quotedBlock}` +
            `Верни РОВНО один валидный JSON-объект: ` +
            `{"action":"...","...":...}. Твоя задача: "${task}"`,
        });
        if (ctx.step > 0) ctx.step--;
        continue;
      }

      stopProgressTimer();
      ctx.consecutiveErrors = 0;

      ctx.lastProvider = res.data.provider || "";
      ctx.lastProviderName = res.data.providerName || "";
      ctx.lastModel = res.data.model || "";

      const toolAction = res.data.action;
      const agentReasoning = res.data.reasoning || "";
      ctx.lastToolAction = toolAction;
      // Нативный tool-calling: если сервер вернул tool_calls — дальше
      // ход ведём в OpenAI-протоколе (role:assistant+tool_calls,
      // role:tool для результатов). Иначе — прежний JSON-текст.
      ctx.nativeTools = !!(res.data.native && Array.isArray(res.data.toolCalls) && res.data.toolCalls.length);

      // ─── plan: режим плана ───
      if (toolAction.action === "plan") {
        const steps = Array.isArray(toolAction.steps)
          ? toolAction.steps.map((s, i) => ({
              id: i,
              text: typeof s === "string" ? s : String(s?.text || s || ""),
              status: "pending",
            }))
          : [];
        ctx.plan = steps;
        _emit({ type: "plan", steps }, onEvent);
        ctx.history.push({
          role: "assistant",
          content: JSON.stringify(toolAction),
        });
        // Режим плана: ждём подтверждения пользователя.
        // ставим паузу → цикл ждёт стопа или approveAgentPlan().
        if (ctx.planMode && !ctx.planApproved) {
          updateAgentLog("План построен. Ожидаю подтверждения…");
          _agentControl.paused = true;
          _emit({ type: "stopped", reason: "awaiting_plan_approval" }, onEvent);

          // Ждём подтверждения (или стопа, или таймаут 60 сек).
          // ВАЖНО: _waitIfPaused при паузе НЕ резолвится — без race
          // проверка таймаута никогда не выполнялась (вечное ожидание).
          const PLAN_APPROVE_TIMEOUT_MS = 60000;
          let approveTimer = null;
          const timeoutP = new Promise((resolve) => {
            approveTimer = setTimeout(
              () => resolve("timeout"),
              PLAN_APPROVE_TIMEOUT_MS,
            );
          });
          const waitResult = await Promise.race([
            _waitIfPaused(ctx),
            timeoutP,
          ]);
          clearTimeout(approveTimer);

          if (waitResult === "stop") {
            ctx.stopReason = "План отклонён пользователем.";
            break;
          }
          if (waitResult === "timeout") {
            updateAgentLog("⏱ Таймаут ожидания плана — продолжаю автоматически.");
            _agentControl.paused = false;
            // Снимаем paused-индикатор панели (жёлтая точка) сразу,
            // не дожидаясь следующего события step.
            try {
              if (
                typeof AGENT_PANEL_STATE === "object" &&
                AGENT_PANEL_STATE
              ) {
                AGENT_PANEL_STATE.paused = false;
              }
              if (typeof _renderAgentStatusBar === "function") {
                _renderAgentStatusBar();
              }
            } catch {}
          }
          // Пользователь подтвердил план (или таймаут) → продолжаем выполнение.
          ctx.planApproved = true;
          _agentControl.paused = false;
          ctx.history.push({
            role: "user",
            content:
              "✅ План подтверждён. Выполняй его по шагам. В КАЖДОМ действии " +
              'указывай "plan_step": <индекс выполняемого шага плана, 0-based>.',
          });
          _emit({ type: "plan_approved", steps: ctx.plan }, onEvent);
        } else {
          ctx.history.push({
            role: "user",
            content:
              "✅ План подтверждён. Выполняй его по шагам. В КАЖДОМ действии " +
              'указывай "plan_step": <индекс выполняемого шага плана, 0-based>.',
          });
        }
        continue;
      }

      // ─── done ───
      if (toolAction.action === "done") {
        const emptyMessage = !String(toolAction.message || "").trim();

        if (emptyMessage && ctx.step < 3) {
          // Ранний пустой done — мягко просим уточнить (без стопов).
          updateAgentLog("⚠️ Пустой done. Прошу конкретизировать.");
          ctx.history.push({
            role: "assistant",
            content: JSON.stringify(toolAction),
          });
          ctx.history.push({
            role: "user",
            content:
              `⚠️ Ты вернул done с пустым message. Дай готовый ответ/отчёт: "${task}"`,
          });
          if (ctx.step > 0) ctx.step--;
          continue;
        }

        updateAgentLog(`✓ Шаг ${ctx.step}: Готово.`);

        // Задача завершена: оставшиеся шаги плана — «готово» (кроме
        // ошибок). Панель плана показывает полный прогресс до скрытия.
        if (Array.isArray(ctx.plan) && ctx.plan.length) {
          for (const st of ctx.plan) {
            if (!st || st.status === "error" || st.status === "failed") continue;
            st.status = "done";
          }
          _emit({ type: "plan_update", steps: ctx.plan }, onEvent);
        }

        const doneMsg = addMessage("assistant", toolAction.message || "Готово.", {
          provider: ctx.lastProvider,
          providerName: ctx.lastProviderName,
          model: ctx.lastModel,
          savedContext: _makeAgentSavedContext(task, preferredProvider, taskKind),
        });
        // «Откатить ход»: запоминаем файлы, изменённые в этом ходе.
        if (ctx.changedFiles.size) {
          doneMsg.agentTurnResult = {
            changedFiles: [...ctx.changedFiles],
            task,
            turnMarkId,
            reverted: false,
          };
          saveState();
        }
        _emit({ type: "done", message: toolAction.message || "Готово." }, onEvent);
        break;
      }

      // ─── Остальные действия: карточка + выполнение ───
      const isWrite = isWriteAction(toolAction);

      // Sandbox-защита: «В рабочей среде» — агент не выходит за currentRoot.
      // (Полный доступ / Только чтение — без этого ограничения, но сервер
      // и так ограничивает root через resolveInsideRoot.)
      if (typeof isAgentSandbox === "function" && isAgentSandbox()) {
        const p = toolAction.path;
        // Блокируем и абсолютные диски (C:\..., а также drive-relative
        // «C:foo» без слэша — резолвится относительно CWD вне проекта),
        // и UNC-пути (\\server\share), и относительные выходы за корень.
        if (
          p &&
          (/^[A-Za-z]:/.test(p) ||
            /^\\\\/.test(p) ||
            /(^|[/\\])\.\.([/\\]|$)/.test(p))
        ) {
          // Абсолютный/UNC/выход за корень — вне проекта. Блокируем.
          updateAgentLog(`📁 Sandbox: путь «${p}» вне проекта — заблокировано.`);
          ctx.history.push({
            role: "user",
            content:
              `⛔ Режим «В рабочей среде»: агент работает только внутри открытого проекта. ` +
              `Путь «${p}» вне проекта (currentRoot: ${currentRoot}). Используй относительные пути внутри проекта.`,
          });
          continue;
        }
      }

      // Подтверждение пользователем (кроме auto-режима) — как раньше.
      if (isWrite && toolAction.path === getActiveFile() && isDirty()) {
        const needSave = !getAutoApprove();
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
      }

      if (isCriticalSelfEdit(toolAction)) {
        const canProceed = await showConfirm(
          `⚠️ Агент хочет изменить ${toolAction.path} — часть самого AICH.\n\n` +
            `• После применения потребуется перезапуск (кнопка «Перезапустить»)\n\nПродолжить?`,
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
      if (getAutoApprove()) {
        allowed = showActionCardAuto(toolAction, agentReasoning);
      } else {
        allowed = await showActionCard(toolAction, agentReasoning);
      }
      _emit(
        // action — ОБЪЕКТ toolAction: обработчик в agent-ui.js читает
        // a.message/a.path/a.command/a.pattern (строка давала пустой статус).
        { type: "action", action: toolAction, status: allowed ? "auto" : "denied" },
        onEvent,
      );
      if (!allowed) {
        ctx.history.push({
          role: "user",
          content: "Пользователь отклонил действие.",
        });
        continue;
      }

      // Прогресс плана: модель указывает plan_step (0-based) — отмечаем
      // шаг «выполняется», предыдущие (кроме error) — «готово». UI
      // перерисовывает панель плана по событию plan_update.
      if (Array.isArray(ctx.plan) && ctx.plan.length) {
        const ps = Number(toolAction.plan_step);
        if (Number.isInteger(ps) && ps >= 0 && ps < ctx.plan.length) {
          for (let i = 0; i < ctx.plan.length; i++) {
            const st = ctx.plan[i];
            if (!st || st.status === "error" || st.status === "failed") continue;
            if (i < ps) st.status = "done";
            else if (i === ps) st.status = "running";
          }
          _emit({ type: "plan_update", steps: ctx.plan }, onEvent);
        }
      }

      startProgressTimer("Выполняю");
      let execRes;
      try {
        execRes = await window.ipcCall(
          "agent-execute",
          {
            root: currentRoot,
            toolAction,
            history: ctx.history.map((m) => ({
              role: m.role,
              content:
                typeof m.content === "string" ? m.content.slice(0, 5000) : "",
            })),
            readFragments: Array.from(ctx.readFragments),
          },
          { timeout: 300_000 },
        );
      } catch (ipcErr) {
        execRes = { ok: false, data: ipcErr?.message || String(ipcErr) };
      }
      stopProgressTimer();

      if (execRes.ok) {
        const execData = execRes.data || {};
        const execText = String(execData.text || "");
        const resultText =
          "РЕЗУЛЬТАТ " + toolAction.action + ":\n" + execText.slice(0, 20000);

        updateCardStatus(toolAction, "done", execText.slice(0, 300), true, execData.meta, execText);
        updateAgentLog(`✓ Шаг ${ctx.step}: Выполнено (${toolAction.action}).`);
        _emit({ type: "action", action: toolAction, status: "done" }, onEvent);

        if (toolAction.action === "read_file" && toolAction.path) {
          const fragKey = `${toolAction.path}:${toolAction.offset || 0}`;
          ctx.readsPerformed++;
          ctx.readFragments.add(fragKey);
          ctx.fileReadCount[fragKey] = (ctx.fileReadCount[fragKey] || 0) + 1;
        }
        if (toolAction.action === "grep") ctx.readsPerformed++;

        if (isWrite) {
          ctx.writesPerformed++;
          if (toolAction.path) ctx.changedFiles.add(toolAction.path);
        }

        // История: нативный протокол (assistant+tool_calls → tool)
        // или прежний JSON-текст (user «РЕЗУЛЬТАТ …»).
        if (ctx.nativeTools) {
          ctx.history.push({
            role: "assistant",
            content: res.data.raw || "",
            tool_calls: res.data.toolCalls,
          });
          // Выполняется только ПЕРВОЕ действие шага. Каждый tool_call
          // обязан получить tool-ответ (иначе протокол OpenAI рвётся):
          // для пропущенных id — служебный контент. Список пропущенных
          // приходит от бэкенда (skippedToolCallIds); defensive fallback —
          // все id кроме первого.
          const tcs = res.data.toolCalls;
          const skippedIds = new Set(
            Array.isArray(res.data.skippedToolCallIds) &&
              res.data.skippedToolCallIds.length
              ? res.data.skippedToolCallIds
              : tcs.slice(1).map((tc) => tc && tc.id),
          );
          for (const tc of tcs) {
            const tcId = tc && tc.id;
            const isSkipped = !tcId || skippedIds.has(tcId);
            ctx.history.push({
              role: "tool",
              tool_call_id: tcId || "",
              content: isSkipped
                ? "Действие пропущено: выполнено только первое действие шага."
                : "РЕЗУЛЬТАТ " + toolAction.action + ":\n" + execText.slice(0, 20000),
            });
          }
        } else {
          ctx.history.push({ role: "user", content: resultText });
        }

        // Чекпоинт: сохраняем состояние для резюме/продолжения.
        assistantMsg.agentRunState = {
          task,
          history: Utils.trimHistory(ctx.history),
          step: ctx.step,
          readsPerformed: ctx.readsPerformed,
          writesPerformed: ctx.writesPerformed,
          changedFiles: [...ctx.changedFiles],
          readFragments: [...ctx.readFragments],
          fileReadCount: { ...ctx.fileReadCount },
          plan: ctx.plan,
          lastAction: toolAction,
          status: "in_progress",
          stoppedAt: Date.now(),
          stopReason: null,
        };
        _emit({ type: "checkpoint", step: ctx.step }, onEvent);
      } else {
        const errText = String(execRes.data);
        // Статус "error" (а не "done") — UI отображает его как ошибку
        // (describeActionCompact читает isError, см. agent-ui.js).
        updateCardStatus(toolAction, "error", "Ошибка: " + errText.slice(0, 300), false, null, errText);

        ctx.consecutiveErrors++;
        if (ctx.consecutiveErrors >= ctx.MAX_CONSECUTIVE_ERRORS) {
          ctx.stopReason = `Агент получил ${ctx.consecutiveErrors} ошибок подряд.`;
          break;
        }

        // Retry: до MAX_RETRY_PER_ACTION на действие.
        const retryKey = `${toolAction.action}:${toolAction.path || ""}`;
        ctx._retryByKey = ctx._retryByKey || {};
        ctx._retryByKey[retryKey] = (ctx._retryByKey[retryKey] || 0) + 1;

        if (ctx._retryByKey[retryKey] > ctx.MAX_RETRY_PER_ACTION) {
          ctx.history.push({
            role: "user",
            content: `ОШИБКА (лимит попыток): ${errText}`,
          });
          updateAgentLog(`⛔ Лимит попыток для "${toolAction.action}".`);
        } else {
          ctx.history.push({
            role: "user",
            content: `ОШИБКА ${toolAction.action}: ${errText}. Попробуй снова (попытка ${ctx._retryByKey[retryKey]}/${ctx.MAX_RETRY_PER_ACTION}).`,
          });
          if (ctx.step > 0) ctx.step--;
        }
      }

      // Обновление вкладок после write-действия.
      if (isWrite && toolAction.path && execRes.ok) {
        const tabIdx = openTabs.findIndex(
          (t) => t.root === currentRoot && t.path === toolAction.path,
        );
        if (tabIdx >= 0) {
          const tab = openTabs[tabIdx];
          const wasActive = tabIdx === activeTabIndex;
          try {
            const readRes = await window.ipcCall("read-file", {
              root: currentRoot,
              path: toolAction.path,
            });
            if (readRes.ok) {
              tab.content = readRes.data;
              tab.isDirty = false;
              if (wasActive) {
                setEditorValue(readRes.data, toolAction.path);
                updateContextUI();
              }
              renderTabBar();
              renderFileList();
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
    }

    // ─── Завершение ───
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
        readsPerformed: ctx.readsPerformed,
        writesPerformed: ctx.writesPerformed,
        changedFiles: [...ctx.changedFiles],
        readFragments: [...ctx.readFragments],
        fileReadCount: { ...ctx.fileReadCount },
        plan: ctx.plan,
        lastAction: ctx.lastToolAction,
        status: "in_progress",
        stoppedAt: Date.now(),
        stopReason: ctx.stopReason,
      };
      _emit({ type: "stopped", reason: ctx.stopReason }, onEvent);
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
      readsPerformed: ctx.readsPerformed,
      writesPerformed: ctx.writesPerformed,
      changedFiles: [...ctx.changedFiles],
      readFragments: [...ctx.readFragments],
      fileReadCount: { ...ctx.fileReadCount },
      plan: ctx.plan,
      lastAction: ctx.lastToolAction,
      status: "in_progress",
      stoppedAt: Date.now(),
      stopReason: "crash: " + (e.message || e),
    };
    _emit({ type: "error", message: e.message || String(e) }, onEvent);
    // Панель агента гасит active-состояние именно по "stopped" —
    // иначе она залипала активной после краша (таймер, статус-бар).
    _emit({ type: "stopped", reason: "crash" }, onEvent);
    console.error("runAgent crashed:", e);
  } finally {
    clearAgentMessageQueue();

    stopProgressTimer();
    agentRunning = false;
    setBusy(false);
    if (typeof setStatusBarRequest === "function") setStatusBarRequest("");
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
window.runAgent = runAgent;
window.stopAgent = stopAgent;
window.approveAgentPlan = approveAgentPlan;