// sources/js/agent-ui.js
// UI агента: компактные группы действий внутри пузыря ответа (как в эталоне).
// Отвечает за:
//   • renderAgentTurn(items)    — весь «тёрн» агента (действия + текст) одним пузырём
//   • renderActionGroup(items)  — группа действий со свёрнутой сводкой
//   • renderActionItem(msg)     — одна строка действия (с раскрываемыми деталями)
//   • renderReasoningItem(msg)  — псевдо-строка «✨ Размышлял»
//   • describeActionCompact, showActionCard, showActionCardAuto, updateCardStatus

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

// ─── Хелперы ───

function _plural(n, one, few, many) {
  const n10 = n % 10;
  const n100 = n % 100;
  if (n10 === 1 && n100 !== 11) return one;
  if (n10 >= 2 && n10 <= 4 && (n100 < 10 || n100 >= 20)) return few;
  return many;
}

function _formatDurationMs(ms) {
  if (!Number.isFinite(ms) || ms <= 0) return "";
  if (ms < 1000) return Math.round(ms) + "ms";
  const s = Math.round(ms / 1000);
  if (s < 60) return s + "с";
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return rem ? `${m}м ${rem}с` : `${m}м`;
}

// Компактное описание действия для строки внутри группы:
//   { icon, text }
function describeActionCompact(msg) {
  const a = msg.toolAction || {};
  const action = a.action || "?";
  const status = msg.status || "";
  const isError = !!msg.isError;
  const path = String(a.path || "");
  const base = path ? path.split("/").pop() : "";

  let icon = "tool";
  let verbDone = action;
  let verbRunning = action;
  let verbPending = action;
  let target = base || path;

  if (
    action === "smart_read" ||
    action === "code_outline" ||
    action === "smart_search" ||
    action === "token_stats"
  ) {
    icon =
      action === "smart_search"
        ? "search"
        : action === "token_stats"
          ? "microscope"
          : "file-text";
    verbDone = action + " \u2713";
    verbRunning = action + " \u2026";
    verbPending = action;
    target = base || path;
  } else if (action === "read_file" || action === "recall_file") {
    icon = "file-text";
    verbDone = "Прочитал";
    verbRunning = "Читаю";
    verbPending = "Прочитать";
    target = base || path;
  } else if (action === "apply_patch") {
    icon = "pencil";
    verbDone = "Изменил";
    verbRunning = "Изменяю";
    verbPending = "Изменить";
    target = base || path;
  } else if (action === "edit_lines") {
    icon = "pencil";
    verbDone = "Изменил";
    verbRunning = "Изменяю";
    verbPending = "Изменить";
    target = base || path;
  } else if (action === "revert_file") {
    icon = "arrow-back-up";
    verbDone = "Откатил";
    verbRunning = "Откатываю";
    verbPending = "Откатить";
    target = base || path;
  } else if (action === "write_file") {
    icon = "device-floppy";
    const created = !!(msg.execMeta && msg.execMeta.created);
    if (created) {
      verbDone = "Создал";
      verbRunning = "Создаю";
      verbPending = "Создать";
    } else {
      verbDone = "Записал";
      verbRunning = "Записываю";
      verbPending = "Записать";
    }
    target = base || path;
  } else if (action === "run_shell") {
    icon = "keyboard";
    verbDone = "Выполнил";
    verbRunning = "Выполняю";
    verbPending = "Выполнить";
    const cmd = String(a.command || "").trim();
    target = cmd.length > 50 ? cmd.slice(0, 50) + "…" : cmd;
  } else if (action === "grep") {
    icon = "search";
    verbDone = "Искал";
    verbRunning = "Ищу";
    verbPending = "Искать";
    const pat = String(a.pattern || "");
    target = `/${pat}/ в ${a.path || "."}`;
  } else if (action === "find_files") {
    icon = "search";
    verbDone = "Нашёл";
    verbRunning = "Ищу";
    verbPending = "Искать";
    const pat = String(a.pattern || "");
    target = a.path ? `${pat} в ${a.path}` : pat;
  } else if (action === "list_dir") {
    icon = "folder";
    verbDone = "Просмотрел";
    verbRunning = "Просматриваю";
    verbPending = "Просмотреть";
    target = a.path || ".";
  } else if (action === "verify_syntax") {
    icon = "microscope";
    verbDone = "Проверил синтаксис";
    verbRunning = "Проверяю синтаксис";
    verbPending = "Проверить синтаксис";
    target = base || path;
  } else if (action === "selftest") {
    icon = "test-pipe";
    verbDone = "Самопроверка";
    verbRunning = "Самопроверка";
    verbPending = "Самопроверка";
    target = a.only ? `[${a.only}]` : "";
  }

  let text;
  if (isError) {
    text = `${verbDone} — ошибка${target ? ": " + target : ""}`;
  } else if (status === "pending") {
    text = `${verbPending} ${target}`.trim();
  } else if (status === "auto") {
    text = `${verbRunning} ${target}`.trim();
  } else if (status === "done") {
    text = `${verbDone} ${target}`.trim();
  } else if (status === "denied") {
    text = `${verbPending} ${target} — отклонено`.trim();
  } else {
    text = `${action} ${target}`.trim();
  }

  return { icon, text };
}

function _getActionLineMeta(msg) {
  const m = msg.execMeta || {};
  const a = msg.toolAction || {};
  const parts = [];
  if (a.action === "read_file" || a.action === "recall_file") {
    if (m.length != null) parts.push(`${m.length} симв.`);
    if (m.fromCache) parts.push("кэш");
  } else if (a.action === "apply_patch") {
    if (m.appliedCount)
      parts.push(
        `${m.appliedCount} ${_plural(m.appliedCount, "патч", "патча", "патчей")}`,
      );
    if (typeof m.delta === "number" && m.delta !== 0)
      parts.push((m.delta > 0 ? "+" : "") + m.delta);
  } else if (a.action === "edit_lines") {
    const bits = [];
    if (m.removedLines) bits.push(`-${m.removedLines}`);
    if (m.addedLines) bits.push(`+${m.addedLines}`);
    if (bits.length) parts.push(bits.join(" "));
    if (typeof m.delta === "number" && m.delta !== 0 && !bits.length)
      parts.push((m.delta > 0 ? "+" : "") + m.delta);
  } else if (a.action === "revert_file") {
    parts.push("снапшот");
    if (m.remainingSnapshots != null)
      parts.push(`осталось ${m.remainingSnapshots}`);
    if (typeof m.delta === "number" && m.delta !== 0)
      parts.push((m.delta > 0 ? "+" : "") + m.delta);
  } else if (a.action === "write_file") {
    if (m.created) parts.push("создан");
    else if (typeof m.delta === "number" && m.delta !== 0)
      parts.push((m.delta > 0 ? "+" : "") + m.delta);
  } else if (a.action === "run_shell") {
    if (m.exitCode != null) parts.push(`exit ${m.exitCode}`);
  } else if (a.action === "grep") {
    if (m.matches != null) parts.push(`${m.matches} совп.`);
  } else if (a.action === "find_files") {
    if (m.count != null) parts.push(`${m.count} найдено`);
  } else if (a.action === "list_dir") {
    if (m.count != null) parts.push(`${m.count} эл.`);
  } else if (a.action === "verify_syntax") {
    if (m.ok != null) parts.push(m.ok ? "OK" : "ошибка");
  } else if (a.action === "selftest") {
    if (m.passed != null && m.failed != null)
      parts.push(`${m.passed}/${m.passed + m.failed}`);
  }
  return parts.join(" · ");
}

function _buildGroupSummaryText(msgs) {
  const c = {
    write: 0,
    read: 0,
    shell: 0,
    search: 0,
    verify: 0,
    other: 0,
  };
  for (const m of msgs) {
    const a = (m.toolAction && m.toolAction.action) || "";
    if (
      a === "apply_patch" ||
      a === "write_file" ||
      a === "edit_lines" ||
      a === "revert_file"
    )
      c.write++;
    else if (a === "read_file" || a === "recall_file") c.read++;
    else if (a === "run_shell") c.shell++;
    else if (a === "grep" || a === "list_dir" || a === "find_files") c.search++;
    else if (a === "verify_syntax" || a === "selftest") c.verify++;
    else c.other++;
  }
  const parts = [];
  if (c.write)
    parts.push(
      `Изменил ${c.write} ${_plural(c.write, "файл", "файла", "файлов")}`,
    );
  if (c.read)
    parts.push(
      `прочитал ${c.read} ${_plural(c.read, "файл", "файла", "файлов")}`,
    );
  if (c.shell)
    parts.push(
      `выполнил ${c.shell} ${_plural(c.shell, "команду", "команды", "команд")}`,
    );
  if (c.search) parts.push("исследовал проект");
  if (c.verify) parts.push("проверил код");
  if (c.other)
    parts.push(
      `${c.other} ${_plural(c.other, "действие", "действия", "действий")}`,
    );
  let text = parts.join(", ");
  if (text) text = text.charAt(0).toUpperCase() + text.slice(1);
  return text || "Действия";
}

function _computeGroupDuration(msgs) {
  let minStart = Infinity;
  let maxEnd = -Infinity;
  let sum = 0;
  let hasAny = false;
  for (const m of msgs) {
    const start = m.startedAt || m.timestamp || Date.now();
    const elapsed =
      typeof m.elapsedMs === "number"
        ? m.elapsedMs
        : m.status === "auto"
          ? Date.now() - start
          : 0;
    if (elapsed > 0) hasAny = true;
    minStart = Math.min(minStart, start);
    maxEnd = Math.max(maxEnd, start + elapsed);
    sum += elapsed;
  }
  if (!hasAny) return "";
  const span = maxEnd - minStart;
  return _formatDurationMs(span > 0 ? span : sum);
}

// Извлекает из fullText только содержимое файла для read_file/recall_file:
// отрезает «Файл X (N симв., прочитан ЦЕЛИКОМ): …» сверху и
// «✓ Файл прочитан полностью…» / «⚠️ ПОКАЗАНА ТОЛЬКО ЧАСТЬ…» снизу.
function _extractReadFileContent(msg) {
  const ft = msg.fullText;
  const a = msg.toolAction || {};
  if (!ft) return null;
  if (a.action !== "read_file" && a.action !== "recall_file") return null;
  const colonNl = ft.indexOf(":\n");
  if (colonNl < 0) return null;
  const start = colonNl + 2;
  let end = ft.length;
  for (const marker of ["\n\n✓", "\n\n⚠️"]) {
    const mi = ft.indexOf(marker, start);
    if (mi >= 0 && mi < end) end = mi;
  }
  return ft.slice(start, end);
}

const ACTION_RESULT_MAX_CHARS = 8000;

// ─── Рендер строки «✨ Размышлял» ───

function renderReasoningItem(msg) {
  if (!msg || !msg.reasoning || String(msg.reasoning).trim().length <= 10)
    return null;

  const wrap = document.createElement("div");
  wrap.className = "action-item action-reasoning-item";
  if (msg._reasoningExpanded) wrap.classList.add("expanded");

  const line = document.createElement("div");
  line.className = "action-line action-reasoning-line";

  const icon = document.createElement("span");
  icon.className = "al-icon";
  icon.innerHTML = '<i class="ti ti-sparkles"></i>';

  const text = document.createElement("span");
  text.className = "al-text";
  text.textContent = "Размышлял";

  const chevron = document.createElement("span");
  chevron.className = "al-chevron";
  chevron.innerHTML = wrap.classList.contains("expanded") ? '<i class="ti ti-chevron-down"></i>' : '<i class="ti ti-chevron-right"></i>';

  line.appendChild(icon);
  line.appendChild(text);
  line.appendChild(chevron);

  line.onclick = (e) => {
    e.stopPropagation();
    const willExpand = !wrap.classList.contains("expanded");
    wrap.classList.toggle("expanded", willExpand);
    msg._reasoningExpanded = willExpand;
    chevron.innerHTML = willExpand ? '<i class="ti ti-chevron-down"></i>' : '<i class="ti ti-chevron-right"></i>';
  };

  wrap.appendChild(line);

  const details = document.createElement("div");
  details.className = "action-line-details";
  const rBox = document.createElement("div");
  rBox.className = "agent-reasoning";
  const rBody = document.createElement("div");
  rBody.textContent = msg.reasoning;
  rBox.appendChild(rBody);
  details.appendChild(rBox);
  wrap.appendChild(details);

  return wrap;
}

// ─── Рендер одной строки действия ───

function renderActionItem(msg, index) {
  const wrap = document.createElement("div");
  wrap.className = "action-item";
  if (msg.toolAction && msg.toolAction._cardId) {
    wrap.dataset.actionId = msg.toolAction._cardId;
  }
  if (msg._lineExpanded || msg.status === "pending")
    wrap.classList.add("expanded");

  const line = document.createElement("div");
  line.className = "action-line";
  if (msg.isError) line.classList.add("error");
  if (msg.status === "pending") line.classList.add("pending");
  if (msg.status === "auto") line.classList.add("running");

  const { icon, text } = describeActionCompact(msg);

  const iconEl = document.createElement("span");
  iconEl.className = "al-icon";
  iconEl.innerHTML = `<i class="ti ti-${icon}"></i>`;

  const textEl = document.createElement("span");
  textEl.className = "al-text";
  textEl.textContent = text;
  textEl.title = text;

  const metaStr = _getActionLineMeta(msg);
  const metaEl = document.createElement("span");
  metaEl.className = "al-meta";
  metaEl.textContent = metaStr;

  const timeEl = document.createElement("span");
  timeEl.className = "al-time";
  if (msg.elapsedMs != null) {
    timeEl.textContent = _formatDurationMs(msg.elapsedMs);
  }

  const chevron = document.createElement("span");
  chevron.className = "al-chevron";
  chevron.innerHTML = wrap.classList.contains("expanded") ? '<i class="ti ti-chevron-down"></i>' : '<i class="ti ti-chevron-right"></i>';

  line.appendChild(iconEl);
  line.appendChild(textEl);
  if (metaStr) line.appendChild(metaEl);
  if (timeEl.textContent) line.appendChild(timeEl);
  line.appendChild(chevron);

  line.onclick = (e) => {
    e.stopPropagation();
    const willExpand = !wrap.classList.contains("expanded");
    wrap.classList.toggle("expanded", willExpand);
    msg._lineExpanded = willExpand;
    chevron.innerHTML = willExpand ? '<i class="ti ti-chevron-down"></i>' : '<i class="ti ti-chevron-right"></i>';
  };

  wrap.appendChild(line);

  const details = document.createElement("div");
  details.className = "action-line-details";

  // Pending: кнопки Разрешить / Отклонить
  if (msg.status === "pending") {
    const actions = document.createElement("div");
    actions.className = "agent-card-actions";
    const allow = document.createElement("button");
    allow.className = "allow";
    allow.innerHTML = '<i class="ti ti-circle-check"></i> Разрешить';
    const deny = document.createElement("button");
    deny.className = "deny";
    deny.innerHTML = '<i class="ti ti-circle-x"></i> Отклонить';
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
    details.appendChild(actions);
  }

  // Специфичные для действия превью
  const a = msg.toolAction || {};
  if (a.action === "apply_patch" && Array.isArray(a.patches)) {
    details.appendChild(renderPatchPreview(a.patches));
  } else if (a.action === "edit_lines" && typeof a.newContent === "string") {
    const pre = document.createElement("pre");
    pre.className = "action-result-pre";
    const c = a.newContent;
    const head =
      `Строки ${a.startLine}-${a.endLine} →\n` + (c === "" ? "(удаление)" : c);
    pre.textContent =
      head.length > 1500
        ? head.slice(0, 1500) + `\n... (${head.length})`
        : head;
    details.appendChild(pre);
  } else if (a.action === "write_file" && a.content) {
    const pre = document.createElement("pre");
    pre.className = "action-result-pre";
    const c = String(a.content);
    pre.textContent =
      c.length > 1500 ? c.slice(0, 1500) + `\n... (${c.length})` : c;
    details.appendChild(pre);
  } else if (a.action === "run_shell") {
    const pre = document.createElement("pre");
    pre.className = "shell-command-preview";
    pre.textContent = "$ " + String(a.command || "");
    details.appendChild(pre);
  }

  // Полный результат действия (fullText) — содержимое файла / список / вывод / отчёт.
  // Для read_file и recall_file вырезаем только контент без заголовка/хвоста.
  if (msg.fullText) {
    let src = msg.fullText;
    if (a.action === "read_file" || a.action === "recall_file") {
      const extracted = _extractReadFileContent(msg);
      if (extracted != null) src = extracted;
    }
    const txt =
      src.length > ACTION_RESULT_MAX_CHARS
        ? src.slice(0, ACTION_RESULT_MAX_CHARS) +
          `\n... (показано ${ACTION_RESULT_MAX_CHARS} из ${src.length})`
        : src;
    const pre = document.createElement("pre");
    pre.className = "action-result-pre";
    pre.textContent = txt;
    details.appendChild(pre);
  } else if (msg.resultText) {
    // Фолбэк для старых сообщений (без fullText) и для ошибок без него
    const st = document.createElement("div");
    st.className = "agent-card-status" + (msg.isError ? " error" : "");
    st.textContent = msg.resultText;
    details.appendChild(st);
  } else if (msg.status === "denied") {
    const st = document.createElement("div");
    st.className = "agent-card-status";
    st.textContent = "Действие отклонено пользователем.";
    details.appendChild(st);
  }

  wrap.appendChild(details);
  return wrap;
}

// ─── Рендер группы действий ───

function renderActionGroup(actionItems) {
  const msgs = actionItems.map((it) => it.msg);
  const groupEl = document.createElement("div");
  groupEl.className = "action-group";

  const firstCardId =
    (msgs[0] && msgs[0].toolAction && msgs[0].toolAction._cardId) ||
    "g_" + (actionItems[0] ? actionItems[0].index : Date.now());

  if (!window._agentGroupOpen) window._agentGroupOpen = new Set();
  if (window._agentGroupOpen.has(firstCardId))
    groupEl.classList.add("expanded");
  if (msgs.some((m) => m.status === "pending"))
    groupEl.classList.add("expanded");

  const summary = document.createElement("div");
  summary.className = "action-group-summary";

  const chevron = document.createElement("span");
  chevron.className = "ag-chevron";
  chevron.innerHTML = groupEl.classList.contains("expanded") ? '<i class="ti ti-chevron-down"></i>' : '<i class="ti ti-chevron-right"></i>';

  const textSpan = document.createElement("span");
  textSpan.className = "ag-text";
  textSpan.textContent = _buildGroupSummaryText(msgs);

  const dur = _computeGroupDuration(msgs);
  const timeSpan = document.createElement("span");
  timeSpan.className = "ag-time";
  timeSpan.textContent = dur;

  summary.appendChild(chevron);
  summary.appendChild(textSpan);
  if (dur) summary.appendChild(timeSpan);

  summary.onclick = (e) => {
    e.stopPropagation();
    const willExpand = !groupEl.classList.contains("expanded");
    groupEl.classList.toggle("expanded", willExpand);
    chevron.innerHTML = willExpand ? '<i class="ti ti-chevron-down"></i>' : '<i class="ti ti-chevron-right"></i>';
    if (willExpand) window._agentGroupOpen.add(firstCardId);
    else window._agentGroupOpen.delete(firstCardId);
  };

  groupEl.appendChild(summary);

  const list = document.createElement("div");
  list.className = "action-group-list";

  const showReasoning = !(
    window.ideSettings && window.ideSettings.showReasoning === false
  );

  for (const it of actionItems) {
    if (showReasoning) {
      const r = renderReasoningItem(it.msg);
      if (r) list.appendChild(r);
    }
    list.appendChild(renderActionItem(it.msg, it.index));
  }

  groupEl.appendChild(list);
  return groupEl;
}

// ─── Рендер всего «тёрна» агента ───

function renderAgentTurn(items) {
  const finalAssistant =
    [...items]
      .reverse()
      .find(
        (it) =>
          it.msg.role === "assistant" &&
          it.msg.kind !== "agent-action" &&
          !it.msg.isPending,
      ) || null;
  const pendingAssistant =
    items.find((it) => it.msg.role === "assistant" && it.msg.isPending) || null;
  const refAssistant = finalAssistant || pendingAssistant;
  const refMsg = refAssistant ? refAssistant.msg : null;

  const el = document.createElement("div");
  el.className = "chat-message assistant agent-turn";
  if (pendingAssistant) el.classList.add("pending-turn");
  if (refMsg && refMsg.isError) el.classList.add("error");
  if (refMsg && refMsg.isSummary) el.classList.add("summary-message");

  const meta = document.createElement("div");
  meta.className = "meta meta-top";

  const timeStr =
    refMsg && refMsg.timestamp
      ? new Date(refMsg.timestamp).toLocaleTimeString("ru-RU", {
          hour: "2-digit",
          minute: "2-digit",
        })
      : "";

  const parts = [];
  if (refMsg && refMsg.isError) parts.push("Ошибка");
  else parts.push("AI");
  const modelLabel =
    refMsg && (refMsg.model || refMsg.providerName || refMsg.provider);
  if (modelLabel) parts.push(modelLabel);
  if (refMsg && refMsg.providerName && refMsg.providerName !== modelLabel)
    parts.push(refMsg.providerName);
  if (
    finalAssistant &&
    finalAssistant.msg.filesUsed &&
    finalAssistant.msg.filesUsed.length
  )
    parts.push(finalAssistant.msg.filesUsed.length + " файлов");
  if (refMsg && refMsg.reasoning) parts.push("размышления");
  if (refMsg && refMsg.isSummary) parts.push("summary");

  const left = document.createElement("span");
  left.className = "meta-left";
  left.textContent = parts.join(" · ");
  const right = document.createElement("span");
  right.className = "meta-time";
  right.textContent = timeStr;
  meta.appendChild(left);
  meta.appendChild(right);
  el.appendChild(meta);

  const stepsEl = document.createElement("div");
  stepsEl.className = "turn-steps";

  let group = [];
  const flushGroup = () => {
    if (!group.length) return;
    stepsEl.appendChild(renderActionGroup(group));
    group = [];
  };

  const showReasoning = !(
    window.ideSettings && window.ideSettings.showReasoning === false
  );

  for (const it of items) {
    const m = it.msg;
    if (m.kind === "agent-action") {
      group.push(it);
      continue;
    }
    if (m.role === "assistant") {
      flushGroup();
      if (m.isPending) {
        // Единый рендер pending-блока (тот же, что в updatePendingLog) —
        // см. _renderPendingBlock в chat-render.js.
        stepsEl.appendChild(_renderPendingBlock(m));
      } else {
        const textDiv = document.createElement("div");
        textDiv.className = "content turn-text";
        if (m.isError) textDiv.classList.add("turn-text-error");

        if (m.reasoning && showReasoning) {
          const det = document.createElement("details");
          det.className = "thinking-block";
          if (m._thinkingOpen) det.open = true;
          det.addEventListener("toggle", () => {
            m._thinkingOpen = det.open;
          });
          const sum = document.createElement("summary");
          sum.innerHTML = '<i class="ti ti-message-circle"></i> Размышления';
          det.appendChild(sum);
          const tc = document.createElement("div");
          tc.className = "thinking-content";
          tc.textContent = m.reasoning;
          det.appendChild(tc);
          textDiv.appendChild(det);
        }

        if (m.isError) {
          textDiv.textContent = m.content;
        } else {
          textDiv.innerHTML = renderMarkdown(m.content);
          textDiv.querySelectorAll("pre code").forEach((block) => {
            if (window.hljs && !block.classList.contains("hljs")) {
              try {
                hljs.highlightElement(block);
              } catch {}
            }
          });
          enhanceCodeBlocks(textDiv);
        }
        stepsEl.appendChild(textDiv);
      }
    }
  }
  flushGroup();

  el.appendChild(stepsEl);

  if (
    finalAssistant &&
    finalAssistant.msg.filesUsed &&
    finalAssistant.msg.filesUsed.length
  ) {
    const fu = document.createElement("div");
    fu.className = "files-used";
    // Имена файлов экранируем — приходят с сервера.
    fu.innerHTML =
      '<i class="ti ti-folder"></i> ' +
      finalAssistant.msg.filesUsed.map((f) => Utils.escapeHtml(f)).join(", ");
    el.appendChild(fu);
  }

  if (finalAssistant) {
    const fm = finalAssistant.msg;
    const idx = finalAssistant.index;
    if (!fm.isPending && !fm.isError && !fm.isSummary && idx >= 0) {
      const actions = document.createElement("div");
      actions.className = "msg-actions msg-actions-top";

      const copyBtn = document.createElement("button");
      copyBtn.className = "msg-action-btn";
      copyBtn.innerHTML = '<i class="ti ti-clipboard"></i> Копировать';
      copyBtn.title = "Скопировать текст в буфер обмена";
      copyBtn.onclick = async () => {
        try {
          await navigator.clipboard.writeText(fm.content);
          copyBtn.innerHTML = '<i class="ti ti-check"></i>';
          setTimeout(() => (copyBtn.innerHTML = '<i class="ti ti-clipboard"></i> Копировать'), 1200);
        } catch {}
      };
      actions.appendChild(copyBtn);

      const regenBtn = document.createElement("button");
      regenBtn.className = "msg-action-btn";
      regenBtn.innerHTML = '<i class="ti ti-refresh"></i> Регенерировать';
      regenBtn.onclick = () => regenerateMessage(idx);
      actions.appendChild(regenBtn);

      const contBtn = document.createElement("button");
      contBtn.className = "msg-action-btn";
      contBtn.innerHTML = '<i class="ti ti-player-play"></i> Продолжить';
      contBtn.onclick = () => continueMessage(idx);
      actions.appendChild(contBtn);

      el.appendChild(actions);
    }
  }

  return el;
}

// ─── Хелперы классификации действий ───

function isWriteAction(toolAction) {
  const a = toolAction.action;
  return (
    a === "write_file" ||
    a === "apply_patch" ||
    a === "edit_lines" ||
    a === "revert_file"
  );
}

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

// ─── Точечное обновление тёрна ───
// Вместо renderChat() (сброс всего чата) — заменяем только тёрн,
// содержащий msg. Если msg не найден — fallback на renderChat().

function _refreshAgentTurn(msg) {
  const idx = chatHistory.indexOf(msg);
  if (idx >= 0) {
    replaceMessageAt(idx, msg);
  } else {
    renderChat();
  }
}

// ─── Создание карточек (API для agent-run.js) ───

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
    _refreshAgentTurn(msg);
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
    _refreshAgentTurn(msg);
    resolve(true);
  });
}

function updateCardStatus(
  toolAction,
  status,
  resultText,
  ok = true,
  meta = null,
  fullText = null,
) {
  let updated = null;
  for (const m of chatHistory) {
    if (
      m.kind === "agent-action" &&
      m.toolAction &&
      m.toolAction._cardId === toolAction._cardId &&
      m.status !== "done" &&
      m.status !== "denied"
    ) {
      const wasPending = m.status === "pending";
      m.status = status;
      m.resultText = resultText;
      m.isError = !ok;
      if (meta) m.execMeta = meta;
      if (fullText) m.fullText = fullText;
      if (wasPending) m._lineExpanded = true;
      if (m.startedAt) m.elapsedMs = Date.now() - m.startedAt;
      updated = m;
      break;
    }
  }
  if (updated) {
    _refreshAgentTurn(updated);
  } else {
    renderChat();
  }
  saveState();
}

// ═══════════════════════════════════════════════════════════════════
//  Панель управления агентом (прогресс / пауза / стоп / режим плана)
//  Работает поверх ядра agent-run.js через opts.onEvent.
//  События ядра:
//    {type:'step', step, total}
//    {type:'action', action, status}  — 'pending'|'auto'|'done'|'denied'|'error'
//    {type:'plan', steps:[{id,text,status}]}
//    {type:'progress', read, written, elapsedMs}
//    {type:'done', message}
//    {type:'stopped', reason}
//    {type:'error', message}
//    {type:'checkpoint', step}
// ═══════════════════════════════════════════════════════════════════

const AGENT_PANEL_STATE = {
  active: false, // агент выполняется
  paused: false, // агент на паузе
  lastStopped: false, // была остановка (для индикатора)
  step: 0,
  total: 0,
  read: 0,
  written: 0,
  elapsedMs: 0,
  planSteps: [],
  planAwaitingApproval: false, // план построен, ждёт «Принять/Отклонить»
  planCollapsed: false, // пользователь свернул панель плана
  lastActionText: "",
  errorCount: 0, // подряд ошибок (для индикатора)
  requestMode: "", // режим любого запроса: "agent" | "ask" | "analyze" | ""
  requestElapsedMs: 0, // время любого запроса (ask/analyze/agent)
};

function _agentPanelEl() {
  // Блок плана (единственный оставшийся элемент панели агента).
  return document.getElementById("agentPlanBlock");
}

// ─── Отображение панели ───

function _formatAgentClock(ms) {
  const s = Math.max(0, Math.floor((ms || 0) / 1000));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return String(m).padStart(2, "0") + ":" + String(r).padStart(2, "0");
}

// Скрыть панель плана вручную (кнопка ✕ в хедере): состояние чистится,
// новый ход перерисует панель по событию plan/plan_restored.
function _hideAgentPlanPanel() {
  const block = _agentPanelEl();
  if (block) {
    block.style.display = "none";
    block.innerHTML = "";
    block.classList.remove("collapsed");
  }
  AGENT_PANEL_STATE.planSteps = [];
  AGENT_PANEL_STATE.planAwaitingApproval = false;
  AGENT_PANEL_STATE.planCollapsed = false;
}

function _renderAgentPlan() {
  const block = _agentPanelEl();
  if (!block) return;
  const steps = AGENT_PANEL_STATE.planSteps;
  if (!steps.length) {
    block.style.display = "none";
    block.innerHTML = "";
    return;
  }
  block.style.display = "block";
  block.classList.toggle("collapsed", !!AGENT_PANEL_STATE.planCollapsed);
  block.innerHTML = "";

  const doneCount = steps.filter(
    (s) => s.status === "done" || s.status === "error" || s.status === "failed",
  ).length;

  // Кликабельный хедер: сворачивание/разворачивание + счётчик прогресса.
  const head = document.createElement("div");
  head.className = "agent-plan-head";
  head.title = AGENT_PANEL_STATE.planCollapsed
    ? "Развернуть план"
    : "Свернуть план";
  const headIcon = document.createElement("i");
  headIcon.className = "ti ti-clipboard";
  head.appendChild(headIcon);
  const headText = document.createElement("span");
  headText.textContent = AGENT_PANEL_STATE.planAwaitingApproval
    ? "План — ожидает подтверждения"
    : "План выполнения";
  head.appendChild(headText);
  // Свёрнутый вид: показываем текущий выполняемый шаг (ellipsis) —
  // понятно, чем занят агент, без разворота панели.
  if (AGENT_PANEL_STATE.planCollapsed) {
    const runningStep = steps.find(
      (s) =>
        s &&
        (s.status === "running" ||
          s.status === "auto" ||
          s.status === "in_progress"),
    );
    if (runningStep && String(runningStep.text || "").trim()) {
      const current = document.createElement("span");
      current.className = "agent-plan-current";
      current.textContent =
        "▸ " + String(runningStep.text).replace(/\s+/g, " ").trim();
      current.title = String(runningStep.text);
      head.appendChild(current);
    }
  }
  const counter = document.createElement("span");
  counter.className = "agent-plan-count";
  counter.textContent = `${doneCount}/${steps.length}`;
  head.appendChild(counter);
  // Кнопка «Закрыть план»: убрать панель вручную. Активна, когда хода
  // НЕТ (завершение/отмена) — дожидаться автоскрытия не обязательно.
  // Пока ход идёт (active или awaiting-подтверждение) — приглушена:
  // во время выполнения план закрывать нельзя (индикатор прогресса).
  const closeBtn = document.createElement("span");
  closeBtn.className = "agent-plan-close";
  const turnIdle =
    !AGENT_PANEL_STATE.active && !AGENT_PANEL_STATE.planAwaitingApproval;
  closeBtn.classList.toggle("disabled", !turnIdle);
  closeBtn.innerHTML = '<i class="ti ti-x"></i>';
  closeBtn.title = turnIdle
    ? "Закрыть план"
    : "План останется виден после завершения хода";
  if (turnIdle) {
    closeBtn.onclick = (e) => {
      e.stopPropagation();
      _hideAgentPlanPanel();
    };
  } else {
    closeBtn.onclick = (e) => e.stopPropagation();
  }
  head.appendChild(closeBtn);
  const chevron = document.createElement("span");
  chevron.className = "agent-plan-chevron";
  chevron.innerHTML = '<i class="ti ti-chevron-down"></i>';
  head.appendChild(chevron);
  head.onclick = () => {
    AGENT_PANEL_STATE.planCollapsed = !AGENT_PANEL_STATE.planCollapsed;
    block.classList.toggle("collapsed", !!AGENT_PANEL_STATE.planCollapsed);
    head.title = AGENT_PANEL_STATE.planCollapsed
      ? "Развернуть план"
      : "Свернуть план";
  };
  block.appendChild(head);

  const list = document.createElement("ol");
  list.className = "agent-plan-list";
  block.appendChild(list);

  // Кнопки подтверждения плана — ТОЛЬКО пока агент ждёт решения.
  // После одобрения панель остаётся как индикатор прогресса.
  if (AGENT_PANEL_STATE.planAwaitingApproval) {
    const actions = document.createElement("div");
    actions.className = "agent-plan-actions";
    const acceptBtn = document.createElement("button");
    acceptBtn.type = "button";
    acceptBtn.className = "agent-plan-accept";
    acceptBtn.innerHTML = '<i class="ti ti-circle-check"></i> Принять план';
    acceptBtn.title = "Агент начнёт выполнять план";
    acceptBtn.onclick = () => {
      try {
        if (typeof window.approveAgentPlan === "function") {
          window.approveAgentPlan();
        }
      } catch (e) {
        console.warn("[agent-ui] approveAgentPlan:", e);
      }
    };
    const rejectBtn = document.createElement("button");
    rejectBtn.type = "button";
    rejectBtn.className = "agent-plan-reject";
    rejectBtn.innerHTML = '<i class="ti ti-circle-x"></i> Отклонить';
    rejectBtn.title = "Остановить агента";
    rejectBtn.onclick = () => {
      try {
        if (typeof window.stopAgent === "function") window.stopAgent();
      } catch (e) {
        console.warn("[agent-ui] stopAgent:", e);
      }
    };
    actions.appendChild(acceptBtn);
    actions.appendChild(rejectBtn);
    block.appendChild(actions);
  }

  for (const s of steps) {
    const li = document.createElement("li");
    li.dataset.planId = String(s.id ?? "");
    li.className = "plan-step plan-" + (s.status || "pending");
    const icon =
      s.status === "done"
        ? "circle-check"
        : s.status === "error" || s.status === "failed"
          ? "circle-x"
          : s.status === "running" || s.status === "auto" || s.status === "in_progress"
            ? "player-play"
            : "circle";
    const iconEl = document.createElement("span");
    iconEl.className = "plan-step-icon";
    iconEl.innerHTML = `<i class="ti ti-${icon}"></i>`;
    const textEl = document.createElement("span");
    textEl.className = "plan-step-text";
    textEl.textContent = String(s.text ?? "");
    li.appendChild(iconEl);
    li.appendChild(textEl);
    list.appendChild(li);
  }
}

// ─── Обработчик событий ядра (opts.onEvent) ───

function handleAgentEvent(ev) {
  if (!ev || !ev.type) return;
  try {
    switch (ev.type) {
      case "step": {
        AGENT_PANEL_STATE.active = true;
        AGENT_PANEL_STATE.paused = false;
        AGENT_PANEL_STATE.lastStopped = false;
        AGENT_PANEL_STATE.errorCount = 0; // сброс при новом шаге
        AGENT_PANEL_STATE.step = Number(ev.step) || AGENT_PANEL_STATE.step;
        AGENT_PANEL_STATE.total = Number(ev.total) || AGENT_PANEL_STATE.total;
        _startAgentPanelTimer();
        _renderAgentStatusBar();
        break;
      }
      case "action": {
        const a = ev.action || {};
        const desc = a._compact
          ? a._compact
          : a.message || a.path || a.command || a.pattern || "";
        AGENT_PANEL_STATE.lastActionText = String(desc).slice(0, 80);
        _renderAgentStatusBar();
        break;
      }
      case "plan": {
        AGENT_PANEL_STATE.planSteps = Array.isArray(ev.steps)
          ? ev.steps.slice()
          : [];
        // План построен и ждёт решения пользователя — кнопки «Принять /
        // Отклонить» видны; панель развёрнута.
        AGENT_PANEL_STATE.planAwaitingApproval = true;
        AGENT_PANEL_STATE.planCollapsed = false;
        _renderAgentPlan();
        break;
      }
      case "plan_restored": {
        // Ход возобновлён после перезапуска: план уже подтверждён —
        // показываем его как индикатор прогресса, БЕЗ кнопок.
        AGENT_PANEL_STATE.planSteps = Array.isArray(ev.steps)
          ? ev.steps.slice()
          : [];
        AGENT_PANEL_STATE.planAwaitingApproval = false;
        AGENT_PANEL_STATE.planCollapsed = false;
        if (AGENT_PANEL_STATE.planSteps.length) _renderAgentPlan();
        break;
      }
      case "plan_update": {
        // Прогресс выполнения: модель отметила plan_step. Перерисовываем
        // список шагов + счётчик в хедере.
        AGENT_PANEL_STATE.planSteps = Array.isArray(ev.steps)
          ? ev.steps.slice()
          : AGENT_PANEL_STATE.planSteps;
        _renderAgentPlan();
        break;
      }
      case "plan_approved": {
        // План подтверждён — панель остаётся видимой как индикатор
        // прогресса (кнопки скрываются), свёрнутость не сбрасываем.
        AGENT_PANEL_STATE.planAwaitingApproval = false;
        _renderAgentPlan();
        _renderAgentStatusBar();
        break;
      }
      case "progress": {
        AGENT_PANEL_STATE.read = Number(ev.read) || 0;
        AGENT_PANEL_STATE.written = Number(ev.written) || 0;
        if (Number.isFinite(ev.elapsedMs))
          AGENT_PANEL_STATE.elapsedMs = ev.elapsedMs;
        _renderAgentStatusBar();
        break;
      }
      case "done": {
        AGENT_PANEL_STATE.active = false;
        AGENT_PANEL_STATE.paused = false;
        AGENT_PANEL_STATE.errorCount = 0;
        AGENT_PANEL_STATE.lastStopped = false;
        _renderAgentStatusBar();
        // Ход закончен: активируем кнопку ✕ на панели плана (перерисовка,
        // если она видна); автоскрытие через 4с — как прежде.
        if (AGENT_PANEL_STATE.planSteps.length) _renderAgentPlan();
        _stopAgentPanelTimer();
        setTimeout(() => {
          if (!AGENT_PANEL_STATE.active) {
            _hideAgentPlanPanel();
          }
        }, 4000);
        break;
      }
      case "stopped": {
        // Пауза (ручная или ожидание подтверждения плана) — НЕ стоп:
        // помечаем paused-состояние (жёлтая точка), красный индикатор
        // «остановлено» не включаем.
        if (ev.reason === "paused" || ev.reason === "awaiting_plan_approval") {
          AGENT_PANEL_STATE.paused = true;
          _renderAgentStatusBar();
          break;
        }
        AGENT_PANEL_STATE.active = false;
        AGENT_PANEL_STATE.paused = false;
        AGENT_PANEL_STATE.lastStopped = true;
        _stopAgentPanelTimer();
        _renderAgentStatusBar();
        // Жёсткий стоп: план остаётся как индикатор, но кнопки решения
        // убираем (ход мёртв — подтверждать нечего). Кнопка ✕ активна —
        // ход закончен, панель можно закрыть вручную.
        if (AGENT_PANEL_STATE.planAwaitingApproval) {
          AGENT_PANEL_STATE.planAwaitingApproval = false;
        }
        if (AGENT_PANEL_STATE.planSteps.length) _renderAgentPlan();
        setTimeout(() => {
          if (!AGENT_PANEL_STATE.active) {
            AGENT_PANEL_STATE.lastStopped = false;
            _renderAgentStatusBar();
          }
        }, 4000);
        break;
      }
      case "error": {
        AGENT_PANEL_STATE.errorCount++;
        AGENT_PANEL_STATE.lastActionText = "⚠ Ошибка";
        _renderAgentStatusBar();
        break;
      }
      case "checkpoint": {
        AGENT_PANEL_STATE.step = Number(ev.step) || AGENT_PANEL_STATE.step;
        _renderAgentStatusBar();
        break;
      }
      default:
        break;
    }
  } catch (e) {
    console.warn("[agent-ui] handleAgentEvent error:", e);
  }
}

// ─── Статус-бар (как в DSH): ходы/шаги/ток-с/кэш/прогресс ───

function _renderAgentStatusBar() {
  const bar = document.getElementById("agentStatusBar");
  if (!bar) return;
  const st = AGENT_PANEL_STATE;
  // Статус-бар виден ВСЕГДА (как в DSH): показывает режим и время
  // любого запроса (agent/ask/analyze), а для агента — плюс ходы/токены.
  bar.style.display = "flex";

  const fmtTime = (ms) => {
    if (!ms || ms <= 0) return "0:00";
    const s = Math.floor(ms / 1000);
    const m = Math.floor(s / 60);
    return `${m}:${String(s % 60).padStart(2, "0")}`;
  };

  // Индикатор-точка (пульс при работе, красный при стоп/ошибке).
  const busy = st.active || !!st.requestMode;
  const dot = document.getElementById("asbDot");
  if (dot) {
    dot.classList.toggle("active", busy && !st.paused);
    dot.classList.toggle("paused", st.active && st.paused);
    dot.classList.toggle("error", st.errorCount > 0);
    dot.classList.toggle("stopped", !busy && st.lastStopped);
  }

  const stepsEl = document.getElementById("asbSteps");
  if (stepsEl) {
    if (st.active) {
      const total = st.total || 0;
      stepsEl.innerHTML = `<i class="ti ti-refresh"></i> Ходов: ${st.step}${total > 0 ? " / " + total : ""}`;
    } else if (st.requestMode === "ask") {
      stepsEl.innerHTML = '<i class="ti ti-message"></i> Запрос';
    } else if (st.requestMode === "analyze") {
      stepsEl.innerHTML = '<i class="ti ti-microscope"></i> Анализ';
    } else if (st.requestMode === "summarize") {
      stepsEl.innerHTML = '<i class="ti ti-package"></i> Сжатие';
    } else {
      stepsEl.innerHTML = '<i class="ti ti-refresh"></i> Ходов: 0';
    }
  }

  const readEl = document.getElementById("asbRead");
  if (readEl) readEl.innerHTML = st.active ? `<i class="ti ti-book"></i> ${st.read}` : "";

  const writtenEl = document.getElementById("asbWritten");
  if (writtenEl) writtenEl.innerHTML = st.active ? `<i class="ti ti-pencil"></i> ${st.written}` : "";

  const actionEl = document.getElementById("asbAction");
  if (actionEl) {
    actionEl.textContent =
      st.active && st.lastActionText ? st.lastActionText : "";
  }

  const tokensEl = document.getElementById("asbTokens");
  if (tokensEl) {
    // Оценка токенов на основе прочитанного/записанного (сервер не
    // отдаёт реальный usage). Помечаем «~» — это оценка, не точные данные.
    if (st.active) {
      const tokens = st.read * 800 + st.written * 500;
      tokensEl.innerHTML = `<i class="ti ti-database"></i> ~${tokens}`;
    } else {
      tokensEl.textContent = "";
    }
  }

  const progressEl = document.getElementById("asbProgress");
  if (progressEl) {
    if (st.active) {
      const total = st.total || 0;
      const pct = total > 0 ? Math.round((st.step / total) * 100) : 0;
      progressEl.innerHTML = `<i class="ti ti-clock"></i> ${fmtTime(st.elapsedMs)} · ${pct}%`;
    } else if (st.requestMode) {
      progressEl.innerHTML = `<i class="ti ti-clock"></i> ${fmtTime(st.requestElapsedMs)}`;
    } else {
      progressEl.innerHTML = '<i class="ti ti-clock"></i> 0:00';
    }
  }
}

// ─── Переключатель режима плана ───

function initAgentPlanModeToggle() {
  const btn = document.getElementById("agentPlanModeToggle");
  if (!btn) return;
  const PLAN_MODE_KEY = "aich.agentPlanMode.v1";
  // Восстановить сохранённое состояние.
  let on = false;
  try {
    const saved = localStorage.getItem(PLAN_MODE_KEY);
    if (saved != null) on = saved === "1";
  } catch {}
  window.agentPlanModeEnabled = on;
  _renderPlanToggle(btn, on);
  btn.addEventListener("click", () => {
    on = !on;
    window.agentPlanModeEnabled = on;
    _renderPlanToggle(btn, on);
    try {
      localStorage.setItem(PLAN_MODE_KEY, on ? "1" : "0");
    } catch {}
  });
}

function _renderPlanToggle(btn, on) {
  btn.classList.toggle("active", on);
  btn.setAttribute("aria-pressed", on ? "true" : "false");
}

// ─── Тикер таймера ───
// Обновляет мм:сс, пока агент работает.

let _agentPanelTimer = null;

function _startAgentPanelTimer() {
  if (_agentPanelTimer) return;
  _agentPanelTimer = setInterval(() => {
    if (!AGENT_PANEL_STATE.active || AGENT_PANEL_STATE.paused) return;
    AGENT_PANEL_STATE.elapsedMs += 1000;
    _renderAgentStatusBar();
  }, 1000);
}

function _stopAgentPanelTimer() {
  if (_agentPanelTimer) {
    clearInterval(_agentPanelTimer);
    _agentPanelTimer = null;
  }
}

// ─── Общий таймер + режим для ЛЮБОГО запроса (ask/analyze/agent) ───
// Статус-бар показывает время и режим любого запроса, не только агента.
// Вызывается из setBusy (chat.js) и send.js/chat-actions.js.

let _requestTimer = null;

function setStatusBarRequest(mode) {
  // mode: "agent" | "ask" | "analyze" | "summarize" | "" (сброс)
  AGENT_PANEL_STATE.requestMode = mode || "";
  if (mode) {
    AGENT_PANEL_STATE.requestElapsedMs = 0;
    if (!_requestTimer) {
      _requestTimer = setInterval(() => {
        AGENT_PANEL_STATE.requestElapsedMs += 1000;
        _renderAgentStatusBar();
      }, 1000);
    }
  } else {
    AGENT_PANEL_STATE.requestElapsedMs = 0;
    if (_requestTimer) {
      clearInterval(_requestTimer);
      _requestTimer = null;
    }
  }
  _renderAgentStatusBar();
}

// Инициализация при загрузке: кнопка «План» + статус-бар.
function initAgentControlPanel() {
  initAgentPlanModeToggle();
  _renderAgentStatusBar();
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", initAgentControlPanel);
} else {
  initAgentControlPanel();
}

// ─── «Откатить ход агента» ───
// Кнопка в пузырях финальных сообщений агента (chat-render.js).
// Откатывает все файлы, изменённые агентом в этом ходе, к состоянию
// до его выполнения (IPC agent-revert-turn; сервер откатывает снапшоты
// до метки agent-mark-turn, поставленной в начале хода).
async function revertAgentTurn(idx, btn) {
  const msg = chatHistory[idx];
  const turn = msg && msg.agentTurnResult;
  const files =
    turn && Array.isArray(turn.changedFiles) ? turn.changedFiles : [];
  if (!files.length || busy) return;

  const list = files.map((f) => "  • " + f).join("\n");
  const ok = await showConfirm(
    `Откатить ход агента?\n\nБудут восстановлены файлы (${files.length}):\n${list}\n\nСозданные агентом файлы будут удалены.`,
  );
  if (!ok) return;

  const oldHtml = btn.innerHTML;
  btn.disabled = true;
  btn.innerHTML = '<i class="ti ti-loader-2"></i> Откат…';

  try {
    const res = await window.ipcCall("agent-revert-turn", {
      root: currentRoot,
      files,
      markId: turn.turnMarkId || null,
    });
    if (res && res.ok) {
      turn.reverted = true;
      btn.innerHTML = '<i class="ti ti-check"></i> Ход откатан';
      btn.title = String((res.data && res.data.text) || "");
      saveState();
    } else {
      btn.disabled = false;
      btn.innerHTML = oldHtml;
      const errMsg = String((res && res.data) || "неизвестная ошибка");
      btn.title = "Ошибка отката: " + errMsg;
      await showAlert("Откат хода не удался:\n" + errMsg);
    }
  } catch (e) {
    btn.disabled = false;
    btn.innerHTML = oldHtml;
    await showAlert("Откат хода не удался:\n" + (e?.message || e));
  }
}

// ─── Экспорт в window (классический скрипт → глобально) ───
// Ядро агента (agent-run.js) вызывает window.handleAgentEvent для
// событий статус-бара и плана.
window.handleAgentEvent = handleAgentEvent;
window.setStatusBarRequest = setStatusBarRequest;
window.revertAgentTurn = revertAgentTurn;
