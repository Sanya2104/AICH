// sources/server/window.js
// Создание Application, окна, протокола "app://" и WebView2.

import { Application, Theme } from "@webviewjs/webview";
import path from "path";
import { fileURLToPath } from "url";
import { readFile } from "node:fs/promises";
import { realpath } from "node:fs/promises";
import { mkdirSync } from "node:fs";

import { parseIco } from "./icon.js";
import { setTargetHwnd } from "./dwm.js";
import { readSavedTheme, injectThemeIntoHtml } from "./theme-store.js";
import { getOsTheme, attachThemeWatcher } from "./os-theme.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Cache-buster сессии: подменяет статичные ?v=N в index.html на свежий
// токен при каждом старте. Иначе WebView2 держит кеш на ассетах
// (ide-settings-ui.js?v=17 и т.п.) и правки «то применяются, то нет» —
// новый index.html (?t=Date.now()) всё равно ссылается на кешированный
// старый скрипт/стиль.
const ASSET_SESSION_TOKEN = Date.now().toString(36);

function bustAssetVersions(html) {
  return html.replace(
    /(\?v=)[A-Za-z0-9._-]+/g,
    "$1" + ASSET_SESSION_TOKEN,
  );
}

export async function createApp() {
  const appRoot = path.resolve(__dirname, "..", "..");

  const userDataPath = path.join(appRoot, ".data", "WebView2Data");
  mkdirSync(userDataPath, { recursive: true });
  process.env["WEBVIEW2_USER_DATA_FOLDER"] = userDataPath;

  const savedTheme = await readSavedTheme(appRoot);
  // Для "system" — реальная тема ОС из реестра (надёжнее matchMedia).
  let effectiveTheme = savedTheme === "system" ? await getOsTheme() : savedTheme;
  if (!effectiveTheme) effectiveTheme = "dark"; // fallback
  const isDark = effectiveTheme !== "light";
  const winTheme = isDark ? Theme.Dark : Theme.Light;
  // Фон webview совпадает с --bg-app из tokens.css (иначе виден шов/бордер):
  // тёмная #07080b = (7,8,11), светлая #edeff3 = (237,239,243).
  const bgR = isDark ? 7 : 237;
  const bgG = isDark ? 8 : 239;
  const bgB = isDark ? 11 : 243;

  const app = new Application();
  const win = app.createBrowserWindow({
    title: "AICH — AI Code Helper",
    width: 1200,
    height: 780,
    visible: false,
  });
  try {
    // Для "system" — Theme.System, чтобы окно следовало за ОС
    // и событие theme-changed срабатывало при смене темы.
    win.setTheme(savedTheme === "system" ? Theme.System : winTheme);
  } catch (e) {
    console.warn("[window] win.setTheme:", e.message);
  }

  try {
    let hwnd = null;
    if (typeof win.getNativeHandleAnyThread === "function") {
      hwnd = win.getNativeHandleAnyThread();
    } else if (typeof win.getNativeHandle === "function") {
      hwnd = win.getNativeHandle();
    }
    if (hwnd != null) setTargetHwnd(hwnd);
  } catch (e) {
    console.warn("[window] hwnd:", e.message);
  }

  // Deny-list первых сегментов пути для app://: служебные каталоги
  // не отдаём через протокол вообще (даже если они внутри appRoot).
  const APP_PROTOCOL_DENY = new Set([".data", ".git", ".koda", "node_modules"]);
  // Секреты: любой сегмент, начинающийся с ".env" (.env, .env.local,
  // .env.production и т.п.), не отдаётся.
  const isDeniedSegment = (s) => {
    if (!s) return false;
    const low = s.toLowerCase();
    return APP_PROTOCOL_DENY.has(low) || low.startsWith(".env");
  };

  win.registerProtocol("app", async (request) => {
    const url = new URL(request.url);
    let decodedPath;
    try {
      decodedPath = decodeURIComponent(url.pathname).replace(/^\/+/, "");
    } catch {
      return new Response("Bad request: invalid URI encoding", {
        status: 400,
        headers: { "Content-Type": "text/plain; charset=utf-8" },
      });
    }
    // Deny-list проверяем по ВСЕМ сегментам пути: запрос вида
    // sources/../.git/config иначе обходит проверку первого сегмента.
    const segments = decodedPath.split("/");
    if (segments.some(isDeniedSegment)) {
      return new Response("Forbidden", {
        status: 403,
        headers: { "Content-Type": "text/plain; charset=utf-8" },
      });
    }
    const resolved = path.resolve(appRoot, decodedPath);
    if (!resolved.startsWith(appRoot + path.sep) && resolved !== appRoot) {
      return new Response("Forbidden", {
        status: 403,
        headers: { "Content-Type": "text/plain; charset=utf-8" },
      });
    }
    // realpath-проверка для app:// протокола.
    try {
      const realResolved = await realpath(resolved);
      const realAppRoot = await realpath(appRoot);
      if (
        !realResolved.startsWith(realAppRoot + path.sep) &&
        realResolved !== realAppRoot
      ) {
        return new Response("Forbidden: symlink escape", {
          status: 403,
          headers: { "Content-Type": "text/plain; charset=utf-8" },
        });
      }
    } catch {
      // Файл не существует — 404 ниже.
    }
    try {
      let data = await readFile(resolved);
      const ext = path.extname(resolved).toLowerCase();

      if (decodedPath === "index.html") {
        // Инъекция data-theme: для "system" — реальная тема ОС из реестра.
        const saved = await readSavedTheme(appRoot);
        const osTheme = saved === "system" ? await getOsTheme() : null;
        const effectiveForHtml = osTheme || saved || "dark";
        let html = data.toString("utf-8");
        // Cache-buster: все ?v=N → свежий токен сессии (см. выше).
        html = bustAssetVersions(html);
        const patched = injectThemeIntoHtml(html, effectiveForHtml);
        if (patched !== html) data = Buffer.from(patched, "utf-8");
      }

      const mimeTypes = {
        ".html": "text/html; charset=utf-8",
        ".js": "application/javascript; charset=utf-8",
        ".css": "text/css; charset=utf-8",
        ".json": "application/json; charset=utf-8",
        ".svg": "image/svg+xml",
        ".woff": "font/woff",
        ".woff2": "font/woff2",
        ".ttf": "font/ttf",
        ".otf": "font/otf",
        ".eot": "application/vnd.ms-fontobject",
        ".png": "image/png",
        ".jpg": "image/jpeg",
        ".jpeg": "image/jpeg",
        ".gif": "image/gif",
        ".ico": "image/x-icon",
      };
      return new Response(data, {
        headers: {
          "Content-Type": mimeTypes[ext] || "application/octet-stream",
          "Cache-Control": "no-cache, no-store, must-revalidate",
          Pragma: "no-cache",
          Expires: "0",
        },
      });
    } catch {
      return new Response(`Not found: ${url.pathname}`, {
        status: 404,
        headers: { "Content-Type": "text/plain; charset=utf-8" },
      });
    }
  });

  // DevTools: по умолчанию включены (dev-поведение не меняем),
  // продакшн может отключить через AICH_DEVTOOLS=0.
  const devtoolsEnabled = process.env.AICH_DEVTOOLS !== "0";
  const webview = win.createWebview({
  url: "about:blank",
  enableDevtools: devtoolsEnabled,
});


  try {
    webview.setBackgroundColor(bgR, bgG, bgB, 255);
    // Для "system" — Theme.System: WebView2 следует за темой ОС.
    // Серверный детектор (os-theme.js) — надёжный fallback,
    // если WebView2 не транслирует смену темы в prefers-color-scheme.
    const webviewTheme = savedTheme === "system" ? Theme.System : winTheme;
    webview.setTheme(webviewTheme);
  } catch (e) {
    console.warn("[window] webview theme:", e.message);
  }

  // Подписка на нативное событие смены темы ОС (после создания webview).
  attachThemeWatcher(win, (theme) => {
    try {
      webview.evaluateScript(`window.onOsThemeChanged && window.onOsThemeChanged("${theme}")`);
    } catch {}
  });

  let icoBuf = null;
  try {
    icoBuf = await readFile(
      path.join(appRoot, "sources", "images", "icon.ico"),
    );
    const { rgba, width: iw, height: ih } = parseIco(icoBuf);
    win.setWindowIcon(new Uint8Array(rgba), iw, ih);
  } catch (e) {
    console.warn("[window] Иконка не установлена:", e.message);
  }

  try {
    win.center();
  } catch (e) {
    console.warn("[window] center:", e.message);
  }
  try {
    win.show();
  } catch (e) {
    console.warn("[window] show:", e.message);
  }

  // Splash-экран теперь встроен в index.html (первый экран).
  // После отрисовки HTML boot.js уберёт его, когда приложение готово.
  try {
    webview.loadUrl("app://localhost/index.html?t=" + Date.now());
  } catch (e) {
    console.warn("[window] loadUrl:", e.message);
  }

  return { app, webview, appRoot };
}
