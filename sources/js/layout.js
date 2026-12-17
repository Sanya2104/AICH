// sources/js/layout.js
// Каркас: переключение секций (рельс), переключатель раскладки,
// выпадающие меню верхней панели. Знает о плагинах через window.AICH.plugins.

const LAYOUT_STORAGE_KEY = "aich.layout.v1";

let currentSection = "project";
let currentLayout = "hsplit";

function switchSection(name, force = false) {
  if (!name) return;
  if (currentSection === name && !force) return;

  // Не переключаемся на отключённый плагин.
  if (window.AICH?.plugins?.isSectionDisabled?.(name)) {
    return;
  }

  const prevSection = currentSection;
  currentSection = name;

  // Плагин-деактивация предыдущей секции
  if (prevSection && prevSection !== name) {
    try {
      window.AICH?.plugins?.onSectionDeactivate?.(prevSection);
    } catch (e) {
      console.warn("onSectionDeactivate:", e);
    }
  }

  if (name === "agent" && typeof hideAgentRailBadge === "function") {
    hideAgentRailBadge();
  }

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

  // Ядровые секции
  if (name === "git" && typeof refreshGit === "function") {
    refreshGit();
  }
  if (name === "agent" && typeof renderSessionsList === "function") {
    renderSessionsList();
  }

  // Плагин-активация новой секции
  try {
    window.AICH?.plugins?.onSectionActivate?.(name);
  } catch (e) {
    console.warn("onSectionActivate:", e);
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
  let label = map[name];
  if (!label) {
    const manifests = window.AICH?.plugins?.getManifests?.() || [];
    const m = manifests.find((x) => x.section === name);
    label = m ? m.name || m.label || name : name;
  }
  titleEl.textContent = "AICH · " + label;
}

function updateLayoutSwitcherVisibility(name) {
  const switcher = document.getElementById("layoutSwitcher");
  if (!switcher) return;
  const visible = name === "project" || name === "agent";
  switcher.style.display = visible ? "" : "none";
}

function setLayout(mode) {
  if (!mode || (mode !== "single" && mode !== "hsplit")) return;
  currentLayout = mode;

  document.querySelectorAll(".layout-btn").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.layout === mode);
  });

  const sec = document.getElementById("section-" + currentSection);
  if (sec) {
    sec.classList.remove("layout-single", "layout-hsplit", "layout-vsplit");
    sec.classList.add("layout-" + mode);
  }

  if (
    typeof window !== "undefined" &&
    window.cm &&
    window.cm.instance &&
    typeof window.cm.instance.requestMeasure === "function"
  ) {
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
  const safeMode = mode === "single" ? "single" : "hsplit";
  sec.classList.remove("layout-single", "layout-hsplit", "layout-vsplit");
  sec.classList.add("layout-" + safeMode);
}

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

function setupRailAndLayout() {
  // Делегирование на #rail — клики по динамически добавленным
  // кнопкам плагинов работают без перепривязки.
  const rail = document.getElementById("rail");
  if (rail && !rail.dataset.railBound) {
    rail.dataset.railBound = "1";
    rail.addEventListener("click", (e) => {
      const btn = e.target.closest(".rail-btn");
      if (!btn) return;
      const section = btn.dataset.section;
      if (section) switchSection(section);
    });
  }

  document.querySelectorAll(".layout-btn").forEach((btn) => {
    if (btn.dataset.layoutBound) return;
    btn.dataset.layoutBound = "1";
    btn.addEventListener("click", () => {
      setLayout(btn.dataset.layout);
    });
  });
}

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

  const coreSections = ["project", "search", "git", "agent", "settings"];
  const pluginSections = window.AICH?.plugins?.getSectionIds?.() || [];
  const knownSections = [...coreSections, ...pluginSections];

  currentSection = knownSections.includes(state?.section)
    ? state.section
    : "project";
  currentLayout = state?.layout === "single" ? "single" : "hsplit";

  // Не восстанавливать секцию, принадлежащую отключённому плагину.
  if (window.AICH?.plugins?.isSectionDisabled?.(currentSection)) {
    currentSection = "project";
  }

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

function initLayout() {
  setupTopbarMenus();
  setupRailAndLayout();
  restoreLayoutState();
}

window.switchSection = switchSection;
window.setLayout = setLayout;
window.initLayout = initLayout;
