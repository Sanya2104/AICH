// sources/js/editor.js
// Редактор: CodeMirror-мост, просмотрщик изображений, сохранение,
// title/dirty/context, токен-счётчик.
// Превью XML/MD/Smali Structure — в плагинах.

// ============ CodeMirror bridge ============
function isCmActive() {
  return cmReady && window.cm && window.cm.instance;
}
function getEditorValue() {
  return isCmActive() ? window.cm.instance.getValue() : codeInput.value;
}
function setEditorValue(v, path) {
  if (isCmActive()) {
    // Язык применяем ДО вставки текста: иначе документ вставляется без
    // языка и не пересчитывает дерево подсветки (гонка холодного старта).
    if (path) window.cm.instance.setLanguage(path);
    window.cm.instance.setValue(v);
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

function scrollToLineFallback(lineNum) {
  const lines = codeInput.value.split("\n");
  if (lineNum < 1 || lineNum > lines.length) return;
  let pos = 0;
  for (let i = 0; i < lineNum - 1; i++) pos += lines[i].length + 1;
  codeInput.focus();
  codeInput.setSelectionRange(pos, pos + lines[lineNum - 1].length);
  const ratio = (lineNum - 1) / Math.max(1, lines.length);
  codeInput.scrollTop = Math.max(
    0,
    codeInput.scrollHeight * ratio - codeInput.clientHeight / 2,
  );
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

function closePreviews() {
  try {
    window.AICH?.plugins?.dispatch?.("onEditorPreviewClose");
  } catch {}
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
      // setValue + setLanguage одним заходом: сначала язык, потом текст,
      // иначе документ может пересчитать дерево без языка (гонка при
      // холодном старте — подсветка не применениялась до F5).
      setEditorValue(tab.content, tab.path);
      // Перепримеряем язык ещё раз через кадр — гарантируем, что
      // languageCompartment уже apply к моменту вставки текста.
      requestAnimationFrame(() => {
        try {
          if (isCmActive() && tab.path) {
            window.cm.instance.setLanguage(tab.path);
          }
        } catch {}
      });
    } else if (tab && tab.kind === "image") {
      if (codeMirrorHost) codeMirrorHost.style.display = "none";
      codeInput.classList.add("cm-hidden");
    }
    if (!isActiveTabImage()) {
      codeInput.classList.add("cm-hidden");
      if (codeMirrorHost) codeMirrorHost.style.display = "";
    }
    try {
      window.AICH?.plugins?.dispatch?.("onEditorReady");
    } catch {}
  } catch (e) {
    console.error("CM init failed:", e);
    cmReady = false;
  }
  // Safety-net: если restoreSession успел открыть файл ПОСЛЕ onCmLoaded
  // (гонка холодного старта), перепримеряем язык активного вкладки через
  // короткий таймаут — подсветка гарантированно примененияется.
  setTimeout(() => {
    try {
      const tab = getActiveTab();
      if (isCmActive() && tab && tab.kind !== "image" && tab.path) {
        window.cm.instance.setLanguage(tab.path);
      }
      // Холодный старт: restoreSession открывал файлы до инициализации CM,
      // прокрутка applyAfterOpen ушла в textarea-fallback — применяем
      // запомненную позицию уже в CodeMirror.
      if (typeof window.EditorScrollMemory === "object") {
        try {
          window.EditorScrollMemory.applyAfterOpen(getActiveTab());
        } catch {}
      }
    } catch {}
  }, 300);
};

function onEditorChange() {
  if (!isCmActive()) return;
  if (activeTabIndex >= 0 && !openTabs[activeTabIndex].isDirty) setDirty(true);
  updateTokenCounter();
  updateSelectionButton();
  try {
    window.AICH?.plugins?.dispatch?.("onEditorContentChanged");
  } catch {}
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
    editorTitle.innerHTML =
      (isExternal ? '<i class="ti ti-file-text"></i> ' : "") +
      (typeof Utils !== "undefined" && Utils.escapeHtml
        ? Utils.escapeHtml(tab.path)
        : tab.path) +
      (tab.isDirty ? " *" : "");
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
  if (typeof scheduleRenderFileList === "function") {
    scheduleRenderFileList();
  } else {
    renderFileList();
  }
}

function updateContextUI() {
  updateEditorTitle();
  if (typeof updateChatAttachChip === "function") updateChatAttachChip();
  if (typeof closeAttachFilesPopover === "function") closeAttachFilesPopover();
}

function clearContextUI() {
  openTabs.length = 0;
  activeTabIndex = -1;
  hideImageViewer();
  setEditorValue("", "");
  if (typeof clearDetachedChatFiles === "function") clearDetachedChatFiles();
  renderTabBar();
  updateContextUI();
  updateTokenCounter();
  try {
    window.AICH?.plugins?.dispatch?.("onTabChanged", "");
    window.AICH?.plugins?.dispatch?.("onEditorPreviewClose");
  } catch {}
}

async function clearContext() {
  if (openTabs.some((t) => t.isDirty)) {
    const ok = await showConfirm("Есть несохранённые изменения. Закрыть все?");
    if (!ok) return;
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
  // Контент снимаем ДО await: за время запроса пользователь мог
  // переключить вкладку — в старую вкладку не должен уйти контент новой.
  const content = getEditorValue();
  const originalText = '<i class="ti ti-device-floppy"></i> Сохранить';
  saveBtn.disabled = true;
  saveBtn.innerHTML = '<i class="ti ti-loader"></i> Сохранение…';
  try {
    const res = isExternal
      ? await window.ipcCall("save-absolute-file", {
          path: tab.path,
          content,
        })
      : await window.ipcCall("save-file", {
          root: currentRoot,
          path: tab.path,
          content,
        });
    if (!res.ok) {
      showAlert("Ошибка: " + res.data);
      saveBtn.innerHTML = originalText;
      saveBtn.disabled = false;
      return;
    }
    // Сохраняем именно тот контент, что был снят до await, и только
    // в целевую вкладку (по ссылке — она могла уже не быть активной).
    tab.content = content;
    // Dirty сбрасываем только для реально сохранённой вкладки:
    // если её закрыли во время запроса — пропускаем.
    const savedIdx = openTabs.indexOf(tab);
    if (savedIdx >= 0) {
      if (savedIdx === activeTabIndex) {
        setDirty(false);
      } else {
        tab.isDirty = false;
        renderTabBar();
      }
    }
    saveBtn.innerHTML = '<i class="ti ti-check"></i> Сохранено';
    saveBtn.disabled = false;
    setTimeout(() => {
      // Возвращаем надпись, только если вкладка не сменилась и не стала снова грязной
      if (getActiveTab() !== tab) return;
      saveBtn.innerHTML = originalText;
      saveBtn.disabled = !tab.isDirty;
    }, 1200);

    if (!isExternal) {
      try {
        window.AICH?.plugins?.dispatch?.("onFilesSaved");
      } catch {}
    }
  } catch (e) {
    showAlert("Ошибка: " + (e.message || e));
    saveBtn.innerHTML = originalText;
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
  let codePart = "";
  if (typeof getChatAttachments === "function") {
    const atts = getChatAttachments();
    for (const a of atts) codePart += (a.content || "") + "\n";
  } else {
    const activeFile = getActiveFile();
    const isDetached =
      activeFile &&
      typeof isFileDetachedFromChat === "function" &&
      isFileDetachedFromChat(activeFile);
    codePart = activeFile && !isDetached ? getEditorValue() : "";
  }
  const total = estimateTokens(textPart + codePart);
  // Реальный контекст запроса шире ввода: к нему добавляется история чата
  // (buildHistoryMessages — до 20 сообщений / 60К симв.). Считаем историю
  // тем же лимитом символов, что и buildHistoryMessages.
  let historyChars = 0;
  try {
    if (Array.isArray(chatHistory)) {
      const msgs = chatHistory;
      let chars = 0;
      let cut = msgs.length;
      const baseStart = Math.max(0, msgs.length - 20);
      for (let i = msgs.length - 1; i >= 0; i--) {
        const len = String(msgs[i]?.content || "").length;
        // Тот же критерий, что в buildHistoryMessages: режем только ПОСЛЕ
        // превышения бюджета и не ниже базовой границы 20 сообщений.
        if (chars > 60_000 && i > baseStart) {
          cut = i + 1;
          break;
        }
        chars += len;
      }
      const histStart = Math.max(baseStart, cut);
      for (const m of msgs.slice(histStart)) {
        if (m && m.role && !m.isPending && m.kind !== "agent-action") {
          historyChars += String(m.content || "").length;
        }
      }
    }
  } catch {}
  const contextTotal = total + Math.ceil(historyChars / 4);

  if (total === 0) {
    tokenCounterEl.textContent = "";
    tokenCounterEl.className = "token-counter";
    return;
  }
  // Показываем полный контекст (ввод + история) — то, что реально уйдёт
  // провайдеру; warn/danger-пороги считаем по нему.
  tokenCounterEl.textContent = `~${contextTotal} токенов`;
  if (contextTotal >= TOKENS_DANGER)
    tokenCounterEl.className = "token-counter danger";
  else if (contextTotal >= TOKENS_WARN)
    tokenCounterEl.className = "token-counter warn";
  else tokenCounterEl.className = "token-counter";
}
