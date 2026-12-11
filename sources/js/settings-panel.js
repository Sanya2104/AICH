// sources/js/settings-panel.js
// Оверлей настроек ИИ внутри раздела «ИИ агент».
// ВАЖНО: клик на #settingsToggleBtn обрабатывается через onclick в HTML.

function toggleSettingsPanel() {
  settingsPanelOpen = !settingsPanelOpen;
  if (settingsPanelEl) {
    settingsPanelEl.style.display = settingsPanelOpen ? "" : "none";
  }
  if (settingsToggleBtn) {
    settingsToggleBtn.classList.toggle("active", settingsPanelOpen);
  }
  saveState();
}

function openSettingsPanel() {
  if (settingsPanelOpen) return;
  toggleSettingsPanel();
}

function closeSettingsPanel() {
  if (!settingsPanelOpen) return;
  toggleSettingsPanel();
}
