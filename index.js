// index.js
// Точка входа. Всё мясо — в sources/server/.
// Здесь только: создать окно, повесить IPC, запустить.

import { createApp } from "./sources/server/window.js";
import { registerIpcHandlers } from "./sources/server/ipc.js";

const { app, webview, appRoot } = createApp();
registerIpcHandlers(webview, appRoot);
app.run();
