// sources/js/agent-run.js
// Цикл агента: retry, самокоррекция, обрезка контекста, детекторы,
// ЖЁСТКИЙ блок-гард для задач-документации, детектор "перезаписи без изменений".

function trimHistoryForModel(history, maxChars) {
  let total = 0;
  for (const m of history) total += (m.content || "").length;
  if (total <= maxChars) return history;

  const toolResultIndices = [];
  for (let i = 0; i < history.length; i++) {
    const m = history[i];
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
      toolResultIndices.push(i);
    }
  }

  const KEEP_FULL = 1;
  const toTrim = toolResultIndices.slice(0, -KEEP_FULL);
  if (!toTrim.length) return history;

  const trimmed = history.slice();
  for (const idx of toTrim) {
    const len = (trimmed[idx].content || "").length;
    trimmed[idx] = {
      ...trimmed[idx],
      content: `[РАНЕЕ ПРОЧИТАНО — обрезано, ${len} симв.]`,
    };
  }
  return trimmed;
}

async function runAgent(task, preferredProvider) {
  addMessage("user", task);
  chatInputEl.value = "";
  resizeChatInput();
  setBusy(true);
  agentRunning = true;

  let stopReason = null;

  try {
    const looksLikeModification =
      /добав|измен|пропиш|созда|удал|замен|исправ|почин|рефактор|переимен|встав|запиш|обнови|актуализируй/i.test(
        task,
      );

    const targetFileMatch = task.match(
      /([a-zA-Z0-9_.\-/]+\.(?:md|markdown|json|html|css|js|mjs|ts|py|java|yml|yaml|txt|xml|sh|bat|ps1|rst))/i,
    );
    const targetFile = targetFileMatch ? targetFileMatch[1] : null;

    const isDocTarget =
      !!targetFile && /\.(md|markdown|txt|rst)$/i.test(targetFile);

    const autoApprove = getAutoApprove();
    const HARD_LIMIT = getAgentHardLimit();
    const BASE_LIMIT = looksLikeModification
      ? Math.min(AGENT_BASE_STEPS, HARD_LIMIT)
      : HARD_LIMIT;
    const IDLE_LIMIT = looksLikeModification
      ? Math.min(AGENT_IDLE_LIMIT, HARD_LIMIT)
      : HARD_LIMIT;
    const TIME_BUDGET_MS = Math.max(
      180_000,
      Math.min(480_000, HARD_LIMIT * 6000),
    );
    const READ_ONLY_LIMIT = isDocTarget ? 2 : 6;
    const MAX_RETRY_PER_ACTION = 3;
    const MAX_CONSECUTIVE_ERRORS = 6;
    const MAX_DOC_VIOLATIONS = 2;
    const MAX_STEP_RETRIES = 2;

    const startedAt = Date.now();
    const fileMap = currentFiles
      .slice(0, 60)
      .map((f) => f.path)
      .join("\n");
    const fileMapBlock = currentFiles.length
      ? `\n\nФайлы проекта (${currentFiles.length}${currentFiles.length > 60 ? ", первые 60" : ""}):\n${fileMap}`
      : '\n\n(Проект пуст — начни с list_dir("."))';

    let focusHint = "";
    if (isDocTarget) {
      focusHint =
        `\n\n★★★★★ СПЕЦИАЛЬНОЕ ПРАВИЛО: обновление ДОКУМЕНТАЦИИ "${targetFile}" ★★★★★\n` +
        `ПОРЯДОК ДЕЙСТВИЙ (строго!):\n` +
        `  1. read_file("${targetFile}") — ОДИН раз\n` +
        `  2. (опционально) read_file("package.json") — чтобы узнать версию и зависимости\n` +
        `  3. write_file("${targetFile}", "новое_содержимое") — СРАЗУ на следующем шаге\n` +
        `  4. done\n\n` +
        `❌ КАТЕГОРИЧЕСКИ ЗАПРЕЩЕНО читать: index.js, sources/*, src/*, node_modules/*, ЛЮБЫЕ другие файлы (кроме package.json).\n` +
        `❌ КАТЕГОРИЧЕСКИ ЗАПРЕЩЕНО делать grep, list_dir.\n` +
        `🚨 ЛЮБАЯ попытка прочитать не-"${targetFile}" (и не package.json) = принудительная остановка задачи.\n\n` +
        `✅ Если README кажется актуальным — ВСЁ РАВНО перепиши его. Добавь разделы 'Архитектура', 'Технологии', 'Примеры использования', 'FAQ', уточни существующие пункты, приведи примеры команд.\n` +
        `❌ ЗАПРЕЩЕНО перезаписывать файл ТЕМИ ЖЕ ДАННЫМИ. Если после write_file длина не изменилась — это ПРОВАЛ.\n` +
        `❌ Возврат done с 'изменений нет' = ПРОВАЛ задачи. Ты ОБЯЗАН изменить файл.`;
    } else if (targetFile) {
      focusHint =
        `\n\n★★★ ФОКУС ЗАДАЧИ: целевой файл "${targetFile}".\n` +
        `ПОРЯДОК ДЕЙСТВИЙ:\n` +
        `1. read_file("${targetFile}")\n` +
        `2. (опционально) 1-2 связанных файла для контекста\n` +
        `3. apply_patch ИЛИ write_file\n` +
        `4. done\n\n` +
        `НЕ ИССЛЕДУЙ ВЕСЬ ПРОЕКТ. Твоя цель — ВНЕСТИ ИЗМЕНЕНИЕ.`;
    }

    const history = [
      {
        role: "user",
        content:
          "Задача: " +
          task +
          fileMapBlock +
          focusHint +
          (getActiveFile() ? `\n\nОткрытый файл: ${getActiveFile()}` : ""),
      },
    ];

    let step = 0;
    let finished = false;
    let writesPerformed = 0;
    let nudgeUsed = false;
    let readOnlyNudgeUsed = 0;
    let emptyDoneNudged = false;
    let idleStreak = 0;
    let readOnlyStreak = 0;
    let lastProgressStep = 0;
    let consecutiveErrors = 0;
    let docViolations = 0;
    let stepRetries = 0;
    let targetFileOriginalLength = null;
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
      if (looksLikeModification && step >= BASE_LIMIT) {
        const recentProgress = lastProgressStep > step - AGENT_PROGRESS_WINDOW;
        if (!recentProgress) {
          stopReason = `Остановлен на ${step} шагах: последние ${AGENT_PROGRESS_WINDOW} не дали изменений.`;
          break;
        }
      }
      if (consecutiveErrors >= MAX_CONSECUTIVE_ERRORS) {
        stopReason = `Агент получил ${consecutiveErrors} ошибок подряд без успеха.`;
        break;
      }

      if (looksLikeModification && readOnlyStreak >= READ_ONLY_LIMIT) {
        if (readOnlyNudgeUsed === 0) {
          readOnlyNudgeUsed = 1;
          addMessage(
            "assistant",
            `⚠ Агент прочитал ${readOnlyStreak} файлов подряд, но не внёс изменений. Последний шанс перейти к правкам.`,
            { isError: true },
          );
          const targetInfo = targetFile
            ? `Целевой файл "${targetFile}" уже прочитан. `
            : "";
          history.push({
            role: "user",
            content:
              `🚨 ВНИМАНИЕ! Ты прочитал ${readOnlyStreak} файлов подряд, но НЕ ВНЁС НИ ОДНОГО ИЗМЕНЕНИЯ. ` +
              targetInfo +
              `У тебя УЖЕ ВСЯ необходимая информация. ` +
              `СЕЙЧАС ЖЕ используй apply_patch или write_file. ` +
              `Если задача была только на чтение — верни done с ответом. ` +
              `ЕЩЁ ОДНО ЧТЕНИЕ = ЗАДАЧА БУДЕТ ОСТАНОВЛЕНА.`,
          });
          readOnlyStreak = 0;
          continue;
        } else {
          stopReason = `Модель прочитала ${readOnlyStreak + READ_ONLY_LIMIT} файлов подряд и не внесла изменений.`;
          break;
        }
      }

      if (looksLikeModification && idleStreak >= IDLE_LIMIT) {
        if (!nudgeUsed) {
          nudgeUsed = true;
          addMessage(
            "assistant",
            "⚠ Агент долго изучает файлы, но не вносит изменения. Даю последний шанс.",
            { isError: true },
          );
          history.push({
            role: "user",
            content: `🚨 Ты сделал ${idleStreak} шагов на чтение. СЕЙЧАС ЖЕ используй apply_patch или write_file.`,
          });
          idleStreak = 0;
          continue;
        } else {
          stopReason = `Агент ${IDLE_LIMIT} шагов ничего не менял.`;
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
      const limitLabel =
        step <= BASE_LIMIT
          ? `${step}/${BASE_LIMIT}`
          : `${step}/${HARD_LIMIT} (продлено)`;
      startProgressTimer(
        (autoApprove ? "⚡ " : "") + `Агент: шаг ${limitLabel}`,
      );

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

      if (!res.ok) {
        stopProgressTimer();
        const errMsg = String(res.data);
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
              `но результат уже на диске. ` +
              `Проверьте файл и историю проекта (📜).`,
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
      if (!toolAction || !toolAction.action) {
        addMessage("assistant", "Агент вернул некорректный ответ.", {
          isError: true,
        });
        finished = true;
        break;
      }

      // Клиентский блок-гард для документации
      if (isDocTarget && toolAction.action === "read_file") {
        const normTarget = targetFile.replace(/^\.\//, "");
        const normPath = (toolAction.path || "").replace(/^\.\//, "");
        const isTarget =
          normPath === normTarget || normPath.endsWith("/" + normTarget);
        const isAllowedExtra = /^package\.json$/i.test(normPath);

        if (!isTarget && !isAllowedExtra) {
          docViolations++;
          history.push({
            role: "assistant",
            content: JSON.stringify(toolAction),
          });

          if (docViolations >= MAX_DOC_VIOLATIONS) {
            stopReason =
              `Агент ${docViolations} раза проигнорировал правило: «задача — обновить "${targetFile}", читать можно только его (и package.json)». ` +
              `Попытки чтения: "${toolAction.path}". Задача остановлена.`;
            break;
          }

          addMessage(
            "assistant",
            `⚠ Агент пытается прочитать "${toolAction.path}" вместо правки "${targetFile}". Блокирую.`,
            { isError: true },
          );
          history.push({
            role: "user",
            content:
              `❌ ЗАПРЕЩЕНО ЧИТАТЬ "${toolAction.path}". ` +
              `Задача: обновить "${targetFile}". ` +
              `Ты уже прочитал "${targetFile}" — информации ДОСТАТОЧНО. ` +
              `СЕЙЧАС ЖЕ вызови write_file("${targetFile}", "новое_содержимое").`,
          });
          continue;
        }
      }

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

        const looksLikeModDone =
          /добав|измен|пропиш|созда|удал|замен|исправ|почин|рефактор|переимен|встав|запиш|обнови|актуализируй/i.test(
            task,
          );
        if (writesPerformed === 0 && looksLikeModDone && !nudgeUsed) {
          nudgeUsed = true;
          addMessage(
            "assistant",
            "⚠ Агент сказал «готово», но не внёс ни одного изменения.",
            { isError: true },
          );
          history.push({
            role: "assistant",
            content: JSON.stringify(toolAction),
          });
          history.push({
            role: "user",
            content:
              "СТОП. Ты вернул done, но НЕ ВЫПОЛНИЛ НИ ОДНОГО изменения. Используй apply_patch или write_file.",
          });
          idleStreak++;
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
            `• Будет создан бэкап\n• После применения потребуется перезапуск (🔄)\n\n` +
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
        const resultText =
          "РЕЗУЛЬТАТ " +
          toolAction.action +
          ":\n" +
          String(execRes.data).slice(0, 20000);

        // ★ Запоминаем исходную длину целевого файла при read_file
        if (
          isDocTarget &&
          toolAction.action === "read_file" &&
          toolAction.path === targetFile
        ) {
          const m = String(execRes.data).match(/\((\d+) симв\./);
          if (m) targetFileOriginalLength = parseInt(m[1], 10);
        }

        // ★ Проверка: write_file не изменил длину целевого файла?
        if (
          isDocTarget &&
          toolAction.action === "write_file" &&
          toolAction.path === targetFile
        ) {
          const m = String(execRes.data).match(/Символов: (\d+)\./);
          const newLen = m ? parseInt(m[1], 10) : null;
          if (
            newLen !== null &&
            targetFileOriginalLength !== null &&
            newLen === targetFileOriginalLength
          ) {
            updateCardStatus(
              toolAction,
              "done",
              "⚠ Перезаписано теми же данными (" + newLen + " симв.)",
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
                content:
                  `🚨 Ты перезаписал файл ТЕМИ ЖЕ ДАННЫМИ (длина не изменилась: ${newLen} симв.). ` +
                  `Это НЕ считается обновлением. ` +
                  `Перепиши "${targetFile}" с РЕАЛЬНЫМИ улучшениями: ` +
                  `добавь разделы 'Архитектура', 'Технологии', 'Примеры использования', 'FAQ', ` +
                  `уточни существующие пункты, приведи примеры команд. ` +
                  `НЕ копируй старый текст.`,
              });
              continue;
            } else {
              stopReason =
                "Агент дважды перезаписал файл без реальных изменений.";
              break;
            }
          }
        }

        updateCardStatus(
          toolAction,
          "done",
          String(execRes.data).slice(0, 300),
          true,
        );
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
        lastProgressStep = step;
        idleStreak = 0;
        readOnlyStreak = 0;
        readOnlyNudgeUsed = 0;
      } else if (
        toolAction.action === "read_file" ||
        toolAction.action === "list_dir" ||
        toolAction.action === "grep"
      ) {
        readOnlyStreak++;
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
