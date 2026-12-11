// sources/js/editor.js
// Всё, что связано с редактором: вкладки, CodeMirror-мост, сохранение, контекст,
// просмотрщик изображений.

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
}
function onEditorCursor() {
  updateSelectionButton();
  updateTokenCounter();
}

// ============ Tabs ============
function renderTabBar() {
  if (!editorTabBar) return;
  if (!openTabs.length) {
    editorTabBar.style.display = "none";
    editorTabBar.innerHTML = "";
    return;
  }
  editorTabBar.style.display = "";
  editorTabBar.innerHTML = "";
  for (let i = 0; i < openTabs.length; i++) {
    const tab = openTabs[i];
    const el = document.createElement("div");
    el.className = "editor-tab" + (i === activeTabIndex ? " active" : "");
    el.title = tab.path;
    // ★ Внешняя вкладка (вне проекта) — маркер ↗.
    if (!tab.root) {
      const extMark = document.createElement("span");
      extMark.className = "tab-external-mark";
      extMark.textContent = "↗";
      extMark.title = "Внешний файл (вне проекта)";
      el.appendChild(extMark);
    }
    const nameSpan = document.createElement("span");
    nameSpan.className = "tab-name";
    nameSpan.textContent = tab.path.split("/").pop() || tab.path;
    el.appendChild(nameSpan);
    if (tab.kind === "image") {
      const img = document.createElement("span");
      img.className = "tab-image-mark";
      img.textContent = "🖼";
      el.appendChild(img);
    }
    if (tab.isDirty) {
      const star = document.createElement("span");
      star.className = "tab-dirty";
      star.textContent = "*";
      el.appendChild(star);
    }
    const closeBtn = document.createElement("span");
    closeBtn.className = "tab-close";
    closeBtn.textContent = "×";
    closeBtn.onclick = (e) => {
      e.stopPropagation();
      closeTab(i);
    };
    el.appendChild(closeBtn);
    el.onclick = () => switchTab(i);
    editorTabBar.appendChild(el);
  }
  requestAnimationFrame(() => {
    const active = editorTabBar.querySelector(".editor-tab.active");
    if (active) active.scrollIntoView({ block: "nearest", inline: "nearest" });
  });
}

function saveCurrentTabState() {
  if (activeTabIndex < 0) return;
  const tab = openTabs[activeTabIndex];
  if (!tab || tab.kind === "image") return;
  tab.content = getEditorValue();
  tab.cursor = isCmActive()
    ? window.cm.instance.getCursor()
    : codeInput.selectionStart;
}

function restoreTabState(index) {
  const tab = openTabs[index];
  if (!tab) return;
  if (tab.kind === "image") {
    showImageViewer(tab.dataUrl, tab.path);
    updateEditorTitle();
    renderFileList();
    updateTokenCounter();
    updateSelectionButton();
    return;
  }
  hideImageViewer();
  setEditorValue(tab.content, tab.path);
  if (isCmActive() && tab.cursor !== undefined)
    window.cm.instance.setCursor(tab.cursor);
  else if (!isCmActive()) {
    try {
      codeInput.setSelectionRange(tab.cursor || 0, tab.cursor || 0);
    } catch {}
  }
  updateEditorTitle();
  renderFileList();
  updateTokenCounter();
  updateSelectionButton();
}

function switchTab(index) {
  if (index === activeTabIndex) return;
  if (index < 0 || index >= openTabs.length) return;
  saveCurrentTabState();
  activeTabIndex = index;
  restoreTabState(index);
  updateContextUI();
  renderTabBar();
  saveState();
}

async function closeTab(index) {
  if (index < 0 || index >= openTabs.length) return;
  const tab = openTabs[index];
  if (tab.isDirty) {
    if (!confirm(`В файле ${tab.path} есть несохранённые изменения. Закрыть?`))
      return;
  }
  const wasActive = index === activeTabIndex;
  openTabs.splice(index, 1);
  if (!openTabs.length) {
    activeTabIndex = -1;
    hideImageViewer();
    setEditorValue("", "");
    currentStructure = null;
    structureBtn.style.display = "none";
    updateContextUI();
  } else if (wasActive) {
    const newIndex = Math.min(index, openTabs.length - 1);
    activeTabIndex = newIndex;
    restoreTabState(newIndex);
    updateContextUI();
  } else if (index < activeTabIndex) activeTabIndex--;
  renderTabBar();
  renderFileList();
  saveState();
}

async function openFile(relPath, opts = {}) {
  const existingIdx = openTabs.findIndex((t) => t.path === relPath);
  if (existingIdx >= 0) {
    switchTab(existingIdx);
    if (typeof switchSection === "function") switchSection("project");
    return;
  }

  const ext = getExt(relPath);
  if (IMAGE_EXTENSIONS.has(ext)) {
    const res = await window.ipcCall("read-image", {
      root: currentRoot,
      path: relPath,
    });
    if (!res.ok) {
      alert("Ошибка: " + res.data);
      return;
    }
    saveCurrentTabState();
    openTabs.push({
      path: relPath,
      // ★ Явно привязываем вкладку к проекту.
      root: currentRoot,
      kind: "image",
      content: "",
      dataUrl: res.data.dataUrl,
      mime: res.data.mime,
      isDirty: false,
      cursor: 0,
    });
    activeTabIndex = openTabs.length - 1;
    structureBtn.style.display = "none";
    currentStructure = null;
    restoreTabState(activeTabIndex);
    updateContextUI();
    expandPathTo(relPath);
    renderTabBar();
    renderFileList();
    saveState();
    if (typeof switchSection === "function") switchSection("project");
    requestAnimationFrame(() => {
      const activeEl = fileListEl.querySelector("li.active");
      if (activeEl) activeEl.scrollIntoView({ block: "nearest" });
    });
    return;
  }

  // Текстовый файл
  const res = await window.ipcCall("read-file", {
    root: currentRoot,
    path: relPath,
  });
  if (!res.ok) {
    alert("Ошибка: " + res.data);
    return;
  }
  saveCurrentTabState();
  const isSmali = ext === ".smali";
  structureBtn.style.display = isSmali ? "" : "none";
  openTabs.push({
    path: relPath,
    // ★ Явно привязываем вкладку к проекту.
    root: currentRoot,
    kind: "text",
    content: res.data,
    isDirty: false,
    cursor: 0,
  });
  activeTabIndex = openTabs.length - 1;
  restoreTabState(activeTabIndex);
  if (isSmali) currentStructure = parseSmaliStructure(res.data);
  else currentStructure = null;
  updateContextUI();
  expandPathTo(relPath);
  renderTabBar();
  renderFileList();
  saveState();
  if (typeof switchSection === "function") switchSection("project");
  requestAnimationFrame(() => {
    const activeEl = fileListEl.querySelector("li.active");
    if (activeEl) activeEl.scrollIntoView({ block: "nearest" });
  });
}

// ============ Editor title / dirty / context ============
function updateEditorTitle() {
  const tab = getActiveTab();
  if (tab) {
    // ★ Для внешних вкладок — полный путь + маркер.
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
    if (typeof refreshGit === "function" && currentSection === "git") {
      refreshGit();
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
