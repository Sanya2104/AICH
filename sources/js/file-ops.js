// sources/js/file-ops.js
// Файловые операции с деревом проекта: создать, переименовать, удалить,
// копировать/вырезать/вставить. Всё через IPC + обновление дерева/вкладок.
// Рендер дерева и ресайзеры — в sidebar.js.

let clipboardEntry = null;

function showTreeProgress(text, ttlMs = 1800) {
  if (!projectProgressEl) return;
  projectProgressEl.textContent = text;
  setTimeout(() => {
    if (projectProgressEl.textContent === text) {
      projectProgressEl.textContent = "";
    }
  }, ttlMs);
}

function basename(p) {
  if (!p) return "";
  const i = p.lastIndexOf("/");
  return i >= 0 ? p.slice(i + 1) : p;
}

function dirname(p) {
  if (!p) return "";
  const i = p.lastIndexOf("/");
  return i >= 0 ? p.slice(0, i) : "";
}

function joinPath(dir, name) {
  return dir ? `${dir}/${name}` : name;
}

function validateNewName(raw, oldName = "") {
  const s = String(raw || "").trim();
  if (!s) return null;
  if (s === "." || s === "..") {
    showAlert("Имя не может быть '.' или '..'.");
    return null;
  }
  if (s.includes("/") || s.includes("\\")) {
    showAlert("Имя не должно содержать '/' или '\\'.");
    return null;
  }
  if (oldName && s === oldName) return null;
  return s;
}

async function promptCreateFolder(parentPath) {
  const raw = await showPrompt("Имя новой папки:");
  if (raw === null) return;
  const name = validateNewName(raw);
  if (!name) return;
  const newPath = joinPath(parentPath, name);
  try {
    const res = await window.ipcCall("fs-mkdir", {
      root: currentRoot,
      path: newPath,
    });
    if (!res.ok) {
      showAlert("Не удалось: " + res.data);
      return;
    }
    if (parentPath) expandedFolders.add(parentPath);
    await reloadFiles();
  } catch (e) {
    showAlert("Ошибка: " + (e.message || e));
  }
}

async function promptCreateFile(parentPath) {
  const raw = await showPrompt("Имя нового файла:");
  if (raw === null) return;
  const name = validateNewName(raw);
  if (!name) return;
  const newPath = joinPath(parentPath, name);
  try {
    const res = await window.ipcCall("fs-create-file", {
      root: currentRoot,
      path: newPath,
    });
    if (!res.ok) {
      showAlert("Не удалось: " + res.data);
      return;
    }
    if (parentPath) expandedFolders.add(parentPath);
    await reloadFiles();
    if (typeof openFile === "function") await openFile(newPath);
  } catch (e) {
    showAlert("Ошибка: " + (e.message || e));
  }
}

//REMAPPATHS-FIX
function remapAttachmentPaths(fromPath, toPath, kind) {
  // Синхронизирует пути вложений чата (detached/manual) при переименовании
  // или перемещении файла/папки — аналогично табам и expandedFolders.
  const prefix = fromPath + "/";
  const remapSet = (set) => {
    if (!set || typeof set.forEach !== "function") return;
    const snapshot = [...set];
    set.clear();
    for (const p of snapshot) {
      if (p === fromPath) set.add(toPath);
      else if (kind === "folder" && p.startsWith(prefix))
        set.add(toPath + p.slice(fromPath.length));
      else set.add(p);
    }
  };
  if (typeof detachedChatFiles !== "undefined")
    remapSet(detachedChatFiles);
  if (typeof manualChatAttachments !== "undefined")
    remapSet(manualChatAttachments);
}

async function promptRename(pathStr, kind) {
  const oldName = basename(pathStr);
  const raw = await showPrompt("Новое имя:", oldName);
  if (raw === null) return;
  const newName = validateNewName(raw, oldName);
  if (!newName) return;
  const newPath = joinPath(dirname(pathStr), newName);
  try {
    const res = await window.ipcCall("fs-rename", {
      root: currentRoot,
      from: pathStr,
      to: newPath,
    });
    if (!res.ok) {
      showAlert("Не удалось: " + res.data);
      return;
    }

    const prefix = pathStr + "/";
    for (const tab of openTabs) {
      if (!tab.root) continue;
      if (tab.path === pathStr) {
        tab.path = newPath;
      } else if (kind === "folder" && tab.path.startsWith(prefix)) {
        tab.path = newPath + tab.path.slice(pathStr.length);
      }
    }

    if (activeTabIndex >= 0) updateEditorTitle();
    renderTabBar();
    remapAttachmentPaths(pathStr, newPath, kind);
    if (kind === "folder") {
      const updated = new Set();
      for (const f of expandedFolders) {
        if (f === pathStr) updated.add(newPath);
        else if (f.startsWith(prefix)) {
          updated.add(newPath + f.slice(pathStr.length));
        } else updated.add(f);
      }
      expandedFolders = updated;
    }
    await reloadFiles();
    saveState();
  } catch (e) {
    showAlert("Ошибка: " + (e.message || e));
  }
}

async function doDelete(pathStr, kind) {
  // Учитываем root при поиске затронутых вкладок.
  const affected = openTabs.filter(
    (t) =>
      t.root === currentRoot &&
      (t.path === pathStr ||
        (kind === "folder" && t.path.startsWith(pathStr + "/"))),
  );
  const dirtyCount = affected.filter((t) => t.isDirty).length;

  let msg = `Удалить ${kind === "folder" ? "папку" : "файл"} "${pathStr}"?`;
  if (dirtyCount > 0) {
    msg += `\n\n⚠️ ${dirtyCount} открытых вкладок с несохранёнными изменениями будут закрыты без сохранения.`;
  }
  const ok = await showConfirm(msg, { type: "error", title: "Удаление" });
  if (!ok) return;

  try {
    const res = await window.ipcCall("fs-delete", {
      root: currentRoot,
      path: pathStr,
    });
    if (!res.ok) {
      showAlert("Не удалось: " + res.data);
      return;
    }

    let newActive = activeTabIndex;
    let activeWasImage = false;
    for (let i = openTabs.length - 1; i >= 0; i--) {
      const t = openTabs[i];
      if (!t.root) continue;
      const p = t.path;
      if (p === pathStr || (kind === "folder" && p.startsWith(pathStr + "/"))) {
        if (i === newActive) {
          activeWasImage = t.kind === "image";
          newActive = -1;
        } else if (i < newActive) newActive--;
        openTabs.splice(i, 1);
      }
    }
    activeTabIndex = newActive;
    if (activeTabIndex < 0) {
      if (activeWasImage && typeof hideImageViewer === "function") {
        hideImageViewer();
      }
      setEditorValue("", "");
    } else {
      restoreTabState(activeTabIndex);
    }
    renderTabBar();
    updateContextUI();

    if (clipboardEntry) {
      const b = clipboardEntry.path;
      if (b === pathStr || (kind === "folder" && b.startsWith(pathStr + "/"))) {
        clipboardEntry = null;
      }
    }
    if (kind === "folder") {
      const updated = new Set();
      for (const f of expandedFolders) {
        if (f === pathStr || f.startsWith(pathStr + "/")) continue;
        updated.add(f);
      }
      expandedFolders = updated;
    }

    await reloadFiles();
    saveState();
  } catch (e) {
    showAlert("Ошибка: " + (e.message || e));
  }
}

function doCopy(pathStr, kind) {
  clipboardEntry = { op: "copy", path: pathStr, kind };
  showTreeProgress(`Скопировано: ${basename(pathStr)}`);
}

function doCut(pathStr, kind) {
  clipboardEntry = { op: "cut", path: pathStr, kind };
  showTreeProgress(`Вырезано: ${basename(pathStr)}`);
}

async function doPaste(targetFolderPath) {
  if (!clipboardEntry) return;
  const { op, path: srcPath, kind } = clipboardEntry;
  const name = basename(srcPath);
  const dstPath = joinPath(targetFolderPath, name);

  if (dstPath === srcPath) {
    showAlert("Нельзя вставить туда же с тем же именем.");
    return;
  }
  if (kind === "folder" && dstPath.startsWith(srcPath + "/")) {
    showAlert("Нельзя вставить папку внутрь самой себя.");
    return;
  }

  try {
    if (op === "copy") {
      const res = await window.ipcCall("fs-copy", {
        root: currentRoot,
        from: srcPath,
        to: dstPath,
      });
      if (!res.ok) {
        showAlert("Не удалось: " + res.data);
        return;
      }
      if (targetFolderPath) expandedFolders.add(targetFolderPath);
      await reloadFiles();
      saveState();
    } else {
      const res = await window.ipcCall("fs-rename", {
        root: currentRoot,
        from: srcPath,
        to: dstPath,
      });
      if (!res.ok) {
        showAlert("Не удалось: " + res.data);
        return;
      }
      const prefix = srcPath + "/";
      for (const tab of openTabs) {
        if (!tab.root) continue;
        if (tab.path === srcPath) tab.path = dstPath;
        else if (kind === "folder" && tab.path.startsWith(prefix)) {
          tab.path = dstPath + tab.path.slice(srcPath.length);
        }
      }
      if (activeTabIndex >= 0) updateEditorTitle();
      renderTabBar();
      remapAttachmentPaths(srcPath, dstPath, kind);
      if (kind === "folder") {
        const updated = new Set();
        for (const f of expandedFolders) {
          if (f === srcPath) updated.add(dstPath);
          else if (f.startsWith(prefix)) {
            updated.add(dstPath + f.slice(srcPath.length));
          } else updated.add(f);
        }
        expandedFolders = updated;
      }
      if (targetFolderPath) expandedFolders.add(targetFolderPath);
      clipboardEntry = null;
      await reloadFiles();
      saveState();
    }
  } catch (e) {
    showAlert("Ошибка: " + (e.message || e));
  }
}
