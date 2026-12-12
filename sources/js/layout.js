// sources/js/layout.js
// Каркас: переключение секций (рельс), переключатель раскладки,
// выпадающие меню верхней панели.
// ★ Вертикальная раскладка (vsplit) удалена полностью.

const LAYOUT_STORAGE_KEY = "aich.layout.v1";

let currentSection = "project";
let currentLayout = "hsplit";

// ============ Секции ============

function switchSection(name, force = false) {
  if (!name) return;
  if (currentSection === name && !force) {
    return;
  }
  currentSection = name;

  document.querySelectorAll(".rail-btn").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.section === name);
  });

  document.querySelectorAll(".section").forEach((sec) => {
    sec.classList.toggle("section-active", sec.dataset.section === name);
  });

  if (name === "project" || name === "agent") {
    applyLayoutToSection(name, currentLayout);
  }

  updateTopbarTitle(name);
  updateLayoutSwitcherVisibility(name);

  if (name === "git" && typeof refreshGit === "function") {
    refreshGit();
  }
  if (name === "agent" && typeof renderSessionsList === "function") {
    renderSessionsList();
  }

  saveLayoutState();
}

function updateTopbarTitle(name) {
  const titleEl = document.getElementById("topbarTitle");
  if (!titleEl) return;
  const map = {
    project: "Проект",
    search: "Поиск",
    git: "Git — изменения",
    agent: "ИИ агент",
    settings: "Настройки IDE",
  };
  titleEl.textContent = "AICH · " + (map[name] || name);
}

function updateLayoutSwitcherVisibility(name) {
  const switcher = document.getElementById("layoutSwitcher");
  if (!switcher) return;
  const visible = name === "project" || name === "agent";
  switcher.style.display = visible ? "" : "none";
}

// ============ Раскладка ============

function setLayout(mode) {
  // ★ Разрешены только single и hsplit. vsplit удалён.
  if (!mode || (mode !== "single" && mode !== "hsplit")) return;
  currentLayout = mode;

  document.querySelectorAll(".layout-btn").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.layout === mode);
  });

  const sec = document.getElementById("section-" + currentSection);
  if (sec) {
    sec.classList.remove("layout-single", "layout-hsplit");
    sec.classList.add("layout-" + mode);
  }

  if (typeof window !== "undefined" && window.cm && window.cm.instance) {
    setTimeout(() => {
      try {
        window.cm.instance.requestMeasure();
      } catch {}
    }, 60);
  }

  saveLayoutState();
}

function applyLayoutToSection(sectionName, mode) {
  const sec = document.getElementById("section-" + sectionName);
  if (!sec) return;
  // ★ vsplit не поддерживаем, откатываем на hsplit.
  const safeMode = mode === "single" ? "single" : "hsplit";
  sec.classList.remove("layout-single", "layout-hsplit", "layout-vsplit");
  sec.classList.add("layout-" + safeMode);
}

// ============ Меню верхней панели ============

function setupTopbarMenus() {
  const menus = document.querySelectorAll(".menu");
  menus.forEach((menu) => {
    const trigger = menu.querySelector(".menu-trigger");
    if (!trigger) return;
    trigger.addEventListener("click", (e) => {
      e.stopPropagation();
      const wasOpen = menu.classList.contains("open");
      closeAllMenus();
      if (!wasOpen) menu.classList.add("open");
    });
    menu.querySelectorAll(".menu-item").forEach((item) => {
      item.addEventListener("click", () => {
        closeAllMenus();
      });
    });
  });

  document.addEventListener("click", (e) => {
    if (!e.target.closest(".menu")) {
      closeAllMenus();
    }
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      closeAllMenus();
    }
  });
}

function closeAllMenus() {
  document.querySelectorAll(".menu.open").forEach((m) => {
    m.classList.remove("open");
  });
}

// ============ События рельса и переключателя ============

function setupRailAndLayout() {
  document.querySelectorAll(".rail-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      switchSection(btn.dataset.section);
    });
  });

  document.querySelectorAll(".layout-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      setLayout(btn.dataset.layout);
    });
  });
}

// ============ Сохранение / восстановление ============

function saveLayoutState() {
  try {
    localStorage.setItem(
      LAYOUT_STORAGE_KEY,
      JSON.stringify({ section: currentSection, layout: currentLayout }),
    );
  } catch {}
}

function restoreLayoutState() {
  let state = null;
  try {
    const raw = localStorage.getItem(LAYOUT_STORAGE_KEY);
    if (raw) state = JSON.parse(raw);
  } catch {}

  currentSection = state?.section || "project";
  // ★ Если в старом стейте лежал vsplit — принудительно hsplit.
  currentLayout = state?.layout === "single" ? "single" : "hsplit";

  document.querySelectorAll(".rail-btn").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.section === currentSection);
  });
  document.querySelectorAll(".section").forEach((sec) => {
    sec.classList.toggle(
      "section-active",
      sec.dataset.section === currentSection,
    );
  });
  document.querySelectorAll(".layout-btn").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.layout === currentLayout);
  });

  applyLayoutToSection("project", currentLayout);
  applyLayoutToSection("agent", currentLayout);

  updateTopbarTitle(currentSection);
  updateLayoutSwitcherVisibility(currentSection);
}

// ============ Инициализация ============

function initLayout() {
  setupTopbarMenus();
  setupRailAndLayout();
  restoreLayoutState();
}

window.switchSection = switchSection;
window.setLayout = setLayout;
window.initLayout = initLayout;
