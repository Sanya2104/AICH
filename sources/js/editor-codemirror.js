// sources/js/editor-codemirror.js
// CodeMirror 6. Module-скрипт.

import {
  EditorView,
  keymap,
  lineNumbers,
  highlightActiveLineGutter,
  highlightSpecialChars,
  drawSelection,
  dropCursor,
  rectangularSelection,
  crosshairCursor,
  highlightActiveLine,
} from "./vendor/codemirror-bundle.js";
import { EditorState, Compartment } from "./vendor/codemirror-bundle.js";
import {
  defaultKeymap,
  history,
  historyKeymap,
  indentWithTab,
} from "./vendor/codemirror-bundle.js";
import {
  bracketMatching,
  foldGutter,
  indentOnInput,
  syntaxHighlighting,
  foldKeymap,
  indentUnit,
} from "./vendor/codemirror-bundle.js";
import {
  gutter,
  GutterMarker,
  RangeSetBuilder,
} from "./vendor/codemirror-bundle.js";
import { StreamLanguage } from "./vendor/codemirror-bundle.js";
import {
  closeBrackets,
  autocompletion,
  closeBracketsKeymap,
  completionKeymap,
} from "./vendor/codemirror-bundle.js";
import {
  searchKeymap,
  highlightSelectionMatches,
} from "./vendor/codemirror-bundle.js";

import { getLanguageForPath } from "./cm-languages.js";
import {
  makeTheme,
  vsCodeHighlight,
  vsCodeLightHighlight,
} from "./cm-theme.js";

const cmPhrases = EditorState.phrases.of({
  Find: "Найти",
  Replace: "Заменить",
  next: "Следующее",
  previous: "Предыдущее",
  all: "Все",
  "match case": "Учёт регистра",
  regexp: "Regex",
  "by word": "Слово целиком",
  replace: "Заменить",
  "replace all": "Заменить всё",
  close: "Закрыть",
  "current match": "Текущее",
  "replaced $ matches": "Заменено: $",
  "replaced match on line $": "Заменено в строке $",
  "on line": "в строке",
});

function _initialDark() {
  try {
    const ds = document.documentElement.dataset.theme;
    if (ds === "light") return false;
    if (ds === "dark") return true;
  } catch {}
  const pref = (window.ideSettings && window.ideSettings.theme) || "system";
  if (pref === "light") return false;
  if (pref === "dark") return true;
  try {
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    return mq ? mq.matches : false;
  } catch {
    return false;
  }
}

function createEditor(host, opts = {}) {
  const cfg = window.ideSettings || {};
  const initialFontSize = Number(cfg.editorFontSize) || 13;
  const initialTabSize = Number(cfg.editorTabSize) || 2;
  const initialWordWrap = !!cfg.editorWordWrap;
  const initialLineNumbers = cfg.editorLineNumbers !== false;
  const initialDark = _initialDark();

  const languageCompartment = new Compartment();
  const themeCompartment = new Compartment();
  const highlightCompartment = new Compartment();
  const tabSizeCompartment = new Compartment();
  const lineWrapCompartment = new Compartment();
  const lineNumbersCompartment = new Compartment();

  // Гуттер «изменённые строки» (плагин git): номера строк изменённых
  // относительно HEAD. Компартмент объявлен ДО lineNumbers — поэтому его
  // колонка рендерится ЛЕВЕЕ номеров (порядок гуттеров = порядок
  // extensions). Пустой маркер → нулевая ширина, сдвига нет.
  const gitGutterCompartment = new Compartment();
  let _gitLines = null; // Set<number> | null
  class GitLineBarMarker extends GutterMarker {
    eq(other) {
      return other instanceof GitLineBarMarker;
    }
    toDOM() {
      const s = document.createElement("span");
      s.className = "cm-git-line-bar";
      return s;
    }
  }
  const _gitMarker = new GitLineBarMarker();
  // ВАЖНО: gutter().markers — это (view) => RangeSet<GutterMarker>, а НЕ
  // per-line функция (иначе внутренности гуттера падают и рендер всех
  // гуттеров, включая номера строк, отключается). Паттерн — как у
  // foldGutter: RangeSetBuilder + add(lineFrom, lineFrom, marker).
  function _gitGutterMarkers(view) {
    try {
      const b = new RangeSetBuilder();
      if (_gitLines && _gitLines.size) {
        const total = view.state.doc.lines;
        for (const n of _gitLines) {
          if (n >= 1 && n <= total) {
            const from = view.state.doc.line(n).from;
            b.add(from, from, _gitMarker);
          }
        }
      }
      return b.finish();
    } catch {
      return new RangeSetBuilder().finish();
    }
  }
  function _gitGutterExtension() {
    return gutter({
      class: "cm-git-gutter",
      markers: _gitGutterMarkers,
    });
  }

  const initialLang = getLanguageForPath(opts.initialPath || "");
  const bridge = {
    _programmatic: false,
    _dark: initialDark,
    _fontSize: initialFontSize,
    _currentPath: "",
  };

  const startState = EditorState.create({
    doc: opts.initialText || "",
    extensions: [
      // Порядок гуттеров = порядок extensions: наш гуттер ДО lineNumbers,
      // чтобы полоска рендерилась левее номеров строк.
      gitGutterCompartment.of(_gitGutterExtension()),
      lineNumbersCompartment.of(initialLineNumbers ? lineNumbers() : []),
      highlightActiveLineGutter(),
      highlightSpecialChars(),
      history(),
      foldGutter(),
      /* drawSelection() ОТКЛЮЧЁН: он рисует свой слой .cm-selectionBackground,
         который конфликтует с нативным ::selection браузера (двойной рендер,
         «мерцающий» цвет при смене фокуса). Нативное выделение стабильно и
         задаётся через ::selection в cm-theme.js — один источник цвета. */
      dropCursor(),
      EditorState.allowMultipleSelections.of(true),
      indentOnInput(),
      highlightCompartment.of(
        syntaxHighlighting(
          initialDark ? vsCodeHighlight : vsCodeLightHighlight,
          { fallback: true },
        ),
      ),
      bracketMatching(),
      closeBrackets(),
      autocompletion(),
      rectangularSelection(),
      crosshairCursor(),
      highlightActiveLine(),
      highlightSelectionMatches(),
      cmPhrases,
      keymap.of([
        ...closeBracketsKeymap,
        ...defaultKeymap,
        ...searchKeymap,
        ...historyKeymap,
        ...foldKeymap,
        ...completionKeymap,
        indentWithTab,
      ]),
      tabSizeCompartment.of(indentUnit.of(" ".repeat(initialTabSize))),
      lineWrapCompartment.of(initialWordWrap ? EditorView.lineWrapping : []),
      themeCompartment.of(makeTheme(initialFontSize, initialDark)),
      languageCompartment.of(initialLang),
      EditorView.updateListener.of((update) => {
        if (
          update.docChanged &&
          !bridge._programmatic &&
          typeof opts.onChange === "function"
        ) {
          opts.onChange();
        }
        if (
          update.selectionSet &&
          !bridge._programmatic &&
          typeof opts.onCursor === "function"
        ) {
          opts.onCursor();
        }
      }),
    ],
  });

  const view = new EditorView({ state: startState, parent: host });

  Object.assign(bridge, {
    view,
    languageCompartment,
    themeCompartment,
    highlightCompartment,
    tabSizeCompartment,
    lineWrapCompartment,
    lineNumbersCompartment,
    getValue: () => view.state.doc.toString(),
    setValue: (v) => {
      bridge._programmatic = true;
      try {
        view.dispatch({
          changes: { from: 0, to: view.state.doc.length, insert: v || "" },
        });
      } finally {
        bridge._programmatic = false;
      }
    },
    setLanguage: (path) => {
      bridge._currentPath = path || "";
      bridge._programmatic = true;
      try {
        const lang = getLanguageForPath(path || "");
        view.dispatch({ effects: languageCompartment.reconfigure(lang) });
      } finally {
        bridge._programmatic = false;
      }
    },
    setFontSize: (px) => {
      const size = Math.max(8, Math.min(48, parseInt(px, 10) || 13));
      bridge._fontSize = size;
      bridge._programmatic = true;
      try {
        view.dispatch({
          effects: themeCompartment.reconfigure(makeTheme(size, bridge._dark)),
        });
      } finally {
        bridge._programmatic = false;
      }
    },
    setThemeMode: (dark) => {
      bridge._dark = !!dark;
      bridge._programmatic = true;
      try {
        // Re-apply language alongside theme+highlight so CodeMirror
        // re-parses the document with the new highlight style (otherwise
        // syntax highlighting breaks after theme switch).
        const lang = bridge._currentPath
          ? getLanguageForPath(bridge._currentPath)
          : [];
        view.dispatch({
          effects: [
            themeCompartment.reconfigure(
              makeTheme(bridge._fontSize, bridge._dark),
            ),
            highlightCompartment.reconfigure(
              syntaxHighlighting(
                bridge._dark ? vsCodeHighlight : vsCodeLightHighlight,
                { fallback: true },
              ),
            ),
            languageCompartment.reconfigure(lang),
          ],
        });
      } finally {
        bridge._programmatic = false;
      }
    },
    setTabSize: (n) => {
      const size = Math.max(1, Math.min(16, parseInt(n, 10) || 2));
      bridge._programmatic = true;
      try {
        view.dispatch({
          effects: tabSizeCompartment.reconfigure(
            indentUnit.of(" ".repeat(size)),
          ),
        });
      } finally {
        bridge._programmatic = false;
      }
    },
    setWordWrap: (on) => {
      bridge._programmatic = true;
      try {
        view.dispatch({
          effects: lineWrapCompartment.reconfigure(
            on ? EditorView.lineWrapping : [],
          ),
        });
      } finally {
        bridge._programmatic = false;
      }
    },
    setLineNumbers: (on) => {
      bridge._programmatic = true;
      try {
        view.dispatch({
          effects: lineNumbersCompartment.reconfigure(on ? lineNumbers() : []),
        });
      } finally {
        bridge._programmatic = false;
      }
    },
    getCursor: () => view.state.selection.main.head,
    setCursor: (pos) => {
      if (typeof pos !== "number" || pos < 0) return;
      bridge._programmatic = true;
      try {
        const clamped = Math.min(pos, view.state.doc.length);
        // Прокрутка к курсору — иначе при переключении вкладок
        // остаётся прокрутка предыдущего файла (общий EditorView).
        view.dispatch({
          selection: { anchor: clamped, head: clamped },
          effects: EditorView.scrollIntoView(clamped, { y: "nearest" }),
        });
      } finally {
        bridge._programmatic = false;
      }
    },
    getSelection: () => {
      const sel = view.state.selection.main;
      return {
        text: view.state.sliceDoc(sel.from, sel.to),
        from: sel.from,
        to: sel.to,
      };
    },
    getSelectionLineRange: () => {
      const sel = view.state.selection.main;
      const startLine = view.state.doc.lineAt(sel.from).number;
      const endLine = view.state.doc.lineAt(sel.to).number;
      return { startLine, endLine };
    },
    requestMeasure: () => view.requestMeasure(),
    scrollToLine: (line) => {
      if (line < 1) return;
      const safe = Math.min(line, view.state.doc.lines);
      const info = view.state.doc.line(safe);
      bridge._programmatic = true;
      try {
        view.dispatch({
          selection: { anchor: info.from, head: info.from },
          effects: EditorView.scrollIntoView(info.from, { y: "center" }),
        });
      } finally {
        bridge._programmatic = false;
      }
      view.focus();
    },
    // Номер логической строки первой видимой (для запоминания скролла).
    getTopVisibleLine: () => {
      try {
        const block = view.lineBlockAtHeight(
          Math.max(0, view.scrollDOM.scrollTop),
        );
        if (!block) return 0;
        return view.state.doc.lineAt(block.from).number;
      } catch {
        return 0;
      }
    },
    // Внешние маркеры строк (плагин git): Set<number> номеров строк или
    // null (сброс). Перерисовывает только гуттер-компармент.
    setGitLines: (lines) => {
      _gitLines = lines instanceof Set ? lines : null;
      bridge._programmatic = true;
      try {
        view.dispatch({
          effects: gitGutterCompartment.reconfigure(_gitGutterExtension()),
        });
      } finally {
        bridge._programmatic = false;
      }
    },
    // Прокрутить к строке так, чтобы она стала первой видимой (y:"start").
    // Курсор НЕ трогаем — в отличие от scrollToLine.
    scrollToTopLine: (line) => {
      if (!(line >= 1)) return;
      const safe = Math.min(line, view.state.doc.lines);
      const from = view.state.doc.line(safe).from;
      bridge._programmatic = true;
      try {
        view.dispatch({
          effects: EditorView.scrollIntoView(from, { y: "start" }),
        });
      } finally {
        bridge._programmatic = false;
      }
    },
  });

  // Запоминание позиции скролла активного файла (единый store в
  // editor-scroll-memory.js). Дебаунс внутри recordActive().
  try {
    view.scrollDOM.addEventListener(
      "scroll",
      () => {
        try {
          window.EditorScrollMemory?.recordActive();
        } catch {}
      },
      { passive: true },
    );
  } catch {}

  return bridge;
}

window.cm = {
  instance: null,
  create: (host, opts) => {
    window.cm.instance = createEditor(host, opts || {});
    return window.cm.instance;
  },
};

window.AICH_editor = {
  _languages: new Map(),
  // Плагин smali-lang получает StreamLanguage отсюда
  // вместо импорта с CDN esm.sh.
  StreamLanguage,

  registerLanguage({ extensions, getLanguage }) {
    if (!Array.isArray(extensions) || !extensions.length) return;
    if (typeof getLanguage !== "function") return;

    for (const ext of extensions) {
      this._languages.set(String(ext).toLowerCase(), getLanguage);
    }

    try {
      if (window.cm && window.cm.instance) {
        const active =
          typeof getActiveFile === "function" ? getActiveFile() : "";
        if (active) {
          const ext = (() => {
            const i = active.lastIndexOf(".");
            return i >= 0 ? active.slice(i).toLowerCase() : "";
          })();
          if (extensions.some((e) => String(e).toLowerCase() === ext)) {
            window.cm.instance.setLanguage(active);
          }
        }
      }
    } catch (e) {
      console.warn("[AICH_editor] registerLanguage: reapply failed:", e);
    }
  },

  getLanguage(ext) {
    const fn = this._languages.get(String(ext).toLowerCase());
    return fn ? fn() : null;
  },
};

document.dispatchEvent(new CustomEvent("aich-editor-ready"));

(function waitForBoot() {
  let attempts = 0;
  const tick = () => {
    if (typeof window.onCmLoaded === "function") {
      window.onCmLoaded();
      return;
    }
    if (attempts++ >= 300) {
      console.warn("[CM6] onCmLoaded not set after 9s, giving up");
      return;
    }
    setTimeout(tick, 30);
  };
  tick();
})();

console.log(
  "[CM6] Loaded with syntax highlighting, dark/light themes, RU search panel",
);
