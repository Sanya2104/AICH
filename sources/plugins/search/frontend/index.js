// sources/plugins/search/frontend/index.js
// Плагин «Поиск по проекту» — UI-часть.
// Перенесено из sources/js/ui-panels.js (поиск/замена) + core.js (DOM refs).

let searchDebounceTimer = null;
// Generation-key запросов поиска: старый ответ не должен перезаписать
// новый (паттерн как _gitMarkersReqKey в git-плагине).
let _searchReqKey = 0;

// ─── Утилиты (ленивый доступ к DOM) ───

function _els() {
  return {
    queryEl: document.getElementById("searchQuery"),
    replaceEl: document.getElementById("replaceQuery"),
    caseEl: document.getElementById("searchCase"),
    regexEl: document.getElementById("searchRegex"),
    wholeWordEl: document.getElementById("searchWholeWord"),
    statusEl: document.getElementById("searchStatus"),
    replaceStatusEl: document.getElementById("replaceStatus"),
    resultsEl: document.getElementById("searchResults"),
    replaceAllBtnEl: document.getElementById("replaceAllBtn"),
    searchBtnEl: document.getElementById("searchBtn"),
  };
}

function _focusQuery() {
  const el = document.getElementById("searchQuery");
  if (el) {
    try {
      el.focus();
      el.select();
    } catch {}
  }
}

// ─── UI-логика ───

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

function debounceSearch() {
  clearTimeout(searchDebounceTimer);
  searchDebounceTimer = setTimeout(() => {
    const { queryEl, statusEl, resultsEl } = _els();
    if (!queryEl) return;
    if (queryEl.value.trim().length >= 2) {
      runSearch();
    } else {
      if (statusEl) statusEl.textContent = "";
      if (resultsEl) resultsEl.innerHTML = "";
      updateReplaceButtonState(0);
      showReplaceStatus("");
    }
  }, 400);
}

async function runSearch() {
  const { queryEl, caseEl, regexEl, wholeWordEl, statusEl, resultsEl } = _els();
  if (!currentRoot) {
    if (statusEl) statusEl.textContent = "Проект не открыт.";
    return;
  }
  const query = queryEl ? queryEl.value.trim() : "";
  if (!query) {
    if (statusEl) statusEl.textContent = "Введите запрос";
    if (resultsEl) resultsEl.innerHTML = "";
    updateReplaceButtonState(0);
    return;
  }
  if (statusEl) {
    statusEl.textContent = "Поиск…";
    statusEl.classList.remove("error");
  }
  if (resultsEl) resultsEl.innerHTML = "";
  updateReplaceButtonState(0);

  const reqKey = ++_searchReqKey;
  try {
    const res = await window.ipcCall("search-in-project", {
      root: currentRoot,
      query,
      options: {
        caseSensitive: !!caseEl?.checked,
        useRegex: !!regexEl?.checked,
        wholeWord: !!wholeWordEl?.checked,
      },
    });
    // Устаревший ответ (пока висел запрос, пользователь запустил новый)
    // — не трогаем DOM.
    if (reqKey !== _searchReqKey) return;
    if (!res.ok) {
      if (statusEl) {
        statusEl.textContent = "Ошибка: " + res.data;
        statusEl.classList.add("error");
      }
      return;
    }
    const { results, truncated, scanned } = res.data;
    if (!results.length) {
      if (statusEl)
        statusEl.textContent = `Ничего не найдено (${scanned} файлов).`;
      return;
    }
    if (statusEl)
      statusEl.textContent = `Найдено ${results.length}${truncated ? " (обрезано)" : ""}.`;
    renderSearchResults(results, query);
  } catch (e) {
    if (reqKey !== _searchReqKey) return;
    if (statusEl) {
      statusEl.textContent = "Ошибка: " + (e.message || e);
      statusEl.classList.add("error");
    }
  }
}

function highlightPreview(text, query, useRegex, caseSensitive) {
  const src = String(text ?? "");
  if (!query) return Utils.escapeHtml(src);
  let re;
  try {
    if (useRegex) {
      re = new RegExp(query, caseSensitive ? "g" : "gi");
    } else {
      const esc = query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      re = new RegExp(esc, caseSensitive ? "g" : "gi");
    }
  } catch {
    return Utils.escapeHtml(src);
  }
  let result = "";
  let lastIndex = 0;
  let m;
  let guard = 0;
  while ((m = re.exec(src)) !== null) {
    if (guard++ > 500) break;
    result += Utils.escapeHtml(src.slice(lastIndex, m.index));
    result += `<mark>${Utils.escapeHtml(m[0])}</mark>`;
    lastIndex = m.index + m[0].length;
    if (m[0].length === 0) re.lastIndex++;
  }
  result += Utils.escapeHtml(src.slice(lastIndex));
  return result;
}

function renderSearchResults(results, query) {
  const { resultsEl, regexEl, caseEl } = _els();
  if (!resultsEl) return;
  resultsEl.innerHTML = "";
  const frag = document.createDocumentFragment();
  const useRegex = !!regexEl?.checked;
  const caseSensitive = !!caseEl?.checked;

  const byFile = new Map();
  for (const r of results) {
    if (!byFile.has(r.path)) byFile.set(r.path, []);
    byFile.get(r.path).push(r);
  }

  for (const [path, fileResults] of byFile.entries()) {
    const fileHeader = document.createElement("div");
    fileHeader.className = "search-result-file-header";
    fileHeader.innerHTML = `<span class="search-result-path">${Utils.escapeHtml(path)}</span> <span class="search-result-line">(${fileResults.length})</span>`;

    const replaceBtn = document.createElement("button");
    replaceBtn.className = "search-result-replace-btn";
    replaceBtn.innerHTML = '<i class="ti ti-refresh"></i> Заменить в файле';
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
  resultsEl.appendChild(frag);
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

async function replaceInFile(path) {
  const { queryEl, replaceEl, caseEl, regexEl, wholeWordEl } = _els();
  if (!currentRoot) return;
  const query = queryEl ? queryEl.value.trim() : "";
  const replacement = replaceEl ? replaceEl.value : "";
  if (!query) return;
  if (query === replacement) {
    showAlert("Строки поиска и замены совпадают.");
    return;
  }

  const tab = openTabs.find((t) => t.root && t.path === path);
  if (tab && tab.isDirty) {
    const ok = await showConfirm(
      `Файл ${path} имеет несохранённые изменения. Замена перезапишет его на диске. Продолжить?`,
    );
    if (!ok) return;
  }

  const options = {
    caseSensitive: !!caseEl?.checked,
    useRegex: !!regexEl?.checked,
    wholeWord: !!wholeWordEl?.checked,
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
      await runSearch();
    }
  } catch (e) {
    showReplaceStatus("Ошибка: " + (e.message || e), "#c33");
  }
}

async function runReplaceAll() {
  const { queryEl, replaceEl, caseEl, regexEl, wholeWordEl } = _els();
  if (!currentRoot) return;
  const query = queryEl ? queryEl.value.trim() : "";
  const replacement = replaceEl ? replaceEl.value : "";
  if (!query) return;
  if (query === replacement) {
    showAlert("Строки поиска и замены совпадают.");
    return;
  }

  const options = {
    caseSensitive: !!caseEl?.checked,
    useRegex: !!regexEl?.checked,
    wholeWord: !!wholeWordEl?.checked,
  };

  const dirtyTabs = openTabs.filter((t) => t.root && t.isDirty);
  let confirmMsg = `Заменить все вхождения "${query}" на "${replacement}" во всех файлах проекта?`;
  if (dirtyTabs.length > 0) {
    confirmMsg += `\n\n⚠️ Внимание: ${dirtyTabs.length} открытых файлов имеют несохранённые изменения. Их правки могут быть перезаписаны.`;
  }
  const ok = await showConfirm(confirmMsg, {
    type: "warning",
    title: "Заменить всё",
  });
  if (!ok) return;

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
      await runSearch();
    }
  } catch (e) {
    showReplaceStatus("Ошибка: " + (e.message || e), "#c33");
  }
}

// ─── Привязка UI (после инжекта секции) ───

function _bindSearchUI() {
  const {
    queryEl,
    caseEl,
    regexEl,
    wholeWordEl,
    searchBtnEl,
    replaceAllBtnEl,
  } = _els();
  if (queryEl) {
    queryEl.addEventListener("input", debounceSearch);
    queryEl.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        runSearch();
      }
    });
  }
  if (caseEl) caseEl.addEventListener("change", () => runSearch());
  if (regexEl) regexEl.addEventListener("change", () => runSearch());
  if (wholeWordEl) wholeWordEl.addEventListener("change", () => runSearch());
  if (searchBtnEl) searchBtnEl.addEventListener("click", () => runSearch());
  if (replaceAllBtnEl)
    replaceAllBtnEl.addEventListener("click", () => runReplaceAll());
}

// ─── Само-инициализация при загрузке скрипта ───
// Секция уже вставлена в DOM к моменту загрузки entry-скрипта (см.
// plugin-registry._loadPlugin: HTML → rail → entry).
// Guard от повторной загрузки entry при reloadPlugin: слушатели полей
// не должны навешиваться дважды (DOM секции переживает перезагрузку).

if (!window.__searchUIBound) {
  window.__searchUIBound = true;
  try {
    _bindSearchUI();
  } catch (e) {
    console.warn("[search plugin] init failed:", e);
  }
}

// ─── Экспорт в window для внешних ссылок ───

window.runSearch = runSearch;
window.runReplaceAll = runReplaceAll;
window.debounceSearch = debounceSearch;

// ─── Регистрация плагина ───

if (window.AICH && window.AICH.plugins) {
  window.AICH.plugins.register("search", {
    // Палитра команд
    paletteCommands: [
      {
        label: '<i class="ti ti-search"></i> Поиск по проекту',
        hint: "Ctrl+Shift+F",
        action: () => {
          if (!currentRoot) {
            if (typeof showAlert === "function") {
              showAlert("Сначала откройте проект.");
            }
            return;
          }
          window.switchSection("search");
          setTimeout(_focusQuery, 60);
        },
        disabled: !currentRoot,
      },
    ],

    // Глобальный хоткей — Ctrl+Shift+F
    hotkeys: [
      {
        key: "f",
        ctrlKey: true,
        shiftKey: true,
        description: "Открыть поиск по проекту",
        action: (e) => {
          e.preventDefault();
          window.switchSection("search");
          setTimeout(_focusQuery, 60);
        },
      },
    ],

    // Хук при активации секции — фокус на поле ввода
    async onActivate() {
      setTimeout(_focusQuery, 60);
    },
  });
}
