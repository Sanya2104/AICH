// sources/js/boot.js
// Инициализация: каркас, рендер, восстановление сессии.

if (typeof loadIdeSettings === "function") loadIdeSettings();
if (typeof initTheme === "function") initTheme();
else if (typeof applyTheme === "function") applyTheme();

if (typeof selftestBtn !== "undefined" && selftestBtn) {
  selftestBtn.addEventListener("click", () => {
    if (typeof runSelftestFromUI === "function") runSelftestFromUI();
  });
}

initLayout();

renderChat();
updateContextUI();
setupSidebarResizer();
setupGitResizer();
setupAgentResizer();
setupIdeSettingsResizer();
updateTokenCounter();
renderTabBar();
renderSessionsList();

if (typeof ensureIdeSettingsRendered === "function") {
  ensureIdeSettingsRendered();
}

(async () => {
  try {
    await restoreSession();
    switchSection(currentSection, true);
    renderSessionsList();
    if (typeof loadNpmScripts === "function") {
      loadNpmScripts().catch(() => {});
    }
    if (typeof applyIdeSettings === "function") {
      applyIdeSettings();
    }
    if (typeof setupPanelResizers === "function") {
      setupPanelResizers();
    }
    if (typeof initTerminal === "function") {
      initTerminal();
    }
    if (typeof initLogcat === "function") {
      initLogcat();
    }
  } catch (e) {
    console.warn("Restore:", e);
  }
})();
