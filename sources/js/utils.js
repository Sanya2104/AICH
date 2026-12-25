// sources/js/utils.js
// Единые утилиты. Используется всеми модулями (2.1 — убираем дубли).
// Подключается ПЕРЕД plugin-registry.js в index.html.

(function () {
  "use strict";

  const Utils = {};

  // ─── HTML-эскейпинг ───
  Utils.escapeHtml = function escapeHtml(s) {
    return String(s ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;");
  };
  Utils.escapeAttr = function escapeAttr(s) {
    return String(s ?? "")
      .replace(/&/g, "&amp;")
      .replace(/"/g, "&quot;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;");
  };
  Utils.escapeHtmlFull = function escapeHtmlFull(s) {
    return String(s ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  };

  // ─── Hash ───
  Utils.shortHash = function shortHash(s) {
    const str = String(s || "");
    let h = 0;
    for (let i = 0; i < str.length; i++) {
      h = ((h << 5) - h + str.charCodeAt(i)) | 0;
    }
    return (h >>> 0).toString(36);
  };
  Utils.hashPatches = function hashPatches(patches) {
    if (!Array.isArray(patches)) return "0";
    const str = patches
      .map((p) => String(p?.search || "") + "|" + String(p?.replace || ""))
      .join("\n");
    return Utils.shortHash(str);
  };

  // ─── Debounce / throttle ───
  Utils.debounce = function debounce(fn, ms) {
    let t = null;
    return function (...args) {
      if (t) clearTimeout(t);
      t = setTimeout(() => {
        t = null;
        fn.apply(this, args);
      }, ms);
    };
  };
  Utils.throttle = function throttle(fn, ms) {
    let last = 0;
    let pending = null;
    let pendingArgs = null;
    return function (...args) {
      const now = Date.now();
      if (now - last >= ms) {
        last = now;
        fn.apply(this, args);
      } else {
        pendingArgs = args;
        if (!pending) {
          pending = setTimeout(
            () => {
              pending = null;
              last = Date.now();
              fn.apply(this, pendingArgs);
              pendingArgs = null;
            },
            ms - (now - last),
          );
        }
      }
    };
  };

  // ─── requestAnimationFrame-батчинг (2.9) ───
  // Возвращает функцию-обёртку: сколько бы раз ни вызвали — выполнит
  // переданный fn один раз в следующем кадре с последними аргументами.
  Utils.rafBatch = function rafBatch(fn) {
    let queued = false;
    let lastArgs = null;
    return function (...args) {
      lastArgs = args;
      if (queued) return;
      queued = true;
      requestAnimationFrame(() => {
        queued = false;
        const a = lastArgs;
        lastArgs = null;
        fn.apply(this, a);
      });
    };
  };

  // ─── getDisabledProvidersArray (было в 4 файлах) ───
  Utils.getDisabledProvidersArray = function () {
    const arr = window.ideSettings?.disabledProviders;
    return Array.isArray(arr) ? arr.slice() : [];
  };

  // ─── Безопасный URL для markdown ───
  Utils.safeMarkdownUrl = function safeMarkdownUrl(url) {
    const u = String(url || "").trim();
    if (!u) return null;
    if (
      /[\s"'<>`\u0000-\u001f\u007f]/.test(u) ||
      /&quot;|&#39;|&lt;|&gt;/i.test(u)
    )
      return null;
    if (/^data:image\/(png|jpeg|jpg|gif|webp);/i.test(u)) return u;
    if (/^(https?:|mailto:)/i.test(u)) return u;
    if (u.startsWith("#")) return u;
    return null;
  };

  // ─── trimHistory (для агента) ───
  // Лимиты подобраны под провайдера с idle-таймером 60 сек: слишком
  // большой контекст → модель «думает» > таймаута → цепочка обрывов
  // «Модель вернула текст вместо JSON» → ложный стоп агента.
  Utils.TRIM_READ_FILE_HEAD = 1800;
  Utils.TRIM_RECALL_FILE_HEAD = 1800;
  Utils.EFFECTIVE_CONTEXT_LIMIT = 45_000;

  Utils.trimHistory = function trimHistory(
    history,
    maxChars = Utils.EFFECTIVE_CONTEXT_LIMIT,
  ) {
    let total = 0;
    for (const m of history) {
      if (
        m &&
        (m.role === "tool" ||
          (m.role === "assistant" && Array.isArray(m.tool_calls)))
      )
        continue;
      total += (m.content || "").length;
    }
    if (total <= maxChars) return history;

    const result = [];
    const KEEP_END = 10;
    const TRIM_READ = Utils.TRIM_READ_FILE_HEAD;
    const TRIM_RECALL = Utils.TRIM_RECALL_FILE_HEAD;

    for (let i = 0; i < history.length; i++) {
      const m = history[i];
      if (i === 0 || i >= history.length - KEEP_END) {
        result.push(m);
        continue;
      }
      // Нативные tool-calling сообщения (assistant.tool_calls / role:tool)
      // не обрезаем и не считаем в лимите — их пары трогать нельзя.
      if (
        m &&
        (m.role === "tool" ||
          (m.role === "assistant" && Array.isArray(m.tool_calls)))
      ) {
        result.push(m);
        continue;
      }
      if (m.role === "user" && typeof m.content === "string") {
        if (m.content.startsWith("РЕЗУЛЬТАТ read_file:")) {
          const head = m.content.slice(0, TRIM_READ);
          result.push({
            ...m,
            content:
              head +
              `\n... [read_file сжато: было ${m.content.length} симв., показано ${TRIM_READ}. Полный текст — через recall_file]`,
          });
        } else if (m.content.startsWith("РЕЗУЛЬТАТ recall_file:")) {
          const head = m.content.slice(0, TRIM_RECALL);
          result.push({
            ...m,
            content:
              head +
              `\n... [recall_file сжато: было ${m.content.length} симв., показано ${TRIM_RECALL}]`,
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
  };

  // ─── Глобальная шина событий (для быстрой связи ядро ↔ плагины) ───
  // Нужна, чтобы, например, sidebar мог сказать плагинам «файл открыт» без
  // прямых зависимостей. Плагины подписываются через AICH.plugins.dispatch.
  window.Utils = Utils;
})();
