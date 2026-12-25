// sources/js/theme.js
// Управление темой оформления: dark / light / system.
// Для "system" источник истины — серверный детектор темы ОС
// (реестр Windows), а не matchMedia WebView2 (ненадёжен).

let _osTheme = null; // "dark" | "light" | null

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
        ? { r: 237, g: 239, b: 243, a: 1 }
        : { r: 7, g: 8, b: 11, a: 1 });
    const tbBg = _parseCssColor(topStyle.backgroundColor) || bg;
    // Цвет рамки окна = цвет фона приложения (не полупрозрачный white
    // border-top топбара — он парсился в RGB(255,255,255) и давал белый
    // бордер вокруг окна в тёмной теме).
    const tbBorder = bg;

    const pref =
      (window.ideSettings && window.ideSettings.theme) || "system";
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
      theme:
        pref === "light" || pref === "dark" || pref === "system"
          ? pref
          : effective,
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
  const pref = (window.ideSettings && window.ideSettings.theme) || "system";
  if (pref === "light") return "light";
  if (pref === "dark") return "dark";
  // "system" — сначала серверный детектор (реестр Windows),
  // если недоступен — matchMedia как fallback.
  if (_osTheme === "dark" || _osTheme === "light") return _osTheme;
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

// Push-обработчик: сервер пушит смену темы ОС через evaluateScript.
window.onOsThemeChanged = (theme) => {
  if (theme !== "dark" && theme !== "light") return;
  _osTheme = theme;
  const pref = (window.ideSettings && window.ideSettings.theme) || "system";
  if (pref === "system") applyTheme();
};

function initTheme() {
  applyTheme();

  // Запрос темы ОС с сервера (асинхронно, не блокирует).
  if (typeof window.ipcCall === "function") {
    window
      .ipcCall("get-os-theme", {})
      .then((res) => {
        if (res && res.ok && (res.data === "dark" || res.data === "light")) {
          _osTheme = res.data;
          const pref =
            (window.ideSettings && window.ideSettings.theme) || "system";
          if (pref === "system") applyTheme();
        }
      })
      .catch(() => {});
  }

  // Fallback: matchMedia change listener (на случай если сервер недоступен).
  const mq = _themeMedia();
  if (mq) {
    const handler = () => {
      const pref = (window.ideSettings && window.ideSettings.theme) || "system";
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
  // Единый путь инициализации: если DOM ещё парсится — ждём
  // DOMContentLoaded, иначе вызываем сразу. Прямой вызов из boot.js
  // убран (иначе initTheme выполнялся дважды).
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initTheme);
  } else {
    initTheme();
  }
} else {
  initTheme();
}

window.getEffectiveTheme = getEffectiveTheme;
window.applyTheme = applyTheme;
window.initTheme = initTheme;