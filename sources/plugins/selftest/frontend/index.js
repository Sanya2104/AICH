// sources/plugins/selftest/frontend/index.js
// UI-часть плагина «Самопроверка AICH».
// Кнопка «🧪 AICH Тест» в топбаре (#selftestBtn) запускает самопроверку и
// выводит отчёт в модальное окно — НЕ в чат ИИ. Плагин не имеет секции
// (rail-кнопки): это чисто утилитарная функция.

let _stModal = null;
let _stRunning = false;

function _ensureModal() {
  if (_stModal && document.body.contains(_stModal)) return _stModal;

  const overlay = document.createElement("div");
  overlay.className = "modal st-modal";
  overlay.id = "selftestModal";
  overlay.setAttribute("role", "dialog");
  overlay.setAttribute("aria-modal", "true");

  const content = document.createElement("div");
  content.className = "modal-content st-content";

  const header = document.createElement("div");
  header.className = "modal-header st-header";

  const title = document.createElement("h3");
  title.innerHTML = '<i class="ti ti-test-pipe"></i> Самопроверка AICH';
  header.appendChild(title);

  const summary = document.createElement("span");
  summary.className = "st-summary";
  summary.id = "selftestSummary";
  header.appendChild(summary);

  const copyBtn = document.createElement("button");
  copyBtn.type = "button";
  copyBtn.id = "selftestCopyBtn";
  copyBtn.innerHTML = '<i class="ti ti-clipboard"></i> Копировать';
  copyBtn.title = "Скопировать отчёт в буфер обмена";
  header.appendChild(copyBtn);

  const closeBtn = document.createElement("button");
  closeBtn.type = "button";
  closeBtn.className = "close-btn";
  closeBtn.innerHTML = '<i class="ti ti-x"></i>';
  closeBtn.title = "Закрыть";
  header.appendChild(closeBtn);

  const body = document.createElement("div");
  body.className = "modal-body st-body";
  body.id = "selftestBody";

  content.appendChild(header);
  content.appendChild(body);
  overlay.appendChild(content);
  document.body.appendChild(overlay);

  // Закрытие по клику на подложке.
  overlay.addEventListener("click", (e) => {
    if (e.target === overlay) _closeModal();
  });
  closeBtn.addEventListener("click", _closeModal);
  copyBtn.addEventListener("click", () => {
    const text = _lastReportText || "";
    // Clipboard API может быть недоступен (WebView2 без фокуса/permissions) —
    // fallback через временный textarea + execCommand('copy').
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard
        .writeText(text)
        .catch(() => _fallbackCopy(text));
    } else {
      _fallbackCopy(text);
    }
  });

  // Esc — закрыть.
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && overlay.classList.contains("open")) {
      _closeModal();
    }
  });

  _stModal = overlay;
  return overlay;
}

let _lastReportText = "";

// Fallback-копирование без Clipboard API (textarea + execCommand).
function _fallbackCopy(text) {
  try {
    const ta = document.createElement("textarea");
    ta.value = String(text ?? "");
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.top = "-9999px";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    document.execCommand("copy");
    ta.remove();
  } catch {}
}

function _openModal() {
  const m = _ensureModal();
  m.classList.add("open");
  return m;
}

function _closeModal() {
  if (_stModal) _stModal.classList.remove("open");
}

function _setSummary(report) {
  const el = document.getElementById("selftestSummary");
  if (!el) return;
  if (!report) {
    el.textContent = "";
    el.className = "st-summary";
    return;
  }
  const parts = [];
  parts.push('<i class="ti ti-check"></i> ' + report.passed);
  if (report.failed) parts.push('<i class="ti ti-x"></i> ' + report.failed);
  if (report.skipped) parts.push('<i class="ti ti-circle"></i> ' + report.skipped);
  el.innerHTML = parts.join(" · ");
  el.className = "st-summary " + (report.ok ? "st-ok" : "st-bad");
}

function _renderReport(report) {
  const body = document.getElementById("selftestBody");
  if (!body) return;
  body.innerHTML = "";

  _lastReportText = report.text || "";

  if (!report.groups || !report.groups.length) {
    const empty = document.createElement("div");
    empty.className = "st-empty";
    empty.textContent = report.text || "Отчёт пуст.";
    body.appendChild(empty);
    return;
  }

  for (const g of report.groups) {
    const groupEl = document.createElement("div");
    groupEl.className = "st-group";

    const gh = document.createElement("div");
    gh.className = "st-group-header";
    let gFailed = 0;
    let gPassed = 0;
    let gSkipped = 0;
    for (const c of g.checks) {
      if (c.skipped) gSkipped++;
      else if (c.ok) gPassed++;
      else gFailed++;
    }
    gh.innerHTML =
      `<span class="st-group-name">${_esc(g.name)}</span>` +
      `<span class="st-group-counts">` +
      `<span class="st-c st-c-ok">✓ ${gPassed}</span>` +
      (gFailed ? ` <span class="st-c st-c-bad">✗ ${gFailed}</span>` : "") +
      (gSkipped ? ` <span class="st-c st-c-skip">○ ${gSkipped}</span>` : "") +
      `</span>`;
    groupEl.appendChild(gh);

    const list = document.createElement("div");
    list.className = "st-checks";
    for (const c of g.checks) {
      const item = document.createElement("div");
      let cls = "st-check st-check-ok";
      let mark = '<i class="ti ti-check"></i>';
      if (c.skipped) {
        cls = "st-check st-check-skip";
        mark = '<i class="ti ti-circle"></i>';
      } else if (!c.ok) {
        cls = "st-check st-check-bad";
        mark = '<i class="ti ti-x"></i>';
      }
      item.className = cls;
      const detail = c.detail ? ` — ${c.detail}` : "";
      item.innerHTML =
        `<span class="st-mark">${mark}</span>` +
        `<span class="st-check-text">${_esc(c.name)}${_esc(detail)}</span>`;
      list.appendChild(item);
    }
    groupEl.appendChild(list);
    body.appendChild(groupEl);
  }
}

function _esc(s) {
  return String(s == null ? "" : s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

async function runSelftestUI(only) {
  if (_stRunning) return;
  _stRunning = true;

  const btn = document.getElementById("selftestBtn");
  const origLabel = btn ? btn.innerHTML : "";
  if (btn) {
    btn.disabled = true;
    btn.innerHTML = '<i class="ti ti-loader"></i> Проверка…';
  }

  _openModal();
  _setSummary(null);
  const body = document.getElementById("selftestBody");
  if (body) {
    body.innerHTML =
      '<div class="st-running">Выполняется самопроверка… Это может занять несколько секунд.</div>';
  }

  try {
    const res = await window.ipcCall("selftest", only ? { only } : {}, {
      timeout: 180000,
    });
    if (!res.ok) {
      if (body) {
        body.innerHTML =
          '<div class="st-error">Ошибка запуска самопроверки:<br>' +
          _esc(res.data) +
          "</div>";
      }
      _setSummary({ ok: false, passed: 0, failed: 1, skipped: 0 });
      return;
    }
    _setSummary(res.data);
    _renderReport(res.data);
  } catch (e) {
    if (body) {
      body.innerHTML =
        '<div class="st-error">Исключение: ' + _esc(e.message || e) + "</div>";
    }
    _setSummary({ ok: false, passed: 0, failed: 1, skipped: 0 });
  } finally {
    _stRunning = false;
    if (btn) {
      btn.disabled = false;
      btn.innerHTML = origLabel || '<i class="ti ti-test-pipe"></i> AICH Тест';
    }
  }
}

function _bindButton() {
  const btn = document.getElementById("selftestBtn");
  if (!btn) return false;
  if (btn.dataset.stBound === "1") return true;
  btn.dataset.stBound = "1";
  btn.addEventListener("click", (e) => {
    e.preventDefault();
    runSelftestUI();
  });
  return true;
}

// ─── Регистрация плагина ───

if (window.AICH && window.AICH.plugins) {
  window.AICH.plugins.register("selftest", {
    onInit() {
      // Кнопка #selftestBtn присутствует в index.html с самого начала.
      if (!_bindButton()) {
        // На случай гонки загрузки — повторим через тик.
        setTimeout(_bindButton, 50);
      }
    },

    paletteCommands: [
      {
        label: '<i class="ti ti-test-pipe"></i> Запустить самопроверку AICH',
        hint: "Синтаксис, ресурсы, DOM, CSS, fs, npm, git",
        action: () => runSelftestUI(),
      },
    ],

    hotkeys: [
      {
        key: "F8",
        description: "Запустить самопроверку AICH",
        action: (e) => {
          if (e) e.preventDefault();
          runSelftestUI();
        },
      },
    ],
  });
}

// Экспорт для внешних вызовов (палитра, хоткеи, агент).
window.runSelftestUI = runSelftestUI;