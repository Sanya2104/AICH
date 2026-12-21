// sources/plugins/xml-preview/tests.test.js
// Тесты для XML Preview рендера (M6 аудит): malformed XML не даёт markup,
// sanitizer вырезает опасные теги/атрибуты.
// Запуск: node --test sources/plugins/xml-preview/tests.test.js

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const renderSrc = fs.readFileSync(
  path.join(__dirname, "frontend", "xml-render.js"),
  "utf-8",
);

function loadRender() {
  const dom = new JSDOM("<!DOCTYPE html><html><body></body></html>", {
    runScripts: "outside-only",
  });
  // core-helpers задаёт xmlEscapeAttr/xmlEscapeHtml как глобальные функции —
  // эмулируем их в window перед загрузкой xml-render.js.
  dom.window.eval(`
    function xmlEscapeAttr(s){return String(s).replace(/&/g,"&amp;").replace(/"/g,"&quot;").replace(/</g,"&lt;").replace(/>/g,"&gt;");}
    function xmlEscapeHtml(s){return String(s??"").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;");}
  `);
  dom.window.eval(renderSrc);
  return dom.window;
}

test("xmlParseXml: malformed XML не даёт markup", () => {
  const w = loadRender();
  const malicious = `<LinearLayout xmlns:android="http://schemas.android.com/apk/res/android"
    android:text="<script>alert(1)</script>">
  </LinearLayout>`;
  const res = w.xmlParseXml(malicious);
  // Либо ошибка парсинга, либо результат без живого <script>.
  if (res.ok) {
    assert.equal(res.html.includes("<script"), false);
    assert.equal(/<script/i.test(res.html), false);
  }
});

test("xmlSanitizeHtml: вырезает script/iframe/on*-атрибуты", () => {
  const w = loadRender();
  const dirty =
    '<div onclick="evil()">text<script>alert(1)</script><iframe src="javascript:x"></iframe></div>';
  const clean = w.xmlSanitizeHtml(dirty);
  assert.equal(clean.includes("<script"), false);
  assert.equal(clean.includes("<iframe"), false);
  assert.equal(clean.includes("onclick"), false);
  assert.equal(clean.includes("javascript:"), false);
  // Обычный текст сохраняется.
  assert.ok(clean.includes("text"));
});

test("xmlSanitizeHtml: сохраняет безопасный markup", () => {
  const w = loadRender();
  const safe = '<div class="x"><span>hello</span></div>';
  const out = w.xmlSanitizeHtml(safe);
  assert.ok(out.includes("hello"));
  assert.ok(out.includes("span"));
});

test("xmlParseXml: layout с text-атрибутом экранирует угловые скобки", () => {
  const w = loadRender();
  const xml = `<LinearLayout xmlns:android="http://schemas.android.com/apk/res/android"
    android:orientation="vertical"
    android:layout_width="match_parent"
    android:layout_height="match_parent">
    <TextView
      android:layout_width="wrap_content"
      android:layout_height="wrap_content"
      android:text="a&lt;b&gt;c"/>
  </LinearLayout>`;
  const res = w.xmlParseXml(xml);
  assert.equal(res.ok, true);
  // Живых тегов от text-атрибута быть не должно.
  assert.equal(/<b>/.test(res.html), false);
  assert.equal(/<script/i.test(res.html), false);
});