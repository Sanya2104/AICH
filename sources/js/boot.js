// sources/js/boot.js
// Инициализация: плагины → реестр AI-моделей → populate #modelSelect →
// каркас → рендер → восстановление сессии.

// Задержка перед началом скрытия splash (мс). «Запас»: даже если
// инициализация завершилась моментально — splash не мелькнёт.
const SPLASH_HIDE_DELAY_MS = 500;
// Длительность CSS-перехода opacity (синхронно с sources/styles/splash.css).
const SPLASH_FADE_MS = 260;

// ─── Живые статусы splash-экрана ───
// Быстрая смена надписи под логотипом, чтобы экран «загрузки» выглядел
// живым. Первая фраза показывается сразу (без паузы). Для каждой надписи
// — своё базовое значение паузы (мс) + случайный джиттер ±100 мс —
// смена выглядит «неритмичной», как реальная работа этапов.
const SPLASH_PHASES = [
  { text: "Загрузка ядра…", ms: 260 },
  { text: "Загрузка UI…", ms: 420 },
  { text: "Загрузка функционала…", ms: 300 },
  { text: "Загрузка плагинов…", ms: 500 },
  { text: "Загрузка ИИ-моделей…", ms: 350 },
  { text: "Восстановление сессии…", ms: 460 },
  { text: "Почти готово…", ms: 250 },
];
let _splashPhaseTimer = null;

// Базовая пауза фазы + случайный джиттер ±100 мс (не ниже 0).
function _splashPhaseDelay(phase) {
  const jitter = (Math.random() * 2 - 1) * 100;
  return Math.max(0, phase.ms + jitter);
}

function _startSplashPhases() {
  const el = document.querySelector("#splash .splash-title");
  if (!el) return;
  // Первая фраза — сразу, без ожидания.
  el.textContent = SPLASH_PHASES[0].text;
  let i = 0;
  const tick = () => {
    i = (i + 1) % SPLASH_PHASES.length;
    const phase = SPLASH_PHASES[i];
    el.textContent = phase.text;
    // Перезапуск CSS-анимации появления строки.
    el.classList.remove("splash-swap");
    void el.offsetWidth;
    el.classList.add("splash-swap");
    _splashPhaseTimer = setTimeout(tick, _splashPhaseDelay(phase));
  };
  _splashPhaseTimer = setTimeout(tick, _splashPhaseDelay(SPLASH_PHASES[0]));
}

function _stopSplashPhases() {
  if (_splashPhaseTimer) {
    clearTimeout(_splashPhaseTimer);
    _splashPhaseTimer = null;
  }
}

if (typeof loadIdeSettings === "function") loadIdeSettings();
// initTheme НЕ вызываем здесь: theme.js сам инициализирует тему
// (DOMContentLoaded или сразу) — прямой вызов давал двойной initTheme.

_startSplashPhases();

// Скрывает splash: снимает .splash-active (app проявляется),
// вешает .splash-hide (splash уходит в 0), через SPLASH_FADE_MS + 60 мс
// удаляет узел (60 мс — небольшой запас, чтобы transition гарантированно
// доиграл до opacity:0).
function _hideSplash() {
  _stopSplashPhases();
  const splash = document.getElementById("splash");
  if (document.body) document.body.classList.remove("splash-active");
  if (splash) {
    splash.classList.add("splash-hide");
    setTimeout(() => splash.remove(), SPLASH_FADE_MS + 60);
  }
}

(async () => {
  try {
    try {
      if (window.AICH && window.AICH.plugins && window.AICH.plugins.loadAll) {
        await window.AICH.plugins.loadAll();
      }
    } catch (e) {
      console.warn("[boot] Plugins load failed:", e);
    }

    // Реестр AI-моделей → window.AICH.aiProviders → populate #modelSelect.
    // Должно произойти ДО restoreSession (она ищет saved.model среди .dd-item)
    // и ДО applyIdeSettings → applyProviderVisibility (проверяет configurable).
    try {
      const res = await window.ipcCall("providers-list", {});
      if (res.ok && Array.isArray(res.data)) {
        window.AICH = window.AICH || {};
        window.AICH.aiProviders = res.data;
        if (typeof populateModelSelect === "function") {
          populateModelSelect(res.data);
        }
        if (typeof applyProviderVisibility === "function") {
          applyProviderVisibility();
        }
        // Если пользователь уже открыл Настройки → ИИ до прихода
        // providers-list (гонка), перерисуем — иначе в секции останется
        // «Список моделей не загружен».
        try {
          if (
            typeof currentSection !== "undefined" &&
            currentSection === "settings" &&
            typeof ensureIdeSettingsRendered === "function"
          ) {
            ensureIdeSettingsRendered();
          }
        } catch {}
      } else {
        console.warn("[boot] providers-list failed:", res);
      }
    } catch (e) {
      console.warn("[boot] providers-list exception:", e);
    }

    initLayout();

    renderChat();
    updateContextUI();
    setupSidebarResizer();
    setupAgentResizer();
    setupIdeSettingsResizer();
    updateTokenCounter();
    renderTabBar();
    renderSessionsList();

    if (typeof ensureIdeSettingsRendered === "function") {
      ensureIdeSettingsRendered();
    }

    try {
      await restoreSession();
      switchSection(currentSection, true);
      renderSessionsList();
      if (typeof applyIdeSettings === "function") {
        applyIdeSettings();
      }
      if (typeof setupPanelResizers === "function") {
        setupPanelResizers();
      }
    } catch (e) {
      console.warn("[boot] Restore:", e);
    }
  } finally {
    setTimeout(_hideSplash, SPLASH_HIDE_DELAY_MS);
  }
})();
