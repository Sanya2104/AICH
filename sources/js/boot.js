// sources/js/boot.js
// Инициализация приложения: первичный рендер + восстановление сессии.
// Загружается ПОСЛЕДНИМ из обычных скриптов (перед editor-codemirror.js).

renderChat();
updateContextUI();
setupSidebarResizer();
updateTokenCounter();
renderTabBar();

(async () => {
  try {
    await restoreSession();
  } catch (e) {
    console.warn("Restore:", e);
  }
})();
