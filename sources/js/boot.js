// sources/js/boot.js
// Инициализация: плагины → реестр AI-моделей → populate #modelSelect →
// каркас → рендер → восстановление сессии.

// Задержка перед началом скрытия splash (мс). «Запас»: даже если
// инициализация завершилась моментально — splash не мелькнёт.
const SPLASH_HIDE_DELAY_MS = 500;
// Длительность CSS-перехода opacity (синхронно с sources/styles/splash.css).
const SPLASH_FADE_MS = 260;

if (typeof loadIdeSettings === "function") loadIdeSettings();
if (typeof initTheme === "function") initTheme();
else if (typeof applyTheme === "function") applyTheme();

if (typeof selftestBtn !== "undefined" && selftestBtn) {
  selftestBtn.addEventListener("click", () => {
    if (typeof runSelftestFromUI === "function") runSelftestFromUI();
  });
}

// Скрывает splash: снимает .splash-active (app проявляется),
// вешает .splash-hide (splash уходит в 0), через SPLASH_FADE_MS + 60 мс
// удаляет узел (60 мс — небольшой запас, чтобы transition гарантированно
// доиграл до opacity:0).
function _hideSplash() {
  const splash = document.getElementById("splash");
  if (document.body) document.body.classList.remove("splash-active");
  if (splash) {
    splash.classList.add("splash-hide");
    setTimeout(() => splash.remove(), SPLASH_FADE_MS + 60);
  }
}

(async () => {
  try {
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
  } finally {
    setTimeout(_hideSplash, SPLASH_HIDE_DELAY_MS);
  }
})();
