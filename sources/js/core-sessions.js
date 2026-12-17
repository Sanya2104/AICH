// sources/js/core-sessions.js
// Сессии чата: CRUD по localStorage (aich.sessions.v1).
// UI-список сессий — в sessions.js.

const SESSIONS_KEY = "aich.sessions.v1";
const MAX_MESSAGES_PER_SESSION = 200;

function loadSessions() {
  try {
    const raw = localStorage.getItem(SESSIONS_KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

function saveSessions(sessions) {
  try {
    localStorage.setItem(SESSIONS_KEY, JSON.stringify(sessions));
  } catch (e) {
    console.warn("saveSessions:", e);
  }
}

function createSession(name = "Новый чат") {
  const id = "s_" + Date.now() + "_" + Math.random().toString(36).slice(2, 6);
  const session = {
    id,
    name,
    messages: [],
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };
  const sessions = loadSessions();
  sessions.push(session);
  saveSessions(sessions);
  return session;
}

function ensureCurrentSession() {
  if (currentSessionId) {
    const sessions = loadSessions();
    if (sessions.find((s) => s.id === currentSessionId)) return;
  }
  const session = createSession();
  currentSessionId = session.id;
}

function saveCurrentChat() {
  if (!currentSessionId) return;
  const sessions = loadSessions();
  const s = sessions.find((x) => x.id === currentSessionId);
  if (!s) return;
  s.messages = chatHistory.slice();
  // Ограничиваем размер сессии (защита от переполнения localStorage).
  // Старые сообщения обрезаются, свежие — сохраняются.
  if (s.messages.length > MAX_MESSAGES_PER_SESSION) {
    s.messages = s.messages.slice(-MAX_MESSAGES_PER_SESSION);
  }
  s.updatedAt = Date.now();
  if (!s.name || s.name === "Новый чат") {
    const firstUser = chatHistory.find((m) => m.role === "user");
    if (firstUser) s.name = firstUser.content.slice(0, 40).replace(/\n/g, " ");
  }
  saveSessions(sessions);
  if (sessionNameEl) sessionNameEl.textContent = s.name;
}

function loadSessionMessages(id) {
  const sessions = loadSessions();
  const s = sessions.find((x) => x.id === id);
  return s ? s.messages : [];
}
