// sources/server/token-stats-export.js
// Публичный экспорт накопленной статистики Token Saver для UI.
// Читает .data/token-stats.json напрямую (не зависит от состояния модуля
// agent-tools-smart.js — если приложение только что запущено и инструменты
// ещё ни разу не вызывались, файл может отсутствовать; это нормально).
import path from "node:path";
import { readFile, writeFile } from "node:fs/promises";

// Приблизительный перевод символов в токены (кириллица/латиница ~4 символа
// на токен). Используется ТОЛЬКО для отображения «~токенов» в UI —
// реальный usage API не отдаёт.
const CHARS_PER_TOKEN = 4;

// Умные инструменты Token Saver — единственные, кто ЭКОНОМИТ. Эффективность
// считаем только по ним: обычные инструменты (read_file, grep, …) в знаменателе
// не участвуют, иначе их объём просто размывал бы процент экономии.
const SMART_TOOLS = new Set([
  "smart_read",
  "smart_search",
  "code_outline",
  "token_stats",
]);

export function tokensFromChars(chars) {
  return Math.round((Number(chars) || 0) / CHARS_PER_TOKEN);
}

export async function readTokenStats(appRoot) {
  const file = path.join(appRoot || process.cwd(), ".data", "token-stats.json");
  let raw = null;
  try {
    raw = JSON.parse(await readFile(file, "utf-8"));
  } catch {
    // Файла нет или он битый — отдаём пустую структуру (UI покажет нули).
    return { tools: {}, recent: [], updatedAt: 0 };
  }
  if (!raw || typeof raw !== "object" || !raw.tools) {
    return { tools: {}, recent: [], updatedAt: 0 };
  }
  return {
    tools: raw.tools,
    recent: Array.isArray(raw.recent) ? raw.recent : [],
    updatedAt: raw.updatedAt || 0,
  };
}

// Агрегированная сводка для панели.
export function summarizeStats(stats) {
  const tools = stats && stats.tools ? stats.tools : {};
  const names = Object.keys(tools);
  let totalCalls = 0;
  let totalSavedChars = 0;
  let totalServedChars = 0;
  let totalCacheHits = 0;
  let smartSaved = 0;
  let smartServed = 0;
  const perTool = {};
  for (const n of names) {
    const t = tools[n];
    const calls = Number(t.calls) || 0;
    const saved = Number(t.savedChars) || 0;
    const served = Number(t.servedChars) || 0;
    const hits = Number(t.cacheHits) || 0;
    totalCalls += calls;
    totalSavedChars += saved;
    totalServedChars += served;
    totalCacheHits += hits;
    if (SMART_TOOLS.has(n)) {
      smartSaved += saved;
      smartServed += served;
    }
    perTool[n] = {
      calls,
      savedChars: saved,
      servedChars: served,
      cacheHits: hits,
      savedTokens: tokensFromChars(saved),
      servedTokens: tokensFromChars(served),
      smart: SMART_TOOLS.has(n),
    };
  }
  const savedTokens = tokensFromChars(totalSavedChars);
  const servedTokens = tokensFromChars(totalServedChars);
  const denom = smartSaved + smartServed;
  const efficiency = denom > 0 ? Math.round((smartSaved / denom) * 100) : 0;
  return {
    totalCalls,
    totalSavedChars,
    totalServedChars,
    totalCacheHits,
    savedTokens,
    servedTokens,
    efficiency,
    perTool,
    recent: (stats && stats.recent ? stats.recent : []).slice(0, 30),
    updatedAt: (stats && stats.updatedAt) || 0,
  };
}

export async function resetTokenStats(appRoot) {
  const file = path.join(appRoot || process.cwd(), ".data", "token-stats.json");
  await writeFile(file, JSON.stringify({ tools: {}, recent: [], updatedAt: Date.now() }));
  return { ok: true };
}