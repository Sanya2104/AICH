// sources/js/ui-panels.js
// Панель структуры файла (Smali). Поиск и замена — в плагине search
// (sources/plugins/search/).
// Фаза 4 вынесет Smali-структуру в отдельный плагин; пока остаётся здесь.

function parseSmaliStructure(content) {
  const lines = content.split("\n");
  const result = {
    class: null,
    superClass: null,
    implements: [],
    fields: [],
    methods: [],
  };
  let currentMethod = null;
  for (let i = 0; i < lines.length; i++) {
    const t = lines[i].trim();
    if (!t) continue;
    if (t.startsWith(".class")) {
      const m = t.match(/L[^;\s]+;/);
      if (m && m[0]) result.class = m[0];
    } else if (t.startsWith(".super")) {
      const m = t.match(/L[^;\s]+;/);
      if (m && m[0]) result.superClass = m[0];
    } else if (t.startsWith(".implements")) {
      const m = t.match(/L[^;\s]+;/);
      if (m && m[0]) result.implements.push(m[0]);
    } else if (t.startsWith(".field")) {
      const m = t.match(/\.field[^(]*?([a-zA-Z_][a-zA-Z0-9_$]*):/);
      const typeMatch = t.match(/:\s*(\S+)/);
      const accessMatch = t.match(/\.field\s+([^\s]+(?:\s+[^\s]+)*)\s/);
      if (m && m[1])
        result.fields.push({
          name: m[1],
          type: typeMatch && typeMatch[1] ? typeMatch[1] : "",
          access: accessMatch && accessMatch[1] ? accessMatch[1] : "",
          line: i + 1,
        });
    } else if (t.startsWith(".method")) {
      const m = t.match(
        /\.method\s+(?:[a-zA-Z]+\s+)*([^\s(]+)(\([^)]*\)[^\s]*)/,
      );
      currentMethod = {
        name: m && m[1] ? m[1] : t.replace(".method", "").trim(),
        signature: m && m[2] ? m[2] : "",
        startLine: i + 1,
        endLine: i + 1,
      };
    } else if (t.startsWith(".end method") && currentMethod) {
      currentMethod.endLine = i + 1;
      result.methods.push(currentMethod);
      currentMethod = null;
    }
  }
  if (currentMethod) {
    currentMethod.endLine = lines.length;
    result.methods.push(currentMethod);
  }
  return result;
}

function openStructure() {
  if (!currentStructure) return;
  structureBody.innerHTML = "";
  if (
    currentStructure.class ||
    currentStructure.superClass ||
    currentStructure.implements.length
  ) {
    const sec = document.createElement("div");
    sec.className = "struct-section";
    sec.innerHTML = "<h4>Класс</h4>";
    if (currentStructure.class) {
      const d = document.createElement("div");
      d.className = "class-name";
      d.textContent = currentStructure.class;
      sec.appendChild(d);
    }
    if (currentStructure.superClass) {
      const d = document.createElement("div");
      d.className = "class-name";
      d.style.color = "#888";
      d.textContent = "extends " + currentStructure.superClass;
      sec.appendChild(d);
    }
    for (const imp of currentStructure.implements) {
      const d = document.createElement("div");
      d.className = "class-name";
      d.style.color = "#888";
      d.textContent = "implements " + imp;
      sec.appendChild(d);
    }
    structureBody.appendChild(sec);
  }
  if (currentStructure.fields.length) {
    const sec = document.createElement("div");
    sec.className = "struct-section";
    sec.innerHTML = `<h4>Поля (${currentStructure.fields.length})</h4>`;
    for (const f of currentStructure.fields) {
      const item = document.createElement("div");
      item.className = "struct-item";
      item.innerHTML = `<span class="line-num">${f.line}</span>${f.name} : ${f.type}`;
      item.onclick = () => {
        scrollEditorToLine(f.line);
        closeStructure();
      };
      sec.appendChild(item);
    }
    structureBody.appendChild(sec);
  }
  if (currentStructure.methods.length) {
    const sec = document.createElement("div");
    sec.className = "struct-section";
    sec.innerHTML = `<h4>Методы (${currentStructure.methods.length})</h4>`;
    for (const m of currentStructure.methods) {
      const item = document.createElement("div");
      item.className = "struct-item";
      item.innerHTML = `<span class="line-num">${m.startLine}</span>${m.name}${m.signature}`;
      item.onclick = () => {
        scrollEditorToLine(m.startLine);
        closeStructure();
      };
      sec.appendChild(item);
    }
    structureBody.appendChild(sec);
  }
  if (!structureBody.children.length)
    structureBody.innerHTML = '<div style="color:#888">Не удалось</div>';
  structureTitle.textContent =
    "Структура: " + (getActiveFile().split("/").pop() || "");
  structureModal.classList.add("open");
}
function closeStructure() {
  structureModal.classList.remove("open");
}

function scrollToLineFallback(lineNum) {
  const lines = codeInput.value.split("\n");
  if (lineNum < 1 || lineNum > lines.length) return;
  let pos = 0;
  for (let i = 0; i < lineNum - 1; i++) pos += lines[i].length + 1;
  codeInput.focus();
  codeInput.setSelectionRange(pos, pos + lines[lineNum - 1].length);
  const ratio = (lineNum - 1) / Math.max(1, lines.length);
  codeInput.scrollTop = Math.max(
    0,
    codeInput.scrollHeight * ratio - codeInput.clientHeight / 2,
  );
}
