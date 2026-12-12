// sources/js/boot.js
// Инициализация: каркас, рендер, восстановление сессии.

initLayout();

renderChat();
updateContextUI();
setupSidebarResizer();
setupGitResizer();
setupAgentResizer();
updateTokenCounter();
renderTabBar();
renderSessionsList();

(async () => {
  try {
    await restoreSession();
    // ★ ФИКС: принудительно переприменяем текущую секцию после восстановления.
    //    Без force switchSection вернётся раньше времени (currentSection === name).
    //    Это даёт автозагрузку Git/sessions и корректную раскладку.
    switchSection(currentSection, true);
    // ★ ФИКС: подсветка текущей сессии — currentSessionId уже точно установлен
    renderSessionsList();
  } catch (e) {
    console.warn("Restore:", e);
  }
})();
