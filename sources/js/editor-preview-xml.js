// sources/js/editor-preview-xml.js
// UI-обёртка XML-preview: состояние, toggle, рендер в панель, дебаунс.
// Вся логика парсинга/рендера XML — в xml-render.js (xmlParseXml).

let xmlPreviewOpen = false;
let _xmlPreviewDebounce = null;

function isActiveTabXml() {
  const t = getActiveTab();
  if (!t || t.kind !== "text") return false;
  return getExt(t.path) === ".xml";
}

function updateXmlPreviewButton() {
  if (!xmlPreviewBtn) return;
  const isXml = isActiveTabXml();
  xmlPreviewBtn.style.display = isXml ? "" : "none";
  xmlPreviewBtn.classList.toggle("active", isXml && xmlPreviewOpen);
}

function toggleXmlPreview() {
  if (!isActiveTabXml()) return;
  xmlPreviewOpen = !xmlPreviewOpen;
  if (xmlPreviewOpen && mdPreviewOpen) {
    mdPreviewOpen = false;
    if (mdPreviewPanel) mdPreviewPanel.style.display = "none";
    if (mdPreviewBtn) mdPreviewBtn.classList.remove("active");
  }
  if (xmlPreviewPanel) {
    xmlPreviewPanel.style.display = xmlPreviewOpen ? "" : "none";
  }
  if (xmlPreviewBtn) {
    xmlPreviewBtn.classList.toggle("active", xmlPreviewOpen);
  }
  if (xmlPreviewOpen) renderXmlPreview();
  saveState();
}

function renderXmlPreview() {
  if (!xmlPreviewPanel || !isActiveTabXml()) return;
  const bodyEl = document.getElementById("xmlPreviewBody");
  const infoEl = document.getElementById("xmlPreviewInfo");
  if (!bodyEl) return;

  const xml = getEditorValue();
  if (!xml || !xml.trim()) {
    if (infoEl) {
      infoEl.textContent = "";
      infoEl.title = "";
    }
    bodyEl.innerHTML = '<div class="xml-preview-empty">Файл пуст</div>';
    return;
  }

  const res = xmlParseXml(xml);
  if (!res.ok) {
    if (infoEl) {
      infoEl.textContent = "";
      infoEl.title = "";
    }
    bodyEl.innerHTML =
      '<div class="xml-preview-error">' +
      xmlEscapeHtml(res.error || "Ошибка") +
      "</div>";
    return;
  }

  if (res.kind === "vector") {
    if (infoEl) {
      const dims =
        res.width > 0 && res.height > 0
          ? `${res.width}×${res.height}dp`
          : `${res.viewportWidth}×${res.viewportHeight}`;
      infoEl.textContent = `Vector · viewport ${res.viewportWidth}×${res.viewportHeight} · ${dims}`;
      infoEl.title = "";
    }
    bodyEl.innerHTML = `<div class="xml-preview-svg-wrap">${res.svg}</div>`;
    return;
  }

  if (res.kind === "layout") {
    if (infoEl) {
      const warnSuffix = res.warnings.length
        ? ` · ⚠️ ${res.warnings.length} упрощ.`
        : "";
      infoEl.textContent = `Layout · ${res.rootTag}${warnSuffix}`;
      infoEl.title = res.warnings.join("\n");
    }
    bodyEl.innerHTML = `<div class="xml-device-frame"><div class="xml-layout-preview">${res.html}</div></div>`;
    return;
  }

  bodyEl.innerHTML = '<div class="xml-preview-error">Неизвестный тип XML</div>';
}

function scheduleXmlPreviewRender() {
  if (!xmlPreviewOpen || !isActiveTabXml()) return;
  if (_xmlPreviewDebounce) clearTimeout(_xmlPreviewDebounce);
  _xmlPreviewDebounce = setTimeout(() => {
    _xmlPreviewDebounce = null;
    renderXmlPreview();
  }, 400);
}
