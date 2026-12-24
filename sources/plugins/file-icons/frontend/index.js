// sources/plugins/file-icons/frontend/index.js
// Плагин «Иконки файлов»: заменяет цветовые бейджи типов файлов
// (PS/MD/JS/JSON…) в дереве проекта на шрифтовые иконки Tabler.
//
// Механизм: регистрирует через AICH.plugins.addFileBadge() кастомные
// бейджи с полем `icon` (HTML <i class="ti ti-...">). Ядро (badgeFor +
// рендер в sidebar.js) рендерит иконку через innerHTML, если `icon`
// задан. Когда плагин ВЫКЛЮЧЕН в настройках — getFileBadge() возвращает
// null, и ядро откатывается к дефолтным цветовым бейджам.
//
// Маппинг «расширение → иконка Tabler» подобран так, чтобы иконка
// отражала тип/назначение файла и читалась в обеих темах.

(function () {
  "use strict";

  if (!window.AICH || !window.AICH.plugins) return;

  // ─── Маппинг расширение → иконка Tabler ───
  // Ключи — расширения с точкой. Иконки — из набора, который есть
  // в tabler-icons.woff2 (проверено по @tabler/icons-webfont 3.61.0).
  const ICONS = {
    // ── Код / скрипты ──
    ".js": "ti-brand-javascript",
    ".mjs": "ti-brand-javascript",
    ".cjs": "ti-brand-javascript",
    ".jsx": "ti-brand-react",
    ".ts": "ti-brand-typescript",
    ".tsx": "ti-brand-react",
    ".py": "ti-brand-python",
    ".java": "ti-code",
    ".kt": "ti-code",
    ".go": "ti-brand-golang",
    ".rs": "ti-brand-rust",
    ".c": "ti-code",
    ".h": "ti-code",
    ".cpp": "ti-code",
    ".cc": "ti-code",
    ".hpp": "ti-code",
    ".cs": "ti-brand-c-sharp",
    ".php": "ti-brand-php",
    ".rb": "ti-code",
    ".swift": "ti-brand-swift",
    ".lua": "ti-code",
    ".sh": "ti-terminal-2",
    ".bash": "ti-terminal-2",
    ".zsh": "ti-terminal-2",
    ".ps1": "ti-terminal-2",
    ".bat": "ti-terminal-2",
    ".cmd": "ti-terminal-2",
    ".sql": "ti-database",
    ".smali": "ti-file-code",

    // ── Веб / разметка ──
    ".html": "ti-brand-html5",
    ".htm": "ti-brand-html5",
    ".xml": "ti-file-type-xml",
    ".svg": "ti-vector",
    ".css": "ti-brand-css3",
    ".scss": "ti-brand-sass",
    ".sass": "ti-brand-sass",
    ".less": "ti-brand-sass",
    ".vue": "ti-brand-vue",
    ".svelte": "ti-brand-svelte",

    // ── Данные / конфиг ──
    ".json": "ti-json",
    ".yaml": "ti-settings",
    ".yml": "ti-settings",
    ".toml": "ti-settings",
    ".ini": "ti-settings",
    ".cfg": "ti-settings",
    ".conf": "ti-settings",
    ".env": "ti-settings",
    ".lock": "ti-lock",

    // ── Текст / документация ──
    ".md": "ti-markdown",
    ".markdown": "ti-markdown",
    ".txt": "ti-file-text",
    ".log": "ti-file-text",
    ".rst": "ti-file-text",
    ".pdf": "ti-file-type-pdf",
    ".doc": "ti-file-type-docx",
    ".docx": "ti-file-type-docx",
    ".xls": "ti-file-type-xls",
    ".xlsx": "ti-file-type-xls",

    // ── Изображения ──
    ".png": "ti-photo",
    ".jpg": "ti-photo",
    ".jpeg": "ti-photo",
    ".gif": "ti-photo",
    ".webp": "ti-photo",
    ".ico": "ti-photo",
    ".bmp": "ti-photo",

    // ── Архивы ──
    ".zip": "ti-file-zip",
    ".rar": "ti-file-zip",
    ".7z": "ti-file-zip",
    ".tar": "ti-file-zip",
    ".gz": "ti-file-zip",

    // ── Шрифты ──
    ".woff": "ti-letter-case",
    ".woff2": "ti-letter-case",
    ".ttf": "ti-letter-case",
    ".otf": "ti-letter-case",
    ".eot": "ti-letter-case",

    // ── Прочее ──
    ".git": "ti-git-branch",
    ".dockerfile": "ti-brand-docker",
    ".exe": "ti-world",
    ".dll": "ti-world",

    // ── Доп. популярные форматы (универсальные иконки) ──
    ".astro": "ti-code",
    ".dart": "ti-code",
    ".scala": "ti-code",
    ".ex": "ti-code",
    ".exs": "ti-code",
    ".erl": "ti-code",
    ".hs": "ti-code",
    ".clj": "ti-code",
    ".cljs": "ti-code",
    ".r": "ti-code",
    ".m": "ti-code",
    ".mm": "ti-code",
    ".pl": "ti-code",
    ".pm": "ti-code",
    ".zig": "ti-code",
    ".nim": "ti-code",
    ".groovy": "ti-code",
    ".gradle": "ti-settings",
    ".tf": "ti-settings",
    ".proto": "ti-settings",
    ".graphql": "ti-settings",
    ".gql": "ti-settings",
    ".ipynb": "ti-brand-python",
    ".csv": "ti-file-text",
    ".tsv": "ti-file-text",
    ".sqlite": "ti-database",
    ".db": "ti-database",
    ".wasm": "ti-binary",
    ".bin": "ti-binary",
    ".iso": "ti-binary",
  };

  // Иконка по умолчанию для неизвестных расширений
  const DEFAULT_ICON = "ti-file";

  function iconForExt(ext) {
    const key = String(ext || "").toLowerCase();
    return ICONS[key] || DEFAULT_ICON;
  }

  // ─── Регистрация бейджей с иконками ───
  // Собираем все уникальные расширения из маппинга + распространённые.
  const exts = Object.keys(ICONS);
  // Дополняем частыми расширениями, которых может не быть в маппинге
  const extra = [
    ".gitignore",
    ".gitattributes",
    ".npmrc",
    ".nvmrc",
    ".editorconfig",
    ".babelrc",
    ".eslintrc",
    ".prettierrc",
  ];
  const allExts = [...new Set([...exts, ...extra])];

  // Регистрируем ОДИН бейдж на все расширения с нужной иконкой.
  // addFileBadge хранит {label, cls, icon, _plugin}; getFileBadge
  // возвращает null если плагин отключён → fallback на дефолт.
  for (const ext of allExts) {
    const icon = iconForExt(ext);
    window.AICH.plugins.addFileBadge({
      extensions: [ext],
      label: "", // label не используется при наличии icon
      cls: "icon",
      icon: '<i class="ti ' + icon + '"></i>',
      _plugin: "file-icons",
    });
  }

  // Для неизвестных расширений — иконка по умолчанию через хук ядра.
  // Когда плагин ВЫКЛЮЧЕН, getFileIconFallback возвращает null (ядро
  // проверяет getDisabledSet) → откат на дефолтные цветовые бейджи.
  if (window.AICH.plugins.setFileIconFallback) {
    window.AICH.plugins.setFileIconFallback(function (ext) {
      return '<i class="ti ' + iconForExt(ext) + '"></i>';
    });
  }

  console.log("[file-icons] registered", allExts.length, "file-type icons");
})();
