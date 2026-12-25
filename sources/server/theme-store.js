// sources/server/theme-store.js
// Хранение выбранной темы оформления между запусками (для splash-экрана
// и инъекции data-theme в index.html до первой отрисовки).

import path from "path";
import { readFile, writeFile, mkdir, rename } from "node:fs/promises";

const THEME_FILE_NAME = "ui-theme.json";

export async function readSavedTheme(appRoot) {
  try {
    const raw = await readFile(
      path.join(appRoot, ".data", THEME_FILE_NAME),
      "utf-8",
    );
    const parsed = JSON.parse(raw);
    if (
      parsed &&
      (parsed.theme === "dark" ||
        parsed.theme === "light" ||
        parsed.theme === "system")
    ) {
      return parsed.theme;
    }
  } catch {}
  // По умолчанию — наследуем оформление ОС.
  return "system";
}

export async function saveThemePreference(appRoot, pref) {
  if (pref !== "dark" && pref !== "light" && pref !== "system") return;
  try {
    await mkdir(path.join(appRoot, ".data"), { recursive: true });
    // Атомарная запись: сначала временный файл, затем rename.
    // Прямая запись могла бы оборваться на середине и оставить
    // битый ui-theme.json.
    const finalPath = path.join(appRoot, ".data", THEME_FILE_NAME);
    const tmpPath = finalPath + ".tmp";
    await writeFile(tmpPath, JSON.stringify({ theme: pref }), "utf-8");
    await rename(tmpPath, finalPath);
  } catch {}
}

export function injectThemeIntoHtml(html, themeName) {
  return html.replace(/<html\b([^>]*)>/, (_m, attrs) => {
    const cleaned = attrs.replace(/\s*data-theme="[^"]*"/g, "").trim();
    return `<html ${cleaned} data-theme="${themeName}">`;
  });
}
