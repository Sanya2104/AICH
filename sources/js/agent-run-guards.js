// sources/js/agent-run-guards.js
// Защиты цикла агента v2 — минимальные.
//
// В новой архитектуре («как часы») убраны все жёсткие guard-стопы:
//   guardNoProgress, guardStepsWithoutWrite, guardTotalReads,
//   guardIdleStreak, guardRepeatedFragments, guardLoopDetection.
// Они душили агента пинками и стопами на «кажущихся» зацикливаниях.
//
// Осталось только:
//   • checkHardLimits — мягкий потолок шагов + таймаут + подряд ошибок.
//
// Остальные защиты перенесены в resilient-цикл agent-run.js:
//   • повторное чтение → не стоп, просто read_file вернёт предупреждение
//     сервера (agent-tools.js), модель сама решит;
//   • ошибки → retry до 3 на действие, потом пропуск;
//   • не-JSON ответ → один мягкий push в историю.

// Мягкий потолок: шаги + таймаут + подряд ошибок. Возвращает true,
// если нужно остановиться (ctx.stopReason уже записан).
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