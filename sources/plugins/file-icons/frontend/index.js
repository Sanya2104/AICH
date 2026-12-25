// sources/plugins/file-icons/frontend/index.js
// Плагин «Иконки файлов»: заменяет цветовые бейджи типов файлов
// (PS/MD/JS/JSON…) в дереве проекта на шрифтовые иконки Tabler,
// окрашенные в палитру Material Icon Theme (как в эталонном скриншоте).
//
// Механизм:
//   • файлы по расширению  — хук setFileIconFallback (ядро: badgeFor);
//   • файлы по имени       — хук setFileIconByName (package.json, LICENSE…);
//   • папки по имени       — хук setFolderIcon (node_modules, js, images…).
// Когда плагин ВЫКЛЮЧЕН в настройках — все хуки возвращают null, ядро
// откатывается к дефолтным цветовым бейджам и папкам без иконок.

(function () {
  "use strict";

  if (!window.AICH || !window.AICH.plugins) return;

  // ─── Маппинг расширение → иконка Tabler ───
  // Ключи — расширения с точкой. Иконки — из subset tabler-icons.woff2.
  // Цвета задаются в file-icons.css по классу .ti-* (палитра Material).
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
    ".kts": "ti-code",
    ".go": "ti-brand-golang",
    ".rs": "ti-brand-rust",
    ".c": "ti-code",
    ".h": "ti-code",
    ".cpp": "ti-code",
    ".cc": "ti-code",
    ".cxx": "ti-code",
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
    ".jsonc": "ti-json",
    ".yaml": "ti-settings",
    ".yml": "ti-settings",
    ".toml": "ti-settings",
    ".ini": "ti-settings",
    ".cfg": "ti-settings",
    ".conf": "ti-settings",
    ".env": "ti-settings",
    ".lock": "ti-lock",

    // ── Git / служебные ──
    ".gitignore": "ti-git-branch",
    ".gitattributes": "ti-git-branch",
    ".gitmodules": "ti-git-branch",
    ".git": "ti-git-branch",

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

  // ─── Special-case файлы по имени (не выражаются одним расширением) ───
  // Значение — HTML-иконка Tabler + класс цвета из file-icons.css.
  const FILE_NAMES = {
    "package.json": '<i class="ti ti-hexagon w4-npm"></i>',
    "package-lock.json": '<i class="ti ti-hexagon w4-npm"></i>',
    "npm-shrinkwrap.json": '<i class="ti ti-hexagon w4-npm"></i>',
    "license": '<i class="ti ti-file-text w4-license"></i>',
    "license.md": '<i class="ti ti-file-text w4-license"></i>',
    "license.txt": '<i class="ti ti-file-text w4-license"></i>',
    "licence": '<i class="ti ti-file-text w4-license"></i>',
    "readme": '<i class="ti ti-info-circle w4-readme"></i>',
    "readme.md": '<i class="ti ti-info-circle w4-readme"></i>',
    "readme.txt": '<i class="ti ti-info-circle w4-readme"></i>',
    ".gitignore": '<i class="ti ti-git-branch w4-git"></i>',
    ".gitattributes": '<i class="ti ti-git-branch w4-git"></i>',
    ".gitmodules": '<i class="ti ti-git-branch w4-git"></i>',
    ".editorconfig": '<i class="ti ti-settings"></i>',
    ".npmrc": '<i class="ti ti-settings"></i>',
    ".nvmrc": '<i class="ti ti-settings"></i>',
    ".babelrc": '<i class="ti ti-settings"></i>',
    ".eslintrc": '<i class="ti ti-settings"></i>',
    ".prettierrc": '<i class="ti ti-settings"></i>',
    "dockerfile": '<i class="ti ti-brand-docker"></i>',
    "makefile": '<i class="ti ti-settings w4-make"></i>',
  };

  // ─── Маппинг имя папки → класс цвета (иконка всегда ti-folder) ───
  // Цвета — палитра Material Icon Theme (folder-*.svg).
  const FOLDER_ICONS = {
    node_modules: "folder-node",
    js: "folder-javascript",
    javascript: "folder-javascript",
    ts: "folder-typescript",
    typescript: "folder-typescript",
    images: "folder-images",
    image: "folder-images",
    img: "folder-images",
    fonts: "folder-font",
    font: "folder-font",
    server: "folder-server",
    styles: "folder-css",
    style: "folder-css",
    css: "folder-css",
    plugins: "folder-plugin",
    plugin: "folder-plugin",
    sources: "folder-src",
    source: "folder-src",
    src: "folder-src",
    config: "folder-config",
    configs: "folder-config",
    dist: "folder-dist",
    test: "folder-test",
    tests: "folder-test",
    docs: "folder-docs",
    documentation: "folder-docs",
    api: "folder-api",
    github: "folder-github",
    git: "folder-git",
    python: "folder-python",
    docker: "folder-docker",
    database: "folder-database",
    db: "folder-database",
    audio: "folder-audio",
    video: "folder-video",
    pdf: "folder-pdf",
    archive: "folder-archive",
    archives: "folder-archive",
    scripts: "folder-scripts",
    utils: "folder-utils",
    utilities: "folder-utils",
    tools: "folder-tools",
    core: "folder-core",
    shared: "folder-shared",
    public: "folder-public",
    json: "folder-json",
    markdown: "folder-markdown",
    sass: "folder-sass",
    vue: "folder-vue",
    svelte: "folder-svelte",
    php: "folder-php",
    swift: "folder-swift",
    rust: "folder-rust",
    java: "folder-java",
    kotlin: "folder-kotlin",
    go: "folder-go",
    golang: "folder-go",
    license: "folder-license",
    powershell: "folder-powershell",
    svg: "folder-svg",
    theme: "folder-theme",
    themes: "folder-theme",
    ui: "folder-ui",
    components: "folder-components",
    store: "folder-store",
    routes: "folder-routes",
    middleware: "folder-middleware",
  };

  // Иконка папки: всегда папка Tabler, для известных имён — цветной класс.
  // Для неизвестных возвращаем нейтральную папку (серая, как .data/.koda).
  function folderIconFor(name) {
    const key = String(name || "").toLowerCase();
    const cls = FOLDER_ICONS[key];
    if (cls) return '<i class="ti ti-folder ' + cls + '"></i>';
    return '<i class="ti ti-folder"></i>';
  }

  function fileIconByName(name) {
    return FILE_NAMES[String(name || "").toLowerCase()] || null;
  }

  // ─── Регистрация бейджей с иконками (по расширению) ───
  const exts = Object.keys(ICONS);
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

  for (const ext of allExts) {
    const icon = iconForExt(ext);
    window.AICH.plugins.addFileBadge({
      extensions: [ext],
      label: "",
      cls: "icon",
      icon: '<i class="ti ' + icon + '"></i>',
      _plugin: "file-icons",
    });
  }

  // Иконка для неизвестных расширений (fallback).
  if (window.AICH.plugins.setFileIconFallback) {
    window.AICH.plugins.setFileIconFallback(function (ext) {
      return '<i class="ti ' + iconForExt(ext) + '"></i>';
    });
  }

  // Иконка по имени файла (package.json, LICENSE, README.md…).
  if (window.AICH.plugins.setFileIconByName) {
    window.AICH.plugins.setFileIconByName(function (name) {
      return fileIconByName(name);
    });
  }

  // Иконка папки по имени (node_modules, js, images, fonts, server…).
  if (window.AICH.plugins.setFolderIcon) {
    window.AICH.plugins.setFolderIcon(function (name) {
      return folderIconFor(name);
    });
  }

  console.log("[file-icons] registered", allExts.length, "file-type icons + folders");
})();
