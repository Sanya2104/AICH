// sources/js/agent-ui.js
// UI агента: карточки действий (tool-блоки в стиле ChatGPT), превью патчей, хелперы.

function truncatePatchText(text, max = PATCH_PREVIEW_CHARS) {
  const s = String(text ?? "");
  if (s.length <= max) return s;
  return s.slice(0, max) + `\n... (показано ${max} из ${s.length})`;
}

function renderPatchPreview(patches) {
  const wrap = document.createElement("div");
  wrap.className = "patch-preview";
  const MAX_SHOWN = 5;
  const list = patches.slice(0, MAX_SHOWN);
  for (let i = 0; i < list.length; i++) {
    const p = list[i] || {};
    const search = String(p.search ?? "");
    const replace = String(p.replace ?? "");
    const block = document.createElement("div");
    block.className = "patch-pair";
    const header = document.createElement("div");
    header.className = "patch-pair-header";
    header.textContent = `Патч #${i + 1}`;
    block.appendChild(header);
    const s = document.createElement("pre");
    s.className = "patch-search";
    s.textContent = "- " + truncatePatchText(search);
    block.appendChild(s);
    const r = document.createElement("pre");
    r.className = "patch-replace";
    r.textContent = "+ " + truncatePatchText(replace);
    block.appendChild(r);
    wrap.appendChild(block);
  }
  if (patches.length > MAX_SHOWN) {
    const more = document.createElement("div");
    more.className = "patch-more";
    more.textContent = `… и ещё ${patches.length - MAX_SHOWN}`;
    wrap.appendChild(more);
  }
  return wrap;
}

function renderAgentCard(msg) {
  const el = document.createElement("div");
  el.className = "agent-card";
  if (msg.status === "done") el.classList.add("executed");
  else if (msg.status === "auto") el.classList.add("auto-executed");
  if (msg.isError) el.classList.add("agent-card-error");

  // ─── Заголовок ───
  const header = document.createElement("div");
  header.className = "agent-card-header";
  let headerText = "";
  if (msg.isError) headerText = "✗ Ошибка действия";
  else if (msg.status === "done") headerText = "✓ Выполнено";
  else if (msg.headerLabel) headerText = msg.headerLabel;
  else if (msg.status === "auto") headerText = "⚡ Авто — выполняется";
  else if (msg.status === "denied") headerText = "✕ Отклонено";
  else headerText = "🔧 Действие";

  // Спец-метка для recall_file — «из кэша».
  if (
    msg.status === "done" &&
    msg.toolAction &&
    msg.toolAction.action === "recall_file"
  ) {
    headerText = "✓ Из кэша (recall_file)";
  }

  // Спец-метка для selftest — самопроверка проекта.
  if (msg.toolAction && msg.toolAction.action === "selftest") {
    if (msg.isError) headerText = "✗ Самопроверка упала";
    else if (msg.status === "done") headerText = "✓ Самопроверка пройдена";
    else if (msg.status === "auto") headerText = "🔬 Самопроверка…";
    else headerText = "🔬 Самопроверка";
  }

  const headerSpan = document.createElement("span");
  headerSpan.textContent = headerText;
  header.appendChild(headerSpan);

  if (msg.elapsedMs != null) {
    const elapsed = document.createElement("span");
    elapsed.className = "agent-card-elapsed";
    elapsed.textContent =
      msg.elapsedMs < 1000
        ? `${msg.elapsedMs}ms`
        : `${(msg.elapsedMs / 1000).toFixed(1)}s`;
    header.appendChild(elapsed);
  }
  el.appendChild(header);

  // ─── Тело: действие и цель ───
  const body = document.createElement("div");
  body.className = "agent-card-body";

  const name = document.createElement("div");
  const spanName = document.createElement("span");
  spanName.className = "action-name";
  spanName.textContent = msg.toolAction.action;
  name.appendChild(spanName);
  body.appendChild(name);

  if (msg.toolAction.path) {
    const t = document.createElement("div");
    t.className = "action-target";
    t.textContent = msg.toolAction.path;
    body.appendChild(t);
    const isWrite =
      msg.toolAction.action === "write_file" ||
      msg.toolAction.action === "apply_patch";
    if (
      isWrite &&
      selfEdit &&
      SELF_CRITICAL_BASENAMES.has(msg.toolAction.path.split("/").pop())
    ) {
      const warn = document.createElement("div");
      warn.className = "action-warning";
      warn.textContent = "⚠️ Критичный файл AICH — потребуется перезапуск";
      body.appendChild(warn);
    }
  }
  if (msg.toolAction.pattern) {
    const t = document.createElement("div");
    t.className = "action-target";
    t.textContent = "pattern: " + msg.toolAction.pattern;
    body.appendChild(t);
  }
  if (msg.toolAction.command) {
    const pre = document.createElement("pre");
    pre.className = "shell-command-preview";
    pre.textContent = "$ " + msg.toolAction.command;
    body.appendChild(pre);
  }
  if (msg.toolAction.action === "selftest" && msg.toolAction.only) {
    const t = document.createElement("div");
    t.className = "action-target";
    t.textContent = "группы: " + msg.toolAction.only;
    body.appendChild(t);
  }

  if (msg.reasoning && String(msg.reasoning).trim().length > 10) {
    const det = document.createElement("details");
    det.className = "agent-reasoning";
    const sum = document.createElement("summary");
    sum.textContent = "💭 Рассуждения агента";
    det.appendChild(sum);
    const rBody = document.createElement("div");
    rBody.textContent = msg.reasoning;
    det.appendChild(rBody);
    body.appendChild(det);
  }

  if (
    msg.toolAction.action === "apply_patch" &&
    Array.isArray(msg.toolAction.patches)
  ) {
    body.appendChild(renderPatchPreview(msg.toolAction.patches));
  }
  if (msg.toolAction.action === "write_file" && msg.toolAction.content) {
    const pre = document.createElement("pre");
    const c = msg.toolAction.content;
    pre.textContent =
      c.length > 1500 ? c.slice(0, 1500) + `\n... (${c.length})` : c;
    body.appendChild(pre);
  }
  el.appendChild(body);

  // ─── Кнопки / статус ───
  if (msg.status === "pending") {
    const actions = document.createElement("div");
    actions.className = "agent-card-actions";
    const allow = document.createElement("button");
    allow.className = "allow";
    allow.textContent = "✓ Разрешить";
    const deny = document.createElement("button");
    deny.className = "deny";
    deny.textContent = "❌ Отклонить";

    let resolved = false;
    const doResolve = (val) => {
      if (resolved) return;
      resolved = true;
      allow.disabled = true;
      deny.disabled = true;
      if (typeof msg.resolve === "function") msg.resolve(val);
    };

    allow.onclick = () => doResolve(true);
    deny.onclick = () => doResolve(false);
    actions.appendChild(allow);
    actions.appendChild(deny);
    el.appendChild(actions);
  } else if (
    (msg.status === "done" || msg.status === "auto") &&
    msg.resultText
  ) {
    const st = document.createElement("div");
    st.className = "agent-card-status" + (msg.isError ? " error" : "");
    st.textContent = msg.resultText;
    el.appendChild(st);
  } else if (msg.status === "denied") {
    const st = document.createElement("div");
    st.className = "agent-card-status";
    st.textContent = "Действие отклонено пользователем.";
    el.appendChild(st);
  }
  return el;
}

function isWriteAction(toolAction) {
  return (
    toolAction.action === "write_file" || toolAction.action === "apply_patch"
  );
}

// Действия, которые МОГУТ изменить проект (включая команды-обёртки).
//   В режиме «Только чтение» они запрещены.
function isMutatingAction(toolAction) {
  return isWriteAction(toolAction) || toolAction.action === "run_shell";
}

function isCriticalSelfEdit(toolAction) {
  return (
    selfEdit &&
    isWriteAction(toolAction) &&
    toolAction.path &&
    SELF_CRITICAL_BASENAMES.has(toolAction.path.split("/").pop())
  );
}

function showActionCard(toolAction, reasoning) {
  return new Promise((resolve) => {
    if (!toolAction._cardId) {
      toolAction._cardId =
        "card_" + Date.now() + "_" + Math.random().toString(36).slice(2, 6);
    }
    const msg = {
      kind: "agent-action",
      toolAction,
      status: "pending",
      resolve,
      reasoning: reasoning || "",
      startedAt: Date.now(),
      timestamp: Date.now(),
    };
    chatHistory.push(msg);
    renderChat();
  });
}

function showActionCardAuto(toolAction, reasoning, headerLabel) {
  return new Promise((resolve) => {
    if (!toolAction._cardId) {
      toolAction._cardId =
        "card_" + Date.now() + "_" + Math.random().toString(36).slice(2, 6);
    }
    const msg = {
      kind: "agent-action",
      toolAction,
      status: "auto",
      reasoning: reasoning || "",
      startedAt: Date.now(),
      timestamp: Date.now(),
    };
    if (headerLabel) msg.headerLabel = headerLabel;
    chatHistory.push(msg);
    renderChat();
    resolve(true);
  });
}

function updateCardStatus(toolAction, status, resultText, ok = true) {
  for (const m of chatHistory) {
    if (
      m.kind === "agent-action" &&
      m.toolAction &&
      m.toolAction._cardId === toolAction._cardId &&
      m.status !== "done" &&
      m.status !== "denied"
    ) {
      m.status = status;
      m.resultText = resultText;
      m.isError = !ok;
      if (m.startedAt) m.elapsedMs = Date.now() - m.startedAt;
      break;
    }
  }
  renderChat();
  saveState();
}
