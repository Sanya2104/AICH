// sources/server/plugin-registry.js
// Backend реестр плагинов AICH.
// Сканирует sources/plugins/*/plugin.json, подгружает backend/index.js
// (default export { id, handlers: { action: fn } }).
// Плагин-хендлеры вызываются из ipc.js до встроенного switch.

import path from "node:path";
import { fileURLToPath } from "node:url";
import { readdir, readFile, stat, realpath } from "node:fs/promises";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PLUGINS_DIR = path.resolve(__dirname, "..", "plugins");

const _manifests = new Map(); // id -> manifest
const _handlers = new Map(); // action -> { pluginId, fn }
let _initialized = false;
let _initPromise = null;

async function _readManifest(pluginDir) {
  const manifestPath = path.join(pluginDir, "plugin.json");
  try {
    const raw = await readFile(manifestPath, "utf-8");
    const m = JSON.parse(raw);
    if (!m || !m.id) throw new Error("manifest without id");
    return m;
  } catch (e) {
    console.warn(`[plugins] manifest failed ${manifestPath}:`, e.message);
    return null;
  }
}

async function _loadBackend(pluginId, manifest, pluginDir) {
  if (!manifest.backend) return;
  const backendPath = path.join(pluginDir, manifest.backend);
  try {
    await stat(backendPath);
  } catch {
    console.warn(`[plugins] backend not found: ${backendPath}`);
    return;
  }
  try {
    const url = `file://${backendPath.replace(/\\/g, "/")}?t=${Date.now()}`;
    const mod = await import(url);
    const backend = mod.default || mod;
    if (!backend || typeof backend !== "object") {
      console.warn(`[plugins] ${pluginId}: backend must export default {}`);
      return;
    }
    const handlers = backend.handlers || {};
    for (const [action, fn] of Object.entries(handlers)) {
      if (typeof fn !== "function") continue;
      if (_handlers.has(action)) {
        console.warn(
          `[plugins] ${pluginId}: action "${action}" already registered by ${_handlers.get(action).pluginId}`,
        );
        continue;
      }
      _handlers.set(action, { pluginId, fn });
    }
  } catch (e) {
    console.error(`[plugins] backend load failed ${pluginId}:`, e.message);
  }
}

async function _init() {
  if (_initialized) return;
  try {
    const entries = await readdir(PLUGINS_DIR, { withFileTypes: true });
    for (const e of entries) {
      if (!e.isDirectory()) continue;
      const pluginDir = path.join(PLUGINS_DIR, e.name);
      const manifest = await _readManifest(pluginDir);
      if (!manifest) continue;
      // Имя каталога плагина (может отличаться от manifest.id) —
      // используется selftest'ом для проверки существования файлов.
      manifest.dirName = e.name;
      _manifests.set(manifest.id, manifest);
      await _loadBackend(manifest.id, manifest, pluginDir);
    }
    // Флаг «инициализировано» ставим только после успешного скана:
    // при ошибке readdir реестр остался бы пустым навсегда.
    _initialized = true;
    console.log(
      `[plugins] loaded ${_manifests.size} plugin(s), ${_handlers.size} action(s)`,
    );
  } catch (e) {
    if (e.code === "ENOENT") {
      console.log(`[plugins] no plugins dir: ${PLUGINS_DIR}`);
      // Каталога реально нет — повторять скан бессмысленно.
      _initialized = true;
    } else {
      console.error("[plugins] init error:", e);
      // _initialized остаётся false — следующий ensurePluginsLoaded
      // повторит инициализацию.
    }
  }
}

export async function ensurePluginsLoaded() {
  if (_initialized) return;
  if (!_initPromise) _initPromise = _init();
  try {
    await _initPromise;
  } finally {
    // При неудаче сбрасываем промис, чтобы следующая попытка
    // могла инициализироваться заново.
    if (!_initialized) _initPromise = null;
  }
}

export function listPluginManifests() {
  return [..._manifests.values()];
}

export function getPluginManifest(id) {
  return _manifests.get(id) || null;
}

export function hasPluginAction(action) {
  return _handlers.has(action);
}

export async function tryPluginAction(action, payload, ctx) {
  const h = _handlers.get(action);
  if (!h) return { handled: false };
  try {
    const result = await h.fn(payload || {}, ctx);
    return { handled: true, ok: true, result };
  } catch (e) {
    return { handled: true, ok: false, error: String(e.message || e) };
  }
}

export async function readPluginFile(relPath) {
  const full = path.resolve(PLUGINS_DIR, relPath);
  if (!full.startsWith(PLUGINS_DIR + path.sep) && full !== PLUGINS_DIR) {
    throw new Error("Path outside plugins directory");
  }
  // realpath-проверка. Лексический prefix-check НЕ защищает
  // от симлинков внутри PLUGINS_DIR, ведущих наружу (чужой код/файлы).
  const realFull = await realpath(full);
  const realPluginsDir = await realpath(PLUGINS_DIR);
  if (
    !realFull.startsWith(realPluginsDir + path.sep) &&
    realFull !== realPluginsDir
  ) {
    throw new Error("Symlink escape from plugins directory");
  }
  const s = await stat(full);
  if (!s.isFile()) throw new Error("Not a file");
  return await readFile(full, "utf-8");
}
