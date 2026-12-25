// sources/js/agent-run-queue.js
// Очередь дополнительных сообщений пользователя (window.agentMessageQueue),
// полученных во время работы агента. В начале каждого шага очередь
// вливается в ctx.history, чтобы модель видела новую информацию.
// Используется в agent-run.js.

// Забирает все накопленные сообщения из очереди и пушит их в ctx.history.
// Возвращает количество обработанных сообщений.
function drainAgentMessageQueue(ctx) {
  if (
    !Array.isArray(window.agentMessageQueue) ||
    !window.agentMessageQueue.length
  ) {
    return 0;
  }
  // Нативный tool-calling: не вливаем дополнения в середину пары
  // assistant(tool_calls)/tool — только после закрытия tool-цикла
  // (перед следующим запросом ассистента). Иначе протокол OpenAI рвётся.
  const last = ctx.history[ctx.history.length - 1];
  if (last && last.role === "assistant" && Array.isArray(last.tool_calls)) {
    return 0; // повторим на следующем шаге, очередь не очищаем
  }
  let count = 0;
  for (const q of window.agentMessageQueue) {
    let body = `📨 ДОПОЛНЕНИЕ ОТ ПОЛЬЗОВАТЕЛЯ (получено во время твоей работы; учти в своих дальнейших действиях и планах):\n${q.text}`;
    // Вложения к дополнению (если были): агент прочитает их через read_file.
    if (Array.isArray(q.files) && q.files.length) {
      body +=
        "\n\nПрикреплённые файлы (прочитай через read_file, если нужны для задачи):\n" +
        q.files.join("\n");
    }
    ctx.history.push({
      role: "user",
      content: body,
    });
    if (q.msgRef) {
      q.msgRef.isQueued = false;
      const qIdx = chatHistory.indexOf(q.msgRef);
      if (qIdx >= 0) replaceMessageAt(qIdx, q.msgRef);
    }
    if (typeof ctx.updateLog === "function") {
      ctx.updateLog(
        `📨 Получено доп. сообщение: "${String(q.text).slice(0, 80)}"`,
      );
    }
    count++;
  }
  window.agentMessageQueue.length = 0;
  return count;
}

// Снимает пометку «в очереди» со всех оставшихся сообщений и очищает очередь.
// Вызывается в finally цикла runAgent().
function clearAgentMessageQueue() {
  if (
    !Array.isArray(window.agentMessageQueue) ||
    !window.agentMessageQueue.length
  ) {
    return;
  }
  for (const q of window.agentMessageQueue) {
    if (q.msgRef) q.msgRef.isQueued = false;
  }
  window.agentMessageQueue.length = 0;
}

function hasPendingQueuedMessages() {
  return (
    Array.isArray(window.agentMessageQueue) &&
    window.agentMessageQueue.length > 0
  );
}
