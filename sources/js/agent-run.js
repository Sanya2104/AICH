// sources/js/agent-run.js
// Цикл агента: retry, самокоррекция, обрезка контекста,
// защита от зацикливания и пустых done.
// Работает со структурированным ответом agentExecute: { text, meta }.

// ★ ФИКС: улучшенный алгоритм обрезки контекста.
//   Вместо того чтобы оставлять только последний результат инструмента,
//   мы сохраняем первый запрос (задачу) и последние 10 сообщений.
//   Промежуточные результаты инструментов заменяются на заглушки.
function trimHistoryForModel(history, maxChars) {
  let total = 0;
  for (const m of history) total += (m.content || "").length;
  if (total <= maxChars) return history;

  const result = [];
  const KEEP_END = 10; // Оставляем полностью последние 10 сообщений

  for (let i = 0; i < history.length; i++) {
    const m = history[i];

    // Всегда оставляем первое сообщение (задачу) и последние KEEP_END
    if (i === 0 || i >= history.length - KEEP_END) {
      result.push(m);
      continue;
    }

    // В середине — обрезаем длинные результаты инструментов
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

async function runAgent(task, preferredProvider) {
  addMessage("user", task);
  chatInputEl.value = "";
  resizeChatInput();
  setBusy(true);
  agentRunning = true;

  let stopReason = null;

  try {
    const autoApprove = getAutoApprove();
    const HARD_LIMIT = getAgentHardLimit();
    const TIME_BUDGET_MS = Math.max(
      180_000,
      Math.min(480_000, HARD_LIMIT * 6000),
    );
    const MAX_RETRY_PER_ACTION = 3;
    const MAX_CONSECUTIVE_ERRORS = 6;
    const MAX_STEP_RETRIES = 2;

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
    let emptyDoneNudged = false;
    let idleStreak = 0;
    let consecutiveErrors = 0;
    let stepRetries = 0;
    let sameContentNudgeUsed = false;
    const retryByKey = {};
    const recentKeys = [];
    const fileReadCount = {};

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

      if (idleStreak >= AGENT_IDLE_LIMIT) {
        if (!nudgeUsed) {
          nudgeUsed = true;
          addMessage(
            "assistant",
            "⚠ Агент долго изучает файлы, но не вносит изменения. Даю последний шанс.",
            { isError: true },
          );
          history.push({
            role: "user",
            content: `🚨 Ты сделал ${idleStreak} шагов без реальных изменений. Если задача требует изменения файла — СЕЙЧАС ЖЕ используй apply_patch или write_file. Если задача была только на чтение — верни done с ответом.`,
          });
          idleStreak = 0;
          continue;
        } else {
          stopReason = `Агент ${AGENT_IDLE_LIMIT} шагов ничего не менял.`;
          break;
        }
      }

      const repeatedFiles = Object.entries(fileReadCount).filter(
        ([_, c]) => c >= 3,
      );
      if (repeatedFiles.length && writesPerformed === 0) {
        const [file, count] = repeatedFiles[0];
        stopReason = `Файл "${file}" прочитан ${count} раз(а), но ни одного изменения.`;
        break;
      }

      if (recentKeys.length >= AGENT_LOOP_WINDOW) {
        const tail = recentKeys.slice(-AGENT_LOOP_WINDOW);
        if (tail.every((k) => k === tail[0])) {
          const isReadSameFile = tail[0].startsWith("read_file:");
          if (isReadSameFile && !nudgeUsed) {
            nudgeUsed = true;
            const file = tail[0].split(":")[1];
            addMessage(
              "assistant",
              `⚠ Агент зациклился на read_file("${file}").`,
              { isError: true },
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

      // ★ Применяем новую агрессивную обрезку контекста
      const trimmedHistory = trimHistoryForModel(
        history,
        AGENT_CONTEXT_CHARS_LIMIT,
      );

      const res = await window.ipcCall("agent-step", {
        root: currentRoot,
        history: trimmedHistory,
        preferredProvider,
        thinking: getThinking(),
      });

      // ★ ФИКС: проверка res.ok и наличия data.action
      if (!res.ok || !res.data || !res.data.action) {
        stopProgressTimer();
        const errMsg = String(
          res.ok ? "Некорректный ответ от агента" : res.data,
        );
        const isCancelled = /отменено/i.test(errMsg);
        const isProvidersDown =
          /Все AI-провайдеры недоступны|таймаут|402|429|413|503|502/i.test(
            errMsg,
          );

        if (isCancelled) {
          addMessage("assistant", "Агент остановлен пользователем.", {
            isError: true,
          });
          finished = true;
          break;
        }

        if (isProvidersDown && stepRetries < MAX_STEP_RETRIES) {
          stepRetries++;
          const wait = stepRetries === 1 ? 6000 : 12000;
          addMessage(
            "assistant",
            `⚠ Провайдеры заняты. Жду ${wait / 1000}с и повторяю (${stepRetries}/${MAX_STEP_RETRIES})…`,
            { isError: true },
          );
          await new Promise((r) => setTimeout(r, wait));
          step--;
          continue;
        }

        if (writesPerformed > 0) {
          addMessage(
            "assistant",
            `✅ Изменения сохранены (${writesPerformed} операций записи). ` +
              `Финальный ответ модели не получен из-за временных лимитов провайдеров, ` +
              `но результат уже на диске.`,
          );
          finished = true;
          break;
        }

        addMessage("assistant", "Ошибка агента: " + errMsg, { isError: true });
        finished = true;
        break;
      }

      stopProgressTimer();
      stepRetries = 0;

      const toolAction = res.data.action;
      const agentReasoning = res.data.reasoning || "";

      if (toolAction.action === "done") {
        const emptyMessage = !String(toolAction.message || "").trim();
        if (emptyMessage && !emptyDoneNudged) {
          emptyDoneNudged = true;
          addMessage("assistant", "⚠ Агент вернул «готово» без описания.", {
            isError: true,
          });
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
        addMessage("assistant", toolAction.message || "Готово.");
        finished = true;
        break;
      }

      if (toolAction.action === "read_file" && toolAction.path) {
        fileReadCount[toolAction.path] =
          (fileReadCount[toolAction.path] || 0) + 1;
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
            `• После применения потребуется перезапуск (🔄)\n\n` +
            `Режим «⚡ Авто» НЕ отключает это подтверждение.\n\nПродолжить?`,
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
      });
      stopProgressTimer();

      if (execRes.ok) {
        const execData = execRes.data || {};
        const execText = String(execData.text || "");
        const execMeta = execData.meta || {};
        const resultText =
          "РЕЗУЛЬТАТ " + toolAction.action + ":\n" + execText.slice(0, 20000);

        if (
          toolAction.action === "write_file" &&
          execMeta.oldLength != null &&
          execMeta.newLength === execMeta.oldLength
        ) {
          updateCardStatus(
            toolAction,
            "done",
            "⚠ Перезаписано теми же данными (" + execMeta.newLength + " симв.)",
            false,
          );
          history.push({ role: "user", content: resultText });
          if (!sameContentNudgeUsed) {
            sameContentNudgeUsed = true;
            nudgeUsed = true;
            addMessage(
              "assistant",
              "⚠ Файл перезаписан теми же данными. Требую реальные изменения.",
              { isError: true },
            );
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
        if (isWriteAction(toolAction)) writesPerformed++;
        if (isCriticalSelfEdit(toolAction)) {
          projectProgressEl.textContent =
            "⚠ Изменён " + toolAction.path + " — требуется перезапуск (🔄)";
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
          strategyHint = `\n\n⚠ ПОПЫТКА ${attempt}/${MAX_RETRY_PER_ACTION}. Проанализируй ошибку и попробуй СНОВА.`;
        } else if (attempt === 2) {
          let alternative = "";
          if (toolAction.action === "apply_patch") {
            alternative = `\n\n🔄 СМЕНИ СТРАТЕГИЮ: apply_patch не работает. Используй write_file.`;
          } else if (toolAction.action === "write_file") {
            alternative = `\n\n🔄 СМЕНИ СТРАТЕГИЮ: write_file даёт синтаксическую ошибку. Исправь код и отправь снова.`;
          } else if (toolAction.action === "read_file") {
            alternative = `\n\n🔄 СМЕНИ СТРАТЕГИЮ: read_file не работает. Используй list_dir или grep.`;
          }
          strategyHint = `\n\n⚠ ПОПЫТКА ${attempt}/${MAX_RETRY_PER_ACTION}.${alternative}`;
        } else {
          strategyHint = `\n\n🚨 ПОСЛЕДНЯЯ ПОПЫТКА (${attempt}/${MAX_RETRY_PER_ACTION}). Используй совершенно другой подход.`;
        }

        addMessage(
          "assistant",
          `⚠ Ошибка "${toolAction.action}" (попытка ${attempt}/${MAX_RETRY_PER_ACTION}).`,
          { isError: true },
        );
        history.push({
          role: "user",
          content: `ОШИБКА ${toolAction.action}: ${errText}${strategyHint}`,
        });

        if (toolAction.action === "apply_patch") {
          recentKeys.length = 0;
        }
        continue;
      }

      // Синхронизация открытых вкладок с диском.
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
                addMessage(
                  "assistant",
                  `⚠ ${toolAction.path}: файл изменён агентом, но в редакторе ` +
                    `(${wasActive ? "активном" : "в фоне"}) есть несохранённые правки. ` +
                    `Редактор НЕ перезагружен — сохраните свои изменения или перечитайте файл вручную.`,
                  { isError: true },
                );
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
      } else {
        key += `:${toolAction.path || ""}`;
      }

      recentKeys.push(key);
      if (recentKeys.length > 10) recentKeys.shift();

      if (isWriteAction(toolAction) && execRes.ok) {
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
      addMessage("assistant", "⏹ " + stopReason, { isError: true });
    }
  } catch (e) {
    addMessage("assistant", "Критическая ошибка агента: " + (e.message || e), {
      isError: true,
    });
    console.error("runAgent crashed:", e);
  } finally {
    stopProgressTimer();
    agentRunning = false;
    setBusy(false);
    projectProgressEl.textContent = "";
    chatInputEl.focus();
    saveState();
    playNotificationSound();
  }
}
