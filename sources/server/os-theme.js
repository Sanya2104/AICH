// sources/server/os-theme.js
// Детектор темы ОС (Windows). WebView2 в этом окружении ненадёжно
// транслирует смену темы ОС во фронтенд (prefers-color-scheme /
// matchMedia), поэтому источник истины — реестр Windows
// (AppsUseLightTheme) + нативное событие окна theme-changed
// + периодический опрос реестра как запасной канал.

import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

let cached = null; // "dark" | "light" | null (не определено)
let pollTimer = null;

// Интервал запасного опроса реестра. reg.exe каждые 3с — лишняя нагрузка;
// основной канал — нативное событие theme-changed, опрос лишь fallback.
const OS_THEME_POLL_MS = 15_000;

// Читаем AppsUseLightTheme из реестра. 0 = тёмная тема, 1 = светлая.
async function readRegistryTheme() {
  try {
    const { stdout } = await execFileAsync(
      "reg",
      [
        "query",
        "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize",
        "/v",
        "AppsUseLightTheme",
      ],
      { windowsHide: true },
    );
    const m = stdout.match(/AppsUseLightTheme\s+REG_DWORD\s+0x([0-9a-f]+)/i);
    if (!m) return null;
    const v = parseInt(m[1], 16);
    if (v === 0) return "dark";
    if (v === 1) return "light";
    return null;
  } catch {
    return null;
  }
}

// Возвращает актуальную тему ОС: "dark" | "light" | null.
export async function getOsTheme() {
  const fromRegistry = await readRegistryTheme();
  if (fromRegistry) cached = fromRegistry;
  return cached;
}

// Привязка к событию theme-changed окна (вызывается из window.js).
// При смене темы ОС переспрашивает реестр и пушит новую тему на
// фронтенд через callback. Также запускает периодический опрос
// реестра как запасной канал (каждые OS_THEME_POLL_MS).
export function attachThemeWatcher(win, onThemeChanged) {
  if (!win || typeof win.on !== "function") return;

  const notify = async () => {
    const prev = cached;
    const theme = await getOsTheme();
    if (theme && theme !== prev && typeof onThemeChanged === "function") {
      try {
        onThemeChanged(theme);
      } catch {}
    }
  };

  // Канал 1: нативное событие theme-changed (моментально).
  try {
    win.on("theme-changed", notify);
  } catch (e) {
    console.warn("[os-theme] attachThemeWatcher:", e.message);
  }

  // Канал 2: периодический опрос реестра (надёжный fallback).
  // Срабатывает только если тема реально изменилась.
  if (!pollTimer) {
    pollTimer = setInterval(notify, OS_THEME_POLL_MS);
  }
}

// Остановка опроса (для graceful shutdown).
export function stopOsThemeWatcher() {
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
}
