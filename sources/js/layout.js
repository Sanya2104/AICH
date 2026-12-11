// sources/js/layout.js
// Каркас: переключение секций (рельс), переключатель раскладки,
// выпадающие меню верхней панели.

const LAYOUT_STORAGE_KEY = "aich.layout.v1";

let currentSection = "project";
let currentLayout = "hsplit";

// ============ Секции ============

function switchSection(name, force = false) {
  if (!name) return;
  if (currentSection === name && !force) {
    // Повторный клик по активному разделу — ничего не делаем
    return;
  }
  currentSection = name;

  // Кнопки рельса
  document.querySelectorAll(".rail-btn").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.section === name);
  });

  // Секции
  document.querySelectorAll(".section").forEach((sec) => {
    sec.classList.toggle("section-active", sec.dataset.section === name);
  });

  // ★ ФИКС: переприменяем текущую раскладку к этой секции.
  //    Без этого при переключении Project(hsplit) → Agent видна старая
  //    раскладка, т.к. setLayout применяет класс только к активной секции.
  if (name === "project" || name === "agent") {
    applyLayoutToSection(name, currentLayout);
  }

  // Обновляем заголовок в топбаре
  updateTopbarTitle(name);

  // Показываем/скрываем переключатель раскладки
  updateLayoutSwitcherVisibility(name);

  // Автозагрузка данных при переходе в раздел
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
  // Переключатель актуален только для project и agent
  const visible = name === "project" || name === "agent";
  switcher.style.display = visible ? "" : "none";
}

// ============ Раскладка ============

function setLayout(mode) {
  if (!mode) return;
  currentLayout = mode;

  // Кнопки переключателя
  document.querySelectorAll(".layout-btn").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.layout === mode);
  });

  // Применяем класс к активной секции (только project/agent)
  const sec = document.getElementById("section-" + currentSection);
  if (sec) {
    sec.classList.remove("layout-single", "layout-hsplit", "layout-vsplit");
    sec.classList.add("layout-" + mode);
  }

  // CodeMirror должен пересчитать размеры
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
  sec.classList.remove("layout-single", "layout-hsplit", "layout-vsplit");
  sec.classList.add("layout-" + mode);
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
    // Клик по пункту меню — закрыть
    menu.querySelectorAll(".menu-item").forEach((item) => {
      item.addEventListener("click", () => {
        closeAllMenus();
      });
    });
  });

  // Клик вне меню — закрыть все
  document.addEventListener("click", (e) => {
    if (!e.target.closest(".menu")) {
      closeAllMenus();
    }
  });

  // Escape — закрыть меню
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
  // Рельс
  document.querySelectorAll(".rail-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      switchSection(btn.dataset.section);
    });
  });

  // Переключатель раскладки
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
  currentLayout = state?.layout || "hsplit";

  // Применяем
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

  // Раскладку применяем и к project, и к agent — обе секции должны иметь класс
  applyLayoutToSection("project", currentLayout);
  applyLayoutToSection("agent", currentLayout);

  updateTopbarTitle(currentSection);
  updateLayoutSwitcherVisibility(currentSection);
}

// ============ Инициализация (вызывается из boot.js) ============

function initLayout() {
  setupTopbarMenus();
  setupRailAndLayout();
  restoreLayoutState();
}

// Экспорт в window (обычные скрипты, не модули)
window.switchSection = switchSection;
window.setLayout = setLayout;
window.initLayout = initLayout;
