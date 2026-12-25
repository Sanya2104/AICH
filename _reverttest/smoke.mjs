// Smoke-тест «Откатить ход»: write_file → mark-turn → revert → проверка.
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { agentExecute, agentMarkTurnStart, agentRevertTurn } from "../sources/server/agent-tools.js";

const root = await mkdtemp(path.join(tmpdir(), "aich-revert-"));
let fails = 0;
const check = (name, cond) => {
  console.log((cond ? "PASS " : "FAIL ") + name);
  if (!cond) fails++;
};
const mark = async () => {
  const r = agentMarkTurnStart(root);
  return r.meta.markId;
};

try {
  // 1. Файл существовал до хода.
  await writeFile(path.join(root, "old.js"), "// old content\n", "utf-8");
  const m1 = await mark();

  // 2. Ход: перезапись + создание нового файла.
  await agentExecute(root, { action: "write_file", path: "old.js", content: "const a = 1;\n" }, root);
  await agentExecute(root, { action: "write_file", path: "new.js", content: "const b = 2;\n" }, root);

  // 3. Откат хода.
  const res = await agentRevertTurn(root, ["old.js", "new.js"], m1);
  console.log("revert text:", res.text);

  const oldBack = await readFile(path.join(root, "old.js"), "utf-8");
  check("old.js восстановлен", oldBack === "// old content\n");
  let newGone = false;
  try { await readFile(path.join(root, "new.js"), "utf-8"); } catch { newGone = true; }
  check("new.js (создан агентом) удалён", newGone);

  // 4. Повторный откат того же хода — нечего откатывать, ошибок нет.
  const res2 = await agentRevertTurn(root, ["old.js", "new.js"], m1);
  check("повторный откат безопасен", res2.meta.failed === 0 && res2.meta.restored === 0);

  // 5. Ход без изменений — откат ничего не ломает.
  const m3 = await mark();
  const res3 = await agentRevertTurn(root, ["old.js"], m3);
  check("откат без изменений = skip", res3.meta.restored === 0 && res3.meta.skipped === 1);
  const oldStill = await readFile(path.join(root, "old.js"), "utf-8");
  check("файл не тронут", oldStill === "// old content\n");

  // 6. Два хода подряд: откат 2-го возвращает к состоянию после 1-го;
  //    откат 1-го (по его метке) — к исходному.
  const mA = await mark();
  await agentExecute(root, { action: "write_file", path: "old.js", content: "// turn1\n" }, root);
  const mB = await mark();
  await agentExecute(root, { action: "write_file", path: "old.js", content: "// turn2\n" }, root);

  await agentRevertTurn(root, ["old.js"], mB);
  const afterT2 = await readFile(path.join(root, "old.js"), "utf-8");
  check("откат 2-го хода возвращает к состоянию после 1-го", afterT2 === "// turn1\n");

  await agentRevertTurn(root, ["old.js"], mA);
  const afterT1 = await readFile(path.join(root, "old.js"), "utf-8");
  check("откат 1-го хода возвращает к исходному", afterT1 === "// old content\n");

  // 7. Без метки (fallback на последнюю) — работает.
  const mC = await mark();
  await agentExecute(root, { action: "write_file", path: "old.js", content: "// turnX\n" }, root);
  await agentRevertTurn(root, ["old.js"]);
  const afterX = await readFile(path.join(root, "old.js"), "utf-8");
  check("fallback без markId откатывает последний ход", afterX === "// old content\n");

  // 8. Стастая метка (сервер «перезапустился») — не падает.
  const res8 = await agentRevertTurn(root, ["old.js"], "nonexistent-mark");
  check("неизвестная метка = skip без ошибок", res8.meta.failed === 0);
} finally {
  await rm(root, { recursive: true, force: true });
}

console.log(fails ? `FAILS: ${fails}` : "ALL OK");
process.exit(fails ? 1 : 0);
