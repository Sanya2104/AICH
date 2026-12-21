// sources/server/window.js
// Создание Application, окна, протокола "app://" и WebView2.

import { Application, Theme } from "@webviewjs/webview";
import path from "path";
import { fileURLToPath } from "url";
import { readFile } from "node:fs/promises";
import { mkdirSync, rmSync } from "node:fs";
import { spawn } from "node:child_process";
import { inflateSync } from "node:zlib";

import { readSavedTheme, injectThemeIntoHtml } from "./theme-store.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const SPLASH_COLORS = {
  dark: {
    bg: "#1e1e1e",
    text: "#eee",
    title: "#ccc",
    spinnerTrack: "#333",
    spinnerTop: "#0e639c",
  },
  light: {
    bg: "#ffffff",
    text: "#1f2328",
    title: "#333",
    spinnerTrack: "#d0d0d0",
    spinnerTop: "#0969da",
  },
};

function makeSplashHtml(themeName, icoBuf) {
  const c = SPLASH_COLORS[themeName === "light" ? "light" : "dark"];
  let logoHtml;
  if (icoBuf && icoBuf.length > 0) {
    const dataUrl = `data:image/x-icon;base64,${icoBuf.toString("base64")}`;
    logoHtml = `<img class="logo" src="${dataUrl}" alt="" />`;
  } else {
    logoHtml = `<div class="logo logo-emoji">🤖</div>`;
  }
  return `<!doctype html>
<html lang="ru">
<head>
<meta charset="utf-8">
<style>
  html, body {
    margin: 0;
    padding: 0;
    height: 100%;
    background: ${c.bg};
    color: ${c.text};
    font-family: "Segoe UI", sans-serif;
    display: flex;
    align-items: center;
    justify-content: center;
    overflow: hidden;
  }
  .splash {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 18px;
  }
  .logo {
    animation: pulse 1.6s ease-in-out infinite;
  }
  img.logo {
    width: 64px;
    height: 64px;
    object-fit: contain;
    display: block;
  }
  .logo-emoji {
    font-size: 56px;
    line-height: 1;
  }
  .title {
    font-size: 20px;
    font-weight: 600;
    letter-spacing: 0.5px;
    color: ${c.title};
  }
  .spinner {
    width: 28px;
    height: 28px;
    border: 3px solid ${c.spinnerTrack};
    border-top-color: ${c.spinnerTop};
    border-radius: 50%;
    animation: spin 0.8s linear infinite;
  }
  @keyframes spin {
    to { transform: rotate(360deg); }
  }
  @keyframes pulse {
    0%, 100% { transform: scale(1); opacity: 1; }
    50% { transform: scale(1.08); opacity: 0.85; }
  }
</style>
</head>
<body>
  <div class="splash">
    ${logoHtml}
    <div class="title">AICH</div>
    <div class="spinner"></div>
  </div>
</body>
</html>`;
}

function decodePngToRgba(buf) {
  if (buf.length < 8 || buf[0] !== 0x89 || buf[1] !== 0x50)
    throw new Error("PNG: неверная сигнатура");
  let pos = 8;
  let width = 0,
    height = 0,
    bitDepth = 0,
    colorType = 0,
    interlace = 0;
  let palette = null,
    trns = null;
  const idat = [];
  while (pos + 8 <= buf.length) {
    const len = buf.readUInt32BE(pos);
    const type = buf.toString("ascii", pos + 4, pos + 8);
    const data = buf.subarray(pos + 8, pos + 8 + len);
    if (type === "IHDR") {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
      interlace = data[12];
    } else if (type === "PLTE") palette = data;
    else if (type === "tRNS") trns = data;
    else if (type === "IDAT") idat.push(data);
    else if (type === "IEND") break;
    pos += 12 + len;
  }
  if (!width || !height) throw new Error("PNG: нет IHDR");
  if (interlace) throw new Error("PNG: interlaced не поддерживается");
  if (bitDepth !== 8)
    throw new Error(`PNG: bitDepth=${bitDepth} не поддерживается`);
  const channels =
    colorType === 6
      ? 4
      : colorType === 2
        ? 3
        : colorType === 3
          ? 1
          : colorType === 0
            ? 1
            : 0;
  if (!channels)
    throw new Error(`PNG: colorType=${colorType} не поддерживается`);

  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  const out = Buffer.alloc(width * height * 4);
  const prev = Buffer.alloc(stride);
  const cur = Buffer.alloc(stride);
  let rp = 0;
  const paeth = (a, b, c) => {
    const p = a + b - c;
    const pa = Math.abs(p - a),
      pb = Math.abs(p - b),
      pc = Math.abs(p - c);
    if (pa <= pb && pa <= pc) return a;
    if (pb <= pc) return b;
    return c;
  };

  for (let y = 0; y < height; y++) {
    const filter = raw[rp++];
    for (let x = 0; x < stride; x++) {
      const v = raw[rp++];
      const a = x >= channels ? cur[x - channels] : 0;
      const b = prev[x];
      const c = x >= channels ? prev[x - channels] : 0;
      let r;
      switch (filter) {
        case 0:
          r = v;
          break;
        case 1:
          r = (v + a) & 0xff;
          break;
        case 2:
          r = (v + b) & 0xff;
          break;
        case 3:
          r = (v + ((a + b) >> 1)) & 0xff;
          break;
        case 4:
          r = (v + paeth(a, b, c)) & 0xff;
          break;
        default:
          throw new Error("PNG: неизвестный фильтр " + filter);
      }
      cur[x] = r;
    }
    for (let x = 0; x < width; x++) {
      const di = (y * width + x) * 4;
      if (colorType === 6) {
        const si = x * 4;
        out[di] = cur[si];
        out[di + 1] = cur[si + 1];
        out[di + 2] = cur[si + 2];
        out[di + 3] = cur[si + 3];
      } else if (colorType === 2) {
        const si = x * 3;
        out[di] = cur[si];
        out[di + 1] = cur[si + 1];
        out[di + 2] = cur[si + 2];
        out[di + 3] = 255;
      } else if (colorType === 3) {
        const idx = cur[x];
        if (!palette || idx * 3 + 2 >= palette.length) {
          out[di + 3] = 0;
          continue;
        }
        out[di] = palette[idx * 3];
        out[di + 1] = palette[idx * 3 + 1];
        out[di + 2] = palette[idx * 3 + 2];
        out[di + 3] = trns && idx < trns.length ? trns[idx] : 255;
      } else {
        const g = cur[x];
        out[di] = g;
        out[di + 1] = g;
        out[di + 2] = g;
        out[di + 3] = 255;
      }
    }
    cur.copy(prev);
  }
  return { rgba: out, width, height };
}

function parseIco(buf) {
  if (buf.length < 6 || buf.readUInt16LE(0) !== 0 || buf.readUInt16LE(2) !== 1)
    throw new Error("Не ICO-файл");
  const count = buf.readUInt16LE(4);
  let best = null;
  for (let i = 0; i < count; i++) {
    const off = 6 + i * 16;
    if (off + 16 > buf.length) break;
    const w = buf[off] || 256;
    const h = buf[off + 1] || 256;
    const size = buf.readUInt32LE(off + 8);
    const offset = buf.readUInt32LE(off + 12);
    if (!best || w * h > best.w * best.h) best = { w, h, size, offset };
  }
  if (!best) throw new Error("Нет записей в ICO");
  const data = buf.subarray(best.offset, best.offset + best.size);

  if (data[0] === 0x89 && data[1] === 0x50) return decodePngToRgba(data);

  if (data.length < 40) throw new Error("BMP: заголовок обрезан");
  const bpp = data.readUInt16LE(14);
  if (bpp !== 32) throw new Error(`Неподдерживаемый bpp: ${bpp}`);
  const bw = data.readInt32LE(4);
  const bhRaw = data.readInt32LE(8);
  const maskRow = Math.floor((bw + 31) / 32) * 4;
  let bh = bhRaw;
  if (bhRaw === bw * 2) {
    const need = 40 + (bhRaw / 2) * bw * 4 + (bhRaw / 2) * maskRow;
    if (data.length >= need - 4) bh = bhRaw / 2;
  }
  const rgba = Buffer.alloc(bw * bh * 4);
  for (let y = 0; y < bh; y++) {
    const srcRow = 40 + (bh - 1 - y) * bw * 4;
    for (let x = 0; x < bw; x++) {
      const si = srcRow + x * 4;
      const di = (y * bw + x) * 4;
      rgba[di] = data[si + 2];
      rgba[di + 1] = data[si + 1];
      rgba[di + 2] = data[si];
      rgba[di + 3] = data[si + 3];
    }
  }
  return { rgba, width: bw, height: bh };
}

// ── DWM: постоянный PowerShell-воркер ────────────────────────────────────────

let psWorker = null;
let psReady = false;
let psQueue = [];
const psPending = new Map();
let psSeq = 0;

function startPsWorker() {
  if (psWorker || process.platform !== "win32") return;

  const script = `
Add-Type @'
using System;
using System.Runtime.InteropServices;
using System.Text;
public class WinDwmHelper {
    public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
    [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);
    [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);
    [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);
    [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);
    [DllImport("dwmapi.dll")] public static extern int DwmSetWindowAttribute(IntPtr hwnd, int attr, ref int attrValue, int attrSize);
    private static IntPtr _cachedHwnd = IntPtr.Zero;
    public static IntPtr FindHwnd(uint targetPid) {
        if (_cachedHwnd != IntPtr.Zero) return _cachedHwnd;
        IntPtr found = IntPtr.Zero;
        EnumWindows(delegate(IntPtr hWnd, IntPtr lParam) {
            uint pid;
            GetWindowThreadProcessId(hWnd, out pid);
            if (pid == targetPid && IsWindowVisible(hWnd)) {
                StringBuilder sb = new StringBuilder(256);
                GetWindowText(hWnd, sb, 256);
                if (sb.Length > 0) { found = hWnd; return false; }
            }
            return true;
        }, IntPtr.Zero);
        _cachedHwnd = found;
        return found;
    }
    public static string ApplyColor(IntPtr hwnd, int cap, int brd, int dark) {
        int c = cap, b = brd, d = dark;
        int r1 = DwmSetWindowAttribute(hwnd, 35, ref c, 4);
        int r2 = DwmSetWindowAttribute(hwnd, 34, ref b, 4);
        int r3 = DwmSetWindowAttribute(hwnd, 20, ref d, 4);
        int r4 = DwmSetWindowAttribute(hwnd, 19, ref d, 4);
        SetWindowPos(hwnd, IntPtr.Zero, 0, 0, 0, 0, 0x0020 | 0x0001 | 0x0002 | 0x0004);
        return "cap=" + r1 + ",brd=" + r2 + ",dark20=" + r3 + ",dark19=" + r4;
    }
}
'@
[Console]::Out.WriteLine("READY")
[Console]::Out.Flush()
while ($true) {
  $line = [Console]::In.ReadLine()
  if ($null -eq $line) { break }
  if ($line -eq "QUIT") { break }
  $parts = $line.Split(' ')
  if ($parts.Length -lt 4) { continue }
  $id = $parts[0]
  $cap = [int]$parts[1]
  $brd = [int]$parts[2]
  $dark = [int]$parts[3]
  $hwnd = [WinDwmHelper]::FindHwnd([uint32]${process.pid})
  if ($hwnd -eq [IntPtr]::Zero) {
    [Console]::Out.WriteLine("$id ERROR HWND_NOT_FOUND")
  } else {
    $res = [WinDwmHelper]::ApplyColor($hwnd, $cap, $brd, $dark)
    [Console]::Out.WriteLine("$id OK $res")
  }
  [Console]::Out.Flush()
}
`;
  const encoded = Buffer.from(script, "utf16le").toString("base64");
  psWorker = spawn(
    "powershell",
    ["-NoProfile", "-ExecutionPolicy", "Bypass", "-EncodedCommand", encoded],
    { windowsHide: true, stdio: ["pipe", "pipe", "pipe"] },
  );
  let buf = "";
  psWorker.stdout.on("data", (chunk) => {
    buf += chunk.toString();
    let idx;
    while ((idx = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, idx).trim();
      buf = buf.slice(idx + 1);
      if (line === "READY") {
        psReady = true;
        for (const item of psQueue) {
          try {
            psWorker.stdin.write(
              `${item.id} ${item.cap} ${item.brd} ${item.dark}\n`,
            );
          } catch {}
        }
        psQueue = [];
      } else {
        const m = /^(\d+)\s+(OK|ERROR)\s*(.*)$/.exec(line);
        if (m) {
          const id = Number(m[1]);
          const ok = m[2] === "OK";
          const rest = m[3] || "";
          const pending = psPending.get(id);
          if (pending) {
            psPending.delete(id);
            clearTimeout(pending.timer);
            if (ok) pending.resolve(rest);
            else pending.reject(new Error(rest || "dwm error"));
          }
        }
      }
    }
  });
  psWorker.on("exit", () => {
    psReady = false;
    psWorker = null;
    for (const p of psPending.values()) {
      clearTimeout(p.timer);
      p.reject(new Error("PS worker exited"));
    }
    psPending.clear();
  });
  psWorker.on("error", () => {
    psReady = false;
    psWorker = null;
  });
}

export function setTitleBarColor(r, g, b, br, bg, bb, dark) {
  if (process.platform !== "win32") return Promise.resolve({ skipped: true });
  if (!psWorker) startPsWorker();
  return new Promise((resolve, reject) => {
    const id = ++psSeq;
    const cap = ((b & 0xff) << 16) | ((g & 0xff) << 8) | (r & 0xff);
    const brd = ((bb & 0xff) << 16) | ((bg & 0xff) << 8) | (br & 0xff);
    const d = dark ? 1 : 0;
    const timer = setTimeout(() => {
      if (psPending.has(id)) {
        psPending.delete(id);
        reject(new Error("timeout"));
      }
    }, 5000);
    psPending.set(id, { resolve, reject, timer });
    if (psReady) {
      try {
        psWorker.stdin.write(`${id} ${cap} ${brd} ${d}\n`);
      } catch (e) {
        psPending.delete(id);
        clearTimeout(timer);
        reject(e);
      }
    } else {
      psQueue.push({ id, cap, brd, dark: d });
    }
  });
}

process.on("exit", () => {
  if (psWorker) {
    try {
      psWorker.kill();
    } catch {}
  }
});

// ── Создание приложения ──────────────────────────────────────────────────────

export async function createApp() {
  const appRoot = path.resolve(__dirname, "..", "..");

  if (process.platform === "win32") startPsWorker();

  const userDataPath = path.join(appRoot, ".data", "WebView2Data");

  try {
    const cacheDirs = ["Cache", "Code Cache", "GPUCache", "Service Worker"];
    for (const dir of cacheDirs) {
      const p = path.join(userDataPath, "Default", dir);
      rmSync(p, { recursive: true, force: true });
    }
  } catch {}
  mkdirSync(userDataPath, { recursive: true });
  process.env["WEBVIEW2_USER_DATA_FOLDER"] = userDataPath;

  const savedTheme = await readSavedTheme(appRoot);
  const isDark = savedTheme !== "light";
  const winTheme = isDark ? Theme.Dark : Theme.Light;
  const bgR = isDark ? 30 : 255;
  const bgG = isDark ? 30 : 255;
  const bgB = isDark ? 30 : 255;

  const app = new Application();
  const win = app.createBrowserWindow({
    title: "AICH — AI Code Helper",
    width: 1200,
    height: 780,
    visible: false,
  });
  try {
    win.setTheme(winTheme);
  } catch (e) {
    console.warn("[window] win.setTheme:", e.message);
  }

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
      let data = await readFile(resolved);
      const ext = path.extname(resolved).toLowerCase();

      if (decodedPath === "index.html") {
        const saved = await readSavedTheme(appRoot);
        const html = data.toString("utf-8");
        const patched = injectThemeIntoHtml(html, saved);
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

  const webview = win.createWebview({
    url: "about:blank",
    enableDevtools: true,
  });

  try {
    webview.setBackgroundColor(bgR, bgG, bgB, 255);
    webview.setTheme(winTheme);
  } catch (e) {
    console.warn("[window] webview theme:", e.message);
  }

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

  // Центрируем окно на текущем мониторе до показа
  try {
    win.center();
  } catch (e) {
    console.warn("[window] center:", e.message);
  }

  // Показываем окно со splash-экраном в цветах сохранённой темы
  try {
    webview.loadHtml(makeSplashHtml(savedTheme, icoBuf));
  } catch (e) {
    console.warn("[window] loadHtml:", e.message);
  }
  try {
    win.show();
  } catch (e) {
    console.warn("[window] show:", e.message);
  }

  // Загружаем основное приложение после отрисовки splash-экрана
  setTimeout(() => {
    try {
      webview.loadUrl("app://localhost/index.html?t=" + Date.now());
    } catch (e) {
      console.warn("[window] loadUrl:", e.message);
    }
  }, 200);

  return { app, webview, appRoot };
}
