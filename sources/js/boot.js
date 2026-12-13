// sources/js/boot.js
// Инициализация: каркас, рендер, восстановление сессии.

if (typeof loadIdeSettings === "function") loadIdeSettings();

// Кнопка самопроверки в тулбаре (доступна всегда, не только в self-edit)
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
    // Принудительно переприменяем текущую секцию после восстановления.
    switchSection(currentSection, true);
    // Подсветка текущей сессии
    renderSessionsList();
    // Команды package.json
    if (typeof loadNpmScripts === "function") {
      loadNpmScripts().catch(() => {});
    }
    // Применить настройки IDE к CM (если он уже готов)
    if (typeof applyIdeSettings === "function") {
      applyIdeSettings();
    }
  } catch (e) {
    console.warn("Restore:", e);
  }
})();
