// sources/js/agent-run-guards.js
// Защиты, лимиты и стратегии цикла агента:
//   • hard limits (шаги / таймаут / серия ошибок)
//   • пинки: «шаги без записи», «слишком много чтений», «застой»
//   • loop detection по повторяющимся ключам действий
//   • детектор зацикливания на кэше (question-задачи)
//   • классификатор «модель отказывается» (isRefusalMessage)
//
// Все guard-функции принимают ctx (общее состояние runAgent) и возвращают
// сигнал:
//   "ok"       — можно продолжать выполнение шага
//   "continue" — прервать текущую итерацию и перейти к следующей
//   "stop"     — выйти из while-цикла (ctx.stopReason уже заполнен)
// checkHardLimits возвращает true, если сработал лимит (аналог "stop").
// isRefusalMessage — чистая функция без состояния.

function isRefusalMessage(msg) {
  const lowerMsg = String(msg || "").toLowerCase();
  return (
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
    lowerMsg.includes("без доступа")
  );
}

// Возвращает true, если нужно остановиться (ctx.stopReason уже записан).
function checkHardLimits(ctx) {
  if (ctx.step >= ctx.HARD_LIMIT) {
    ctx.stopReason = `Достигнут потолок шагов (${ctx.HARD_LIMIT}).`;
    return true;
  }
  if (Date.now() - ctx.startedAt > ctx.TIME_BUDGET_MS) {
    ctx.stopReason = `Таймаут агента (${Math.round(ctx.TIME_BUDGET_MS / 60000)} мин).`;
    return true;
  }
  if (ctx.consecutiveErrors >= ctx.MAX_CONSECUTIVE_ERRORS) {
    ctx.stopReason = `Агент получил ${ctx.consecutiveErrors} ошибок подряд без успеха.`;
    return true;
  }
  return false;
}

// Детектор зацикливания на кэше (для question-задач).
// Сервер отдаёт повторное чтение как success + предупреждение
// ("ПОВТОРНОЕ ЧТЕНИЕ ... из кэша"), модель его игнорирует и читает снова.
// Считаем такие чтения в ctx.cachedDuplicateReadsTotal; после 6 → стоп.
// Раньше порог был 3 — слишком агрессивно: агент после 3–4 чтений одного
// фрагмента (даже в разных offset, если считалось через fromCache) стопился
// и не успевал дать ответ (см. лог: стоп на index.js:0 на первом же шаге
// нового сообщения — fileReadCount восстанавливался из памяти).
// Для modify-задач не срабатывает (isQuestionTask=false).
function guardNoProgress(ctx) {
  if (
    ctx.isQuestionTask &&
    ctx.cachedDuplicateReadsTotal &&
    ctx.cachedDuplicateReadsTotal >= 6
  ) {
    ctx.stopReason =
      `Агент зациклился: ${ctx.cachedDuplicateReadsTotal} раз(а) получил ` +
      `файлы из кэша (повторное чтение уже прочитанного). ` +
      `Ответ так и не дан. Прочитано фрагментов: ${ctx.readFragments.size}.`;
    return "stop";
  }
  return "ok";
}

function guardStepsWithoutWrite(ctx) {
  if (
    ctx.stepsWithoutWrite < ctx.effectiveMaxStepsWithoutWrite ||
    ctx.writesPerformed !== 0
  ) {
    return "ok";
  }
  if (ctx.nudgeCount < ctx.effectiveMaxNudges) {
    ctx.nudgeCount++;
    ctx.updateLog(
      `⚠️ ${ctx.stepsWithoutWrite} шагов без записи. Требую план + действие. Пинок ${ctx.nudgeCount}/${ctx.effectiveMaxNudges}.`,
    );
    ctx.history.push({
      role: "user",
      content: ctx.isQuestionTask
        ? `🚨 Ты сделал ${ctx.stepsWithoutWrite} шагов, но так и не вернул ответ. ` +
          `ХВАТИТ ЧИТАТЬ. СЕЙЧАС ЖЕ верни done с ${ctx.isPlanTask ? "планом" : "ответом"}: "${ctx.task}"`
        : `🚨 Ты сделал ${ctx.stepsWithoutWrite} шагов (read/grep/list_dir) и НЕ СДЕЛАЛ НИ ОДНОГО ИЗМЕНЕНИЯ.\n\n` +
          `СЕЙЧАС ЖЕ:\n` +
          `1. В reasoning сформулируй КОРОТКИЙ ПЛАН: какие файлы менять и что именно (1–2 предложения на файл).\n` +
          `2. Следующим действием вызови apply_patch или write_file для ПЕРВОГО пункта плана.\n` +
          `3. Если задача требует только чтения — верни done с ответом.\n\n` +
          `НЕ ЧИТАЙ БОЛЬШЕ ФАЙЛОВ. У тебя уже достаточно информации в контексте.`,
    });
    ctx.stepsWithoutWrite = 0;
    ctx.recentKeys.length = 0;
    return "continue";
  }
  ctx.stopReason = ctx.isQuestionTask
    ? `Агент ${ctx.stepsWithoutWrite} шагов не возвращал ответ.`
    : `Агент ${ctx.stepsWithoutWrite} шагов не делал изменений.`;
  return "stop";
}

function guardTotalReads(ctx) {
  if (
    ctx.totalReads < ctx.effectiveMaxTotalReads ||
    ctx.writesPerformed !== 0
  ) {
    return "ok";
  }
  if (ctx.nudgeCount < ctx.effectiveMaxNudges) {
    ctx.nudgeCount++;
    ctx.updateLog(
      `⚠️ Прочитано ${ctx.totalReads} фрагментов. Требую действие. Пинок ${ctx.nudgeCount}/${ctx.effectiveMaxNudges}.`,
    );
    ctx.history.push({
      role: "user",
      content: ctx.isQuestionTask
        ? `🚨 Ты прочитал уже ${ctx.totalReads} фрагментов. ХВАТИТ ЧИТАТЬ. ` +
          `СЕЙЧАС ЖЕ верни done с ${ctx.isPlanTask ? "планом" : "ответом"} ` +
          `на основе того, что уже прочитано: "${ctx.task}"`
        : `🚨 Ты прочитал уже ${ctx.totalReads} фрагментов и до сих пор НЕ СДЕЛАЛ НИ ОДНОГО ИЗМЕНЕНИЯ. ХВАТИТ ЧИТАТЬ. СЕЙЧАС ЖЕ используй apply_patch или write_file. Если задача требует только чтения — верни done с ответом.`,
    });
    ctx.totalReads = 0;
    ctx.recentKeys.length = 0;
    return "continue";
  }
  ctx.stopReason = ctx.isQuestionTask
    ? `Агент прочитал ${ctx.totalReads} фрагментов, но так и не вернул ответ.`
    : `Агент прочитал ${ctx.totalReads} фрагментов, но ничего не изменил.`;
  return "stop";
}

function guardIdleStreak(ctx) {
  // Для question-задач чтение — это прогресс, а не простой.
  // (В agent-run.js idleStreak для них и не инкрементируется — это
  // дополнительная страховка.)
  if (ctx.isQuestionTask) return "ok";
  if (ctx.idleStreak < ctx.effectiveIdleLimit) return "ok";
  if (ctx.nudgeCount < ctx.effectiveMaxNudges) {
    ctx.nudgeCount++;
    ctx.updateLog(
      `⚠️ ${ctx.idleStreak} шагов без изменений. Пинок ${ctx.nudgeCount}/${ctx.effectiveMaxNudges}.`,
    );
    ctx.history.push({
      role: "user",
      content: `🚨 Ты сделал ${ctx.idleStreak} шагов без реальных изменений. Если задача требует изменения файла — СЕЙЧАС ЖЕ используй apply_patch или write_file. Если задача была только на чтение — верни done с ответом.`,
    });
    ctx.idleStreak = 0;
    ctx.recentKeys.length = 0;
    return "continue";
  }
  ctx.stopReason = `Агент ${ctx.effectiveIdleLimit} шагов ничего не менял.`;
  return "stop";
}

function guardRepeatedFragments(ctx) {
  // Порог 8 (MAX_FRAGMENT_READS) для всех задач. Раньше для question-задач
  // было 3, но это приводило к раннему стопу после 3 чтений одного
  // фрагмента (в т.ч. на первом же шаге нового сообщения, если счётчик
  // восстанавливался из памяти сессии — см. фикс в agent-run.js).
  const threshold = ctx.MAX_FRAGMENT_READS;
  const repeatedFragments = Object.entries(ctx.fileReadCount).filter(
    ([_, c]) => c >= threshold,
  );
  if (!repeatedFragments.length || ctx.writesPerformed !== 0) return "ok";
  const [fragment, count] = repeatedFragments[0];
  ctx.stopReason = ctx.isQuestionTask
    ? `Фрагмент "${fragment}" прочитан ${count} раз(а), но ответ так и не дан.`
    : `Фрагмент "${fragment}" прочитан ${count} раз(а), но ни одного изменения.`;
  return "stop";
}

function guardLoopDetection(ctx) {
  if (ctx.recentKeys.length < AGENT_LOOP_WINDOW) return "ok";
  const tail = ctx.recentKeys.slice(-AGENT_LOOP_WINDOW);
  if (!tail.every((k) => k === tail[0])) return "ok";

  const isReadSameFile = tail[0].startsWith("read_file:");
  if (isReadSameFile && ctx.nudgeCount < ctx.effectiveMaxNudges) {
    ctx.nudgeCount++;
    const file = tail[0].split(":")[1];
    ctx.updateLog(
      `⚠️ Зацикливание на read_file("${file}"). Пинок ${ctx.nudgeCount}/${ctx.effectiveMaxNudges}.`,
    );
    ctx.history.push({
      role: "user",
      content: `🚨 Ты несколько раз подряд читаешь "${file}". НЕ ЧИТАЙ СНОВА через read_file. Используй recall_file или переходи к apply_patch.`,
    });
    ctx.recentKeys.length = 0;
    return "continue";
  }
  ctx.stopReason = `Зацикливание на "${tail[0]}".`;
  return "stop";
}
