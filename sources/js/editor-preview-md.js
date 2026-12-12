// sources/js/editor-preview-md.js
// MD-preview: рендер Markdown (через renderMarkdown из chat.js) в отдельной панели.
// Открывается/закрывается кнопкой «👁 Preview» для активного .md / .markdown.
// xmlEscapeHtml берётся из core.js — файл не зависит от XML-preview.

// ============ Состояние ============
let mdPreviewOpen = false;
let _mdPreviewDebounce = null;

// ============ UI ============

function isActiveTabMd() {
  const t = getActiveTab();
  if (!t || t.kind !== "text") return false;
  return getExt(t.path) === ".md" || getExt(t.path) === ".markdown";
}

function updateMdPreviewButton() {
  if (!mdPreviewBtn) return;
  const isMd = isActiveTabMd();
  mdPreviewBtn.style.display = isMd ? "" : "none";
  mdPreviewBtn.classList.toggle("active", isMd && mdPreviewOpen);
}

function toggleMdPreview() {
  if (!isActiveTabMd()) return;
  mdPreviewOpen = !mdPreviewOpen;
  if (mdPreviewOpen && xmlPreviewOpen) {
    xmlPreviewOpen = false;
    if (xmlPreviewPanel) xmlPreviewPanel.style.display = "none";
    if (xmlPreviewBtn) xmlPreviewBtn.classList.remove("active");
  }
  if (mdPreviewPanel) {
    mdPreviewPanel.style.display = mdPreviewOpen ? "" : "none";
  }
  if (mdPreviewBtn) {
    mdPreviewBtn.classList.toggle("active", mdPreviewOpen);
  }
  if (mdPreviewOpen) renderMdPreview();
  saveState();
}

function renderMdPreview() {
  if (!mdPreviewPanel || !isActiveTabMd()) return;
  const bodyEl = document.getElementById("mdPreviewBody");
  if (!bodyEl) return;

  const md = getEditorValue();
  if (!md || !md.trim()) {
    bodyEl.innerHTML = '<div class="xml-preview-empty">Файл пуст</div>';
    return;
  }

  try {
    const html = renderMarkdown(md);
    bodyEl.innerHTML = html;
    bodyEl.querySelectorAll("pre code").forEach((block) => {
      if (window.hljs && !block.classList.contains("hljs")) {
        try {
          hljs.highlightElement(block);
        } catch {}
      }
    });
    // Единый вид code-блоков с кнопкой «Копировать»
    if (typeof enhanceCodeBlocks === "function") {
      enhanceCodeBlocks(bodyEl);
    }
  } catch (e) {
    bodyEl.innerHTML =
      '<div class="xml-preview-error">Ошибка рендера: ' +
      xmlEscapeHtml(e.message || e) +
      "</div>";
  }
}

function scheduleMdPreviewRender() {
  if (!mdPreviewOpen || !isActiveTabMd()) return;
  if (_mdPreviewDebounce) clearTimeout(_mdPreviewDebounce);
  _mdPreviewDebounce = setTimeout(() => {
    _mdPreviewDebounce = null;
    renderMdPreview();
  }, 400);
}
