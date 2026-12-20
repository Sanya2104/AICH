// index.js
// Точка входа. Всё «мясо» — в sources/server/.
//
// Режимы:
//   node index.js               — запуск приложения с окном (основной)
//   node index.js --selftest    — самопроверка без окна, exit code 0/1
//   node index.js --selftest=fs,git — только выбранные группы проверок
//
// --selftest — аварийный канал: работает даже если UI сломан.

import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const selftestArg = args.find((a) => a.startsWith("--selftest"));

if (selftestArg) {
  const eq = selftestArg.indexOf("=");
  const only = eq >= 0 ? selftestArg.slice(eq + 1) : null;
  const { runSelftest, formatSelftest } =
    await import("./sources/server/selftest.js");
  console.log("AICH — самопроверка (headless)\n");
  try {
    const report = await runSelftest({ only });
    console.log(formatSelftest(report));
    process.exit(report.ok ? 0 : 1);
  } catch (e) {
    console.error("Самопроверка не запустилась:", e.message);
    console.error(e.stack);
    process.exit(2);
  }
}

const { createApp } = await import("./sources/server/window.js");
const { registerIpcHandlers } = await import("./sources/server/ipc.js");

const { app, webview, appRoot } = await createApp();
registerIpcHandlers(webview, appRoot);
app.run();
