// sources/js/shortcuts.js
// Все event listeners UI: чат, тумблеры, редактор, поиск, глобальные hotkeys,
// обновление провайдеров, beforeunload.

// ============ Chat input ============
chatInputEl.addEventListener("input", resizeChatInput);
chatInputEl.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey && !e.ctrlKey && !e.metaKey) {
    e.preventDefault();
    sendMessage();
  } else if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
    e.preventDefault();
    sendMessage();
  }
});

// ============ Toggles ============
agentModeEl.addEventListener("change", () => {
  agentToggleLabel.classList.toggle("active", agentModeEl.checked);
  saveState();
});
if (autoApproveEl) {
  autoApproveEl.addEventListener("change", () => {
    if (autoApproveLabel) {
      autoApproveLabel.classList.toggle("active", autoApproveEl.checked);
    }
    saveState();
  });
}
thinkModeEl.addEventListener("change", () => {
  thinkToggleLabel.classList.toggle("active", thinkModeEl.checked);
  saveState();
});
modelSelectEl.addEventListener("change", saveState);
const agentMaxStepsEl = document.getElementById("agentMaxSteps");
if (agentMaxStepsEl) agentMaxStepsEl.addEventListener("change", saveState);

// ============ Editor textarea (fallback) ============
codeInput.addEventListener("input", () => {
  if (!isDirty()) setDirty(true);
  if (getExt(getActiveFile()) === ".smali")
    currentStructure = parseSmaliStructure(codeInput.value);
  updateTokenCounter();
  updateSelectionButton();
});
codeInput.addEventListener("select", updateSelectionButton);
codeInput.addEventListener("keyup", updateSelectionButton);
codeInput.addEventListener("mouseup", updateSelectionButton);

// ============ Search ============
searchQuery.addEventListener("input", debounceSearch);
searchQuery.addEventListener("keydown", (e) => {
  if (e.key === "Enter") runSearch();
});

// ============ Global hotkeys ============
document.addEventListener("keydown", (e) => {
  if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === "k") {
    e.preventDefault();
    if (commandPalette.classList.contains("open")) closeCommandPalette();
    else openCommandPalette();
    return;
  }
  if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === "f") {
    e.preventDefault();
    if (searchModal.classList.contains("open")) closeSearchModal();
    else openSearchModal();
    return;
  }
  if (
    (e.ctrlKey || e.metaKey) &&
    !e.shiftKey &&
    e.key.toLowerCase() === "w" &&
    editorModal.classList.contains("open") &&
    activeTabIndex >= 0
  ) {
    e.preventDefault();
    closeTab(activeTabIndex);
    return;
  }
  if (e.key === "Escape") {
    if (settingsPanelOpen) {
      closeSettingsPanel();
      return;
    }
    if (commandPalette.classList.contains("open")) {
      closeCommandPalette();
      return;
    }
    if (searchModal.classList.contains("open")) {
      closeSearchModal();
      return;
    }
    if (projectHistoryModal.classList.contains("open")) {
      closeProjectHistory();
      return;
    }
    if (structureModal.classList.contains("open")) {
      closeStructure();
      return;
    }
    if (editorModal.classList.contains("open")) {
      closeEditorModal();
      return;
    }
    return;
  }
  const isCtrlS = (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s";
  if (
    isCtrlS &&
    editorModal.classList.contains("open") &&
    getActiveFile() &&
    !e.shiftKey &&
    !e.altKey
  ) {
    e.preventDefault();
    if (isDirty()) saveCurrentFile();
  }
});

window.addEventListener("beforeunload", saveState);

// ============ Providers status ============
async function refreshProvidersStatus() {
  try {
    const res = await window.ipcCall("providers-status");
    if (!res.ok) return;
    for (const p of res.data) {
      const opt = [...modelSelectEl.options].find((o) => o.value === p.id);
      if (!opt) continue;
      const baseName = opt.textContent.split(" (")[0];
      if (p.available) opt.textContent = baseName;
      else {
        const left = Math.ceil(providerCooldownLeft(p) / 1000);
        opt.textContent = `${baseName} (⏸ ${left}с)`;
      }
    }
  } catch {}
}
function providerCooldownLeft(p) {
  return p.cooldownLeftMs || 0;
}
setInterval(refreshProvidersStatus, 5000);
setTimeout(refreshProvidersStatus, 1000);
