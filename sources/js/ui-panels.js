// sources/js/ui-panels.js
// Панели: структура файла (Smali), режимы редактора, поиск по проекту.

// ============ View mode / code view ============

function setViewMode(mode) {
  viewMode = mode;
  if (mode === "view") {
    codeInput.classList.add("cm-hidden");
    if (codeMirrorHost) codeMirrorHost.style.display = "none";
    codeView.style.display = "";
    renderCodeView();
    editModeBtn.classList.remove("active");
    viewModeBtn.classList.add("active");
  } else {
    codeView.style.display = "none";
    if (isCmActive()) {
      codeMirrorHost.style.display = "";
      codeInput.classList.add("cm-hidden");
      setTimeout(() => window.cm.instance.requestMeasure(), 50);
    } else {
      codeInput.classList.remove("cm-hidden");
      if (codeMirrorHost) codeMirrorHost.style.display = "none";
    }
    editModeBtn.classList.add("active");
    viewModeBtn.classList.remove("active");
  }
  updateSelectionButton();
}

function renderCodeView() {
  const content = getEditorValue();
  const lines = content.split("\n");
  const limited =
    lines.length > 5000
      ? lines.slice(0, 5000).join("\n") + "\n\n... (5000 строк)"
      : content;
  const lang = langFor(getActiveFile()) || "plaintext";
  try {
    let result;
    if (lang !== "plaintext" && hljs.getLanguage(lang))
      result = hljs.highlight(limited, { language: lang }).value;
    else result = hljs.highlightAuto(limited).value;
    codeViewCode.className = "hljs language-" + lang;
    codeViewCode.innerHTML = result;
  } catch (e) {
    codeViewCode.className = "hljs";
    codeViewCode.textContent = limited;
  }
}

// ============ Structure (Smali) ============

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
      if (m) result.class = m[0];
    } else if (t.startsWith(".super")) {
      const m = t.match(/L[^;\s]+;/);
      if (m) result.superClass = m[0];
    } else if (t.startsWith(".implements")) {
      const m = t.match(/L[^;\s]+;/);
      if (m) result.implements.push(m[0]);
    } else if (t.startsWith(".field")) {
      const m = t.match(/\.field[^(]*?([a-zA-Z_][a-zA-Z0-9_$]*):/);
      const typeMatch = t.match(/:\s*(\S+)/);
      const accessMatch = t.match(/\.field\s+([^\s]+(?:\s+[^\s]+)*)\s/);
      if (m)
        result.fields.push({
          name: m[1],
          type: typeMatch ? typeMatch[1] : "",
          access: accessMatch ? accessMatch[1] : "",
          line: i + 1,
        });
    } else if (t.startsWith(".method")) {
      const m = t.match(
        /\.method\s+(?:[a-zA-Z]+\s+)*([^\s(]+)(\([^)]*\)[^\s]*)/,
      );
      currentMethod = {
        name: m ? m[1] : t.replace(".method", "").trim(),
        signature: m ? m[2] : "",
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

// ============ Search (секция) ============

let searchDebounceTimer = null;

function openSearchModal() {
  // Оставлено для совместимости со старыми вызовами.
  if (!currentRoot) {
    alert("Сначала откройте проект.");
    return;
  }
  switchSection("search");
  setTimeout(() => searchQuery.focus(), 60);
}
function closeSearchModal() {
  switchSection("project");
}

function debounceSearch() {
  clearTimeout(searchDebounceTimer);
  searchDebounceTimer = setTimeout(() => {
    if (searchQuery.value.trim().length >= 2) runSearch();
    else {
      searchStatus.textContent = "";
      searchResults.innerHTML = "";
    }
  }, 400);
}

async function runSearch() {
  if (!currentRoot) return;
  const query = searchQuery.value.trim();
  if (!query) {
    searchStatus.textContent = "Введите запрос";
    return;
  }
  searchStatus.textContent = "Поиск…";
  searchStatus.classList.remove("error");
  searchResults.innerHTML = "";
  try {
    const res = await window.ipcCall("search-in-project", {
      root: currentRoot,
      query,
      options: {
        caseSensitive: searchCase.checked,
        useRegex: searchRegex.checked,
      },
    });
    if (!res.ok) {
      searchStatus.textContent = "Ошибка: " + res.data;
      searchStatus.classList.add("error");
      return;
    }
    const { results, truncated, scanned } = res.data;
    if (!results.length) {
      searchStatus.textContent = `Ничего не найдено (${scanned} файлов).`;
      return;
    }
    searchStatus.textContent = `Найдено ${results.length}${truncated ? " (обрезано)" : ""}.`;
    renderSearchResults(results, query);
  } catch (e) {
    searchStatus.textContent = "Ошибка: " + (e.message || e);
    searchStatus.classList.add("error");
  }
}

// ★ ФИКС №14: подсветка совпадений в preview через <mark>.
//    CSS для mark уже был (.search-result-preview mark), но HTML его не создавал.
function highlightPreview(text, query, useRegex, caseSensitive) {
  const src = String(text ?? "");
  if (!query) return escapeHtml(src);
  let re;
  try {
    if (useRegex) {
      re = new RegExp(query, caseSensitive ? "g" : "gi");
    } else {
      const esc = query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      re = new RegExp(esc, caseSensitive ? "g" : "gi");
    }
  } catch {
    return escapeHtml(src);
  }
  let result = "";
  let lastIndex = 0;
  let m;
  let guard = 0;
  while ((m = re.exec(src)) !== null) {
    if (guard++ > 500) break;
    result += escapeHtml(src.slice(lastIndex, m.index));
    result += `<mark>${escapeHtml(m[0])}</mark>`;
    lastIndex = m.index + m[0].length;
    if (m[0].length === 0) re.lastIndex++;
  }
  result += escapeHtml(src.slice(lastIndex));
  return result;
}

function renderSearchResults(results, query) {
  searchResults.innerHTML = "";
  const frag = document.createDocumentFragment();
  const useRegex = !!searchRegex.checked;
  const caseSensitive = !!searchCase.checked;
  for (const r of results) {
    const item = document.createElement("div");
    item.className = "search-result-item";
    const header = document.createElement("div");
    const pathSpan = document.createElement("span");
    pathSpan.className = "search-result-path";
    pathSpan.textContent = r.path;
    const lineSpan = document.createElement("span");
    lineSpan.className = "search-result-line";
    lineSpan.textContent = `:${r.line}`;
    header.appendChild(pathSpan);
    header.appendChild(lineSpan);
    item.appendChild(header);
    const preview = document.createElement("div");
    preview.className = "search-result-preview";
    // innerHTML, но каждый фрагмент экранируется внутри highlightPreview
    preview.innerHTML = highlightPreview(
      r.preview,
      query,
      useRegex,
      caseSensitive,
    );
    item.appendChild(preview);
    item.onclick = () => {
      openFileAtLine(r.path, r.line);
    };
    frag.appendChild(item);
  }
  searchResults.appendChild(frag);
}

async function openFileAtLine(path, line) {
  if (!currentRoot) return;
  switchSection("project");
  await openFile(path);
  setTimeout(() => {
    scrollEditorToLine(line);
    if (isCmActive()) window.cm.instance.requestMeasure();
  }, 100);
}
