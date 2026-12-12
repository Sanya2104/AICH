// sources/js/editor.js
// Редактор: CodeMirror-мост, просмотрщик изображений, сохранение,
// title/dirty/context, токен-счётчик.
// Вкладки — в editor-tabs.js.
// XML-preview — в editor-preview-xml.js.
// MD-preview — в editor-preview-md.js.

// ============ CodeMirror bridge ============
function isCmActive() {
  return cmReady && window.cm && window.cm.instance;
}
function getEditorValue() {
  return isCmActive() ? window.cm.instance.getValue() : codeInput.value;
}
function setEditorValue(v, path) {
  if (isCmActive()) {
    window.cm.instance.setValue(v);
    if (path) window.cm.instance.setLanguage(path);
  } else codeInput.value = v;
}
function getEditorSelection() {
  if (isCmActive()) return window.cm.instance.getSelection();
  const from = codeInput.selectionStart;
  const to = codeInput.selectionEnd;
  return { text: codeInput.value.slice(from, to), from, to };
}
function getEditorSelectionLineRange() {
  if (isCmActive()) return window.cm.instance.getSelectionLineRange();
  const from = codeInput.selectionStart;
  const to = codeInput.selectionEnd;
  const startLine = codeInput.value.slice(0, from).split("\n").length;
  const endLine =
    startLine + codeInput.value.slice(from, to).split("\n").length - 1;
  return { startLine, endLine };
}
function scrollEditorToLine(line) {
  if (isCmActive()) window.cm.instance.scrollToLine(line);
  else scrollToLineFallback(line);
}

// ============ Image viewer ============

function showImageViewer(dataUrl, path) {
  if (imageViewerImgEl) {
    imageViewerImgEl.src = dataUrl || "";
    imageViewerImgEl.alt = path || "";
  }
  if (imageViewerInfoEl) {
    imageViewerInfoEl.textContent = path || "";
    imageViewerInfoEl.title = path || "";
  }
  if (imageViewerEl) imageViewerEl.style.display = "";
  if (isCmActive()) {
    if (codeMirrorHost) codeMirrorHost.style.display = "none";
  } else {
    codeInput.classList.add("cm-hidden");
  }
  closePreviews();
}

function hideImageViewer() {
  if (imageViewerEl) imageViewerEl.style.display = "none";
  if (isCmActive()) {
    if (codeMirrorHost) codeMirrorHost.style.display = "";
  } else {
    codeInput.classList.remove("cm-hidden");
  }
}

function isActiveTabImage() {
  const t = getActiveTab();
  return !!(t && t.kind === "image");
}

// ★ Закрывает обе preview-панели (XML + MD). Используется из showImageViewer
//   и из closeTab/clearContextUI.
function closePreviews() {
  if (xmlPreviewPanel) xmlPreviewPanel.style.display = "none";
  if (mdPreviewPanel) mdPreviewPanel.style.display = "none";
}

// ============ CodeMirror init ============

window.onCmLoaded = function () {
  try {
    cmReady = true;
    window.cm.create(codeMirrorHost, {
      initialText: "",
      initialPath: "",
      onChange: onEditorChange,
      onCursor: onEditorCursor,
    });
    const tab = getActiveTab();
    if (tab && tab.kind !== "image") {
      setEditorValue(tab.content, tab.path);
    } else if (tab && tab.kind === "image") {
      if (codeMirrorHost) codeMirrorHost.style.display = "none";
      codeInput.classList.add("cm-hidden");
    }
    if (!isActiveTabImage()) {
      codeInput.classList.add("cm-hidden");
      if (codeMirrorHost) codeMirrorHost.style.display = "";
    }
    if (xmlPreviewOpen && isActiveTabXml()) scheduleXmlPreviewRender();
    if (mdPreviewOpen && isActiveTabMd()) scheduleMdPreviewRender();
  } catch (e) {
    console.error("CM init failed:", e);
    cmReady = false;
  }
};

function onEditorChange() {
  if (!isCmActive()) return;
  if (activeTabIndex >= 0 && !openTabs[activeTabIndex].isDirty) setDirty(true);
  if (activeTabIndex >= 0 && getExt(openTabs[activeTabIndex].path) === ".smali")
    currentStructure = parseSmaliStructure(getEditorValue());
  updateTokenCounter();
  updateSelectionButton();
  scheduleXmlPreviewRender();
  scheduleMdPreviewRender();
}
function onEditorCursor() {
  updateSelectionButton();
  updateTokenCounter();
}

// ============ Editor title / dirty / context ============
function updateEditorTitle() {
  const tab = getActiveTab();
  if (tab) {
    const isExternal = !tab.root;
    editorTitle.textContent =
      (isExternal ? "📄 " : "") + tab.path + (tab.isDirty ? " *" : "");
    editorTitle.title = tab.path;
    saveBtn.disabled = tab.kind === "image" || !tab.isDirty;
  } else {
    editorTitle.textContent = "Редактор";
    editorTitle.title = "";
    saveBtn.disabled = true;
  }

  updateXmlPreviewButton();
  updateMdPreviewButton();

  if (xmlPreviewPanel) {
    const shouldShow = xmlPreviewOpen && isActiveTabXml();
    if (shouldShow) {
      if (xmlPreviewPanel.style.display === "none") {
        xmlPreviewPanel.style.display = "";
      }
      scheduleXmlPreviewRender();
    } else if (xmlPreviewPanel.style.display !== "none") {
      xmlPreviewPanel.style.display = "none";
    }
  }

  if (mdPreviewPanel) {
    const shouldShow = mdPreviewOpen && isActiveTabMd();
    if (shouldShow) {
      if (mdPreviewPanel.style.display === "none") {
        mdPreviewPanel.style.display = "";
      }
      scheduleMdPreviewRender();
    } else if (mdPreviewPanel.style.display !== "none") {
      mdPreviewPanel.style.display = "none";
    }
  }
}

function setDirty(dirty) {
  if (activeTabIndex < 0) return;
  const tab = openTabs[activeTabIndex];
  if (!tab || tab.kind === "image") return;
  if (tab.isDirty === dirty) return;
  tab.isDirty = dirty;
  updateEditorTitle();
  renderTabBar();
  renderFileList();
}

function updateContextUI() {
  updateEditorTitle();
}

function clearContextUI() {
  openTabs.length = 0;
  activeTabIndex = -1;
  hideImageViewer();
  setEditorValue("", "");
  currentStructure = null;
  structureBtn.style.display = "none";
  if (xmlPreviewPanel) xmlPreviewPanel.style.display = "none";
  if (xmlPreviewBtn) xmlPreviewBtn.style.display = "none";
  if (mdPreviewPanel) mdPreviewPanel.style.display = "none";
  if (mdPreviewBtn) mdPreviewBtn.style.display = "none";
  renderTabBar();
  updateContextUI();
  updateTokenCounter();
}

function clearContext() {
  if (openTabs.some((t) => t.isDirty)) {
    if (!confirm("Есть несохранённые изменения. Закрыть все?")) return;
  }
  clearContextUI();
  renderFileList();
  saveState();
}

async function saveCurrentFile() {
  const tab = getActiveTab();
  if (!tab || !tab.isDirty) return;
  if (tab.kind === "image") return;
  const isExternal = !tab.root;
  const originalText = "💾 Сохранить";
  saveBtn.disabled = true;
  saveBtn.textContent = "⏳ Сохранение…";
  try {
    const res = isExternal
      ? await window.ipcCall("save-absolute-file", {
          path: tab.path,
          content: getEditorValue(),
        })
      : await window.ipcCall("save-file", {
          root: currentRoot,
          path: tab.path,
          content: getEditorValue(),
        });
    if (!res.ok) {
      alert("Ошибка: " + res.data);
      saveBtn.textContent = originalText;
      saveBtn.disabled = false;
      return;
    }
    tab.content = getEditorValue();
    setDirty(false);
    saveBtn.textContent = "✓ Сохранено";
    saveBtn.disabled = false;
    setTimeout(() => {
      saveBtn.textContent = originalText;
      saveBtn.disabled = !tab.isDirty;
    }, 1200);
    // ★ Обновляем Git-бейдж после сохранения проектного файла (изменения на диске).
    if (!isExternal && typeof refreshGit === "function") {
      refreshGit().catch(() => {});
    }
  } catch (e) {
    alert("Ошибка: " + (e.message || e));
    saveBtn.textContent = originalText;
    saveBtn.disabled = false;
  }
}

// ============ Token counter ============
function estimateTokens(text) {
  const s = typeof text === "string" ? text : String(text ?? "");
  return Math.ceil(s.length / 4);
}
function updateTokenCounter() {
  if (!tokenCounterEl) return;
  if (isActiveTabImage()) {
    tokenCounterEl.textContent = "";
    tokenCounterEl.className = "token-counter";
    return;
  }
  const textPart = chatInputEl.value || "";
  const codePart = getActiveFile() ? getEditorValue() : "";
  const total = estimateTokens(textPart + codePart);
  if (total === 0) {
    tokenCounterEl.textContent = "";
    tokenCounterEl.className = "token-counter";
    return;
  }
  tokenCounterEl.textContent = `~${total} токенов`;
  if (total >= TOKENS_DANGER) tokenCounterEl.className = "token-counter danger";
  else if (total >= TOKENS_WARN)
    tokenCounterEl.className = "token-counter warn";
  else tokenCounterEl.className = "token-counter";
}
