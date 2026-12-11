// sources/js/boot.js
// Инициализация: каркас, рендер, восстановление сессии.

initLayout();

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
