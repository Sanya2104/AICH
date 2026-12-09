// sources/js/sidebar.js
// Сайдбар: дерево файлов, ресайзер, expand/collapse.

function setupSidebarResizer() {
  if (!resizerEl) return;
  let dragging = false,
    startX = 0,
    startWidth = 0;
  resizerEl.addEventListener("mousedown", (e) => {
    if (sidebarEl.classList.contains("collapsed")) return;
    if (e.button !== 0) return;
    dragging = true;
    startX = e.clientX;
    startWidth = sidebarEl.offsetWidth;
    document.body.classList.add("resizing");
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
    e.preventDefault();
  });
  document.addEventListener("mousemove", (e) => {
    if (!dragging) return;
    const delta = e.clientX - startX;
    const maxByWindow = Math.floor(window.innerWidth * 0.6);
    const maxAllowed = Math.min(SIDEBAR_MAX_WIDTH, maxByWindow);
    let newWidth = startWidth + delta;
    newWidth = Math.max(SIDEBAR_MIN_WIDTH, Math.min(maxAllowed, newWidth));
    sidebarEl.style.width = newWidth + "px";
  });
  document.addEventListener("mouseup", () => {
    if (!dragging) return;
    dragging = false;
    document.body.classList.remove("resizing");
    document.body.style.cursor = "";
    document.body.style.userSelect = "";
    saveState();
  });
}

function toggleSidebar() {
  const collapsed = sidebarEl.classList.toggle("collapsed");
  sidebarToggleEl.textContent = collapsed ? "▶" : "◀";
  saveState();
}

function buildTree(files) {
  const root = { children: new Map() };
  for (const file of files) {
    const parts = file.path.split("/");
    let node = root;
    let acc = "";
    for (let i = 0; i < parts.length - 1; i++) {
      acc = acc ? acc + "/" + parts[i] : parts[i];
      if (!node.children.has(parts[i]))
        node.children.set(parts[i], {
          type: "folder",
          name: parts[i],
          path: acc,
          children: new Map(),
        });
      node = node.children.get(parts[i]);
    }
    const name = parts[parts.length - 1];
    node.children.set(name, {
      type: "file",
      name,
      path: file.path,
      size: file.size,
    });
  }
  return root;
}

function renderFileList() {
  const q = filterInput.value.trim().toLowerCase();
  const filteredFiles = currentFiles.filter(
    (f) => !q || f.path.toLowerCase().includes(q),
  );
  const tree = buildTree(filteredFiles);
  const autoExpand = q.length > 0;
  fileListEl.innerHTML = "";
  const ctx = { rendered: 0 };
  renderNode(tree, 0, fileListEl, autoExpand, ctx, getActiveFile(), isDirty());
}

function renderNode(node, depth, parent, autoExpand, ctx, activeFile, dirty) {
  if (ctx.rendered >= MAX_RENDERED) return;
  const children = [...node.children.values()].sort((a, b) => {
    if (a.type !== b.type) return a.type === "folder" ? -1 : 1;
    return a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
  });
  for (const child of children) {
    if (ctx.rendered >= MAX_RENDERED) return;
    ctx.rendered++;
    if (child.type === "folder") {
      const isExpanded = autoExpand || expandedFolders.has(child.path);
      const li = document.createElement("li");
      li.className = "tree-item tree-folder";
      li.style.paddingLeft = 6 + depth * 14 + "px";
      li.title = child.path;
      const twisty = document.createElement("span");
      twisty.className = "twisty";
      twisty.textContent = isExpanded ? "▼" : "▶";
      const name = document.createElement("span");
      name.className = "name";
      name.textContent = child.name;
      li.appendChild(twisty);
      li.appendChild(name);
      li.onclick = (e) => {
        e.stopPropagation();
        if (expandedFolders.has(child.path)) expandedFolders.delete(child.path);
        else expandedFolders.add(child.path);
        renderFileList();
      };
      parent.appendChild(li);
      if (isExpanded)
        renderNode(
          child,
          depth + 1,
          parent,
          autoExpand,
          ctx,
          activeFile,
          dirty,
        );
    } else {
      const li = document.createElement("li");
      li.className = "tree-item tree-file";
      li.style.paddingLeft = 6 + depth * 14 + 14 + "px";
      li.dataset.path = child.path;
      const spacer = document.createElement("span");
      spacer.className = "twisty invisible";
      li.appendChild(spacer);
      const badge = badgeFor(child.path);
      const b = document.createElement("span");
      b.className = "badge " + badge.cls;
      b.textContent = badge.label;
      li.appendChild(b);
      const name = document.createElement("span");
      name.className = "name";
      name.textContent = child.name;
      li.appendChild(name);
      const tab = openTabs.find((t) => t.path === child.path);
      if (tab && tab.isDirty) {
        const dirtyEl = document.createElement("span");
        dirtyEl.className = "dirty-marker";
        dirtyEl.textContent = "*";
        li.appendChild(dirtyEl);
      }
      li.title = `${child.path}\n${(child.size / 1024).toFixed(1)} KB`;
      if (child.path === activeFile) li.classList.add("active");
      if (usedFiles.has(child.path)) li.classList.add("used");
      li.onclick = (e) => {
        e.stopPropagation();
        openFile(child.path);
      };
      parent.appendChild(li);
    }
  }
}

function expandAll() {
  for (const f of currentFiles) {
    const parts = f.path.split("/");
    let acc = "";
    for (let i = 0; i < parts.length - 1; i++) {
      acc = acc ? acc + "/" + parts[i] : parts[i];
      expandedFolders.add(acc);
    }
  }
  renderFileList();
}
function collapseAll() {
  expandedFolders.clear();
  renderFileList();
}
function expandPathTo(relPath) {
  const parts = relPath.split("/");
  let acc = "";
  for (let i = 0; i < parts.length - 1; i++) {
    acc = acc ? acc + "/" + parts[i] : parts[i];
    expandedFolders.add(acc);
  }
}
