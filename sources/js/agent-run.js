// sources/js/agent-run.js
// Цикл агента: retry, самокоррекция, обрезка контекста,
// защита от зацикливания и пустых done.

// Локальный лимит контекста (core.js держит AGENT_CONTEXT_CHARS_LIMIT = 40_000).
// Здесь даём чуть больше, чтобы большие файлы успевали пожить в контексте.
const EFFECTIVE_CONTEXT_LIMIT = 60_000;

// Сколько символов сохранять от read_file при сжатии истории.
// Раньше было 800 — модель «забывала» содержимое и перечитывала файлы.
// 2500 совпадает с recall_file и позволяет видеть ключевые функции.
const TRIM_READ_FILE_HEAD = 2500;
const TRIM_RECALL_FILE_HEAD = 2500;

function trimHistoryForModel(history, maxChars = EFFECTIVE_CONTEXT_LIMIT) {
  let total = 0;
  for (const m of history) total += (m.content || "").length;
  if (total <= maxChars) return history;

  const result = [];
  const KEEP_END = 10;

  for (let i = 0; i < history.length; i++) {
    const m = history[i];
    if (i === 0 || i >= history.length - KEEP_END) {
      result.push(m);
      continue;
    }
    if (m.role === "user" && typeof m.content === "string") {
      if (m.content.startsWith("РЕЗУЛЬТАТ read_file:")) {
        const head = m.content.slice(0, TRIM_READ_FILE_HEAD);
        result.push({
          ...m,
          content:
            head +
            `\n... [read_file сжато: было ${m.content.length} симв., показано ${TRIM_READ_FILE_HEAD}. Полный текст — через recall_file]`,
        });
      } else if (m.content.startsWith("РЕЗУЛЬТАТ recall_file:")) {
        // КРИТИЧНО: сохраняем head, чтобы модель видела реальный код,
        // а не метку "[recall_file сжато]". Иначе recall бесполезен.
        const head = m.content.slice(0, TRIM_RECALL_FILE_HEAD);
        result.push({
          ...m,
          content:
            head +
            `\n... [recall_file сжато: было ${m.content.length} симв., показано ${TRIM_RECALL_FILE_HEAD}]`,
        });
      } else if (m.content.startsWith("РЕЗУЛЬТАТ ")) {
        const kind = m.content.split(":")[0];
        result.push({
          ...m,
          content: `[${kind} — ${m.content.length} симв. (сжато)]`,
        });
      } else if (m.content.startsWith("ОШИБКА ")) {
        result.push({
          ...m,
          content: m.content.slice(0, 400) + "\n... [ошибка сжата]",
        });
      } else {
        result.push(m);
      }
    } else {
      result.push(m);
    }
  }
  return result;
}

// Собирает блок памяти для первого сообщения: имена + фрагменты содержимого.
function buildPriorAgentContext() {
  if (!chatHistory.length) return "";

  const recent = chatHistory.slice(0, -1).slice(-30);
  const readSnippets = new Map();
  const filesModified = new Set();
  const recentActions = [];

  for (const msg of recent) {
    if (
      msg.kind === "agent-action" &&
      msg.status === "done" &&
      msg.toolAction
    ) {
      const t = msg.toolAction;
      if (
        (t.action === "read_file" || t.action === "recall_file") &&
        t.path &&
        msg.resultText
      ) {
        if (!readSnippets.has(t.path)) {
          // resultText может иметь warn-префикс (⚠️ …) перед "Файл …".
          // Ищем "Файл <path>…" и берём всё после первого \n после него.
          const fm = msg.resultText.match(
            /Файл\s+[^\n]*:\n([\s\S]*)$/,
          );
          // Раньше было 800 — модель «забывала» и перечитывала.
          const snippet = fm ? fm[1].slice(0, 1500) : "";
          if (snippet) readSnippets.set(t.path, snippet);
        }
      } else if (t.action === "write_file" && t.path) {
        filesModified.add(t.path);
        recentActions.push(`write_file ${t.path}`);
      } else if (t.action === "apply_patch" && t.path) {
        filesModified.add(t.path);
        recentActions.push(`apply_patch ${t.path}`);
      }
    }
  }

  const lines = [];
  if (readSnippets.size) {
    lines.push("📖 УЖЕ ПРОЧИТАНО (фрагменты содержимого):");
    let count = 0;
    for (const [p, snippet] of readSnippets) {
      if (count++ >= 5) {
        lines.push(`  … и ещё ${readSnippets.size - 5} файлов (recall_file)`);
        break;
      }
      lines.push(`  ### ${p}`);
      lines.push(
        snippet
          .split("\n")
          .map((l) => "    " + l)
          .join("\n"),
      );
      lines.push("");
    }
  }
  if (filesModified.size) {
    const arr = [...filesModified];
    const shown = arr.slice(0, 15).join(", ");
    const more = arr.length > 15 ? ` … и ещё ${arr.length - 15}` : "";
    lines.push(`✏️ УЖЕ ИЗМЕНЕНО: ${shown}${more}`);
  }
  if (recentActions.length) {
    const shown = recentActions.slice(-5).join("; ");
    lines.push(`🛠 Последние действия: ${shown}`);
  }

  if (!lines.length) return "";

  return (
    "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n" +
    "📋 КОНТЕКСТ ИЗ ПРЕДЫДУЩЕЙ РАБОТЫ В ЭТОЙ СЕССИИ:\n" +
    lines.join("\n") +
    "\n\n⚠️ ФАЙЛЫ ИЗ СПИСКА УЖЕ ПРОЧИТАНЫ (см. фрагменты выше). " +
    "Для полного текста используй recall_file. " +
    "НЕ ПЕРЕЧИТЫВАЙ их через read_file — переходи к apply_patch/write_file/recall_file.\n" +
    "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n\n"
  );
}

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

// Краткое человекочитаемое описание последнего действия агента.
// Используется в resume-сообщении, чтобы модель не гадала, что делать.
function describeLastAction(a) {
  if (!a || typeof a !== "object") return "(нет данных)";
  const act = String(a.action || "?");
  if (act === "done") return `done — "${String(a.message || "").slice(0, 120)}"`;
  if (act === "apply_patch" || act === "write_file")
    return `${act} ${a.path || "?"}`;
  if (act === "read_file" || act === "recall_file")
    return `${act} ${a.path || "?"}${a.offset ? ` (offset=${a.offset})` : ""}`;
  if (act === "grep")
    return `grep /${String(a.pattern || "").slice(0, 60)}/ в ${a.path || "."}`;
  if (act === "run_shell")
    return `run_shell: ${String(a.command || "").slice(0, 100)}`;
  if (act === "list_dir") return `list_dir ${a.path || "."}`;
  if (act === "verify_syntax") return `verify_syntax ${a.path || "?"}`;
  if (act === "selftest") return `selftest ${a.only || "все"}`;
  return `${act} ${a.path || ""}`.trim();
}

// Короткий хеш строки (base36). Нужен для ключей зацикливания —
// чтобы разные патчи/контент не схлопывались в один ключ.
function _shortHash(s) {
  const str = String(s || "");
  let h = 0;
  for (let i = 0; i < str.length; i++) {
    h = ((h << 5) - h + str.charCodeAt(i)) | 0;
  }
  return (h >>> 0).toString(36);
}

function _hashPatches(patches) {
  if (!Array.isArray(patches)) return "0";
  const str = patches
    .map((p) => String(p?.search || "") + "|" + String(p?.replace || ""))
    .join("\n");
  return _shortHash(str);
}

async function runAgent(task, preferredProvider, resumeState = null) {
  const resume =
    resumeState &&
    Array.isArray(resumeState.history) &&
    resumeState.task &&
    resumeState.history.length > 0;

  if (resume) {
    markAllResumableStatesAs("resumed");
  } else {
    markAllResumableStatesAs("abandoned");
  }

  setBusy(true);
  agentRunning = true;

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
  // Явный набор изменённых файлов — нужен для resume, чтобы модель
  // не переделывала уже выполненную работу.
  const changedFiles = new Set();
  // Последний toolAction — сохраняется в agentRunState, чтобы при resume
  // модель знала, что делала последним, и не начинала с нуля.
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
    const MAX_CONSECUTIVE_ERRORS = 10;
    const MAX_STEP_RETRIES = 4;
    const MAX_FRAGMENT_READS = 8;
    // СНИЖЕНО: 30 → 18. Агент должен переходить к действию раньше.
    const MAX_TOTAL_READS = 18;
    // СНИЖЕНО: 20 → 14. Меньше «топтания на месте».
    const IDLE_LIMIT = 14;
    const MAX_NUDGES = 7;
    const MAX_EMPTY_DONE_NUDGES = 2;
    const DUPLICATE_READ_PROMPT_AT = 2;
    // НОВОЕ: сколько шагов без записи допускается, прежде чем жёстко
    // потребовать план + действие. Раньше этого не было вообще.
    const MAX_STEPS_WITHOUT_WRITE = 8;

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
      // Восстанавливаем список уже изменённых файлов
      if (Array.isArray(resumeState.changedFiles)) {
        for (const p of resumeState.changedFiles) changedFiles.add(p);
      }

      const changedList = [...changedFiles];
      const filesNote = changedList.length
        ? `\nУЖЕ ИЗМЕНЕНЫ ФАЙЛЫ: ${changedList.join(", ")}. Не переделывай их, если не требуется.`
        : "";

      // НОВОЕ: явно описываем, что делала модель последним, и объясняем
      // ложные стопы. Без этого модель после «Продолжай» снова уходит
      // в чтение, чтобы понять, с чего начинать.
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
    // НОВОЕ: сколько шагов подряд без write. Сбрасывается при write/run_shell.
    let stepsWithoutWrite = 0;
    const retryByKey = {};
    const recentKeys = [];
    const disabledProviders = _disabledProvidersArray();
    const freeLlmApi = getFreeLlmApiConfig();

    while (!finished) {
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

      // НОВОЕ: жёсткий стоп «исследование без действия».
      // Срабатывает, если агент сделал N шагов и ни одного write.
      if (
        stepsWithoutWrite >= MAX_STEPS_WITHOUT_WRITE &&
        writesPerformed === 0
      ) {
        if (nudgeCount < MAX_NUDGES) {
          nudgeCount++;
          updateAgentLog(
            `⚠️ ${stepsWithoutWrite} шагов без записи. Требую план + действие. Пинок ${nudgeCount}/${MAX_NUDGES}.`,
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

      if (totalReads >= MAX_TOTAL_READS && writesPerformed === 0) {
        if (nudgeCount < MAX_NUDGES) {
          nudgeCount++;
          updateAgentLog(
            `⚠️ Прочитано ${totalReads} фрагментов. Требую действие. Пинок ${nudgeCount}/${MAX_NUDGES}.`,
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

      if (idleStreak >= IDLE_LIMIT) {
        if (nudgeCount < MAX_NUDGES) {
          nudgeCount++;
          updateAgentLog(
            `⚠️ ${idleStreak} шагов без изменений. Пинок ${nudgeCount}/${MAX_NUDGES}.`,
          );
          history.push({
            role: "user",
            content: `🚨 Ты сделал ${idleStreak} шагов без реальных изменений. Если задача требует изменения файла — СЕЙЧАС ЖЕ используй apply_patch или write_file. Если задача была только на чтение — верни done с ответом.`,
          });
          idleStreak = 0;
          recentKeys.length = 0;
          continue;
        } else {
          stopReason = `Агент ${IDLE_LIMIT} шагов ничего не менял.`;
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
          if (isReadSameFile && nudgeCount < MAX_NUDGES) {
            nudgeCount++;
            const file = tail[0].split(":")[1];
            updateAgentLog(
              `⚠️ Зацикливание на read_file("${file}"). Пинок ${nudgeCount}/${MAX_NUDGES}.`,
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

        if (isDuplicateRead && nudgeCount < MAX_NUDGES) {
          nudgeCount++;
          updateAgentLog(
            `⚠️ Повторное чтение заблокировано. Пинок ${nudgeCount}/${MAX_NUDGES}.`,
          );
          history.push({
            role: "user",
            content: `🚨 Ты пытаешься прочитать фрагмент, который УЖЕ у тебя в контексте. НЕ ПЕРЕЧИТЫВАЙ через read_file — используй recall_file. Сейчас же продолжай задачу: "${task}"`,
          });
          if (step > 0) step--;
          continue;
        }

        if (isInvalidJson && nudgeCount < MAX_NUDGES) {
          nudgeCount++;
          updateAgentLog(
            `⚠️ Модель ответила текстом. Требую JSON. Пинок ${nudgeCount}/${MAX_NUDGES}.`,
          );
          history.push({
            role: "user",
            content: `🚨 Ты ответил обычным текстом. Ты ОБЯЗАН вернуть JSON-объект. Начни с вызова: {"action":"list_dir","path":"."}. Твоя задача: "${task}"`,
          });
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
            `✅ Изменения сохранены (${writesPerformed} опер.). Финальный ответ не получен.`,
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
      // Сохраняем последнее действие — пригодится при resume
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
          lowerMsg.includes("не хватает данных");

        if (isRefusal && nudgeCount < MAX_NUDGES) {
          nudgeCount++;
          updateAgentLog(
            `⚠️ Модель отказалась. Пинок ${nudgeCount}/${MAX_NUDGES}.`,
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
          history.push({
            role: "user",
            content: `🚨 Ты вернул done с пустым message (попытка ${emptyDoneNudgeCount}). Опиши КОНКРЕТНО: какие файлы изменены, какие проверки выполнены, что осталось. Без этого задача не считается выполненной.`,
          });
          continue;
        }

        if (emptyMessage) {
          stopReason =
            "Агент вернул пустой done после нескольких пинков — задача не подтверждена.";
          break;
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

        // read_file: инкрементим счётчики ВСЕГДА (даже для isRepeat/fromCache),
        // иначе MAX_FRAGMENT_READS не сработает и модель будет крутиться.
        if (toolAction.action === "read_file" && toolAction.path) {
          const fragKey = `${toolAction.path}:${toolAction.offset || 0}`;
          fileReadCount[fragKey] = (fileReadCount[fragKey] || 0) + 1;
          totalReads++;
          readFragments.add(fragKey);
        }

        // КРИТИЧНО: grep БОЛЬШЕ НЕ СБРАСЫВАЕТ totalReads.
        // Раньше сброс после успешного grep позволял агенту бесконечно
        // чередовать read/grep и никогда не достигать MAX_TOTAL_READS.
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
          // run_shell — это тоже «действие», сбрасываем счётчик.
          stepsWithoutWrite = 0;
        } else if (toolAction.action === "recall_file") {
          // Не инкрементим idleStreak, не сбрасываем totalReads.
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

      // ─── Ключ для защиты от зацикливания ───
      // КРИТИЧНО: ключ должен включать ВСЁ, что различает разные вызовы
      // одного действия. Иначе разные pattern/offset схлопываются в один
      // ключ → ложное «Зацикливание».
      let key = toolAction.action;
      if (
        toolAction.action === "read_file" ||
        toolAction.action === "recall_file"
      ) {
        // offset различает фрагменты одного файла
        key += `:${toolAction.path || ""}:${toolAction.offset || 0}`;
      } else if (toolAction.action === "grep") {
        // ФИКС: pattern и context РАЗЛИЧАЮТ запросы. Без них три разных
        // grep'а на одном файле (recentKeys / AGENT_LOOP_WINDOW / ...)
        // схлопываются в «grep:path» → ложное зацикливание.
        key += `:${toolAction.pattern || ""}:${toolAction.path || ""}:${toolAction.context ?? 1}`;
      } else if (toolAction.action === "apply_patch") {
        // Хеш патчей различает легитимные последовательные правки
        key += `:${toolAction.path || ""}:${_hashPatches(toolAction.patches)}`;
      } else if (toolAction.action === "write_file") {
        // Хеш контента различает разные записи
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
        // не инкрементим idleStreak
      } else if (toolAction.action === "recall_file") {
        // дешёвое действие — не инкрементим idleStreak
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
      renderChat();
    }

    saveState();
    playNotificationSound();
  }
}

window.findResumableAgentState = findResumableAgentState;