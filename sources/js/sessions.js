// sources/js/sessions.js
// Сессии чата: список в панели агента, создание, переключение, rename, удаление.
// ВАЖНО: удалять можно даже последнюю сессию — автоматически создаётся пустая.

function renderSessionsList() {
  if (!sessionsListEl) return;
  const sessions = loadSessions()
    .sort((a, b) => b.updatedAt - a.updatedAt);
  sessionsListEl.innerHTML = "";
  if (!sessions.length) {
    sessionsListEl.innerHTML = '<div class="sessions-empty">Нет сессий</div>';
    return;
  }
  for (const s of sessions) {
    const item = document.createElement("div");
    item.className =
      "session-item" + (s.id === currentSessionId ? " current" : "");

    const name = document.createElement("span");
    name.className = "session-item-name";
    name.textContent = s.name || "Без имени";
    name.title = s.name || "Без имени";
    item.appendChild(name);

    const actions = document.createElement("span");
    actions.className = "session-item-actions";

    const renameBtn = document.createElement("button");
    renameBtn.innerHTML = '<i class="ti ti-pencil"></i>';
    renameBtn.title = "Переименовать";
    renameBtn.onclick = async (e) => {
      e.stopPropagation();
      const newName = await showPrompt("Новое имя сессии:", s.name);
      if (newName && newName.trim()) renameSession(s.id, newName.trim());
    };
    actions.appendChild(renameBtn);

    const delBtn = document.createElement("button");
    delBtn.innerHTML = '<i class="ti ti-x"></i>';
    delBtn.title = "Удалить";
    delBtn.onclick = (e) => {
      e.stopPropagation();
      deleteSession(s.id);
    };
    actions.appendChild(delBtn);
    item.appendChild(actions);

    item.onclick = () => switchSession(s.id);
    sessionsListEl.appendChild(item);
  }
}

async function newChat() {
  if (busy) {
    showAlert("Дождитесь завершения текущего запроса.");
    return;
  }
  saveCurrentChat();
  const session = createSession();
  currentSessionId = session.id;
  chatHistory.length = 0;
  editingMessageIdx = -1;
  // Вложения не должны переезжать в новый чат.
  if (typeof clearDetachedChatFiles === "function") clearDetachedChatFiles();
  renderChat();
  if (sessionNameEl) sessionNameEl.textContent = session.name;
  renderSessionsList();
  saveState();
}

function switchSession(id) {
  if (id === currentSessionId) return;
  if (busy) {
    showAlert("Дождитесь завершения текущего запроса.");
    return;
  }
  saveCurrentChat();
  currentSessionId = id;
  const messages = loadSessionMessages(id);
  chatHistory.length = 0;
  for (const m of messages) chatHistory.push(m);
  editingMessageIdx = -1;
  // Вложения не должны переезжать в другой чат.
  if (typeof clearDetachedChatFiles === "function") clearDetachedChatFiles();
  renderChat();
  const sessions = loadSessions();
  const s = sessions.find((x) => x.id === id);
  if (sessionNameEl) sessionNameEl.textContent = s ? s.name : "Чат";
  renderSessionsList();
  saveState();
}

async function deleteSession(id) {
  if (busy) {
    showAlert("Дождитесь завершения текущего запроса.");
    return;
  }
  const sessions = loadSessions();
  const s = sessions.find((x) => x.id === id);
  if (!s) return;

  const ok = await showConfirm(`Удалить сессию "${s.name}"?`);
  if (!ok) return;

  const filtered = sessions.filter((x) => x.id !== id);
  saveSessions(filtered);

  if (id === currentSessionId) {
    if (filtered.length > 0) {
      // Раньше выбиралась filtered[0] (первая в списке), а не
      // свежая сессия. Теперь — максимальная по updatedAt.
      const next = filtered.reduce((best, x) =>
        (x.updatedAt || 0) > (best.updatedAt || 0) ? x : best,
      );
      currentSessionId = next.id;
      const messages = loadSessionMessages(currentSessionId);
      chatHistory.length = 0;
      for (const m of messages) chatHistory.push(m);
      // Вложения не должны переезжать в другую сессию.
      if (typeof clearDetachedChatFiles === "function") clearDetachedChatFiles();
      renderChat();
      const cur = filtered.find((x) => x.id === currentSessionId);
      if (sessionNameEl) sessionNameEl.textContent = cur ? cur.name : "Чат";
    } else {
      // Удалена последняя сессия — создаём новую пустую
      const fresh = createSession();
      currentSessionId = fresh.id;
      chatHistory.length = 0;
      editingMessageIdx = -1;
      if (typeof clearDetachedChatFiles === "function") clearDetachedChatFiles();
      renderChat();
      if (sessionNameEl) sessionNameEl.textContent = fresh.name;
    }
  }
  renderSessionsList();
  saveState();
}

function renameSession(id, newName) {
  const sessions = loadSessions();
  const s = sessions.find((x) => x.id === id);
  if (!s) return;
  s.name = newName;
  s.updatedAt = Date.now();
  saveSessions(sessions);
  if (id === currentSessionId && sessionNameEl) {
    sessionNameEl.textContent = newName;
  }
  renderSessionsList();
}

if (newChatBtn) {
  newChatBtn.addEventListener("click", newChat);
}
