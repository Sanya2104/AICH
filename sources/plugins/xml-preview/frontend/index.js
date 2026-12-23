// sources/plugins/xml-preview/frontend/index.js
// Плагин XML Preview — предпросмотр Android XML (VectorDrawable / Layout).
// Регистрирует preview-панель через AICH.plugins.addEditorPreviewPanel().
// Функция xmlParseXml() — в xml-render.js (загружается перед этим скриптом).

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
          console.error("[xml-preview] render:", e);
        }
      }
    }, 400);
  }

  function renderBody(container, { content }) {
    if (!content || !content.trim()) {
      container.innerHTML = '<div class="xml-preview-empty">Файл пуст</div>';
      return;
    }

    const res = xmlParseXml(content);

    if (!res.ok) {
      container.innerHTML =
        '<div class="xml-preview-error">' +
        Utils.escapeHtml(res.error || "Ошибка") +
        "</div>";
      return;
    }

    if (res.kind === "vector") {
      const dims =
        res.width > 0 && res.height > 0
          ? `${res.width}×${res.height}dp`
          : `${res.viewportWidth}×${res.viewportHeight}`;
      // SVG тоже прогоняем через sanitizer (на случай будущих патчей).
      container.innerHTML =
        `<div class="xml-preview-info-inline">Vector · viewport ${res.viewportWidth}×${res.viewportHeight} · ${dims}</div>` +
        `<div class="xml-preview-scroll"><div class="xml-preview-svg-wrap">${xmlSanitizeHtml(res.svg)}</div></div>`;
      return;
    }

    if (res.kind === "layout") {
      const warnSuffix = res.warnings.length
        ? ` · ⚠️ ${res.warnings.length} упрощ.`
        : "";
      // html уже прошёл xmlSanitizeHtml в xmlParseXml, но продублируем
      // здесь для надёжности (sanitizer идемпотентен).
      container.innerHTML =
        `<div class="xml-preview-info-inline">Layout · ${res.rootTag}${warnSuffix}</div>` +
        `<div class="xml-preview-scroll"><div class="xml-device-frame"><div class="xml-layout-preview">${xmlSanitizeHtml(res.html)}</div></div></div>`;
      return;
    }

    container.innerHTML =
      '<div class="xml-preview-error">Неизвестный тип XML</div>';
  }

  function isXmlPath(path) {
    return /\.xml$/i.test(path || "");
  }

  function init() {
    if (!window.AICH || !window.AICH.plugins) return;
    if (typeof window.AICH.plugins.addEditorPreviewPanel !== "function") {
      console.warn("[xml-preview] addEditorPreviewPanel API missing");
      return;
    }

    _ctrl = window.AICH.plugins.addEditorPreviewPanel({
      id: "xml",
      title: '<i class="ti ti-code"></i> XML Preview',
      isAvailable: isXmlPath,
      render: renderBody,
      _plugin: "xml-preview",
    });

    if (_ctrl) {
      window.AICH.plugins.register("xml-preview", {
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
    console.error("[xml-preview] init:", e);
  }
})();
