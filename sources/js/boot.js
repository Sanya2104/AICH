// sources/js/boot.js
// Инициализация: плагины → реестр AI-моделей → populate #modelSelect →
// каркас → рендер → восстановление сессии.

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

  // Реестр AI-моделей → window.AICH.aiProviders → populate #modelSelect.
  // Должно произойти ДО restoreSession (она ищет saved.model среди .dd-item)
  // и ДО applyIdeSettings → applyProviderVisibility (проверяет configurable).
  try {
    const res = await window.ipcCall("providers-list", {});
    if (res.ok && Array.isArray(res.data)) {
      window.AICH = window.AICH || {};
      window.AICH.aiProviders = res.data;
      if (typeof populateModelSelect === "function") {
        populateModelSelect(res.data);
      }
      if (typeof applyProviderVisibility === "function") {
        applyProviderVisibility();
      }
      // Если пользователь уже открыл Настройки → ИИ до прихода
      // providers-list (гонка), перерисуем — иначе в секции останется
      // «Список моделей не загружен».
      try {
        if (
          typeof currentSection !== "undefined" &&
          currentSection === "settings" &&
          typeof ensureIdeSettingsRendered === "function"
        ) {
          ensureIdeSettingsRendered();
        }
      } catch {}
    } else {
      console.warn("[boot] providers-list failed:", res);
    }
  } catch (e) {
    console.warn("[boot] providers-list exception:", e);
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
