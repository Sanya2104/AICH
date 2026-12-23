// sources/plugins/md-preview/frontend/index.js
// Плагин Markdown Preview — предпросмотр .md / .markdown.
// Использует renderMarkdown() и enhanceCodeBlocks() из chat.js
// (глобальные функции ядра).

(function () {
  "use strict";

  let _ctrl = null;
  let _debounce = null;

  function scheduleRender() {
    if (!_ctrl || !_ctrl.isOpen()) return;
    if (_debounce) clearTimeout(_debounce);
    _debounce = setTimeout(() => {
      _debounce = null;
      if (_ctrl && _ctrl.isOpen()) {
        try {
          _ctrl.render();
        } catch (e) {
          console.error("[md-preview] render:", e);
        }
      }
    }, 400);
  }

  function renderBody(container, { content }) {
    if (!content || !content.trim()) {
      container.innerHTML = '<div class="md-preview-empty">Файл пуст</div>';
      return;
    }
    try {
      const html = renderMarkdown(content);
      container.innerHTML = `<div class="md-preview-body">${html}</div>`;
      const body = container.querySelector(".md-preview-body");
      if (body && window.hljs) {
        body.querySelectorAll("pre code").forEach((block) => {
          if (!block.classList.contains("hljs")) {
            try {
              hljs.highlightElement(block);
            } catch {}
          }
        });
      }
      if (body && typeof enhanceCodeBlocks === "function") {
        enhanceCodeBlocks(body);
      }
    } catch (e) {
      container.innerHTML =
        '<div class="md-preview-error">Ошибка рендера: ' +
        Utils.escapeHtml(e.message || e) +
        "</div>";
    }
  }

  function isMdPath(path) {
    return /\.(md|markdown)$/i.test(path || "");
  }

  function init() {
    if (!window.AICH || !window.AICH.plugins) return;
    if (typeof window.AICH.plugins.addEditorPreviewPanel !== "function") {
      console.warn("[md-preview] addEditorPreviewPanel API missing");
      return;
    }

    _ctrl = window.AICH.plugins.addEditorPreviewPanel({
      id: "md",
      title: '<i class="ti ti-markdown"></i> Markdown Preview',
      isAvailable: isMdPath,
      render: renderBody,
      _plugin: "md-preview",
    });

    if (_ctrl) {
      window.AICH.plugins.register("md-preview", {
        onTabChanged(path) {
          if (_ctrl) _ctrl.updateAvailability(path);
        },
        onEditorContentChanged() {
          scheduleRender();
        },
        onEditorReady() {
          if (_ctrl)
            _ctrl.updateAvailability(
              typeof getActiveFile === "function" ? getActiveFile() : "",
            );
        },
        onEditorPreviewClose() {
          if (_ctrl) _ctrl.close();
        },
      });
    }
  }

  try {
    init();
  } catch (e) {
    console.error("[md-preview] init:", e);
  }
})();
