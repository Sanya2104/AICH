// sources/js/agent-run.js
// Цикл агента: retry, самокоррекция, обрезка контекста,
// защита от зацикливания и пустых done.
//
// Память между запусками:
//   при ЛЮБОМ сбое (stopReason / crash) в последнем assistant-сообщении
//   сохраняется agentRunState = { task, history, step, writesPerformed,
//   readFragments, fileReadCount, stopReason, status: "in_progress" }.
//   Юзер пишет «Продолжи» → send.js находит этот снимок через
//   findResumableAgentState() и вызывает runAgent(task, prov, resumeState).
//   Агент продолжает с того же шага, помнит задачу и не перечитывает
//   уже прочитанные файлы.

function trimHistoryForModel(history, maxChars) {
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
    if (
      m.role === "user" &&
      typeof m.content === "string" &&
      (m.content.startsWith("РЕЗУЛЬТАТ ") ||
        m.content.startsWith("Файл ") ||
        m.content.startsWith("Содержимое ") ||
        m.content.startsWith("Найдено ") ||
        m.content.startsWith("По паттерну ") ||
        m.content.startsWith("ОШИБКА "))
    ) {
      result.push({
        ...m,
        content: `[РАНЕЕ ПРОЧИТАНО — обрезано для экономии контекста, ${m.content.length} симв.]`,
      });
    } else {
      result.push(m);
    }
  }
  return result;
}

function buildPriorAgentContext() {
  if (!chatHistory.length) return "";

  const recent = chatHistory.slice(0, -1).slice(-30);
  const filesRead = new Set();
  const filesModified = new Set();
  const recentActions = [];

  for (const msg of recent) {
    if (
      msg.kind === "agent-action" &&
      msg.status === "done" &&
      msg.toolAction
    ) {
      const t = msg.toolAction;
      if (t.action === "read_file" && t.path) {
        const key = t.offset ? `${t.path}@${t.offset}` : t.path;
        filesRead.add(key);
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
  if (filesRead.size) {
    const arr = [...filesRead];
    const shown = arr.slice(0, 15).join(", ");
    const more = arr.length > 15 ? ` … и ещё ${arr.length - 15}` : "";
    lines.push(`📖 УЖЕ ПРОЧИТАНО: ${shown}${more}`);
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
    "\n\n⚠️️ ФАЙЛЫ ИЗ СПИСКА УЖЕ У ТЕБЯ В КОНТЕКСТЕ. НЕ ПЕРЕЧИТЫВАЙ ИХ. " +
    "СРАЗУ ПЕРЕХОДИ К apply_patch ИЛИ write_file.\n" +
    "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n\n"
  );
}

function _disabledProvidersArray() {
  const arr = window.ideSettings?.disabledProviders;
  return Array.isArray(arr) ? arr.slice() : [];
}

// Поиск прерванного запуска агента для «Продолжи».
//   Возвращает agentRunState последнего сообщения со status="in_progress"
//   (или null, если такого нет).
function findResumableAgentState() {
  for (let i = chatHistory.length - 1; i >= 0; i--) {
    const m = chatHistory[i];
    if (m && m.agentRunState && m.agentRunState.status === "in_progress") {
      return m.agentRunState;
    }
  }
  return null;
}

// Пометить все in_progress-состояния заданным статусом.
//   - при новом старте: "abandoned" (юзер передумал, начал другую задачу);
//   - при resume:       "resumed"   (этот снимок «потреблён»).
function markAllResumableStatesAs(status) {
  for (const m of chatHistory) {
    if (m && m.agentRunState && m.agentRunState.status === "in_progress") {
      m.agentRunState.status = status;
    }
  }
}

async function runAgent(task, preferredProvider, resumeState = null) {
  // user-сообщение добавлено вызывающим (send.js) — здесь НЕ добавляем,
  //   иначе задвоится.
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

  // Вынесены ДО try, чтобы быть доступными в catch/finally
  //   для сохранения agentRunState в финальное сообщение.
  let history = [];
  let step = 0;
  let writesPerformed = 0;
  let readFragments = new Set();
  let fileReadCount = {};

  try {
    const autoApprove = getAutoApprove();
    const HARD_LIMIT = getAgentHardLimit();
    // TIME_BUDGET: HARD_LIMIT × 60с, потолок 90 мин.
    //   Было × 25с (при 40 = 17 мин) — не хватало бесплатным провайдерам
    //   с think=on (30-180с на шаг).
    const TIME_BUDGET_MS = Math.max(
      300_000,
      Math.min(5_400_000, HARD_LIMIT * 60_000),
    );
    // На первых RECON_STEPS шагах think принудительно выключен:
    //   это разведка (read_file / grep / list_dir) — reasoning там не нужен,
    //   а вот лишние 30-90с на шаг и риск обрезки JSON — критичны.
    const RECON_STEPS = 5;
    const MAX_RETRY_PER_ACTION = 3;
    const MAX_CONSECUTIVE_ERRORS = 6;
    const MAX_STEP_RETRIES = 2;
    const MAX_FRAGMENT_READS = 5;
    const MAX_TOTAL_READS = 15;
    const IDLE_LIMIT = 10;
    // Порог повторных «уже прочитан» — после него спрашиваем юзера.
    const DUPLICATE_READ_PROMPT_AT = 2;

    const startedAt = Date.now();
    const fileMap = currentFiles
      .slice(0, 60)
      .map((f) => f.path)
      .join("\n");
    const fileMapBlock = currentFiles.length
      ? `\n\nФайлы проекта (${currentFiles.length}${currentFiles.length > 60 ? ", первые 60" : ""}):\n${fileMap}`
      : '\n\n(Проект пуст — начни с list_dir("."))';

    const priorContext = buildPriorAgentContext();

    // Авто-контекст проекта: стек, пакетный менеджер и готовые npm-скрипты.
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

    // Восстановление после «Продолжи»: берём сохранённый history
    //   и добавляем финальный user-message с напоминанием о задаче.
    if (resume) {
      history = resumeState.history.slice();
      step = 0; // новый бюджет шагов на продолжение
      writesPerformed = Number(resumeState.writesPerformed) || 0;
      readFragments = new Set(
        Array.isArray(resumeState.readFragments)
          ? resumeState.readFragments
          : [],
      );
      fileReadCount = { ...(resumeState.fileReadCount || {}) };

      history.push({
        role: "user",
        content:
          `▶️ ПРОДОЛЖЕНИЕ ПОСЛЕ СБОЯ («${resumeState.stopReason || "?"}»).\n` +
          `ТВОЯ ЗАДАЧА ОСТАЁТСЯ ПРЕЖНЕЙ: "${task}".\n` +
          `В прошлой сессии ты сделал ${resumeState.step || 0} шагов и ${resumeState.writesPerformed || 0} изменений файлов.\n` +
          `Продолжай С ТОГО ЖЕ МЕСТА. НЕ начинай с нуля, не задавай вопросы, не говори «задачи нет».\n` +
          `Уже прочитанные файлы (${Array.isArray(resumeState.readFragments) ? resumeState.readFragments.length : 0} фрагментов) НЕ ПЕРЕЧИТЫВАЙ.`,
      });
    } else {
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
    let emptyDoneNudged = false;
    let idleStreak = 0;
    let consecutiveErrors = 0;
    let stepRetries = 0;
    let sameContentNudgeUsed = false;
    let totalReads = 0;
    let duplicateReadStreak = 0;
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

      if (totalReads >= MAX_TOTAL_READS && writesPerformed === 0) {
        if (nudgeCount < 3) {
          nudgeCount++;
          updateAgentLog(
            `⚠️ Прочитано ${totalReads} фрагментов. Требую действие. Пинок ${nudgeCount}/3.`,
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
        if (nudgeCount < 3) {
          nudgeCount++;
          updateAgentLog(
            `⚠️ ${idleStreak} шагов без изменений. Пинок ${nudgeCount}/3.`,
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
          if (isReadSameFile && nudgeCount < 3) {
            nudgeCount++;
            const file = tail[0].split(":")[1];
            updateAgentLog(
              `⚠️ Зацикливание на read_file("${file}"). Пинок ${nudgeCount}/3.`,
            );
            history.push({
              role: "user",
              content: `🚨 Ты несколько раз подряд читаешь "${file}". НЕ ЧИТАЙ СНОВА.`,
            });
            recentKeys.length = 0;
            continue;
          }
          stopReason = `Зацикливание на "${tail[0]}".`;
          break;
        }
      }

      step++;
      startProgressTimer(
        (autoApprove ? "⚡ " : "") + `Агент: шаг ${step}/${HARD_LIMIT}`,
      );

      updateAgentLog(`Шаг ${step}/${HARD_LIMIT}: Запрос к модели...`);

      const trimmedHistory = trimHistoryForModel(
        history,
        AGENT_CONTEXT_CHARS_LIMIT,
      );

      // think отключаем на разведке (первые RECON_STEPS шагов).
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

        if (isDuplicateRead && nudgeCount < 3) {
          nudgeCount++;
          updateAgentLog(
            `⚠️ Повторное чтение заблокировано. Пинок ${nudgeCount}/3.`,
          );
          history.push({
            role: "user",
            content: `🚨 Ты пытаешься прочитать фрагмент, который УЖЕ у тебя в контексте. НЕ ПЕРЕЧИТЫВАЙ. Сейчас же используй apply_patch или write_file с задачей: "${task}"`,
          });
          if (step > 0) step--;
          continue;
        }

        if (isInvalidJson && nudgeCount < 3) {
          nudgeCount++;
          updateAgentLog(
            `⚠️ Модель ответила текстом. Требую JSON. Пинок ${nudgeCount}/3.`,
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
          const wait = stepRetries === 1 ? 6000 : 12000;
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
          lowerMsg.includes("задачи нет");

        if (isRefusal && nudgeCount < 3) {
          nudgeCount++;
          updateAgentLog(`⚠️ Модель отказалась. Пинок ${nudgeCount}/3.`);
          history.push({
            role: "assistant",
            content: JSON.stringify(toolAction),
          });
          history.push({
            role: "user",
            content: `🚨 У тебя ЕСТЬ доступ к файлам и ЕСТЬ задача: "${task}". НЕ ГОВОРИ 'я не могу' / 'задачи нет' / 'уточните'. ВЫЗОВИ ИНСТРУМЕНТ: {"action":"list_dir","path":"."}`,
          });
          continue;
        }

        if (emptyMessage && !emptyDoneNudged) {
          emptyDoneNudged = true;
          updateAgentLog("⚠️ Агент вернул «готово» без описания.");
          history.push({
            role: "assistant",
            content: JSON.stringify(toolAction),
          });
          history.push({
            role: "user",
            content:
              "Ты вернул done с пустым message. Опиши конкретно ЧТО ты сделал.",
          });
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

      if (toolAction.action === "read_file" && toolAction.path) {
        const fragKey = `${toolAction.path}:${toolAction.offset || 0}`;
        fileReadCount[fragKey] = (fileReadCount[fragKey] || 0) + 1;
        totalReads++;
      }

      updateAgentLog(
        `Шаг ${step}: ${toolAction.action} ${
          toolAction.command
            ? String(toolAction.command).slice(0, 60)
            : toolAction.path || ""
        }`,
      );
      history.push({ role: "assistant", content: JSON.stringify(toolAction) });

      // Режим «Только чтение»: разовое разрешение на мутирующее действие.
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

        // Любой успех обнуляет счётчик повторных чтений.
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

        if (isWriteAction(toolAction)) {
          writesPerformed++;
          totalReads = 0;
          readFragments.clear();
        } else if (toolAction.action === "read_file" && toolAction.path) {
          const fragKey = `${toolAction.path}:${toolAction.offset || 0}`;
          readFragments.add(fragKey);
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

        // Обработка повторных «уже прочитан» из agent-execute.
        //   Если модель 2+ раза подряд пытается прочитать заблокированный
        //   фрагмент — спрашиваем пользователя, не разрешить ли.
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
          const filePrefix = toolAction.path + ":";
          for (const key of Object.keys(fileReadCount)) {
            if (key.startsWith(filePrefix)) {
              delete fileReadCount[key];
            }
          }
          totalReads = Math.max(0, totalReads - 1);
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
            alternative = `\n\n🔄 СМЕНИ СТРАТЕГИЮ: read_file не работает. Используй list_dir или grep.`;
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
          // После снятия блокировки — прямое указание, что делать.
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
      if (toolAction.action === "read_file") {
        key += `:${toolAction.path || ""}:${toolAction.offset || 0}`;
      } else if (toolAction.action === "grep") {
        key += `:${toolAction.pattern || ""}:${toolAction.path || ""}`;
      } else if (toolAction.action === "run_shell") {
        key += `:${String(toolAction.command || "").slice(0, 120)}`;
      } else {
        key += `:${toolAction.path || ""}`;
      }

      recentKeys.push(key);
      if (recentKeys.length > 10) recentKeys.shift();

      if (isWriteAction(toolAction) && execRes.ok) {
        idleStreak = 0;
      } else if (toolAction.action === "run_shell") {
        idleStreak = 0;
      } else if (toolAction.action === "verify_syntax") {
        // не инкрементим idleStreak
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
      // Создаём ФИНАЛЬНОЕ сообщение и сохраняем в него agentRunState —
      //   юзер сможет написать «Продолжи» и агент подхватит с того же места.
      const failMsg = addMessage("assistant", "⏹ " + stopReason, {
        isError: true,
      });
      failMsg.agentRunState = {
        task,
        history: trimHistoryForModel(history, AGENT_CONTEXT_CHARS_LIMIT),
        step,
        writesPerformed,
        readFragments: [...readFragments],
        fileReadCount: { ...fileReadCount },
        status: "in_progress",
        stoppedAt: Date.now(),
        stopReason,
      };
    }
  } catch (e) {
    updateAgentLog("Критическая ошибка: " + (e.message || e));
    // Crash тоже сохраняет состояние — можно «Продолжить».
    const crashMsg = addMessage(
      "assistant",
      "Критическая ошибка агента: " + (e.message || e),
      { isError: true },
    );
    crashMsg.agentRunState = {
      task,
      history: trimHistoryForModel(history, AGENT_CONTEXT_CHARS_LIMIT),
      step,
      writesPerformed,
      readFragments: [...readFragments],
      fileReadCount: { ...fileReadCount },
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

    const idx = chatHistory.indexOf(assistantMsg);
    if (idx >= 0) {
      chatHistory.splice(idx, 1);
      renderChat();
    }

    saveState();
    playNotificationSound();
  }
}

// Экспорт в window — нужен send.js для «Продолжи».
window.findResumableAgentState = findResumableAgentState;
