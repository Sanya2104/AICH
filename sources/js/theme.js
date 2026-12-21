// sources/js/theme.js
// Управление темой оформления: dark / light / system.

function _parseCssColor(str) {
  if (!str) return null;
  const m = str.match(/rgba?\(([^)]+)\)/);
  if (!m) return null;
  const parts = m[1].split(",").map((s) => parseFloat(s.trim()));
  if (parts.length < 3) return null;
  return {
    r: parts[0],
    g: parts[1],
    b: parts[2],
    a: parts.length > 3 ? parts[3] : 1,
  };
}

function _syncWindowChrome(effective) {
  try {
    const fn =
      typeof window !== "undefined" && typeof window.ipcCall === "function"
        ? window.ipcCall
        : null;
    if (!fn) return;

    const bodyStyle = getComputedStyle(document.body);
    const topbar = document.querySelector(".topbar");
    const topStyle = topbar ? getComputedStyle(topbar) : bodyStyle;

    const bg =
      _parseCssColor(bodyStyle.backgroundColor) ||
      (effective === "light"
        ? { r: 255, g: 255, b: 255, a: 1 }
        : { r: 30, g: 30, b: 30, a: 1 });
    const tbBg = _parseCssColor(topStyle.backgroundColor) || bg;
    const tbBorder = _parseCssColor(topStyle.borderBottomColor) || tbBg;

    const payload = {
      bg: {
        r: Math.round(bg.r),
        g: Math.round(bg.g),
        b: Math.round(bg.b),
        a: Math.round((bg.a ?? 1) * 255),
      },
      titlebar: {
        r: Math.round(tbBg.r),
        g: Math.round(tbBg.g),
        b: Math.round(tbBg.b),
        br: Math.round(tbBorder.r),
        bg: Math.round(tbBorder.g),
        bb: Math.round(tbBorder.b),
        dark: effective === "dark",
      },
      theme: effective,
    };

    const p = fn("set-window-chrome", payload);
    if (p && typeof p.then === "function") {
      p.then((res) => {
        if (res && res.ok === false) {
          console.warn("[theme] set-window-chrome:", res.data);
        }
      }).catch((e) => console.warn("[theme] set-window-chrome:", e));
    }
  } catch (e) {
    console.warn("[theme] set-window-chrome:", e);
  }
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
