// sources/js/core-ipc.js
// IPC-мост ядро ↔ WebView2: ipcCall, onIpcResponse, onIpcProgress.
// ipcCall(action, payload, { onProgress }) — третий аргумент опционально,
// для стриминга (stream-дельты приходят через onProgress(phase, msg)).

window.ipcCall = (action, payload = {}, opts = {}) =>
  new Promise((resolve) => {
    const id = ++msgId;
    const rawTimeout = opts && opts.timeout;
    const timeoutMs =
      Number.isFinite(rawTimeout) && rawTimeout > 0 ? rawTimeout : 120000;

    let timerId = null;
    const cleanup = () => {
      if (timerId) {
        clearTimeout(timerId);
        timerId = null;
      }
      pending.delete(id);
    };
    // Idle-таймаут: любой прогресс по этому вызову сбрасывает таймер.
    // Иначе абсолютный лимит убивал длинные стримы (>2 мин) и полный
    // анализ, хотя сервер жив и работает.
    // ВАЖНО: таймер создаётся ВСЕГДА (в т.ч. первый раз). Раньше здесь
    // стоял ранний `if (!timerId) return;` — из-за него первичный таймер
    // никогда не ставился, restartTimer был no-op, и ipcCall висел
    // вечно, если сервер не ответил (анализ «подвисал» без ошибки).
    const restartTimer = () => {
      if (timerId) clearTimeout(timerId);
      timerId = setTimeout(() => {
        cleanup();
        resolve({ ok: false, data: `IPC тайм-аут (${timeoutMs}мс без прогресса)` });
      }, timeoutMs);
    };

    // Центральная обработка ошибок для всех IPC вызовов
    try {
      restartTimer();
      pending.set(id, {
        resolve,
        timeout: timerId,
        cleanup,
        restartTimer,
        // cancelable: ожидание, которое разрывается кнопкой «Стоп»
        // (чатовые запросы: ask / analyze). Plugin-вызовы не помечаем.
        cancelable: !!(opts && opts.cancelable),
        onProgress:
          typeof opts.onProgress === "function" ? opts.onProgress : null,
      });
      window.ipc.postMessage(JSON.stringify({ id, action, payload }));
    } catch (e) {
      console.error("[ipcCall] unhandled error:", e);
      cleanup();
      resolve({ ok: false, data: `IPC ошибка: ${e.message}` });
    }
  });

window.onIpcResponse = (id, ok, data) => {
  const item = pending.get(id);
  if (item) {
    if (typeof item.cleanup === "function") {
      item.cleanup();
    } else {
      clearTimeout(item.timeout);
      pending.delete(id);
    }
    item.resolve({ ok, data });
  }
};

// Локальная отмена чатовых ожиданий («Стоп»). Серверный abort уходит
// отдельным cancel-job, но если сервер не ответил (завис/упал) — клиент
// ждал бы вечно. Этот вызов разрывает ТОЛЬКО cancelable-ожидания
// (ask / analyze), не трогая plugin-задачи (terminal, logcat, …).
window.ipcAbortPending = () => {
  let n = 0;
  for (const [id, item] of Array.from(pending.entries())) {
    if (!item || !item.cancelable) continue;
    try {
      if (typeof item.cleanup === "function") item.cleanup();
      else {
        clearTimeout(item.timeout);
        pending.delete(id);
      }
    } catch {}
    n++;
    try {
      item.resolve({
        ok: false,
        data: "ОТМЕНЕНО пользователем",
        __cancelled: true,
      });
    } catch {}
  }
  return n;
};

window.onIpcProgress = (id, phase, msg) => {
  const item0 = pending.get(id);
  // Любой прогресс = задача жива: сбрасываем idle-таймер ipcCall.
  if (item0 && typeof item0.restartTimer === "function") {
    try {
      item0.restartTimer();
    } catch {}
  }
  // Служебная фаза сервера: finish_reason=length — ответ оборван по лимиту
  // токенов. runChatRequest ловит её через onProgress и запускает
  // авто-продолжение; если обработчик не подписан (regenerate и т.п.) —
  // обычный показ подсказки в progressLog.
  if (phase === "truncated") {
    if (item0 && typeof item0.onProgress === "function") {
      try {
        item0.onProgress("truncated", msg);
      } catch {}
      return;
    }
    const idx = chatHistory.findIndex(
      (m) => m && m.role === "assistant" && m.isPending,
    );
    if (idx >= 0) {
      const m = chatHistory[idx];
      if (!m.progressLog) m.progressLog = [];
      m.progressLog.push({ phase: "note", text: "⚠ Ответ обрезан." });
      if (typeof replaceMessageAt === "function") replaceMessageAt(idx, m);
    }
    return;
  }
  // Плагинные фазы (terminal-output, logcat-output, npm-output, …)
  if (
    window.AICH &&
    window.AICH.plugins &&
    typeof window.AICH.plugins.handleProgress === "function"
  ) {
    if (window.AICH.plugins.handleProgress(phase, id, msg)) return;
  }

  // Кастомный onProgress для этого IPC-вызова (стриминг дельт).
  const item = pending.get(id);
  if (item && item.onProgress) {
    try {
      item.onProgress(phase, msg);
    } catch (e) {
      console.warn("[ipc] onProgress error:", e);
    }
  }

  // Стриминговые дельты — не шаги, в progressLog не пишем.
  if (phase === "stream") return;

  // Fallback: прогресс в чате / projectProgress.
  if (projectProgressEl) projectProgressEl.textContent = msg;

  for (let i = chatHistory.length - 1; i >= 0; i--) {
    const m = chatHistory[i];
    if (m.role === "assistant" && m.isPending) {
      if (!m.progressLog) m.progressLog = [];
      const last = m.progressLog[m.progressLog.length - 1];
      if (last && last.text === msg) return;
      m.progressLog.push({ phase, text: msg });
      if (m.progressLog.length > 500) m.progressLog.shift();
      if (typeof replaceMessageAt === "function") {
        replaceMessageAt(i, m);
      }
      break;
    }
  }
};
