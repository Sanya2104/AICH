// sources/server/window.js
// Создание Application, окна, протокола "app://" и WebView2.

import { Application } from "@webviewjs/webview";
import path from "path";
import { fileURLToPath } from "url";
import { readFile } from "node:fs/promises";
import { mkdirSync, rmSync } from "node:fs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export function createApp() {
  // appRoot — это корень AICH
  const appRoot = path.resolve(__dirname, "..", "..");

  // Каталог данных WebView2
  const userDataPath = path.join(appRoot, ".data", "WebView2Data");

  // ★ Принудительно чистим кэш при запуске, чтобы WebView2 не подсовывал старые JS
  try {
    const cacheDirs = ["Cache", "Code Cache", "GPUCache", "Service Worker"];
    for (const dir of cacheDirs) {
      const p = path.join(userDataPath, "Default", dir);
      rmSync(p, { recursive: true, force: true });
    }
  } catch {}
  mkdirSync(userDataPath, { recursive: true });
  process.env["WEBVIEW2_USER_DATA_FOLDER"] = userDataPath;

  const app = new Application();
  const win = app.createBrowserWindow({
    title: "AI Code Helper",
    width: 1200,
    height: 780,
  });

  win.registerProtocol("app", async (request) => {
    const url = new URL(request.url);
    const decodedPath = decodeURIComponent(url.pathname).replace(/^\/+/, "");
    const resolved = path.resolve(appRoot, decodedPath);
    if (!resolved.startsWith(appRoot + path.sep) && resolved !== appRoot) {
      return new Response("Forbidden", {
        status: 403,
        headers: { "Content-Type": "text/plain; charset=utf-8" },
      });
    }
    try {
      const data = await readFile(resolved);
      const ext = path.extname(resolved).toLowerCase();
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

  const webview = win.createWebview({
    // ★ Добавляем ?t=... чтобы гарантированно сбросить кэш HTML
    url: "app://localhost/index.html?t=" + Date.now(),
    enableDevtools: true,
  });

  return { app, win, webview, appRoot };
}
