// sources/js/theme.js
// Управление темой оформления: dark / light / system.

const WINDOW_BG = {
  dark: { r: 30, g: 30, b: 30, a: 255 },
  light: { r: 255, g: 255, b: 255, a: 255 },
};

const TITLEBAR_COLOR = {
  dark: { r: 37, g: 37, b: 38, br: 26, bg: 26, bb: 26, dark: true },
  light: { r: 243, g: 243, b: 243, br: 208, bg: 208, bb: 208, dark: false },
};

function _syncWindowChrome(effective) {
  const bg = WINDOW_BG[effective] || WINDOW_BG.dark;
  const tb = TITLEBAR_COLOR[effective] || TITLEBAR_COLOR.dark;
  const fn =
    typeof window !== "undefined" && typeof window.ipcCall === "function"
      ? window.ipcCall
      : null;
  if (!fn) return;

  const call = (action, payload) => {
    try {
      const p = fn(action, payload);
      if (p && typeof p.then === "function") {
        p.then((res) => {
          if (res && res.ok === false)
            console.warn(`[theme] ${action}:`, res.data);
        }).catch((e) => console.warn(`[theme] ${action}:`, e));
      }
    } catch (e) {
      console.warn(`[theme] ${action}:`, e);
    }
  };

  call("set-window-bg", bg);
  call("set-window-titlebar-color", tb);
}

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
  _syncWindowChrome(effective);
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

if (typeof document !== "undefined") {
  document.addEventListener("DOMContentLoaded", initTheme);
} else {
  initTheme();
}

window.getEffectiveTheme = getEffectiveTheme;
window.applyTheme = applyTheme;
window.initTheme = initTheme;
