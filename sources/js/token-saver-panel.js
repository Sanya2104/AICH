// sources/js/token-saver-panel.js
// Слайд-панель «Экономия токенов» (внутреннее имя модуля — Token Saver).
// Кнопка в тулбаре чата → панель выезжает из правой границы области чата.
// Данные: ipcCall("ts-stats") → агрегированная сводка из .data/token-stats.json.
// Блоки сворачиваются (состояние — в localStorage).

(function () {
  "use strict";

  let panelEl = null;
  let isOpen = false;
  let refreshTimer = null;

  // Иконки и маркеры инструментов. Умные — цветные, обычные — нейтральные.
  const TOOL_META = {
    smart_read: { icon: "ti-file-text", marker: "ts-marker--read" },
    smart_search: { icon: "ti-search", marker: "ts-marker--search" },
    code_outline: { icon: "ti-binary", marker: "ts-marker--outline" },
    token_stats: { icon: "ti-report-analytics", marker: "ts-marker--stats" },
    read_file: { icon: "ti-file-text", marker: "" },
    recall_file: { icon: "ti-book", marker: "" },
    list_dir: { icon: "ti-folder-open", marker: "" },
    find_files: { icon: "ti-folder", marker: "" },
    grep: { icon: "ti-search", marker: "" },
    apply_patch: { icon: "ti-tool", marker: "" },
    edit_lines: { icon: "ti-pencil", marker: "" },
    write_file: { icon: "ti-pencil", marker: "" },
    revert_file: { icon: "ti-refresh", marker: "" },
    verify_syntax: { icon: "ti-check", marker: "" },
    run_shell: { icon: "ti-terminal-2", marker: "" },
    selftest: { icon: "ti-check", marker: "" },
  };

  // Сворачиваемые блоки (состояние между сессиями).
  const SECTIONS_KEY = "aich.tsSections.v1";
  const SECTION_IDS = ["metrics", "efficiency", "tools", "recent"];

  function getCollapsed() {
    try {
      const o = JSON.parse(localStorage.getItem(SECTIONS_KEY) || "{}");
      return o && typeof o === "object" ? o : {};
    } catch {
      return {};
    }
  }

  function setCollapsed(id, val) {
    const c = getCollapsed();
    c[id] = !!val;
    try {
      localStorage.setItem(SECTIONS_KEY, JSON.stringify(c));
    } catch {}
  }

  function fmtNum(n) {
    n = Number(n) || 0;
    if (n >= 1_000_000) return (n / 1_000_000).toFixed(1) + "М";
    if (n >= 1_000) return (n / 1_000).toFixed(1) + "К";
    return String(n);
  }

  function fmtTime(ts) {
    if (!ts) return "";
    const d = new Date(ts);
    const diff = Date.now() - d;
    if (diff < 60_000) return "только что";
    if (diff < 3_600_000) return Math.floor(diff / 60_000) + " мин назад";
    if (diff < 86_400_000) return Math.floor(diff / 3_600_000) + " ч назад";
    return d.toLocaleDateString("ru-RU", { day: "2-digit", month: "2-digit" });
  }

  function esc(s) {
    const d = document.createElement("div");
    d.textContent = String(s || "");
    return d.innerHTML;
  }

  function toolIcon(name) {
    return TOOL_META[name] || { icon: "ti-tool", marker: "" };
  }

  // Обёртка сворачиваемой секции.
  function sectionHtml(id, title, bodyHtml) {
    const collapsed = getCollapsed()[id] ? " ts-section--collapsed" : "";
    return `
      <div class="ts-section${collapsed}" data-ts-section="${esc(id)}">
        <div class="ts-section-head" data-ts-toggle="${esc(id)}" title="Свернуть/развернуть">
          <span class="ts-section-title">${esc(title)}</span>
          <i class="ti ti-chevron-down ts-chev"></i>
        </div>
        <div class="ts-section-body">${bodyHtml}</div>
      </div>
    `;
  }

  function buildPanel() {
    if (panelEl) return;

    panelEl = document.createElement("div");
    panelEl.className = "ts-panel";
    panelEl.innerHTML = `
      <div class="ts-panel-header">
        <span class="ts-panel-title">
          <i class="ti ti-report-analytics"></i> Экономия токенов
        </span>
        <button class="ts-head-btn ts-head-btn--danger" id="tsResetBtn" title="Сбросить статистику">
          <i class="ti ti-trash"></i>
        </button>
      </div>
      <div class="ts-panel-body" id="tsPanelBody">
        <div class="ts-empty">
          <i class="ti ti-report-analytics"></i>
          Загружаю статистику…
        </div>
      </div>
    `;
    document.body.appendChild(panelEl);

    panelEl.querySelector("#tsResetBtn").addEventListener("click", async () => {
      // Кастомный диалог проекта (как везде), не нативный confirm.
      const ok = await showConfirm(
        "Сбросить всю статистику экономии токенов?",
        { type: "error", title: "Сброс статистики" },
      );
      if (!ok) return;
      try {
        await window.ipcCall("ts-reset");
        await refreshStats();
      } catch (e) {
        console.error("[TokenSaver] reset error:", e);
      }
    });

    // Делегирование: клик по заголовку секции сворачивает/разворачивает её.
    panelEl.addEventListener("click", (e) => {
      const head = e.target.closest("[data-ts-toggle]");
      if (!head || !panelEl.contains(head)) return;
      const sec = head.closest(".ts-section");
      if (!sec) return;
      const nowCollapsed = !sec.classList.contains("ts-section--collapsed");
      sec.classList.toggle("ts-section--collapsed", nowCollapsed);
      setCollapsed(sec.getAttribute("data-ts-section"), nowCollapsed);
    });
  }

  function renderStats(data) {
    const body = document.getElementById("tsPanelBody");
    if (!body) return;

    // Пустая статистика — не заглушка текстом, а те же показатели с нулей:
    // панель всегда выглядит одинаково, цифры просто начинают расти.
    if (!data || typeof data !== "object") {
      data = {};
    }
    if (!data.perTool || typeof data.perTool !== "object") data.perTool = {};
    if (!Array.isArray(data.recent)) data.recent = [];
    if (typeof data.totalCalls !== "number") data.totalCalls = 0;
    if (typeof data.servedTokens !== "number") data.servedTokens = 0;
    if (typeof data.savedTokens !== "number") data.savedTokens = 0;
    if (typeof data.totalServedChars !== "number") data.totalServedChars = 0;
    if (typeof data.efficiency !== "number") data.efficiency = 0;

    // ── Метрики ──
    const metricsHtml = `
      <div class="ts-metrics">
        <div class="ts-metric">
          <span class="ts-metric-label">Отправлено</span>
          <span class="ts-metric-value ts-metric-value--blue">~${fmtNum(data.servedTokens)}</span>
          <span class="ts-metric-sub">токенов</span>
        </div>
        <div class="ts-metric">
          <span class="ts-metric-label">Сэкономлено</span>
          <span class="ts-metric-value ts-metric-value--accent">−${fmtNum(data.savedTokens)}</span>
          <span class="ts-metric-sub">токенов</span>
        </div>
        <div class="ts-metric">
          <span class="ts-metric-label">Прочитано</span>
          <span class="ts-metric-value">~${fmtNum(data.totalServedChars)}</span>
          <span class="ts-metric-sub">символов</span>
        </div>
        <div class="ts-metric">
          <span class="ts-metric-label">Вызовы</span>
          <span class="ts-metric-value ts-metric-value--orange">${data.totalCalls}</span>
          <span class="ts-metric-sub">всего</span>
        </div>
      </div>
    `;

    // ── Эффективность ──
    const effHtml = `
      <div class="ts-efficiency">
        <div class="ts-efficiency-value">${data.efficiency}%</div>
        <div class="ts-efficiency-label">эффективность экономии</div>
        <div class="ts-efficiency-bar">
          <div class="ts-efficiency-bar-fill" style="width:${Math.min(100, Math.max(0, data.efficiency))}%"></div>
        </div>
      </div>
    `;

    // ── По инструментам (единая сетка: имя | вызовы | токены | кэш) ──
    const pt = data.perTool || {};
    let toolsHtml = `
      <div class="ts-tool-grid">
        <div class="ts-tool-head">
          <span>Инструмент</span>
          <span>Вызовы</span>
          <span>Токены</span>
          <span>Кэш</span>
        </div>
    `;
    for (const [name, t] of Object.entries(pt)) {
      const meta = toolIcon(name);
      const saved = t.savedTokens
        ? `−${fmtNum(t.savedTokens)}`
        : "—";
      toolsHtml += `
        <div class="ts-tool-row${t.smart ? " ts-tool-row--smart" : ""}">
          <span class="ts-tool-name">
            <i class="ti ${meta.icon} ${meta.marker}"></i>${esc(name)}
          </span>
          <span class="ts-tool-num">${t.calls}</span>
          <span class="ts-tool-num ts-tool-num--green">${saved}</span>
          <span class="ts-tool-num">${t.cacheHits || 0}</span>
        </div>
      `;
    }
    if (!Object.keys(pt).length) {
      toolsHtml += `
        <div class="ts-tool-row">
          <span class="ts-tool-name ts-tool-name--empty">
            <i class="ti ti-tool"></i>вызовов пока не было
          </span>
          <span class="ts-tool-num">0</span>
          <span class="ts-tool-num ts-tool-num--green">—</span>
          <span class="ts-tool-num">0</span>
        </div>
      `;
    }
    toolsHtml += `</div>`;

    // ── Последние вызовы ──
    const recent = (data.recent || []).slice(0, 20);
    let recentHtml = "";
    if (recent.length) {
      recentHtml = `<div class="ts-recent-list">`;
      for (const r of recent) {
        const meta = toolIcon(r.tool);
        recentHtml += `
          <div class="ts-recent-item">
            <i class="ti ${meta.icon} ${meta.marker}"></i>
            <span class="ts-recent-tool">${esc(r.tool)}</span>
            <span class="ts-recent-detail">${esc(r.detail)}</span>
            <span class="ts-recent-saved">−${fmtNum(Math.round((r.savedChars || 0) / 4))}</span>
            <span class="ts-recent-time">${fmtTime(r.at)}</span>
          </div>
        `;
      }
      recentHtml += `</div>`;
    } else {
      recentHtml = `<div class="ts-empty ts-empty--inline">Пока нет вызовов</div>`;
    }

    body.innerHTML =
      sectionHtml("efficiency", "Эффективность", effHtml) +
      sectionHtml("metrics", "Показатели", metricsHtml) +
      sectionHtml("tools", "По инструментам", toolsHtml) +
      sectionHtml("recent", "Последние вызовы", recentHtml);
  }

  async function refreshStats() {
    try {
      const res = await window.ipcCall("ts-stats");
      // ipcCall резолвится в { ok, data } — раскрываем обёртку.
      if (!res || res.ok === false) {
        throw new Error((res && res.data) || "IPC ошибка");
      }
      renderStats(res.data);
    } catch (e) {
      console.error("[TokenSaver] stats error:", e);
      const body = document.getElementById("tsPanelBody");
      if (body) {
        body.innerHTML = `
          <div class="ts-empty">
            <i class="ti ti-alert-triangle"></i>
            Ошибка загрузки статистики
          </div>
        `;
      }
    }
  }

  // Привязка панели к области чата: верх/низ = область сообщений,
  // правый край = правая граница контейнера чата (.agent-chat).
  // Фолбэк — во всю высоту окна и к правому краю окна.
  function fitToChatArea() {
    if (!panelEl) return;
    const chat = document.getElementById("chatMessages");
    const chatBox = document.querySelector(".agent-chat");
    let top = 0;
    let height = window.innerHeight;
    let right = 0;
    if (chat && chat.getBoundingClientRect) {
      const r = chat.getBoundingClientRect();
      if (r.height > 40) {
        top = r.top;
        height = r.height;
      }
      if (chatBox && chatBox.getBoundingClientRect) {
        const b = chatBox.getBoundingClientRect();
        // Правый край панели = правый край области чата.
        right = Math.max(0, window.innerWidth - b.right);
      }
    }
    panelEl.style.top = top + "px";
    panelEl.style.height = height + "px";
    panelEl.style.right = right + "px";
  }

  function setToolbarBtnActive(active) {
    const btn = document.getElementById("tsPanelBtn");
    if (btn) btn.classList.toggle("ts-active", !!active);
  }

  window.addEventListener("resize", () => {
    if (isOpen) fitToChatArea();
  });

  function openPanel() {
    buildPanel();
    isOpen = true;
    fitToChatArea();
    panelEl.classList.add("ts-panel--open");
    setToolbarBtnActive(true);
    refreshStats();
    // Автообновление, пока панель открыта: агент может параллельно
    // вызывать инструменты — цифры должны расти без перезакрытия.
    if (refreshTimer) clearInterval(refreshTimer);
    refreshTimer = setInterval(() => {
      if (isOpen) refreshStats();
    }, 5000);
  }

  function closePanel() {
    if (!isOpen || !panelEl) return;
    isOpen = false;
    panelEl.classList.remove("ts-panel--open");
    setToolbarBtnActive(false);
    if (refreshTimer) {
      clearInterval(refreshTimer);
      refreshTimer = null;
    }
  }

  // Публичная функция для кнопки в HTML.
  window.toggleTokenSaverPanel = function () {
    if (isOpen) {
      closePanel();
    } else {
      openPanel();
    }
  };

  // Закрытие по Escape.
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && isOpen) {
      closePanel();
    }
  });

  // Клик вне панели закрывает её. ИСКЛЮЧЕНИЯ:
  //  • сама кнопка вызова — по ней переключает toggleTokenSaverPanel
  //    (иначе click-bubble доходит до документа и только что открытую
  //    панель мгновенно закрывало бы обратно);
  //  • модальные диалоги проекта (.modal: подтверждение сброса и т.п.) —
  //    они рендерятся в body вне панели, но это не «клик снаружи».
  document.addEventListener(
    "pointerdown",
    (e) => {
      if (!isOpen || !panelEl) return;
      if (panelEl.contains(e.target)) return;
      if (e.target.closest) {
        if (e.target.closest("#tsPanelBtn")) return;
        if (e.target.closest(".modal")) return;
      }
      closePanel();
    },
    true,
  );
})();