// sources/js/boot.js
// Инициализация: рендер + восстановление сессии.

renderChat();
updateContextUI();
setupSidebarResizer();
updateTokenCounter();
renderTabBar();
renderSessionsList();

(async () => {
  try {
    await restoreSession();
  } catch (e) {
    console.warn("Restore:", e);
  }
})();
