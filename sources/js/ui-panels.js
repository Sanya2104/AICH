// sources/js/ui-panels.js
// Панели: структура файла (Smali), поиск и замена по проекту.
// Режим «Просмотр» удалён — редактор всегда редактирует, подсветку делает CM6.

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

// ============ Search & Replace (секция) ============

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
      updateReplaceButtonState(0);
      showReplaceStatus("");
    }
  }, 400);
}

async function runSearch() {
  if (!currentRoot) {
    searchStatus.textContent = "Проект не открыт.";
    return;
  }
  const query = searchQuery.value.trim();
  if (!query) {
    searchStatus.textContent = "Введите запрос";
    searchResults.innerHTML = "";
    updateReplaceButtonState(0);
    return;
  }
  searchStatus.textContent = "Поиск…";
  searchStatus.classList.remove("error");
  searchResults.innerHTML = "";
  updateReplaceButtonState(0);

  try {
    const res = await window.ipcCall("search-in-project", {
      root: currentRoot,
      query,
      options: {
        caseSensitive: searchCase.checked,
        useRegex: searchRegex.checked,
        wholeWord: searchWholeWord.checked,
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

  // Group by file
  const byFile = new Map();
  for (const r of results) {
    if (!byFile.has(r.path)) byFile.set(r.path, []);
    byFile.get(r.path).push(r);
  }

  for (const [path, fileResults] of byFile.entries()) {
    const fileHeader = document.createElement("div");
    fileHeader.className = "search-result-file-header";
    fileHeader.innerHTML = `<span class="search-result-path">${escapeHtml(path)}</span> <span class="search-result-line">(${fileResults.length})</span>`;

    const replaceBtn = document.createElement("button");
    replaceBtn.className = "search-result-replace-btn";
    replaceBtn.textContent = "🔄 Заменить в файле";
    replaceBtn.title = "Заменить все вхождения в этом файле";
    replaceBtn.onclick = (e) => {
      e.stopPropagation();
      replaceInFile(path);
    };
    fileHeader.appendChild(replaceBtn);
    frag.appendChild(fileHeader);

    for (const r of fileResults) {
      const item = document.createElement("div");
      item.className = "search-result-item";
      const header = document.createElement("div");
      const lineSpan = document.createElement("span");
      lineSpan.className = "search-result-line";
      lineSpan.textContent = `Строка ${r.line}`;
      header.appendChild(lineSpan);
      item.appendChild(header);

      const preview = document.createElement("div");
      preview.className = "search-result-preview";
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
  }
  searchResults.appendChild(frag);
  updateReplaceButtonState(results.length);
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

function showReplaceStatus(text, color) {
  const el = document.getElementById("replaceStatus");
  if (!el) return;
  el.textContent = text;
  el.style.color = color || "#aaa";
  el.style.display = text ? "" : "none";
  clearTimeout(el._timeout);
  if (text) {
    el._timeout = setTimeout(() => {
      el.style.display = "none";
    }, 5000);
  }
}

function updateReplaceButtonState(hasResults) {
  const btn = document.getElementById("replaceAllBtn");
  if (btn) btn.disabled = !hasResults;
}

async function replaceInFile(path) {
  if (!currentRoot) return;
  const query = searchQuery.value.trim();
  const replacement = replaceQuery.value;
  if (!query) return;
  if (query === replacement) {
    alert("Строки поиска и замены совпадают.");
    return;
  }

  const tab = openTabs.find((t) => t.root && t.path === path);
  if (tab && tab.isDirty) {
    if (
      !confirm(
        `Файл ${path} имеет несохранённые изменения. Замена перезапишет его на диске. Продолжить?`,
      )
    )
      return;
  }

  const options = {
    caseSensitive: searchCase.checked,
    useRegex: searchRegex.checked,
    wholeWord: searchWholeWord.checked,
  };

  showReplaceStatus("Замена...", "#e8b543");

  try {
    const res = await window.ipcCall("replace-in-file", {
      root: currentRoot,
      path,
      query,
      replacement,
      options,
    });
    if (!res.ok) {
      showReplaceStatus("Ошибка: " + res.data, "#c33");
      return;
    }
    const { count, error } = res.data;
    if (error) {
      showReplaceStatus("Ошибка: " + error, "#c33");
      return;
    }
    showReplaceStatus(
      `Заменено вхождений: ${count}`,
      count > 0 ? "#4a7" : "#e8b543",
    );

    if (count > 0) {
      await refreshFromDisk([path]);
      await runSearch(); // Обновить список результатов
    }
  } catch (e) {
    showReplaceStatus("Ошибка: " + (e.message || e), "#c33");
  }
}

async function runReplaceAll() {
  if (!currentRoot) return;
  const query = searchQuery.value.trim();
  const replacement = replaceQuery.value;
  if (!query) return;
  if (query === replacement) {
    alert("Строки поиска и замены совпадают.");
    return;
  }

  const options = {
    caseSensitive: searchCase.checked,
    useRegex: searchRegex.checked,
    wholeWord: searchWholeWord.checked,
  };

  const dirtyTabs = openTabs.filter((t) => t.root && t.isDirty);
  let confirmMsg = `Заменить все вхождения "${query}" на "${replacement}" во всех файлах проекта?`;
  if (dirtyTabs.length > 0) {
    confirmMsg += `\n\n⚠ Внимание: ${dirtyTabs.length} открытых файлов имеют несохранённые изменения. Их правки могут быть перезаписаны.`;
  }
  if (!confirm(confirmMsg)) return;

  showReplaceStatus("Замена в проекте...", "#e8b543");

  try {
    const res = await window.ipcCall("replace-in-project", {
      root: currentRoot,
      query,
      replacement,
      options,
    });
    if (!res.ok) {
      showReplaceStatus("Ошибка: " + res.data, "#c33");
      return;
    }
    const { totalReplacements, filesChanged, errors } = res.data;
    let statusMsg = `Заменено ${totalReplacements} вхождений в ${filesChanged} файлах.`;
    if (errors && errors.length > 0) {
      statusMsg += ` Ошибок: ${errors.length}.`;
    }
    showReplaceStatus(
      statusMsg,
      errors && errors.length > 0 ? "#e8b543" : "#4a7",
    );

    if (totalReplacements > 0) {
      await refreshFromDisk(null);
      await runSearch(); // Обновить список результатов
    }
  } catch (e) {
    showReplaceStatus("Ошибка: " + (e.message || e), "#c33");
  }
}
