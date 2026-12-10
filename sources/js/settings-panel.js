// sources/js/settings-panel.js
// Правая панель настроек AI.
// ВАЖНО: клик на #settingsToggleBtn обрабатывается через onclick в HTML.
//        НЕ добавляем здесь addEventListener — иначе двойной toggle.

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
