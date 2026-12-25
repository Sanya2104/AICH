// sources/server/server-log.js
// Диагностический лог сервера: .data/aich-server.log
// Пишем только аномалии и ключевые точки (старт/итог анализа, сбои
// передачи ответа), чтобы «подвисания» разбирать по факту, а не гадать.
import path from "path";
import { appendFile } from "node:fs/promises";

export function serverLog(appRoot, line) {
  try {
    if (!appRoot) return;
    const file = path.join(appRoot, ".data", "aich-server.log");
    appendFile(file, `[${new Date().toISOString()}] ${line}\n`).catch(() => {});
  } catch {}
}