// sources/js/editor-scroll-memory.js
// Запоминание позиции скролла при открытии файлов.
// Единый источник истины — localStorage "aich.editorScroll.v1" (LRU до 300
// записей). Вкладки своей копии позиции НЕ держат — иначе конфликт источников
// (урок прошлого отката фичи). Курсор вкладки (tab.cursor) живёт отдельно и
// не трогается; прокрутка накладывается поверх него при открытии.
//
// Управление: Настройки → Редактор → «Запоминать позицию при открытии файла»
// (ideSettings.editorRememberScroll, по умолчанию включено).

const EDITOR_SCROLL_KEY = "aich.editorScroll.v1";
const EDITOR_SCROLL_MAX_ENTRIES = 300;
// Хвостовой дебаунс записи: позиция фиксируется через pause скролла.
const EDITOR_SCROLL_WRITE_DEBOUNCE_MS = 500;

const _esmStore = { entries: {}, loaded: false };
let _esmTimer = null;
let _esmPending = null; // { key, line } — последний захват до записи

function _esmEnsureLoaded() {
  if (_esmStore.loaded) return;
  _esmStore.loaded = true;
  try {
    const raw = localStorage.getItem(EDITOR_SCROLL_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && parsed.entries) {
      _esmStore.entries = parsed.entries;
    }
  } catch {}
}

function _esmEnabled() {
  return !!(
    window.ideSettings &&
    window.ideSettings.editorRememberScroll !== false
  );
}

function _esmPersist() {
  try {
    const entries = _esmStore.entries;
    const keys = Object.keys(entries);
    if (keys.length > EDITOR_SCROLL_MAX_ENTRIES) {
      // LRU-вытеснение: самые старые по ts.
      keys.sort((a, b) => (entries[a].ts || 0) - (entries[b].ts || 0));
      for (let i = 0; i < keys.length - EDITOR_SCROLL_MAX_ENTRIES; i++) {
        delete entries[keys[i]];
      }
    }
    localStorage.setItem(
      EDITOR_SCROLL_KEY,
      JSON.stringify({ version: 1, entries }),
    );
  } catch {}
}

function _esmCommit() {
  if (!_esmPending) return;
  _esmEnsureLoaded();
  const { key, line } = _esmPending;
  _esmPending = null;
  if (!(line >= 0)) return;
  _esmStore.entries[key] = { line, ts: Date.now() };
  _esmPersist();
}

// Fallback для textarea (CM не готов): строка по scrollTop, грубо.
function _esmFallbackLine() {
  const cs = getComputedStyle(codeInput);
  let lh = parseFloat(cs.lineHeight);
  if (!Number.isFinite(lh) || lh <= 0) {
    const fs = parseFloat(cs.fontSize) || 13;
    lh = fs * 1.2;
  }
  return Math.floor(codeInput.scrollTop / lh) + 1;
}

function _esmFallbackScrollTo(el, line) {
  const total = Math.max(1, el.value.split("\n").length);
  const safe = Math.min(Math.max(1, line), total);
  const ratio = (safe - 1) / total;
  el.scrollTop = Math.max(
    0,
    el.scrollHeight * ratio - el.clientHeight / 2,
  );
}

// Публичное API ---------------------------------------------------------

const EditorScrollMemory = {
  enabled: _esmEnabled,

  keyFor(root, path) {
    return (root || "") + "::" + path;
  },

  get(key) {
    if (!_esmEnabled()) return null;
    _esmEnsureLoaded();
    const e = _esmStore.entries[key];
    return e && Number.isFinite(e.line) && e.line >= 0 ? e : null;
  },

  flushNow() {
    if (_esmTimer) {
      clearTimeout(_esmTimer);
      _esmTimer = null;
    }
    _esmCommit();
  },

  // Захватить текущую позицию скролла активного вклада (дебаунс-запись).
  recordActive() {
    if (!_esmEnabled()) return;
    try {
      if (typeof activeTabIndex !== "number" || activeTabIndex < 0) return;
      const tab = openTabs[activeTabIndex];
      if (!tab || tab.kind === "image") return;
      // Внешние файлы (root=null) не запоминаются — они и так не
      // восстанавливаются автоматически.
      if (!tab.root) return;
      let line = 0;
      if (typeof isCmActive === "function" && isCmActive()) {
        line = window.cm.instance.getTopVisibleLine();
      } else if (typeof codeInput !== "undefined" && codeInput) {
        line = _esmFallbackLine();
      }
      if (!(line >= 0)) return;
      _esmPending = {
        key: EditorScrollMemory.keyFor(tab.root, tab.path),
        line,
      };
      if (_esmTimer) clearTimeout(_esmTimer);
      _esmTimer = setTimeout(() => {
        _esmTimer = null;
        _esmCommit();
      }, EDITOR_SCROLL_WRITE_DEBOUNCE_MS);
    } catch {}
  },

  // Применить запомненную позицию после открытия/переключения вкладки.
  // Возвращает true, если есть что применять (применение асинхронно,
  // после двух кадров — CM6 needs measurement pass after setValue).
  applyAfterOpen(tab) {
    if (!_esmEnabled()) return false;
    try {
      if (!tab || tab.kind === "image" || !tab.root || !tab.path) return false;
      const entry = EditorScrollMemory.get(
        EditorScrollMemory.keyFor(tab.root, tab.path),
      );
      if (!entry || !(entry.line > 0)) return false;
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          try {
            // Если вкладка успела смениться — не применяем позицию чужого файла
            const t = typeof getActiveTab === "function" ? getActiveTab() : null;
            if (!t || t.path !== tab.path || t.root !== tab.root) return;
            if (typeof isCmActive === "function" && isCmActive()) {
              window.cm.instance.scrollToTopLine(entry.line);
            } else if (typeof codeInput !== "undefined" && codeInput) {
              _esmFallbackScrollTo(codeInput, entry.line);
            }
          } catch {}
        }),
      );
      return true;
    } catch {
      return false;
    }
  },
};

// Слушатели ------------------------------------------------------------

window.addEventListener("beforeunload", () => {
  try {
    EditorScrollMemory.flushNow();
  } catch {}
});

// Fallback-захват для textarea.
if (typeof codeInput !== "undefined" && codeInput) {
  codeInput.addEventListener("scroll", () => {
    try {
      EditorScrollMemory.recordActive();
    } catch {}
  });
}

window.EditorScrollMemory = EditorScrollMemory;