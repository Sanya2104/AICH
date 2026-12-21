// sources/server/dwm.js
// Установка цвета заголовка/рамки окна Windows через DWM (koffi FFI).
// Без PowerShell: прямой вызов dwmapi.dll / user32.dll.

let targetHwnd = null;
let koffiLib = null;
let loadPromise = null;
let loadFailed = false;

export function setTargetHwnd(hwnd) {
  targetHwnd = hwnd;
}

async function ensureLoaded() {
  if (koffiLib || loadFailed) return;
  if (loadPromise) return loadPromise;
  loadPromise = (async () => {
    try {
      const mod = await import("koffi");
      const koffi = mod.default || mod;
      const dwmapi = koffi.load("dwmapi.dll");
      const user32 = koffi.load("user32.dll");
      const DwmSetWindowAttribute = dwmapi.func(
        "int __stdcall DwmSetWindowAttribute(intptr_t hwnd, int attr, void *attrValue, int attrSize)",
      );
      const SetWindowPos = user32.func(
        "bool __stdcall SetWindowPos(intptr_t hWnd, intptr_t hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags)",
      );
      koffiLib = { DwmSetWindowAttribute, SetWindowPos };
    } catch (e) {
      loadFailed = true;
      console.warn(
        "[dwm] koffi не загружен, цвет заголовка недоступен:",
        e.message,
      );
    }
  })();
  await loadPromise;
}

function setDwmAttr(hwnd, attr, value) {
  const buf = Buffer.alloc(4);
  buf.writeInt32LE(value, 0);
  return koffiLib.DwmSetWindowAttribute(hwnd, attr, buf, 4);
}

export async function setTitleBarColor(r, g, b, br, bg, bb, dark) {
  if (process.platform !== "win32") return { skipped: true };
  if (!targetHwnd) return { skipped: true, reason: "no hwnd" };
  await ensureLoaded();
  if (!koffiLib) return { skipped: true, reason: "koffi not loaded" };

  const hwnd = typeof targetHwnd === "bigint" ? targetHwnd : BigInt(targetHwnd);
  const cap = ((b & 0xff) << 16) | ((g & 0xff) << 8) | (r & 0xff);
  const brd = ((bb & 0xff) << 16) | ((bg & 0xff) << 8) | (br & 0xff);
  const d = dark ? 1 : 0;

  try {
    const r1 = setDwmAttr(hwnd, 35, cap);
    const r2 = setDwmAttr(hwnd, 34, brd);
    const r3 = setDwmAttr(hwnd, 20, d);
    const r4 = setDwmAttr(hwnd, 19, d);
    try {
      koffiLib.SetWindowPos(
        hwnd,
        0n,
        0,
        0,
        0,
        0,
        0x0020 | 0x0001 | 0x0002 | 0x0004,
      );
    } catch {}
    return { ok: true, cap: r1, brd: r2, dark20: r3, dark19: r4 };
  } catch (e) {
    console.warn("[dwm] ошибка:", e.message);
    return { ok: false, error: e.message };
  }
}
