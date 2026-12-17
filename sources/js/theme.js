// sources/js/theme.js
// Управление темой оформления: dark / light / system.

function _themeMedia() {
  try {
    return window.matchMedia("(prefers-color-scheme: dark)");
  } catch {
    return null;
  }
}

function getEffectiveTheme() {
  const pref = (window.ideSettings && window.ideSettings.theme) || "dark";
  if (pref === "light") return "light";
  if (pref === "dark") return "dark";
  const mq = _themeMedia();
  return mq && mq.matches ? "dark" : "light";
}

function applyTheme() {
  const effective = getEffectiveTheme();
  document.documentElement.dataset.theme = effective;
  try {
    document.documentElement.style.colorScheme = effective;
  } catch {}
  if (
    window.cm &&
    window.cm.instance &&
    typeof window.cm.instance.setThemeMode === "function"
  ) {
    try {
      window.cm.instance.setThemeMode(effective === "dark");
    } catch {}
  }
  try {
    window.AICH?.plugins?.dispatch?.("onThemeChanged", effective);
  } catch {}
}

function initTheme() {
  applyTheme();
  const mq = _themeMedia();
  if (mq) {
    const handler = () => {
      const pref = (window.ideSettings && window.ideSettings.theme) || "dark";
      if (pref === "system") applyTheme();
    };
    if (typeof mq.addEventListener === "function") {
      mq.addEventListener("change", handler);
    } else if (typeof mq.addListener === "function") {
      mq.addListener(handler);
    }
  }
}

window.getEffectiveTheme = getEffectiveTheme;
window.applyTheme = applyTheme;
window.initTheme = initTheme;
