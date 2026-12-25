// sources/plugins/npm-scripts/frontend/index.js
// Плагин NPM Scripts — панель в сайдбаре проекта + модалка вывода.
// Использует AICH.plugins.addSidebarPanel().

(function () {
  "use strict";

  const NPM_OUTPUT_MAX = 500 * 1024;
  const NPM_SIZES_KEY = "aich.npm.sizes.v1";

  let state = { scripts: [], packageManager: null, found: false };
  let hasLoaded = false; // был ли уже первый ответ IPC (чтобы не показывать
  // «package.json не найден» на мгновение до первого ответа)
  let currentRun = null;
  // Флаг «ожидание подтверждения запуска»: currentRun ставится только
  // ПОСЛЕ await showConfirm, без этого флага двойной клик открывал бы
  // два диалога подтверждения.
  let runScriptInFlight = false;
  let panelRef = null;
  let panelHeaderRef = null;
  let panelBodyRef = null;
  let countEl = null;
  let resizerEl = null;

  // ─── Сравнение состояний (чтобы не перерисовывать DOM без изменений) ───

  function stateEquals(a, b) {
    if (!a || !b) return false;
    if (!!a.found !== !!b.found) return false;
    if ((a.packageManager || "") !== (b.packageManager || "")) return false;
    if ((a.error || "") !== (b.error || "")) return false;
    const sa = Array.isArray(a.scripts) ? a.scripts : [];
    const sb = Array.isArray(b.scripts) ? b.scripts : [];
    if (sa.length !== sb.length) return false;
    for (let i = 0; i < sa.length; i++) {
      if ((sa[i]?.name || "") !== (sb[i]?.name || "")) return false;
      if ((sa[i]?.command || "") !== (sb[i]?.command || "")) return false;
    }
    return true;
  }

  // ─── Размеры панели ───

  function loadSizes() {
    try {
      const raw = localStorage.getItem(NPM_SIZES_KEY);
      if (!raw) return {};
      const o = JSON.parse(raw);
      return o && typeof o === "object" ? o : {};
    } catch {
      return {};
    }
  }
  function saveSizes(patch) {
    try {
      const cur = loadSizes();
      localStorage.setItem(NPM_SIZES_KEY, JSON.stringify({ ...cur, ...patch }));
    } catch {}
  }

  // ─── Рендер списка ───

  function renderList() {
    if (!panelBodyRef) return;

    if (!hasLoaded) {
      panelBodyRef.innerHTML = '<div class="npm-scripts-empty">Загрузка…</div>';
      return;
    }

    panelBodyRef.innerHTML = "";

    const { scripts, found, packageManager, error } = state;
    const list = Array.isArray(scripts) ? scripts : [];

    if (countEl) countEl.textContent = list.length ? String(list.length) : "";

    if (error) {
      const el = document.createElement("div");
      el.className = "npm-scripts-empty npm-scripts-error";
      el.textContent = error;
      panelBodyRef.appendChild(el);
      return;
    }
    if (!found) {
      const el = document.createElement("div");
      el.className = "npm-scripts-empty";
      el.textContent = "package.json не найден";
      panelBodyRef.appendChild(el);
      return;
    }
    if (!list.length) {
      const el = document.createElement("div");
      el.className = "npm-scripts-empty";
      el.textContent = "Нет скриптов в package.json";
      panelBodyRef.appendChild(el);
      return;
    }

    const ul = document.createElement("div");
    ul.className = "npm-scripts-list";

    for (const s of list) {
      const item = document.createElement("div");
      item.className = "npm-script-item";
      item.title = s.command || "";

      const nameEl = document.createElement("span");
      nameEl.className = "npm-script-name";
      nameEl.textContent = s.name;
      item.appendChild(nameEl);

      const cmdEl = document.createElement("span");
      cmdEl.className = "npm-script-cmd";
      cmdEl.textContent = s.command || "";
      item.appendChild(cmdEl);

      const runBtn = document.createElement("button");
      runBtn.type = "button";
      runBtn.className = "npm-script-run-btn";
      runBtn.title = `Запустить: ${packageManager || "npm"} run ${s.name}`;
      runBtn.setAttribute("aria-label", `Запустить ${s.name}`);
      runBtn.innerHTML =
        '<svg viewBox="0 0 12 12" aria-hidden="true" focusable="false">' +
        '<path d="M3 2.2v7.6l6.4-3.8L3 2.2z"/>' +
        "</svg>";
      runBtn.onclick = (e) => {
        e.stopPropagation();
        runScript(s.name);
      };
      item.appendChild(runBtn);

      item.onclick = () => runScript(s.name);
      ul.appendChild(item);
    }

    panelBodyRef.appendChild(ul);
  }

  // opts.silent (по умолчанию true):
  //   • не показывать «Загрузка…» перед запросом;
  //   • при успешном ответе, если state не изменился — не перерисовывать DOM;
  //   • при ошибке IPC/сети, если уже есть загруженный список — не трогать панель.
  // opts.silent = false — «ручной» режим: показать «Загрузка…», при ошибке показать её.
  async function loadScripts(opts = {}) {
    const silent = opts.silent !== false;
    if (!panelBodyRef) return;
    if (!currentRoot) {
      const first = !hasLoaded;
      state = { scripts: [], packageManager: null, found: false };
      hasLoaded = true;
      if (first || !silent) renderList();
      return;
    }

    if (!silent) {
      panelBodyRef.innerHTML = '<div class="npm-scripts-empty">Загрузка…</div>';
    }

    try {
      const res = await window.ipcCall("npm-scripts-list", {
        root: currentRoot,
      });
      if (!res.ok) {
        if (silent && hasLoaded) return; // тихо пропустить — оставить текущий вид
        panelBodyRef.innerHTML =
          '<div class="npm-scripts-empty npm-scripts-error">Ошибка: ' +
          Utils.escapeHtml(String(res.data)) +
          "</div>";
        hasLoaded = true;
        return;
      }
      const newState = res.data || { scripts: [], found: false };
      const firstLoad = !hasLoaded;
      const changed = !stateEquals(state, newState);
      state = newState;
      hasLoaded = true;
      if (!changed && !firstLoad) return; // ничего не поменялось — DOM не трогаем
      renderList();
    } catch (e) {
      if (silent && hasLoaded) return;
      panelBodyRef.innerHTML =
        '<div class="npm-scripts-empty npm-scripts-error">Ошибка: ' +
        Utils.escapeHtml(String(e.message || e)) +
        "</div>";
      hasLoaded = true;
    }
  }

  // ─── Модалка вывода ───

  function ensureModal() {
    let modal = document.getElementById("npmRunModal");
    if (modal) return modal;

    modal = document.createElement("div");
    modal.id = "npmRunModal";
    modal.className = "modal";
    modal.dataset.pluginId = "npm-scripts";
    modal.onclick = (e) => {
      if (e.target === modal) closeModal();
    };

    modal.innerHTML = `
      <div class="modal-content npm-run-modal">
        <div class="modal-header">
          <h3 id="npmRunTitle">Выполнение команды</h3>
          <button
            id="npmRunStopBtn"
            class="npm-header-btn"
            style="display: none"
          >
            ❌ Остановить
          </button>
          <button class="close-btn" title="Закрыть">×</button>
        </div>
        <div class="npm-run-body">
          <pre id="npmRunOutput"></pre>
        </div>
      </div>
    `;

    modal.querySelector(".close-btn").onclick = closeModal;
    modal.querySelector("#npmRunStopBtn").onclick = stopScript;

    document.body.appendChild(modal);
    return modal;
  }

  function openModal(title) {
    const modal = ensureModal();
    const titleEl = modal.querySelector("#npmRunTitle");
    const outEl = modal.querySelector("#npmRunOutput");
    const stopBtn = modal.querySelector("#npmRunStopBtn");
    if (titleEl) titleEl.textContent = `Выполнение: ${title}`;
    if (outEl) outEl.textContent = "";
    if (stopBtn) {
      stopBtn.style.display = "";
      stopBtn.disabled = false;
      stopBtn.innerHTML = '<i class="ti ti-circle-x"></i> Остановить';
    }
    modal.classList.add("open");
    return { modal, outEl, stopBtn };
  }

  async function closeModal() {
    const modal = document.getElementById("npmRunModal");
    if (!modal) return;
    if (currentRun) {
      const ok = await showConfirm(
        "Команда ещё выполняется. Остановить её и закрыть?",
      );
      if (!ok) return;
      currentRun = null;
      // Коллбэк вывода очищаем всегда при закрытии — иначе утечка.
      window._onNpmOutput = null;
      modal.classList.remove("open");
      try {
        window.ipcCall("npm-stop-script").catch(() => {});
      } catch {}
      return;
    }
    // Закрытие без активного запуска: тоже чистим коллбэк (защита от
    // устаревшего window._onNpmOutput после предыдущего запуска).
    window._onNpmOutput = null;
    modal.classList.remove("open");
  }

  // ─── Запуск / стоп ───

  async function runScript(name) {
    if (!currentRoot || !name) return;
    if (currentRun || runScriptInFlight) {
      showAlert(
        "Уже выполняется другая команда. Дождитесь завершения или остановите её.",
      );
      return;
    }

    // Блокируем повторный вызов СРАЗУ (до await showConfirm).
    runScriptInFlight = true;
    try {
      // Показываем точную команду и требуем подтверждение
      // перед запуском. Сервер выдаёт одноразовый токен, который возвращается
      // в npm-run-script — без него запуск отклоняется.
      let confirmInfo = null;
      try {
        const cRes = await window.ipcCall("npm-scripts-confirm-run", {
          root: currentRoot,
          name,
        });
        if (!cRes.ok || !cRes.data?.token) {
          showAlert(
            "Не удалось получить подтверждение запуска: " +
              String(cRes.data?.error || cRes.data || "?"),
          );
          return;
        }
        confirmInfo = cRes.data;
        const shellNote = confirmInfo.willUseShell
          ? "\n\n⚠️ На Windows команда исполняется через shell (требуется для .cmd-файлов)."
          : "";
        const ok = await showConfirm(
          `Запустить скрипт?\n\n` +
            `Команда: ${confirmInfo.commandLine}\n` +
            `Менеджер: ${confirmInfo.packageManager}${shellNote}\n\n` +
            `Скрипты из package.json открытого проекта могут выполнять произвольный код.`,
          { type: "warning", title: "Запуск npm-скрипта" },
        );
        if (!ok) return;
      } catch (e) {
        showAlert("Ошибка подтверждения: " + (e.message || e));
        return;
      }

      const { outEl, stopBtn } = openModal(name);
      const runId = "npm_" + Date.now();
      currentRun = { runId, name };

      const scrollDown = () => {
        if (outEl) outEl.scrollTop = outEl.scrollHeight;
      };

      window._onNpmOutput = (id, text) => {
        if (!currentRun || currentRun.runId !== runId) return;
        const t = String(text ?? "");
        if (!t || !outEl) return;
        const cur = outEl.textContent || "";
        if (cur.length + t.length > NPM_OUTPUT_MAX) {
          outEl.textContent = cur.slice(-(NPM_OUTPUT_MAX - t.length)) + t;
        } else {
          outEl.textContent = cur + t;
        }
        scrollDown();
      };

      try {
        const res = await window.ipcCall("npm-run-script", {
          root: currentRoot,
          name,
          token: confirmInfo.token,
        });
        if (res.ok) {
          const data = res.data || {};
          if (data.stopped) {
            if (outEl) outEl.textContent += "\n[остановлено пользователем]\n";
          } else if (data.exitCode === 0) {
            if (outEl) outEl.textContent += "\n✓ Завершено успешно (exit 0)\n";
          } else {
            if (outEl)
              outEl.textContent += `\n✗ Завершено с кодом ${data.exitCode ?? "?"}\n`;
          }
        } else {
          const msg = String(res.data || "");
          if (/остановлено|abort/i.test(msg)) {
            if (outEl) outEl.textContent += "\n[остановлено]\n";
          } else {
            if (outEl) outEl.textContent += `\n[ошибка] ${msg}\n`;
          }
        }
      } catch (e) {
        if (outEl) outEl.textContent += `\n[ошибка] ${e.message || e}\n`;
      } finally {
        if (currentRun && currentRun.runId === runId) {
          currentRun = null;
          window._onNpmOutput = null;
          if (stopBtn) stopBtn.style.display = "none";
          scrollDown();
        }
      }
    } finally {
      runScriptInFlight = false;
    }
  }

  async function stopScript() {
    if (!currentRun) return;
    const runId = currentRun.runId;
    const modal = document.getElementById("npmRunModal");
    const outEl = modal ? modal.querySelector("#npmRunOutput") : null;
    const stopBtn = modal ? modal.querySelector("#npmRunStopBtn") : null;
    if (stopBtn) {
      stopBtn.disabled = true;
      stopBtn.innerHTML = '<i class="ti ti-hourglass"></i> Остановка...';
    }
    try {
      window.ipcCall("npm-stop-script").catch(() => {});
    } catch {}
    setTimeout(() => {
      if (currentRun && currentRun.runId === runId) {
        currentRun = null;
        window._onNpmOutput = null;
        if (stopBtn) {
          stopBtn.style.display = "none";
          stopBtn.disabled = false;
          stopBtn.innerHTML = '<i class="ti ti-circle-x"></i> Остановить';
        }
        if (outEl) outEl.textContent += "\n[процесс принудительно отключён]\n";
      }
    }, 1000);
  }

  function stopAll() {
    if (currentRun) {
      window.ipcCall("npm-stop-script").catch(() => {});
      currentRun = null;
      window._onNpmOutput = null;
    }
  }

  // ─── Инициализация ───

  function init() {
    if (!window.AICH || !window.AICH.plugins) return;
    if (typeof window.AICH.plugins.addSidebarPanel !== "function") {
      console.warn("[npm-scripts] addSidebarPanel API missing");
      return;
    }

    const saved = loadSizes().height;

    const refs = window.AICH.plugins.addSidebarPanel({
      id: "npm-scripts",
      title: "Команды package.json",
      render(body) {
        panelBodyRef = body;
        renderList();
      },
      _plugin: "npm-scripts",
    });

    if (!refs) return;
    panelRef = refs.panel;
    panelHeaderRef = refs.header;

    // Счётчик в header
    countEl = document.createElement("span");
    countEl.className = "npm-scripts-count";
    panelHeaderRef.appendChild(countEl);

    // Свой v-resizer перед панелью
    resizerEl = document.createElement("div");
    resizerEl.className = "v-resizer";
    resizerEl.id = "plugin-npm-scripts-resizer";
    resizerEl.title = "Потяните, чтобы изменить высоту блока команд";
    resizerEl.dataset.pluginId = "npm-scripts";
    panelRef.parentNode.insertBefore(resizerEl, panelRef);

    if (Number.isFinite(saved) && saved > 0) {
      panelRef.style.height = saved + "px";
      panelRef.style.maxHeight = "none";
    }

    if (typeof setupVerticalResizer === "function") {
      setupVerticalResizer(resizerEl, panelRef, {
        minHeight: 40,
        onResizeEnd: (h) => saveSizes({ height: h }),
      });
    }

    try {
      const mo = new MutationObserver(() => {
        const collapsed = panelRef.classList.contains("collapsed");
        resizerEl.style.display = collapsed ? "none" : "";
        if (!collapsed) {
          const h = loadSizes().height;
          if (Number.isFinite(h) && h > 0) {
            panelRef.style.height = h + "px";
            panelRef.style.maxHeight = "none";
          }
        } else {
          panelRef.style.height = "";
          panelRef.style.maxHeight = "";
        }
      });
      mo.observe(panelRef, { attributes: true, attributeFilter: ["class"] });
    } catch (e) {
      console.warn("[npm-scripts] MutationObserver:", e);
    }

    loadScripts();
  }

  function onProjectLoaded() {
    loadScripts({ silent: true });
  }

  function onProjectClosed() {
    stopAll();
    state = { scripts: [], packageManager: null, found: false };
    hasLoaded = true; // показываем «package.json не найден» (проект закрыт)
    renderList();
  }

  function onFilesChanged() {
    if (currentRoot) loadScripts({ silent: true });
  }

  // ─── Экспорт в window ───

  window.loadNpmScripts = loadScripts;
  window.clearNpmScripts = () => {
    state = { scripts: [], packageManager: null, found: false };
    hasLoaded = true;
    renderList();
  };
  window.stopAllNpmRuns = stopAll;

  try {
    init();
  } catch (e) {
    console.error("[npm-scripts] init:", e);
  }

  // ─── Регистрация плагина ───

  if (window.AICH && window.AICH.plugins) {
    window.AICH.plugins.register("npm-scripts", {
      progressPhases: ["npm-output"],
      onProgress(_phase, id, msg) {
        if (typeof window._onNpmOutput === "function") {
          try {
            window._onNpmOutput(id, msg);
          } catch {}
        }
      },

      onProjectLoaded,
      onProjectClosed,
      onFilesChanged,

      paletteCommands: [
        {
          label: '<i class="ti ti-package"></i> NPM-скрипты — раскрыть панель',
          action: () => {
            if (!panelRef) return;
            if (panelRef.classList.contains("collapsed")) {
              panelRef.classList.remove("collapsed");
            }
            if (currentRoot) loadScripts({ silent: true });
          },
        },
      ],
    });
  }
})();
