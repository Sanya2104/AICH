// sources/js/editor.js
// Всё, что связано с редактором: вкладки, CodeMirror-мост, сохранение, контекст.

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

window.onCmLoaded = function () {
  try {
    cmReady = true;
    window.cm.create(codeMirrorHost, {
      initialText: "",
      initialPath: "",
      onChange: onEditorChange,
      onCursor: onEditorCursor,
    });
    if (activeTabIndex >= 0) {
      const tab = openTabs[activeTabIndex];
      setEditorValue(tab.content, tab.path);
    }
    codeInput.classList.add("cm-hidden");
    codeMirrorHost.style.display = "";
    setViewMode(viewMode);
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
    const nameSpan = document.createElement("span");
    nameSpan.className = "tab-name";
    nameSpan.textContent = tab.path.split("/").pop() || tab.path;
    el.appendChild(nameSpan);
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
  if (!tab) return;
  tab.content = getEditorValue();
  tab.cursor = isCmActive()
    ? window.cm.instance.getCursor()
    : codeInput.selectionStart;
}

function restoreTabState(index) {
  const tab = openTabs[index];
  if (!tab) return;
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
    editorModal.classList.add("open");
    return;
  }
  const res = await window.ipcCall("read-file", {
    root: currentRoot,
    path: relPath,
  });
  if (!res.ok) {
    alert("Ошибка: " + res.data);
    return;
  }
  saveCurrentTabState();
  const isSmali = getExt(relPath) === ".smali";
  structureBtn.style.display = isSmali ? "" : "none";
  openTabs.push({
    path: relPath,
    content: res.data,
    isDirty: false,
    cursor: 0,
  });
  activeTabIndex = openTabs.length - 1;
  restoreTabState(activeTabIndex);
  if (isSmali) currentStructure = parseSmaliStructure(res.data);
  else currentStructure = null;
  setViewMode(isSmali ? "view" : "edit");
  updateContextUI();
  expandPathTo(relPath);
  renderTabBar();
  renderFileList();
  saveState();
  requestAnimationFrame(() => {
    const activeEl = fileListEl.querySelector("li.active");
    if (activeEl) activeEl.scrollIntoView({ block: "nearest" });
  });
}

// ============ Editor title / dirty / context ============
function updateEditorTitle() {
  const tab = getActiveTab();
  if (tab) {
    editorTitle.textContent = tab.path + (tab.isDirty ? " *" : "");
    saveBtn.disabled = !tab.isDirty;
  } else {
    editorTitle.textContent = "Редактор";
    saveBtn.disabled = true;
  }
}

function setDirty(dirty) {
  if (activeTabIndex < 0) return;
  const tab = openTabs[activeTabIndex];
  if (!tab) return;
  if (tab.isDirty === dirty) return;
  tab.isDirty = dirty;
  updateEditorTitle();
  renderTabBar();
  renderFileList();
}

function updateContextUI() {
  const file = getActiveFile();
  if (file) {
    contextFileEl.textContent = file;
    contextFileEl.classList.remove("empty");
    openEditorBtn.disabled = false;
    clearContextBtn.disabled = false;
  } else {
    contextFileEl.textContent = "файл не выбран";
    contextFileEl.classList.add("empty");
    openEditorBtn.disabled = true;
    clearContextBtn.disabled = true;
  }
  updateEditorTitle();
  if (projectHistoryBtn) projectHistoryBtn.disabled = !currentRoot;
}

function clearContextUI() {
  openTabs.length = 0;
  activeTabIndex = -1;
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

// ============ Editor modal ============
function openEditorModal() {
  if (openTabs.length) {
    editorModal.classList.add("open");
    if (isCmActive()) setTimeout(() => window.cm.instance.requestMeasure(), 50);
  }
}

async function closeEditorModal() {
  if (openTabs.some((t) => t.isDirty)) {
    if (!confirm("Есть несохранённые изменения. Закрыть редактор?")) return;
    for (const tab of openTabs) {
      if (tab.isDirty) {
        try {
          const res = await window.ipcCall("read-file", {
            root: currentRoot,
            path: tab.path,
          });
          if (res.ok) {
            tab.content = res.data;
            tab.isDirty = false;
          }
        } catch {}
      }
    }
    if (activeTabIndex >= 0) restoreTabState(activeTabIndex);
    renderTabBar();
    renderFileList();
  }
  editorModal.classList.remove("open");
}

async function saveCurrentFile() {
  const tab = getActiveTab();
  if (!tab || !currentRoot || !tab.isDirty) return;
  const originalText = "💾 Сохранить";
  saveBtn.disabled = true;
  saveBtn.textContent = "⏳ Сохранение…";
  try {
    const res = await window.ipcCall("save-file", {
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
