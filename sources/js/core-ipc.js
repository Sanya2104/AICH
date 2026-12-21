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

    // Центральная обработка ошибок для всех IPC вызовов
    try {
      timerId = setTimeout(() => {
        cleanup();
        resolve({ ok: false, data: `IPC тайм-аут (${timeoutMs}мс)` });
      }, timeoutMs);
      pending.set(id, {
        resolve,
        timeout: timerId,
        cleanup,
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

window.onIpcProgress = (id, phase, msg) => {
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
