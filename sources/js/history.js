// sources/js/history.js
// История проекта: снимки .ai-backups, diff, восстановление файлов.

function openProjectHistory() {
  if (!currentRoot) return;
  projectHistoryModal.classList.add("open");
  loadProjectSnapshots();
}
function closeProjectHistory() {
  projectHistoryModal.classList.remove("open");
  selectedSnapshotTimestamp = null;
  selectedSnapshotPath = null;
  phSnapshotsEl.innerHTML = "";
  phDiffContent.innerHTML =
    '<div class="history-empty">Выберите файл слева</div>';
  phDiffTitle.textContent = "Выберите файл слева";
  phRestoreBtn.disabled = true;
  phFilterInput.value = "";
}

async function runCleanupBackups() {
  if (!currentRoot) return;
  if (!confirm("Удалить снимки старше 30 дней?")) return;
  try {
    const res = await window.ipcCall("cleanup-backups", {
      root: currentRoot,
      options: { maxAgeDays: 30 },
    });
    if (!res.ok) {
      alert("Ошибка: " + res.data);
      return;
    }
    const { removed, kept, freedBytes } = res.data;
    const freedStr =
      freedBytes > 1024 * 1024
        ? (freedBytes / 1024 / 1024).toFixed(1) + " MB"
        : Math.round(freedBytes / 1024) + " KB";
    alert(
      `Удалено: ${removed}. Оставлено: ${kept}. Освобождено: ~${freedStr}.`,
    );
    await loadProjectSnapshots();
  } catch (e) {
    alert("Ошибка: " + (e.message || e));
  }
}

async function loadProjectSnapshots() {
  phSnapshotsEl.innerHTML = '<div class="history-empty">Загрузка…</div>';
  phDiffContent.innerHTML =
    '<div class="history-empty">Выберите файл слева</div>';
  phDiffTitle.textContent = "Выберите файл слева";
  phRestoreBtn.disabled = true;
  selectedSnapshotTimestamp = null;
  selectedSnapshotPath = null;
  expandedSnapshots.clear();
  const res = await window.ipcCall("list-all-backups", { root: currentRoot });
  if (!res.ok) {
    phSnapshotsEl.innerHTML = `<div class="history-empty history-error">Ошибка: ${escapeHtml(String(res.data))}</div>`;
    return;
  }
  projectSnapshots = res.data || [];
  if (!projectSnapshots.length) {
    phSnapshotsEl.innerHTML = '<div class="history-empty">Снимков нет.</div>';
    return;
  }
  if (projectSnapshots.length)
    expandedSnapshots.add(projectSnapshots[0].timestamp);
  renderProjectSnapshots();
}

function renderProjectSnapshots() {
  const q = phFilterInput.value.trim().toLowerCase();
  phSnapshotsEl.innerHTML = "";
  for (const snap of projectSnapshots) {
    const files = q
      ? snap.files.filter((f) => f.path.toLowerCase().includes(q))
      : snap.files;
    if (!files.length) continue;
    const wrap = document.createElement("div");
    wrap.className =
      "ph-snapshot" +
      (expandedSnapshots.has(snap.timestamp) ? " expanded" : "");
    const header = document.createElement("div");
    header.className = "ph-snapshot-header";
    const twisty = document.createElement("span");
    twisty.className = "twisty";
    twisty.textContent = expandedSnapshots.has(snap.timestamp) ? "▼" : "▶";
    const time = document.createElement("span");
    time.className = "ph-time";
    time.textContent = formatBackupTime(snap.timestamp);
    const count = document.createElement("span");
    count.className = "ph-count";
    count.textContent = `(${files.length})`;
    header.appendChild(twisty);
    header.appendChild(time);
    header.appendChild(count);
    header.onclick = () => {
      if (expandedSnapshots.has(snap.timestamp))
        expandedSnapshots.delete(snap.timestamp);
      else expandedSnapshots.add(snap.timestamp);
      renderProjectSnapshots();
    };
    wrap.appendChild(header);
    const filesWrap = document.createElement("div");
    filesWrap.className = "ph-snapshot-files";
    for (const f of files) {
      const item = document.createElement("div");
      item.className = "ph-file";
      item.dataset.timestamp = snap.timestamp;
      item.dataset.path = f.path;
      if (
        f.path === selectedSnapshotPath &&
        snap.timestamp === selectedSnapshotTimestamp
      )
        item.classList.add("selected");
      const pathSpan = document.createElement("span");
      pathSpan.className = "ph-file-path";
      pathSpan.textContent = f.path;
      pathSpan.title = f.path;
      item.appendChild(pathSpan);
      const sizeSpan = document.createElement("span");
      sizeSpan.className = "ph-file-size";
      sizeSpan.textContent = `${(f.size / 1024).toFixed(1)} KB`;
      item.appendChild(sizeSpan);
      item.onclick = (e) => {
        e.stopPropagation();
        selectSnapshotFile(snap.timestamp, f.path, item);
      };
      filesWrap.appendChild(item);
    }
    wrap.appendChild(filesWrap);
    phSnapshotsEl.appendChild(wrap);
  }
  if (!phSnapshotsEl.children.length) {
    phSnapshotsEl.innerHTML = q
      ? '<div class="history-empty">Нет совпадений.</div>'
      : '<div class="history-empty">Снимков нет.</div>';
  }
}

function filterProjectHistory() {
  const q = phFilterInput.value.trim();
  if (q) {
    for (const snap of projectSnapshots) expandedSnapshots.add(snap.timestamp);
  }
  renderProjectSnapshots();
}

async function selectSnapshotFile(timestamp, path, itemEl) {
  document
    .querySelectorAll("#phSnapshots .ph-file")
    .forEach((el) => el.classList.remove("selected"));
  if (itemEl) itemEl.classList.add("selected");
  selectedSnapshotTimestamp = timestamp;
  selectedSnapshotPath = path;
  phDiffTitle.textContent = `${path} · ${formatBackupTime(timestamp)}`;
  phDiffContent.innerHTML = '<div class="history-empty">Загрузка…</div>';
  phRestoreBtn.disabled = true;
  const backupRes = await window.ipcCall("read-backup", {
    root: currentRoot,
    path,
    timestamp,
  });
  let currentRes;
  try {
    currentRes = await window.ipcCall("read-file", { root: currentRoot, path });
  } catch {
    currentRes = { ok: false, data: null };
  }
  if (!backupRes.ok) {
    phDiffContent.innerHTML = `<div class="history-empty history-error">Ошибка: ${escapeHtml(String(backupRes.data))}</div>`;
    return;
  }
  const oldText = String(backupRes.data);
  const currentExists = currentRes.ok;
  const newText = currentExists ? String(currentRes.data) : "";
  if (!currentExists) {
    phDiffContent.innerHTML = "";
    const note = document.createElement("div");
    note.className = "diff-note";
    note.textContent = "Файл удалён. Показана сохранённая версия.";
    phDiffContent.appendChild(note);
    const pre = document.createElement("pre");
    pre.className = "diff-fallback-old";
    pre.textContent = oldText;
    phDiffContent.appendChild(pre);
    phRestoreBtn.disabled = false;
    return;
  }
  renderDiff(phDiffContent, oldText, newText);
  phRestoreBtn.disabled = false;
}

function computeDiff(oldText, newText) {
  const oldLines = oldText.split("\n");
  const newLines = newText.split("\n");
  const m = oldLines.length;
  const n = newLines.length;
  if (m > MAX_DIFF_LINES || n > MAX_DIFF_LINES)
    return { tooLarge: true, oldLines, newLines };
  const dp = new Array(m + 1);
  for (let i = 0; i <= m; i++) dp[i] = new Uint32Array(n + 1);
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      if (oldLines[i - 1] === newLines[j - 1]) dp[i][j] = dp[i - 1][j - 1] + 1;
      else dp[i][j] = Math.max(dp[i - 1][j], dp[i][j - 1]);
    }
  }
  const result = [];
  let i = m,
    j = n;
  while (i > 0 && j > 0) {
    if (oldLines[i - 1] === newLines[j - 1]) {
      result.push({
        type: "same",
        text: oldLines[i - 1],
        oldLine: i,
        newLine: j,
      });
      i--;
      j--;
    } else if (dp[i - 1][j] >= dp[i][j - 1]) {
      result.push({ type: "del", text: oldLines[i - 1], oldLine: i });
      i--;
    } else {
      result.push({ type: "add", text: newLines[j - 1], newLine: j });
      j--;
    }
  }
  while (i > 0) {
    result.push({ type: "del", text: oldLines[i - 1], oldLine: i });
    i--;
  }
  while (j > 0) {
    result.push({ type: "add", text: newLines[j - 1], newLine: j });
    j--;
  }
  result.reverse();
  return { tooLarge: false, lines: result };
}

function renderDiff(container, oldText, newText) {
  container.innerHTML = "";
  const diff = computeDiff(oldText, newText);
  if (diff.tooLarge) {
    const note = document.createElement("div");
    note.className = "diff-note";
    note.textContent = `Файл >${MAX_DIFF_LINES} строк.`;
    container.appendChild(note);
    const oldPre = document.createElement("pre");
    oldPre.className = "diff-fallback-old";
    oldPre.textContent = oldText;
    container.appendChild(oldPre);
    const newPre = document.createElement("pre");
    newPre.className = "diff-fallback-new";
    newPre.textContent = newText;
    container.appendChild(newPre);
    return;
  }
  if (!diff.lines.length) {
    container.innerHTML = '<div class="diff-empty">Файлы пусты</div>';
    return;
  }
  const hasChanges = diff.lines.some((l) => l.type !== "same");
  if (!hasChanges) {
    container.innerHTML = '<div class="diff-empty">Изменений нет.</div>';
    return;
  }
  const frag = document.createDocumentFragment();
  for (const line of diff.lines) {
    const row = document.createElement("div");
    row.className = "diff-line diff-" + line.type;
    const oldNum = document.createElement("span");
    oldNum.className = "diff-num";
    oldNum.textContent = line.type === "add" ? "" : line.oldLine || "";
    const newNum = document.createElement("span");
    newNum.className = "diff-num";
    newNum.textContent = line.type === "del" ? "" : line.newLine || "";
    const prefix = document.createElement("span");
    prefix.className = "diff-prefix";
    prefix.textContent =
      line.type === "add" ? "+" : line.type === "del" ? "-" : " ";
    const text = document.createElement("span");
    text.className = "diff-text";
    text.textContent = line.text;
    row.appendChild(oldNum);
    row.appendChild(newNum);
    row.appendChild(prefix);
    row.appendChild(text);
    frag.appendChild(row);
  }
  container.appendChild(frag);
}

async function restoreSelectedFileFromSnapshot() {
  if (!selectedSnapshotTimestamp || !selectedSnapshotPath || !currentRoot)
    return;
  const tab = openTabs.find((t) => t.path === selectedSnapshotPath);
  if (tab && tab.isDirty) {
    if (
      !confirm(
        `В ${selectedSnapshotPath} есть несохранённые изменения. Заменить?`,
      )
    )
      return;
  }
  if (
    !confirm(
      `Восстановить ${selectedSnapshotPath} из ${formatBackupTime(selectedSnapshotTimestamp)}?`,
    )
  )
    return;
  phRestoreBtn.disabled = true;
  phRestoreBtn.textContent = "⏳…";
  const res = await window.ipcCall("restore-backup", {
    root: currentRoot,
    path: selectedSnapshotPath,
    timestamp: selectedSnapshotTimestamp,
  });
  phRestoreBtn.textContent = "↺ Восстановить файл";
  phRestoreBtn.disabled = false;
  if (!res.ok) {
    alert("Ошибка: " + res.data);
    return;
  }
  const tabIdx = openTabs.findIndex((t) => t.path === selectedSnapshotPath);
  if (tabIdx >= 0) {
    try {
      const readRes = await window.ipcCall("read-file", {
        root: currentRoot,
        path: selectedSnapshotPath,
      });
      if (readRes.ok) {
        openTabs[tabIdx].content = readRes.data;
        openTabs[tabIdx].isDirty = false;
        if (tabIdx === activeTabIndex) {
          setEditorValue(readRes.data, selectedSnapshotPath);
          if (getExt(selectedSnapshotPath) === ".smali")
            currentStructure = parseSmaliStructure(readRes.data);
          updateContextUI();
        }
        renderTabBar();
        renderFileList();
      }
    } catch {}
  }
  const keepTs = selectedSnapshotTimestamp,
    keepPath = selectedSnapshotPath;
  await loadProjectSnapshots();
  selectedSnapshotTimestamp = keepTs;
  selectedSnapshotPath = keepPath;
  renderProjectSnapshots();
  const stillExists = projectSnapshots.some(
    (s) => s.timestamp === keepTs && s.files.some((f) => f.path === keepPath),
  );
  if (stillExists) {
    const itemEl = document.querySelector(
      `#phSnapshots .ph-file[data-timestamp="${keepTs}"][data-path="${keepPath}"]`,
    );
    await selectSnapshotFile(keepTs, keepPath, itemEl);
  }
  if (selfEdit && SELF_CRITICAL_BASENAMES.has(keepPath.split("/").pop())) {
    projectProgressEl.textContent =
      "⚠ Восстановлен " + keepPath + " — требуется перезапуск (🔄)";
  }
}
