// sources/js/git.js
// Раздел Git: список изменённых файлов + diff.
// Требует IPC: git-status, git-diff.
// ★ Бейдж на кнопке Git в рельсе показывает количество изменённых файлов.

let gitStatusCache = null; // { isRepo, branch, files, gitAvailable }
let gitSelectedPath = null;
let gitLoading = false;

// ★ Обновляет бейдж на кнопке Git в левом рельсе.
//   Показывается только когда проект — git-репозиторий И есть изменения.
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

function clearGitView() {
  gitStatusCache = null;
  gitSelectedPath = null;
  const branchEl = document.getElementById("gitBranch");
  const filesEl = document.getElementById("gitFiles");
  const diffTitleEl = document.getElementById("gitDiffTitle");
  const diffContentEl = document.getElementById("gitDiffContent");
  if (branchEl) branchEl.textContent = "🌿 —";
  if (filesEl) filesEl.innerHTML = "";
  if (diffTitleEl) diffTitleEl.textContent = "Выберите файл слева";
  if (diffContentEl) {
    diffContentEl.innerHTML =
      '<div class="git-empty">Выберите файл в списке изменённых слева</div>';
  }
  updateGitBadge();
}

async function refreshGit() {
  if (gitLoading) return;
  const branchEl = document.getElementById("gitBranch");
  const filesEl = document.getElementById("gitFiles");
  const diffContentEl = document.getElementById("gitDiffContent");
  const diffTitleEl = document.getElementById("gitDiffTitle");

  if (!filesEl) return;
  if (!currentRoot) {
    gitStatusCache = null;
    if (branchEl) branchEl.textContent = "🌿 —";
    filesEl.innerHTML = '<div class="git-empty">Проект не открыт.</div>';
    if (diffContentEl) diffContentEl.innerHTML = "";
    if (diffTitleEl) diffTitleEl.textContent = "Выберите файл слева";
    updateGitBadge();
    return;
  }

  gitLoading = true;
  try {
    filesEl.innerHTML = '<div class="git-empty">Загрузка…</div>';
    const res = await window.ipcCall("git-status", { root: currentRoot });
    if (!res.ok) {
      filesEl.innerHTML = `<div class="git-empty git-error">Ошибка: ${escapeHtml(String(res.data))}</div>`;
      return;
    }
    gitStatusCache = res.data;

    // ★ ФИКС №24: различаем «git не установлен» и «не репозиторий».
    if (gitStatusCache.gitAvailable === false) {
      if (branchEl) branchEl.textContent = "🌿 —";
      filesEl.innerHTML =
        '<div class="git-empty">' +
        "Git не установлен в системе." +
        '<span class="git-empty-hint">' +
        "Установите git и добавьте его в PATH, " +
        "чтобы видеть изменения." +
        "</span>" +
        "</div>";
      if (diffContentEl) diffContentEl.innerHTML = "";
      if (diffTitleEl) diffTitleEl.textContent = "Выберите файл слева";
      return;
    }

    if (!gitStatusCache.isRepo) {
      if (branchEl) branchEl.textContent = "🌿 —";
      filesEl.innerHTML =
        '<div class="git-empty">' +
        "Проект не является git-репозиторием." +
        '<span class="git-empty-hint">' +
        "Выполните <code>git init</code> в папке проекта, " +
        "чтобы видеть изменения." +
        "</span>" +
        "</div>";
      if (diffContentEl) diffContentEl.innerHTML = "";
      if (diffTitleEl) diffTitleEl.textContent = "Выберите файл слева";
      return;
    }

    if (branchEl) {
      branchEl.textContent = "🌿 " + (gitStatusCache.branch || "—");
    }
    renderGitFiles();

    // Если ранее выбранный файл пропал — сбрасываем панель diff
    if (
      gitSelectedPath &&
      !gitStatusCache.files.some((f) => f.path === gitSelectedPath)
    ) {
      gitSelectedPath = null;
      if (diffTitleEl) diffTitleEl.textContent = "Выберите файл слева";
      if (diffContentEl) {
        diffContentEl.innerHTML =
          '<div class="git-empty">Выберите файл в списке изменённых слева</div>';
      }
    }
  } catch (e) {
    filesEl.innerHTML = `<div class="git-empty git-error">Ошибка: ${escapeHtml(String(e.message || e))}</div>`;
  } finally {
    gitLoading = false;
    // ★ Обновляем бейдж после любого исхода — чтобы отразить текущий кеш.
    updateGitBadge();
  }
}

function renderGitFiles() {
  const filesEl = document.getElementById("gitFiles");
  if (!filesEl || !gitStatusCache) return;

  filesEl.innerHTML = "";

  if (!gitStatusCache.files.length) {
    filesEl.innerHTML =
      '<div class="git-empty">Нет изменений с момента последнего коммита.</div>';
    return;
  }

  // Сортируем: сначала изменённые, потом новые, потом удалённые, потом untracked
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

    const st = document.createElement("span");
    st.className = "git-file-status git-status-" + f.status;
    st.textContent = f.status === "?" ? "?" : f.status;

    const name = document.createElement("span");
    name.className = "git-file-path";
    name.textContent = f.path;
    name.title = f.path;

    const stat = document.createElement("span");
    stat.className = "git-file-stat";
    const add = f.additions || 0;
    const del = f.deletions || 0;
    if (add || del) {
      stat.innerHTML = `<span class="add">+${add}</span> <span class="del">−${del}</span>`;
    }

    item.appendChild(st);
    item.appendChild(name);
    item.appendChild(stat);
    item.onclick = () => selectGitFile(f.path);
    filesEl.appendChild(item);
  }
}

async function selectGitFile(path) {
  if (!currentRoot || !path) return;
  gitSelectedPath = path;

  // Подсветка в списке
  document.querySelectorAll(".git-file-item").forEach((el) => {
    el.classList.toggle("selected", el.dataset.path === path);
  });

  const diffTitleEl = document.getElementById("gitDiffTitle");
  const diffContentEl = document.getElementById("gitDiffContent");
  if (diffTitleEl) diffTitleEl.textContent = path;
  if (diffContentEl) {
    diffContentEl.innerHTML = '<div class="git-empty">Загрузка diff…</div>';
  }

  try {
    const res = await window.ipcCall("git-diff", {
      root: currentRoot,
      path,
    });
    if (!res.ok) {
      if (diffContentEl) {
        diffContentEl.innerHTML = `<div class="git-empty git-error">Ошибка: ${escapeHtml(String(res.data))}</div>`;
      }
      return;
    }
    if (diffContentEl) {
      renderGitDiff(diffContentEl, res.data || "");
    }
  } catch (e) {
    if (diffContentEl) {
      diffContentEl.innerHTML = `<div class="git-empty git-error">Ошибка: ${escapeHtml(String(e.message || e))}</div>`;
    }
  }
}

// ============ Рендер unified diff ============

function renderGitDiff(container, diffText) {
  container.innerHTML = "";

  if (!diffText || !diffText.trim()) {
    container.innerHTML =
      '<div class="git-empty">Для этого файла нет diff (возможно, он untracked).</div>';
    return;
  }

  const frag = document.createDocumentFragment();
  const lines = diffText.split("\n");

  // Счётчики для отображения номеров строк в новом файле
  let newLineNo = 0;
  let oldLineNo = 0;

  for (const raw of lines) {
    if (!raw) continue;

    // Заголовок хунка: @@ -a,b +c,d @@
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

    // Служебные строки diff — не отображаем (diff --git, index, ---, +++)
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
      // \ No newline at end of file или что-то ещё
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

// ============ Кнопка обновления ============
(function () {
  const btn = document.getElementById("gitRefreshBtn");
  if (btn) btn.addEventListener("click", () => refreshGit());
})();

window.refreshGit = refreshGit;
window.clearGitView = clearGitView;
window.updateGitBadge = updateGitBadge;
