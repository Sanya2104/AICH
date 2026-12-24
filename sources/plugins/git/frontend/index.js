// sources/plugins/git/frontend/index.js
// Плагин Git — UI-часть. Перенос sources/js/git.js.
// Регистрирует AICH.plugins "git" с paletteCommands и хуками
// onProjectLoaded / onFilesSaved / onFilesChanged / onProjectClosed.
// Утилита Utils.escapeHtml — из utils.js (не из chat.js).

let gitStatusCache = null;
let gitSelectedPath = null;
let gitLoading = false;
let gitHistoryOpen = true;
let gitSelectedFiles = new Set();
let gitLastHead = "";

function _gitSyncedKey() {
  return "aich.gitSyncedHead.v1::" + String(currentRoot || "");
}
function _loadSyncedHead() {
  try {
    return localStorage.getItem(_gitSyncedKey()) || "";
  } catch {
    return "";
  }
}
function _saveSyncedHead(hash) {
  try {
    if (hash) localStorage.setItem(_gitSyncedKey(), hash);
  } catch {}
}
function _clearSyncedHead() {
  try {
    localStorage.removeItem(_gitSyncedKey());
  } catch {}
}

const GIT_SIZES_KEY = "aich.git.sizes.v1";

function _loadGitSizes() {
  try {
    const raw = localStorage.getItem(GIT_SIZES_KEY);
    if (!raw) return {};
    const o = JSON.parse(raw);
    return o && typeof o === "object" ? o : {};
  } catch {
    return {};
  }
}
function _saveGitSizes(patch) {
  try {
    const cur = _loadGitSizes();
    localStorage.setItem(GIT_SIZES_KEY, JSON.stringify({ ...cur, ...patch }));
  } catch {}
}

function updateGitBadge() {
  const badge = document.getElementById("gitRailBadge");
  if (!badge) return;
  const count =
    gitStatusCache &&
    gitStatusCache.isRepo &&
    Array.isArray(gitStatusCache.files)
      ? gitStatusCache.files.length
      : 0;
  if (count > 0) {
    badge.textContent = count > 99 ? "99+" : String(count);
    badge.style.display = "";
  } else {
    badge.style.display = "none";
  }
}

// ─── Подсветка изменённых строк в редакторе (гуттер CodeMirror) ───
// Полоска слева от номеров строк на строках, изменённых относительно HEAD
// (незакоммиченные правки). Активна только когда плагин git включён —
// dispatch не вызывает хуки выключенных плагинов, а setPluginEnabled
// сбрасывает декорации напрямую (см. plugin-registry.js).
let _gitMarkersReqKey = null;

// Синхронизировать подсветку изменённых файлов в дереве проекта (sidebar):
// жёлтые имена у изменённых файлов и у всех папок на их пути.
// ГЕЙТ disabled проверяется здесь И в sidebar._gitColoringAllowed — двойная
// защита от гонки: этот вызов может завершиться после выключения плагина,
// но тогда рендер дерева классы просто не проставит.
function syncGitTreeHighlight() {
  try {
    const files = gitStatusCache && Array.isArray(gitStatusCache.files) ? gitStatusCache.files : [];
    if (_gitIsRepoActive()) {
      window._gitMarkModified?.(files.map((f) => f.path));
    } else {
      window._gitClearModified?.();
    }
  } catch {}
}

function _gitIsRepoActive() {
  return !!(gitStatusCache && gitStatusCache.isRepo);
}

function _clearEditorGitMarkers() {
  try {
    window.cm?.instance?.setGitLines?.(null);
  } catch {}
}

// Полностью убрать следы плагина из UI (выключение «на лету» или закрытие
// проекта): гуттер редактора + подсветка дерева. Каждый шаг изолирован —
// сбой одного не должен блокировать остальные.
function clearGitUiTraces() {
  try {
    _clearEditorGitMarkers();
  } catch (e) {
    console.error("[git] clear markers failed:", e);
  }
  try {
    window._gitClearModified?.();
  } catch (e) {
    console.error("[git] clear tree failed:", e);
  }
}

async function refreshEditorGitMarkers() {
  // Гейт в момент ВЫЗОВА.
  const _isDisabled = () => {
    try {
      const d = window.AICH?.plugins?.getDisabledSet?.();
      return !!(d && d.has("git"));
    } catch {
      return false;
    }
  };
  if (_isDisabled()) {
    console.info("[git] markers: плагин выключен — пропуск");
    clearGitUiTraces();
    return;
  }
  try {
    const tab = typeof getActiveTab === "function" ? getActiveTab() : null;
    // Маркеры только для текстовых вкладок внутри проекта.
    if (!tab || tab.kind !== "text" || !tab.root || !currentRoot) {
      console.info("[git] markers: нет активной текстовой вкладки проекта — пропуск");
      return _clearEditorGitMarkers();
    }

    // Статус может быть ещё не загружен (холодный старт / смена проекта).
    if (!(gitStatusCache && gitStatusCache.isRepo)) {
      const st = await window.ipcCall("git-status", { root: currentRoot });
      // ПОСТ-гейт: плагин могли выключить во время запроса.
      if (_isDisabled()) return clearGitUiTraces();
      if (!st.ok || !st.data || !st.data.isRepo) {
        console.info("[git] markers: проект не repo — очистка");
        return _clearEditorGitMarkers();
      }
      gitStatusCache = st.data;
      updateGitBadge();
      syncGitTreeHighlight();
    }
    if (!gitStatusCache || !gitStatusCache.isRepo) {
      return _clearEditorGitMarkers();
    }

    // Файл не изменился с HEAD (или удалён/переименован) — маркеров нет.
    // Untracked («?») есть в статусе — они подсвечиваются целиком.
    const changed = (gitStatusCache.files || []).some((f) => f.path === tab.path);
    if (!changed) {
      console.info("[git] markers:", tab.path, "— файл не изменён, очистка");
      return _clearEditorGitMarkers();
    }

    const reqKey = currentRoot + "::" + tab.path;
    _gitMarkersReqKey = reqKey;
    const res = await window.ipcCall("git-changed-lines", {
      root: currentRoot,
      path: tab.path,
    });
    // ПОСТ-гейты: устаревший ответ (быстрое переключение вкладок) или
    // выключенный плагин — результат НЕ применяем.
    if (_isDisabled() || _gitMarkersReqKey !== reqKey) {
      console.info("[git] markers: устаревший ответ/выключен — пропуск применения");
      return;
    }
    if (!res.ok || !Array.isArray(res.data) || !res.data.length) {
      console.warn("[git] markers: git-changed-lines вернул пусто/ошибку:", res.ok ? "[]" : res.data);
      return _clearEditorGitMarkers();
    }
    window.cm?.instance?.setGitLines?.(new Set(res.data));
    console.info("[git] markers применены:", tab.path, res.data.length, "строк");
  } catch (e) {
    console.error("[git] markers: ошибка", e);
    _clearEditorGitMarkers();
  }
}
window.refreshEditorGitMarkers = refreshEditorGitMarkers;

function clearGitView() {
  gitStatusCache = null;
  gitSelectedPath = null;
  gitSelectedFiles = new Set();
  gitLastHead = "";
  _clearEditorGitMarkers();
  try {
    window._gitClearModified?.();
  } catch {}
  const branchEl = document.getElementById("gitBranch");
  const filesEl = document.getElementById("gitFiles");
  const diffTitleEl = document.getElementById("gitDiffTitle");
  const diffContentEl = document.getElementById("gitDiffContent");
  const diffCloseBtn = document.getElementById("gitDiffClose");
  const historyListEl = document.getElementById("gitHistoryList");

  if (branchEl) branchEl.innerHTML = '<i class="ti ti-git-branch"></i> —';
  if (filesEl) filesEl.innerHTML = "";
  if (diffTitleEl) diffTitleEl.textContent = "Выберите файл слева";
  if (diffContentEl) {
    diffContentEl.innerHTML =
      '<div class="git-empty">Выберите файл в списке изменённых слева</div>';
  }
  if (diffCloseBtn) diffCloseBtn.style.display = "none";
  if (document.getElementById("gitDiffOpen")) document.getElementById("gitDiffOpen").style.display = "none";
  if (historyListEl) {
    historyListEl.innerHTML = '<div class="git-empty">История пуста</div>';
  }
  renderGitCommitSection();
  updateGitBadge();
}

function renderGitCommitSection() {
  const section = document.getElementById("gitCommitSection");
  if (!section) return;

  const isRepo = !!(gitStatusCache && gitStatusCache.isRepo);
  const files =
    isRepo && Array.isArray(gitStatusCache.files) ? gitStatusCache.files : [];
  const hasChanges = files.length > 0;

  const branch = (gitStatusCache && gitStatusCache.branch) || "";
  const hasCommits = isRepo && branch !== "(no commits yet)";

  let showSync = false;
  if (isRepo && !hasChanges && hasCommits) {
    const syncedHead = _loadSyncedHead();
    if (gitLastHead && syncedHead && syncedHead === gitLastHead) {
      showSync = false;
    } else {
      const remoteKnown =
        gitStatusCache && typeof gitStatusCache.hasRemote === "boolean";
      if (remoteKnown && gitStatusCache.hasRemote === false) {
        showSync = false;
      } else {
        showSync = true;
      }
    }
  }

  const formEl = document.getElementById("gitCommitForm");
  if (formEl) formEl.style.display = hasChanges ? "" : "none";

  const syncBlockEl = document.getElementById("gitSyncBlock");
  if (syncBlockEl) syncBlockEl.style.display = showSync ? "" : "none";

  section.style.display = hasChanges || showSync ? "" : "none";

  updateCommitButtonState();
  updateCommitSelectAllLabel();
}

function updateCommitButtonState() {
  const msgEl = document.getElementById("gitCommitMessage");
  const btn = document.getElementById("gitCommitBtn");
  const countEl = document.getElementById("gitCommitCount");
  if (!btn) return;
  const msg = msgEl ? msgEl.value.trim() : "";
  const n = gitSelectedFiles.size;
  if (countEl) {
    const total = gitStatusCache?.files?.length || 0;
    countEl.textContent = n > 0 ? `${n} из ${total}` : "";
  }
  btn.disabled = !msg || n === 0;
}

function updateCommitSelectAllLabel() {
  const btn = document.getElementById("gitCommitSelectAll");
  if (!btn) return;
  const total = gitStatusCache?.files?.length || 0;
  const all = total > 0 && gitSelectedFiles.size === total;
  btn.textContent = all ? "Снять все" : "Все";
}

async function doGitCommit() {
  if (!currentRoot) return;
  const msgEl = document.getElementById("gitCommitMessage");
  const btn = document.getElementById("gitCommitBtn");
  const msg = (msgEl ? msgEl.value : "").trim();
  const paths = [...gitSelectedFiles];
  if (!msg) {
    showAlert("Введите сообщение коммита.");
    return;
  }
  if (!paths.length) {
    showAlert("Выберите файлы для коммита (чекбоксы в списке слева).");
    return;
  }

  const origText = btn.innerHTML;
  btn.disabled = true;
  btn.innerHTML = '<i class="ti ti-loader"></i> Коммит…';
  try {
    const res = await window.ipcCall("git-commit", {
      root: currentRoot,
      message: msg,
      paths,
    });
    if (!res.ok) {
      btn.disabled = false;
      btn.innerHTML = origText;
      showAlert("Ошибка коммита:\n" + res.data);
      return;
    }
    if (msgEl) msgEl.value = "";
    gitSelectedFiles.clear();
    btn.disabled = false;
    btn.innerHTML = origText;
    await refreshGit();
  } catch (e) {
    btn.disabled = false;
    btn.innerHTML = origText;
    showAlert("Ошибка: " + (e.message || e));
  }
}

async function doGitSync() {
  if (!currentRoot) return;
  const btn = document.getElementById("gitSyncBtn");
  const origText = btn ? btn.innerHTML : '<i class="ti ti-refresh"></i> Синхронизировать изменения';
  if (btn) {
    btn.disabled = true;
    btn.innerHTML = '<i class="ti ti-loader"></i> Синхронизация…';
  }
  try {
    const res = await window.ipcCall("git-sync", { root: currentRoot });
    if (!res.ok) {
      showAlert("Ошибка синхронизации:\n" + res.data, {
        title: "Git Sync",
        type: "error",
      });
    } else {
      const d = res.data || {};
      await refreshGit();
      if (gitLastHead) _saveSyncedHead(gitLastHead);
      renderGitCommitSection();
      showAlert("Синхронизация выполнена.\n\n" + (d.output || ""), {
        title: "Git Sync",
        type: "success",
      });
    }
  } catch (e) {
    showAlert("Ошибка синхронизации: " + (e.message || e), {
      title: "Git Sync",
      type: "error",
    });
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.innerHTML = origText;
    }
  }
}

function toggleSelectAllGitFiles() {
  const files = gitStatusCache?.files || [];
  if (!files.length) return;
  if (gitSelectedFiles.size === files.length) {
    gitSelectedFiles = new Set();
  } else {
    gitSelectedFiles = new Set(files.map((f) => f.path));
  }
  renderGitFiles();
}

async function refreshGitBadgeOnly() {
  if (!currentRoot || gitLoading) return;
  try {
    const res = await window.ipcCall("git-status", { root: currentRoot });
    if (res.ok && res.data) {
      gitStatusCache = res.data;
      const validPaths = new Set(
        Array.isArray(gitStatusCache.files)
          ? gitStatusCache.files.map((f) => f.path)
          : [],
      );
      gitSelectedFiles = new Set(
        [...gitSelectedFiles].filter((p) => validPaths.has(p)),
      );
      updateGitBadge();
      syncGitTreeHighlight();
      if (currentSection === "git" && gitStatusCache.isRepo) {
        const branchEl = document.getElementById("gitBranch");
        if (branchEl)
          branchEl.innerHTML = '<i class="ti ti-git-branch"></i> ' + (gitStatusCache.branch || "—");
        renderGitFiles();
      }
    }
  } catch (e) {
    console.warn("refreshGitBadgeOnly failed:", e);
  }
}

async function refreshGit() {
  if (gitLoading) return;
  const branchEl = document.getElementById("gitBranch");
  const filesEl = document.getElementById("gitFiles");
  const diffContentEl = document.getElementById("gitDiffContent");
  const diffTitleEl = document.getElementById("gitDiffTitle");
  const diffCloseBtn = document.getElementById("gitDiffClose");
  const historyListEl = document.getElementById("gitHistoryList");

  if (!filesEl) return;

  const requestedRoot = currentRoot;

  if (!requestedRoot) {
    gitStatusCache = null;
    gitSelectedFiles = new Set();
    gitLastHead = "";
    syncGitTreeHighlight();
    if (branchEl) branchEl.innerHTML = '<i class="ti ti-git-branch"></i> —';
    filesEl.innerHTML = '<div class="git-empty">Проект не открыт.</div>';
    if (diffContentEl) diffContentEl.innerHTML = "";
    if (diffTitleEl) diffTitleEl.textContent = "Выберите файл слева";
    if (diffCloseBtn) diffCloseBtn.style.display = "none";
  if (document.getElementById("gitDiffOpen")) document.getElementById("gitDiffOpen").style.display = "none";
    if (historyListEl) historyListEl.innerHTML = "";
    renderGitCommitSection();
    updateGitBadge();
    return;
  }

  gitLoading = true;
  try {
    filesEl.innerHTML = '<div class="git-empty">Загрузка…</div>';
    if (historyListEl)
      historyListEl.innerHTML = '<div class="git-empty">Загрузка…</div>';

    const res = await window.ipcCall("git-status", { root: requestedRoot });
    if (currentRoot !== requestedRoot) return;

    if (!res.ok) {
      filesEl.innerHTML = `<div class="git-empty git-error">Ошибка: ${Utils.escapeHtml(String(res.data))}</div>`;
      if (historyListEl) historyListEl.innerHTML = "";
      gitStatusCache = null;
      gitSelectedPath = null;
      gitSelectedFiles = new Set();
      syncGitTreeHighlight();
      if (diffCloseBtn) diffCloseBtn.style.display = "none";
  if (document.getElementById("gitDiffOpen")) document.getElementById("gitDiffOpen").style.display = "none";
      renderGitCommitSection();
      updateGitBadge();
      return;
    }

    if (!res.data || typeof res.data !== "object") {
      filesEl.innerHTML =
        '<div class="git-empty git-error">Некорректный ответ от git.</div>';
      syncGitTreeHighlight();
      return;
    }

    gitStatusCache = res.data;
    if (!Array.isArray(gitStatusCache.files)) gitStatusCache.files = [];

    const validPaths = new Set(gitStatusCache.files.map((f) => f.path));
    gitSelectedFiles = new Set(
      [...gitSelectedFiles].filter((p) => validPaths.has(p)),
    );
    // Жёлтая подсветка изменённых файлов в дереве проекта.
    syncGitTreeHighlight();

    if (gitStatusCache.gitAvailable === false) {
      syncGitTreeHighlight();
      if (branchEl) branchEl.innerHTML = '<i class="ti ti-git-branch"></i> —';
      filesEl.innerHTML =
        '<div class="git-empty">Git не установлен в системе.</div>';
      if (diffContentEl) diffContentEl.innerHTML = "";
      if (diffTitleEl) diffTitleEl.textContent = "Выберите файл слева";
      if (diffCloseBtn) diffCloseBtn.style.display = "none";
  if (document.getElementById("gitDiffOpen")) document.getElementById("gitDiffOpen").style.display = "none";
      if (historyListEl)
        historyListEl.innerHTML = '<div class="git-empty">Git недоступен</div>';
      renderGitCommitSection();
      return;
    }

    if (!gitStatusCache.isRepo) {
      syncGitTreeHighlight();
      if (branchEl) branchEl.innerHTML = '<i class="ti ti-git-branch"></i> —';
      filesEl.innerHTML =
        '<div class="git-empty">Проект не является git-репозиторием.</div>';
      if (diffContentEl) diffContentEl.innerHTML = "";
      if (diffTitleEl) diffTitleEl.textContent = "Выберите файл слева";
      if (diffCloseBtn) diffCloseBtn.style.display = "none";
  if (document.getElementById("gitDiffOpen")) document.getElementById("gitDiffOpen").style.display = "none";
      if (historyListEl)
        historyListEl.innerHTML = '<div class="git-empty">Нет коммитов</div>';
      renderGitCommitSection();
      return;
    }

    if (branchEl) branchEl.innerHTML = '<i class="ti ti-git-branch"></i> ' + (gitStatusCache.branch || "—");
    renderGitFiles();
    await loadGitHistory(requestedRoot);

    if (
      gitSelectedPath &&
      !gitStatusCache.files.some((f) => f.path === gitSelectedPath)
    ) {
      gitSelectedPath = null;
      if (diffTitleEl) diffTitleEl.textContent = "Выберите файл слева";
      if (diffCloseBtn) diffCloseBtn.style.display = "none";
  if (document.getElementById("gitDiffOpen")) document.getElementById("gitDiffOpen").style.display = "none";
      if (diffContentEl) {
        diffContentEl.innerHTML =
          '<div class="git-empty">Выберите файл в списке изменённых слева</div>';
      }
    }
  } catch (e) {
    if (currentRoot === requestedRoot) {
      filesEl.innerHTML = `<div class="git-empty git-error">Ошибка: ${Utils.escapeHtml(String(e.message || e))}</div>`;
      gitStatusCache = null;
      gitSelectedPath = null;
      gitSelectedFiles = new Set();
    }
  } finally {
    if (currentRoot === requestedRoot) {
      gitLoading = false;
      renderGitCommitSection();
      updateGitBadge();
      // Маркеры изменённых строк в редакторе зависят от статуса.
      refreshEditorGitMarkers().catch(() => {});
    }
  }
}

async function loadGitHistory(root) {
  const historyListEl = document.getElementById("gitHistoryList");
  if (!historyListEl || !root || !gitStatusCache?.isRepo) return;
  try {
    const res = await window.ipcCall("git-log", { root });
    if (currentRoot !== root) return;
    if (!res.ok) {
      historyListEl.innerHTML = `<div class="git-empty git-error">Ошибка загрузки истории: ${Utils.escapeHtml(String(res.data))}</div>`;
      return;
    }
    const commits = res.data;
    if (!Array.isArray(commits) || commits.length === 0) {
      historyListEl.innerHTML = '<div class="git-empty">Нет коммитов</div>';
      gitLastHead = "";
      renderGitCommitSection();
      return;
    }
    gitLastHead = commits[0]?.hash || "";
    renderGitHistory(commits);
    renderGitCommitSection();
  } catch (e) {
    if (currentRoot === root) {
      historyListEl.innerHTML = `<div class="git-empty git-error">Ошибка: ${Utils.escapeHtml(e.message || e)}</div>`;
    }
  }
}

function renderGitHistory(commits) {
  const historyListEl = document.getElementById("gitHistoryList");
  if (!historyListEl) return;
  historyListEl.innerHTML = "";
  for (const c of commits) {
    if (!c) continue;
    const item = document.createElement("div");
    item.className = "git-commit-item";
    item.title = `${c.hash || ""}\n${c.author || ""}\n${c.date || ""}\n\n${c.message || ""}`;

    const content = document.createElement("div");
    content.className = "git-commit-content";

    const top = document.createElement("div");
    top.className = "git-commit-top";
    const hash = document.createElement("span");
    hash.className = "git-commit-hash";
    hash.textContent = c.hash || "";
    const author = document.createElement("span");
    author.className = "git-commit-author";
    author.textContent = c.author || "";
    top.appendChild(hash);
    top.appendChild(author);

    if (c.refs) {
      const refsClean = c.refs.replace(/^[()]+|[()]+$/g, "").trim();
      if (refsClean) {
        for (const ref of refsClean.split(",")) {
          const r = ref.trim();
          if (!r) continue;
          let label = r;
          if (r.startsWith("HEAD -> ")) label = r.replace("HEAD -> ", "");
          const refBadge = document.createElement("span");
          refBadge.className = "git-commit-ref";
          if (r.startsWith("HEAD -> "))
            refBadge.style.backgroundColor = "#0e639c";
          refBadge.textContent = label;
          top.appendChild(refBadge);
        }
      }
    }

    const msg = document.createElement("div");
    msg.className = "git-commit-message";
    msg.textContent = c.message || "";

    content.appendChild(top);
    content.appendChild(msg);
    item.appendChild(content);
    historyListEl.appendChild(item);
  }
}

function toggleGitHistory() {
  const section = document.getElementById("gitHistorySection");
  if (!section) return;
  gitHistoryOpen = !gitHistoryOpen;
  section.classList.toggle("collapsed", !gitHistoryOpen);
}

function renderGitFiles() {
  const filesEl = document.getElementById("gitFiles");
  if (!filesEl || !gitStatusCache || !Array.isArray(gitStatusCache.files))
    return;
  filesEl.innerHTML = "";

  if (!gitStatusCache.files.length) {
    filesEl.innerHTML =
      '<div class="git-empty">Нет изменений с момента последнего коммита.</div>';
    renderGitCommitSection();
    return;
  }

  const order = { M: 0, A: 1, D: 2, R: 3, "?": 4 };
  const sorted = [...gitStatusCache.files].sort((a, b) => {
    const oa = order[a.status] ?? 5;
    const ob = order[b.status] ?? 5;
    if (oa !== ob) return oa - ob;
    return a.path.localeCompare(b.path);
  });

  for (const f of sorted) {
    const item = document.createElement("div");
    item.className =
      "git-file-item" + (f.path === gitSelectedPath ? " selected" : "");
    item.dataset.path = f.path;

    const cb = document.createElement("input");
    cb.type = "checkbox";
    cb.className = "git-file-checkbox";
    cb.checked = gitSelectedFiles.has(f.path);
    cb.title = "Выбрать файл для коммита";
    cb.onclick = (e) => e.stopPropagation();
    cb.onchange = () => {
      if (cb.checked) gitSelectedFiles.add(f.path);
      else gitSelectedFiles.delete(f.path);
      updateCommitButtonState();
      updateCommitSelectAllLabel();
    };
    item.appendChild(cb);

    // Иконка типа файла (плагин file-icons): badgeFor вернёт {icon} если
    // плагин включён, иначе дефолтный бейдж. Рендерим иконку перед статусом.
    const fBadge =
      typeof badgeFor === "function" ? badgeFor(f.path) : { cls: "other", label: "·" };
    const fIcon = document.createElement("span");
    fIcon.className = "git-file-icon" + (fBadge.icon ? " git-file-icon-img" : "");
    if (fBadge.icon) fIcon.innerHTML = fBadge.icon;
    else fIcon.textContent = fBadge.label;
    item.appendChild(fIcon);

    const st = document.createElement("span");
    st.className = "git-file-status git-status-" + f.status;
    st.textContent = f.status === "?" ? "?" : f.status;

    const name = document.createElement("span");
    name.className = "git-file-path";
    name.textContent = f.path;
    name.title = f.path;

    const stat = document.createElement("span");
    stat.className = "git-file-stat";
    const add = Number(f.additions) || 0;
    const del = Number(f.deletions) || 0;
    if (add || del) {
      stat.innerHTML = `<span class="add">+${add}</span> <span class="del">−${del}</span>`;
    }

    item.appendChild(st);
    item.appendChild(name);
    item.appendChild(stat);

    // Кнопка отката: справа от строки файла.

    const discardBtn = document.createElement("button");
    discardBtn.type = "button";
    discardBtn.className = "git-file-discard-btn";
    discardBtn.title = "Откатить изменения (вернуть к HEAD / удалить)";
    discardBtn.setAttribute("aria-label", "Откатить изменения");
    discardBtn.innerHTML = '<i class="ti ti-restore"></i>';
    discardBtn.onclick = (e) => {
      e.stopPropagation();
      discardGitFile(f.path, f.status);
    };
    item.appendChild(discardBtn);

    item.onclick = () => selectGitFile(f.path);
    filesEl.appendChild(item);
  }

  renderGitCommitSection();
}

// ─── Откат изменений файла ───

async function discardGitFile(path, status) {
  if (!currentRoot || !path) return;
  const isUntracked = status === "?";
  const isAdded = status === "A";

  let msg;
  if (isUntracked) {
    msg =
      `Удалить неотслеживаемый файл?\n\n` +
      `${path}\n\n` +
      `Файл не в git-индексе. Он будет удалён с диска безвозвратно.`;
  } else if (isAdded) {
    msg =
      `Убрать файл из индекса и удалить с диска?\n\n` +
      `${path}\n\n` +
      `Файл помечен как добавленный (A). Откат удалит его из индекса и с диска.`;
  } else {
    msg =
      `Откатить изменения в файле?\n\n` +
      `${path}\n\n` +
      `Файл будет возвращён к состоянию последнего коммита (HEAD). ` +
      `Несохранённые изменения будут потеряны.`;
  }

  const ok = await showConfirm(msg, {
    type: "warning",
    title: "Откатить изменения",
    okText: isUntracked || isAdded ? "Удалить" : "Откатить",
  });
  if (!ok) return;

  try {
    const res = await window.ipcCall("git-discard", {
      root: currentRoot,
      path,
    });
    if (!res.ok) {
      showAlert("Ошибка отката:\n" + res.data, {
        title: "Git Discard",
        type: "error",
      });
      return;
    }

    if (gitSelectedPath === path) {
      gitSelectedPath = null;
      const diffTitleEl = document.getElementById("gitDiffTitle");
      const diffContentEl = document.getElementById("gitDiffContent");
      const diffCloseBtn = document.getElementById("gitDiffClose");
      if (diffTitleEl) diffTitleEl.textContent = "Выберите файл слева";
      if (diffCloseBtn) diffCloseBtn.style.display = "none";
  if (document.getElementById("gitDiffOpen")) document.getElementById("gitDiffOpen").style.display = "none";
      if (diffContentEl) {
        diffContentEl.innerHTML =
          '<div class="git-empty">Выберите файл в списке изменённых слева</div>';
      }
    }

    // Синхронизировать вкладки/дерево с диском.
    if (typeof refreshFromDisk === "function") {
      try {
        await refreshFromDisk([path]);
      } catch {}
    }

    await refreshGit();
  } catch (e) {
    showAlert("Ошибка: " + (e.message || e));
  }
}

async function selectGitFile(path) {
  if (!currentRoot || !path) return;
  const requestedRoot = currentRoot;
  const requestedPath = path;
  gitSelectedPath = path;

  document.querySelectorAll(".git-file-item").forEach((el) => {
    el.classList.toggle("selected", el.dataset.path === path);
  });

  const diffTitleEl = document.getElementById("gitDiffTitle");
  const diffContentEl = document.getElementById("gitDiffContent");
  const diffCloseBtn = document.getElementById("gitDiffClose");
  if (diffTitleEl) diffTitleEl.textContent = path;
  if (diffCloseBtn) diffCloseBtn.style.display = "";
  const diffOpenBtnSel = document.getElementById("gitDiffOpen");
  if (diffOpenBtnSel) { diffOpenBtnSel.style.display = ""; diffOpenBtnSel.dataset.path = path; }
  if (diffContentEl) {
    diffContentEl.innerHTML = '<div class="git-empty">Загрузка diff…</div>';
  }

  try {
    const res = await window.ipcCall("git-diff", {
      root: requestedRoot,
      path: requestedPath,
    });
    if (currentRoot !== requestedRoot || gitSelectedPath !== requestedPath)
      return;
    if (!res.ok) {
      if (diffContentEl) {
        diffContentEl.innerHTML = `<div class="git-empty git-error">Ошибка: ${Utils.escapeHtml(String(res.data))}</div>`;
      }
      return;
    }
    if (diffContentEl) { renderGitDiff(diffContentEl, res.data || ""); applyGitDiffSettings(); }
  } catch (e) {
    if (currentRoot === requestedRoot && gitSelectedPath === requestedPath) {
      if (diffContentEl) {
        diffContentEl.innerHTML = `<div class="git-empty git-error">Ошибка: ${Utils.escapeHtml(String(e.message || e))}</div>`;
      }
    }
  }
}

function renderGitDiff(container, diffText) {
  container.innerHTML = "";
  if (!diffText || !diffText.trim()) {
    container.innerHTML =
      '<div class="git-empty">Для этого файла нет diff (возможно, он untracked).</div>';
    return;
  }

  const frag = document.createDocumentFragment();
  const lines = diffText.split("\n");
  let newLineNo = 0;
  let oldLineNo = 0;

  for (const raw of lines) {
    if (!raw) continue;

    if (raw.startsWith("@@")) {
      const m = raw.match(/@@\s+-(\d+)(?:,\d+)?\s+\+(\d+)(?:,\d+)?\s+@@/);
      if (m) {
        oldLineNo = parseInt(m[1], 10);
        newLineNo = parseInt(m[2], 10);
      }
      const hunk = document.createElement("div");
      hunk.className = "git-diff-hunk";
      hunk.textContent = raw;
      frag.appendChild(hunk);
      continue;
    }

    if (
      raw.startsWith("diff --git ") ||
      raw.startsWith("index ") ||
      raw.startsWith("--- ") ||
      raw.startsWith("+++ ") ||
      raw.startsWith("new file mode") ||
      raw.startsWith("deleted file mode") ||
      raw.startsWith("similarity index") ||
      raw.startsWith("rename from") ||
      raw.startsWith("rename to")
    ) {
      continue;
    }

    const row = document.createElement("div");
    row.className = "git-diff-line";
    const oldNum = document.createElement("span");
    oldNum.className = "git-diff-lineno";
    const newNum = document.createElement("span");
    newNum.className = "git-diff-lineno";
    const prefix = document.createElement("span");
    prefix.className = "git-diff-prefix";
    const text = document.createElement("span");
    text.className = "git-diff-text";

    if (raw.startsWith("+")) {
      row.classList.add("add");
      prefix.textContent = "+";
      text.textContent = raw.slice(1);
      oldNum.textContent = "";
      newNum.textContent = newLineNo;
      newLineNo++;
    } else if (raw.startsWith("-")) {
      row.classList.add("del");
      prefix.textContent = "-";
      text.textContent = raw.slice(1);
      oldNum.textContent = oldLineNo;
      newNum.textContent = "";
      oldLineNo++;
    } else if (raw.startsWith(" ")) {
      row.classList.add("same");
      prefix.textContent = " ";
      text.textContent = raw.slice(1);
      oldNum.textContent = oldLineNo;
      newNum.textContent = newLineNo;
      oldLineNo++;
      newLineNo++;
    } else {
      row.classList.add("meta");
      text.textContent = raw;
    }

    row.appendChild(oldNum);
    row.appendChild(newNum);
    row.appendChild(prefix);
    row.appendChild(text);
    frag.appendChild(row);
  }
  container.appendChild(frag);
}

(function bindGitUI() {
  const btn = document.getElementById("gitRefreshBtn");
  if (btn) btn.addEventListener("click", () => refreshGit());

  const commitBtn = document.getElementById("gitCommitBtn");
  if (commitBtn) commitBtn.addEventListener("click", doGitCommit);

  const syncBtn = document.getElementById("gitSyncBtn");
  if (syncBtn) syncBtn.addEventListener("click", doGitSync);

  const commitMsg = document.getElementById("gitCommitMessage");
  if (commitMsg) {
    commitMsg.addEventListener("input", updateCommitButtonState);
    commitMsg.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        if (!commitBtn?.disabled) doGitCommit();
      }
    });
  }

  const selectAllBtn = document.getElementById("gitCommitSelectAll");
  if (selectAllBtn)
    selectAllBtn.addEventListener("click", toggleSelectAllGitFiles);

  // Кнопка «Открыть в редакторе» в шапке diff-панели (левее кнопки закрытия).
  const diffOpenBtn = document.getElementById("gitDiffOpen");
  if (diffOpenBtn)
    diffOpenBtn.addEventListener("click", () => {
      const p = diffOpenBtn.dataset.path || gitSelectedPath;
      if (p && typeof openFile === "function") openFile(p);
    });

  const diffCloseBtn = document.getElementById("gitDiffClose");
  if (diffCloseBtn)
    diffCloseBtn.addEventListener("click", () => {
      gitSelectedPath = null;
      const diffTitleEl = document.getElementById("gitDiffTitle");
      const diffContentEl = document.getElementById("gitDiffContent");
      const closeBtn = document.getElementById("gitDiffClose");
      if (diffTitleEl) diffTitleEl.textContent = "Выберите файл слева";
      if (diffContentEl) {
        diffContentEl.innerHTML =
          '<div class="git-empty">Выберите файл в списке изменённых слева</div>';
      }
      if (closeBtn) closeBtn.style.display = "none";
      const openB = document.getElementById("gitDiffOpen");
      if (openB) openB.style.display = "none";
      document.querySelectorAll(".git-file-item").forEach((el) => {
        el.classList.remove("selected");
      });
    });
})();

function _setupGitSidebarResizer() {
  const resizer = document.getElementById("gitResizer");
  const panel = document.getElementById("gitSidebar");
  if (!resizer || !panel || typeof setupResizer !== "function") return;
  const saved = _loadGitSizes().sidebarWidth;
  if (Number.isFinite(saved) && saved > 0) {
    panel.style.width = Math.max(220, Math.min(500, saved)) + "px";
  }
  setupResizer(resizer, panel, {
    minWidth: 220,
    maxWidth: 500,
    onResizeEnd: (w) => _saveGitSizes({ sidebarWidth: w }),
  });
}

function _setupGitHistoryResizer() {
  const resizer = document.getElementById("gitHistoryResizer");
  const panel = document.getElementById("gitHistorySection");
  if (!resizer || !panel || typeof setupVerticalResizer !== "function") return;
  const saved = _loadGitSizes().historyHeight;
  setupVerticalResizer(resizer, panel, {
    minHeight: 40,
    onResizeEnd: (h) => _saveGitSizes({ historyHeight: h }),
  });
  if (
    Number.isFinite(saved) &&
    saved > 0 &&
    !panel.classList.contains("collapsed")
  ) {
    panel.style.height = saved + "px";
    panel.style.maxHeight = "none";
  }
  if (typeof observePanelCollapse === "function") {
    observePanelCollapse(panel, resizer, () => saved);
  }
}

function _attachRailBadge() {
  const railBtn = document.querySelector('.rail-btn[data-section="git"]');
  if (!railBtn) return;
  if (document.getElementById("gitRailBadge")) return;
  const badge = document.createElement("span");
  badge.className = "rail-badge";
  badge.id = "gitRailBadge";
  badge.style.display = "none";
  badge.textContent = "0";
  railBtn.appendChild(badge);
}

window.refreshGit = refreshGit;
window.refreshGitBadgeOnly = refreshGitBadgeOnly;
window.clearGitView = clearGitView;
window.updateGitBadge = updateGitBadge;
window.toggleGitHistory = toggleGitHistory;
window.doGitCommit = doGitCommit;
window.doGitSync = doGitSync;
window.discardGitFile = discardGitFile;
window.syncGitTreeHighlight = syncGitTreeHighlight;

try {
  _attachRailBadge();
  _setupGitSidebarResizer();
  _setupGitHistoryResizer();
} catch (e) {
  console.warn("[git plugin] init failed:", e);
}

// Настройки редактора (размер шрифта, ширина табов/отступов, перенос строк, номера строк)
// применяются и к diff-панели GIT: вешаем классы на .git-diff-content.
function applyGitDiffSettings() {
  const el = document.getElementById("gitDiffContent");
  if (!el) return;
  const cfg = window.ideSettings || {};
  const size = Number(cfg.editorFontSize) || 13;
  const tabSize = Math.max(1, Math.min(16, Number(cfg.editorTabSize) || 2));
  // Ширина колонки номеров ≈ символ + отступ; масштабируется вместе со шрифтом.
  const charWidth = size * 0.6;
  const numWidth = Math.round(charWidth * tabSize * 2 + 14);
  el.style.setProperty("--git-diff-font-size", size + "px");
  el.style.setProperty("--git-diff-num-width", numWidth + "px");
  el.classList.toggle("git-no-line-numbers", !cfg.editorLineNumbers);
  el.classList.toggle("git-wrap-lines", !!cfg.editorWordWrap);
}
window.applyGitDiffSettings = applyGitDiffSettings;

if (window.AICH && window.AICH.plugins) {
  window.AICH.plugins.register("git", {
    onProjectLoaded() {
      refreshGit().catch(() => {});
    },
    onProjectClosed() {
      clearGitView();
    },
    onFilesSaved() {
      refreshGitBadgeOnly().catch(() => {});
      refreshEditorGitMarkers().catch(() => {});
    },
    onFilesChanged() {
      refreshGitBadgeOnly().catch(() => {});
    },
    onTabChanged() {
      refreshEditorGitMarkers().catch(() => {});
    },
    onPluginToggled(id, enabled) {
      // Выключили плагин — мгновенно (без перезагрузки) убрать все следы:
      // гуттер изменённых строк и жёлтую подсветку в дереве файлов.
      // Включили — пересчитать оба источника (с гейтом disabled).
      if (id !== "git") return;
      if (!enabled) {
        clearGitUiTraces();
      } else {
        const disabled = window.AICH?.plugins?.getDisabledSet?.();
        if (!(disabled && disabled.has("git"))) {
          refreshEditorGitMarkers().catch(() => {});
          syncGitTreeHighlight();
          if (currentRoot) refreshGit().catch(() => {});
        }
      }
    },

    async onActivate() {
      applyGitDiffSettings();
      try {
        await refreshGit();
      } catch {}
    },
    onIdeSettingsChanged() {
      applyGitDiffSettings();
    },

    paletteCommands: [
      {
        label: '<i class="ti ti-git-branch"></i> Git — изменения',
        action: () => {
          if (!currentRoot) {
            if (typeof showAlert === "function") {
              showAlert("Сначала откройте проект.");
            }
            return;
          }
          if (typeof window.switchSection === "function") {
            window.switchSection("git");
          }
        },
      },
    ],
  });
}
