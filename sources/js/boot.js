// sources/js/boot.js
// Инициализация: плагины → каркас → рендер → восстановление сессии.

if (typeof loadIdeSettings === "function") loadIdeSettings();
if (typeof initTheme === "function") initTheme();
else if (typeof applyTheme === "function") applyTheme();

if (typeof selftestBtn !== "undefined" && selftestBtn) {
  selftestBtn.addEventListener("click", () => {
    if (typeof runSelftestFromUI === "function") runSelftestFromUI();
  });
}

(async () => {
  try {
    if (window.AICH && window.AICH.plugins && window.AICH.plugins.loadAll) {
      await window.AICH.plugins.loadAll();
    }
  } catch (e) {
    console.warn("[boot] Plugins load failed:", e);
  }

  initLayout();

  renderChat();
  updateContextUI();
  setupSidebarResizer();
  setupAgentResizer();
  setupIdeSettingsResizer();
  updateTokenCounter();
  renderTabBar();
  renderSessionsList();

  if (typeof ensureIdeSettingsRendered === "function") {
    ensureIdeSettingsRendered();
  }

  try {
    await restoreSession();
    switchSection(currentSection, true);
    renderSessionsList();
    if (typeof applyIdeSettings === "function") {
      applyIdeSettings();
    }
    if (typeof setupPanelResizers === "function") {
      setupPanelResizers();
    }
  } catch (e) {
    console.warn("[boot] Restore:", e);
  }
})();
