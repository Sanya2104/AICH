// sources/js/agent-run.js
// Цикл агента: шаги, детекторы, пинания.

async function runAgent(task, preferredProvider) {
  addMessage("user", task);
  chatInputEl.value = "";
  resizeChatInput();
  setBusy(true);
  agentRunning = true;

  // Определяем тип задачи ОДИН раз и используем везде.
  // Для вопросов («почему», «как») — не требуем правок, лимит работает как есть.
  // Для модификаций («добавь», «исправь») — включаем прогресс-гард и idle-гард.
  const looksLikeModification =
    /добав|измен|пропиш|созда|удал|замен|исправ|почин|рефактор|переимен|встав|запиш/i.test(
      task,
    );

  const autoApprove = getAutoApprove();
  const HARD_LIMIT = getAgentHardLimit();

  // Для модификаций: soft-cap 15 шагов, дальше нужен прогресс (правки в последних 5).
  // Для вопросов: BASE_LIMIT = HARD_LIMIT, прогресс не требуется.
  const BASE_LIMIT = looksLikeModification
    ? Math.min(AGENT_BASE_STEPS, HARD_LIMIT)
    : HARD_LIMIT;

  // Idle-лимит: для модификаций 25 (совпадает с AGENT_IDLE_LIMIT),
  // для вопросов — не срабатывает вообще (правок и не ожидается).
  const IDLE_LIMIT = looksLikeModification
    ? Math.min(AGENT_IDLE_LIMIT, HARD_LIMIT)
    : HARD_LIMIT;

  // Таймаут масштабируется: ~8 сек на шаг, минимум 3 минуты, максимум 20.
  const TIME_BUDGET_MS = Math.max(
    180_000,
    Math.min(1_200_000, HARD_LIMIT * 8000),
  );

  const startedAt = Date.now();

  const fileMap = currentFiles
    .slice(0, 60)
    .map((f) => f.path)
    .join("\n");
  const fileMapBlock = currentFiles.length
    ? `\n\nФайлы проекта (${currentFiles.length}${currentFiles.length > 60 ? ", первые 60" : ""}):\n${fileMap}`
    : '\n\n(Проект пуст — начни с list_dir("."))';

  const history = [
    {
      role: "user",
      content:
        "Задача: " +
        task +
        fileMapBlock +
        (getActiveFile() ? `\n\nОткрытый файл: ${getActiveFile()}` : ""),
    },
  ];

  let step = 0;
  let finished = false;
  let writesPerformed = 0;
  let nudgeUsed = false;
  let idleStreak = 0;
  let lastProgressStep = 0;
  const recentKeys = [];
  let stopReason = null;

  while (!finished) {
    if (step >= HARD_LIMIT) {
      stopReason = `Достигнут потолок шагов (${HARD_LIMIT}).`;
      break;
    }
    if (Date.now() - startedAt > TIME_BUDGET_MS) {
      stopReason = `Таймаут агента (${Math.round(TIME_BUDGET_MS / 60000)} мин).`;
      break;
    }
    if (looksLikeModification && step >= BASE_LIMIT) {
      const recentProgress = lastProgressStep > step - AGENT_PROGRESS_WINDOW;
      if (!recentProgress) {
        stopReason = `Остановлен на ${step} шагах: последние ${AGENT_PROGRESS_WINDOW} не дали изменений.`;
        break;
      }
    }

    if (looksLikeModification && idleStreak >= IDLE_LIMIT) {
      if (!nudgeUsed) {
        nudgeUsed = true;
        addMessage(
          "assistant",
          "⚠ Агент долго изучает файлы, но не вносит изменения. Даю последний шанс перейти к правкам.",
          { isError: true },
        );
        history.push({
          role: "user",
          content:
            "ВНИМАНИЕ! Ты уже сделал " +
            idleStreak +
            " шагов на чтение. Если задача требует изменений — СЕЙЧАС ЖЕ используй apply_patch или write_file. " +
            "Если тебе нужно прочитать большой файл, используй read_file с параметром offset, " +
            "либо grep с паттерном и путём К КОНКРЕТНОМУ ФАЙЛУ. Не продолжай просто читать файлы без цели.",
        });
        idleStreak = 0;
        continue;
      } else {
        stopReason = `Агент ${IDLE_LIMIT} шагов ничего не менял.`;
        break;
      }
    }

    // Детектор циклов работает ВСЕГДА — он безопасен для вопросов.
    if (recentKeys.length >= AGENT_LOOP_WINDOW) {
      const tail = recentKeys.slice(-AGENT_LOOP_WINDOW);
      if (tail.every((k) => k === tail[0])) {
        if (tail[0].startsWith("read_file:") && !nudgeUsed) {
          nudgeUsed = true;
          const file = tail[0].split(":")[1];
          addMessage(
            "assistant",
            `⚠ Агент зациклился на read_file("${file}"). Файл слишком большой, чтение обрезается. Подсказываю агенту использовать offset или grep.`,
            { isError: true },
          );
          history.push({
            role: "user",
            content:
              `ВНИМАНИЕ! Ты читаешь файл "${file}" несколько раз подряд. Скорее всего файл большой, и ты видишь только его часть. ` +
              `В результатах чтения написано, сколько символов показано. ` +
              `НЕ ЧИТАЙ ЕГО СНОВА С НАЧАЛА. Используй read_file с параметром offset (например, {"action":"read_file","path":"${file}","offset":6000}) ` +
              `чтобы прочитать продолжение, либо используй grep для поиска нужной функции и потом apply_patch.`,
          });
          recentKeys.length = 0;
          continue;
        } else {
          stopReason = `Зацикливание на "${tail[0]}".`;
          break;
        }
      }
    }

    step++;
    const limitLabel =
      step <= BASE_LIMIT
        ? `${step}/${BASE_LIMIT}`
        : `${step}/${HARD_LIMIT} (продлено)`;
    startProgressTimer((autoApprove ? "⚡ " : "") + `Агент: шаг ${limitLabel}`);

    const res = await window.ipcCall("agent-step", {
      root: currentRoot,
      history,
      preferredProvider,
    });
    if (!res.ok) {
      stopProgressTimer();
      const errMsg = String(res.data);
      if (/отменено/i.test(errMsg))
        addMessage("assistant", "Агент остановлен пользователем.", {
          isError: true,
        });
      else
        addMessage("assistant", "Ошибка агента: " + errMsg, { isError: true });
      finished = true;
      break;
    }
    stopProgressTimer();
    const toolAction = res.data.action;
    if (!toolAction || !toolAction.action) {
      addMessage("assistant", "Агент вернул некорректный ответ.", {
        isError: true,
      });
      finished = true;
      break;
    }

    if (toolAction.action === "done") {
      if (writesPerformed === 0 && looksLikeModification && !nudgeUsed) {
        nudgeUsed = true;
        addMessage(
          "assistant",
          "⚠ Агент сказал «готово», но не внёс ни одного изменения. Прошу продолжить работу.",
          { isError: true },
        );
        history.push({
          role: "assistant",
          content: JSON.stringify(toolAction),
        });
        history.push({
          role: "user",
          content:
            "СТОП. Ты вернул done, но НЕ ВЫПОЛНИЛ НИ ОДНОГО изменения (не было apply_patch или write_file). " +
            "Задача требует изменить файл. Продолжай: используй list_dir/grep чтобы найти нужный файл, " +
            "затем apply_patch или write_file. НЕ ВОЗВРАЩАЙ done, пока реально не изменишь файл.",
        });
        idleStreak++;
        continue;
      }
      addMessage("assistant", toolAction.message || "Готово.");
      finished = true;
      break;
    }

    history.push({ role: "assistant", content: JSON.stringify(toolAction) });

    if (
      isWriteAction(toolAction) &&
      toolAction.path === getActiveFile() &&
      isDirty()
    ) {
      if (
        !autoApprove &&
        !confirm(
          `В файле ${getActiveFile()} есть несохранённые изменения. Сохранить и продолжить?`,
        )
      ) {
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
      const canProceed = confirm(
        `⚠ Агент хочет изменить ${toolAction.path} — часть самого AICH.\n\n` +
          `• Будет создан бэкап\n• После применения потребуется перезапуск (🔄)\n` +
          `• Если сломается — восстанавливать через .ai-backups или 📜 Историю\n\n` +
          `Режим «⚡ Авто» НЕ отключает это подтверждение — защита от самоповреждения.\n\nПродолжить?`,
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
    if (autoApprove) {
      allowed = showActionCardAuto(toolAction);
    } else {
      allowed = await showActionCard(toolAction);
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
    });
    stopProgressTimer();
    let resultText;
    if (execRes.ok) {
      resultText =
        "РЕЗУЛЬТАТ " +
        toolAction.action +
        ":\n" +
        String(execRes.data).slice(0, 4000);
      updateCardStatus(toolAction, "done", String(execRes.data).slice(0, 300));
      if (isWriteAction(toolAction)) writesPerformed++;
      if (isCriticalSelfEdit(toolAction)) {
        projectProgressEl.textContent =
          "⚠ Изменён " + toolAction.path + " — требуется перезапуск (🔄)";
      }
    } else {
      resultText = "ОШИБКА " + toolAction.action + ": " + execRes.data;
      updateCardStatus(
        toolAction,
        "done",
        "Ошибка: " + String(execRes.data).slice(0, 300),
      );
      // Если патч упал — сбрасываем прогресс, чтобы агент не зацикливался на немедленной перегенерации
      if (toolAction.action === "apply_patch") {
        recentKeys.length = 0;
      }
    }
    history.push({ role: "user", content: resultText });

    if (isWriteAction(toolAction) && toolAction.path) {
      const tabIdx = openTabs.findIndex((t) => t.path === toolAction.path);
      if (tabIdx >= 0) {
        try {
          const readRes = await window.ipcCall("read-file", {
            root: currentRoot,
            path: toolAction.path,
          });
          if (readRes.ok) {
            openTabs[tabIdx].content = readRes.data;
            openTabs[tabIdx].isDirty = false;
            if (tabIdx === activeTabIndex) {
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

    const key = `${toolAction.action}:${toolAction.path || toolAction.pattern || ""}`;
    recentKeys.push(key);
    if (recentKeys.length > 10) recentKeys.shift();

    if (isWriteAction(toolAction) && execRes.ok) {
      lastProgressStep = step;
      idleStreak = 0;
    } else {
      idleStreak++;
    }
  }

  stopProgressTimer();
  if (stopReason) {
    addMessage("assistant", "⏹ " + stopReason, { isError: true });
  }
  agentRunning = false;
  setBusy(false);
  projectProgressEl.textContent = "";
  chatInputEl.focus();
  saveState();
}
