/**
 * Conversation persistence for the chat app.
 *
 * Stores the running list of OpenAI-shape messages in localStorage so a
 * reload doesn't blow away context. Single rolling conversation only —
 * multi-conversation history is a v2 concern.
 */

const STORAGE_KEY = 'heyming.chat.v1';
const SESSIONS_KEY = 'heyming.chat.sessions.v1';
const ACTIVE_SESSION_KEY = 'heyming.chat.activeSession.v1';
const PENDING_HORDE_KEY = 'heyming.chat.pendingHorde.v1';
const PROVIDER_KEY = 'heyming.chat.provider.v1';
const MAX_SESSIONS = 40;
/** Prefix for model-specific install flags. Append the WebLLM model id. */
const INSTALLED_KEY_PREFIX = 'heyming.chat.modelInstalled.v3.';
/** Pre-picker install flag — treated as Hermes 3 8B already cached. */
const LEGACY_HERMES_INSTALLED_KEY = 'heyming.chat.modelInstalled.v2.hermes3-8b';
const HERMES_MODEL_ID = 'Hermes-3-Llama-3.1-8B-q4f16_1-MLC';
const MAX_MESSAGES = 80; // keep history bounded
const MAX_CHARS = 200000; // hard cap on serialized size

/**
 * @typedef {Object} StoredMessage
 * @property {string} role  'system' | 'user' | 'assistant' | 'tool'
 * @property {string|null} [content]
 * @property {string} [name]
 * @property {string} [tool_call_id]
 * @property {Array<object>} [tool_calls]
 */

/** @returns {StoredMessage[]} */
export function loadHistory() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((m) => m && typeof m === 'object' && typeof m.role === 'string');
  } catch {
    return [];
  }
}

/** @param {StoredMessage[]} messages */
export function saveHistory(messages) {
  try {
    const stripped = messages.map(stripAttachmentContent);
    const trimmed = trimHistory(stripped);
    const serialized = JSON.stringify(trimmed);
    if (serialized.length > MAX_CHARS) {
      // Drop oldest non-system messages until it fits.
      const recent = pruneByChars(trimmed, MAX_CHARS);
      localStorage.setItem(STORAGE_KEY, JSON.stringify(recent));
      return;
    }
    localStorage.setItem(STORAGE_KEY, serialized);
  } catch {
    /* quota or private mode — graceful loss */
  }
}

/**
 * Drop attachment text before persisting. We keep the metadata (name,
 * size, kind, pages, truncation flag) so reloads can still render the
 * chip on the user bubble, but the model loses access to the content
 * — that's a deliberate privacy trade-off and keeps localStorage from
 * filling up with PDF dumps.
 *
 * @param {StoredMessage} m
 * @returns {StoredMessage}
 */
function stripAttachmentContent(m) {
  /** @type {any} */
  const anyMsg = m;
  if (!Array.isArray(anyMsg.attachments)) return m;
  return {
    ...m,
    attachments: anyMsg.attachments.map((/** @type {any} */ a) => {
      const { content, ...rest } = a;
      return rest;
    })
  };
}

export function clearHistory() {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    /* ignore */
  }
}

/** @returns {'local' | 'horde'} */
export function loadProvider() {
  try {
    return localStorage.getItem(PROVIDER_KEY) === 'local' ? 'local' : 'horde';
  } catch {
    return 'horde';
  }
}

/** @param {'local' | 'horde'} provider */
export function saveProvider(provider) {
  try {
    localStorage.setItem(PROVIDER_KEY, provider === 'horde' ? 'horde' : 'local');
  } catch {
    /* ignore */
  }
}

/**
 * @typedef {Object} ChatSession
 * @property {string} id
 * @property {string} title
 * @property {number} updatedAt
 * @property {StoredMessage[]} messages
 */

/** @param {string} text */
function autoTitleFromText(text) {
  const clean = String(text || '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!clean) return 'New chat';
  return clean.length > 42 ? `${clean.slice(0, 41)}…` : clean;
}

/** @returns {ChatSession[]} */
export function loadSessions() {
  try {
    const raw = localStorage.getItem(SESSIONS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        const valid = parsed.filter(
          (s) =>
            s &&
            typeof s === 'object' &&
            typeof s.id === 'string' &&
            typeof s.title === 'string' &&
            Array.isArray(s.messages)
        );
        if (valid.length > 0) return valid;
      }
    }
    // Migrate legacy single-conversation history if present.
    const legacy = loadHistory();
    if (legacy.length > 0) {
      const firstUser = legacy.find((m) => m.role === 'user' && typeof m.content === 'string');
      const migrated = [
        {
          id: `chat_${Date.now()}`,
          title: firstUser ? autoTitleFromText(firstUser.content || '') : 'Previous chat',
          updatedAt: Date.now(),
          messages: legacy
        }
      ];
      saveSessions(migrated);
      saveActiveSessionId(migrated[0].id);
      return migrated;
    }
  } catch {
    /* ignore */
  }
  return [];
}

/** @param {ChatSession[]} sessions */
export function saveSessions(sessions) {
  try {
    const bounded = sessions.slice(0, MAX_SESSIONS).map((s) => ({
      ...s,
      messages: trimHistory(s.messages.map(stripAttachmentContent))
    }));
    localStorage.setItem(SESSIONS_KEY, JSON.stringify(bounded));
  } catch {
    /* quota or private mode */
  }
}

/** @returns {string} */
export function loadActiveSessionId() {
  try {
    return localStorage.getItem(ACTIVE_SESSION_KEY) || '';
  } catch {
    return '';
  }
}

/** @param {string} id */
export function saveActiveSessionId(id) {
  try {
    localStorage.setItem(ACTIVE_SESSION_KEY, id);
  } catch {
    /* ignore */
  }
}

/**
 * @param {string} [title]
 * @returns {ChatSession}
 */
export function createSession(title = 'New chat') {
  const session = {
    id: `chat_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    title: title.trim() || 'New chat',
    updatedAt: Date.now(),
    messages: []
  };
  const sessions = [session, ...loadSessions()];
  saveSessions(sessions);
  saveActiveSessionId(session.id);
  return session;
}

/**
 * @param {string} id
 * @param {string} newTitle
 * @returns {ChatSession[]}
 */
export function renameSession(id, newTitle) {
  const clean = newTitle.trim();
  if (!clean) return loadSessions();
  const sessions = loadSessions().map((s) =>
    s.id === id ? { ...s, title: clean, updatedAt: Date.now() } : s
  );
  saveSessions(sessions);
  return sessions;
}

/**
 * @param {string} id
 * @returns {ChatSession[]}
 */
export function deleteSession(id) {
  const sessions = loadSessions().filter((s) => s.id !== id);
  saveSessions(sessions);
  if (loadActiveSessionId() === id) {
    saveActiveSessionId(sessions[0]?.id || '');
  }
  return sessions;
}

/**
 * @param {string} id
 * @param {StoredMessage[]} messages
 * @returns {ChatSession[]}
 */
export function saveSessionMessages(id, messages) {
  const stripped = trimHistory(messages.map(stripAttachmentContent));
  const sessions = loadSessions();
  const idx = sessions.findIndex((s) => s.id === id);
  if (idx === -1) return sessions;

  const existing = sessions[idx];
  let title = existing.title;
  if (title === 'New chat') {
    const firstUser = stripped.find((m) => m.role === 'user' && typeof m.content === 'string');
    if (firstUser && firstUser.content) {
      title = autoTitleFromText(firstUser.content);
    }
  }

  const updated = { ...existing, title, updatedAt: Date.now(), messages: stripped };
  const next = [updated, ...sessions.filter((s) => s.id !== id)];
  saveSessions(next);
  return next;
}

/**
 * @typedef {Object} PendingHordeChatJob
 * @property {string} sessionId
 * @property {string} jobId
 * @property {number} startedAt
 */

/** @returns {PendingHordeChatJob | null} */
export function loadPendingHordeJob() {
  try {
    const raw = localStorage.getItem(PENDING_HORDE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed.jobId !== 'string' || typeof parsed.sessionId !== 'string') {
      return null;
    }
    // Ignore stale jobs older than 10 minutes.
    if (Date.now() - Number(parsed.startedAt || 0) > 10 * 60 * 1000) {
      clearPendingHordeJob();
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

/** @param {PendingHordeChatJob} job */
export function savePendingHordeJob(job) {
  try {
    localStorage.setItem(PENDING_HORDE_KEY, JSON.stringify(job));
  } catch {
    /* ignore */
  }
}

export function clearPendingHordeJob() {
  try {
    localStorage.removeItem(PENDING_HORDE_KEY);
  } catch {
    /* ignore */
  }
}

/**
 * Has the given chat model been successfully installed in this browser
 * before? Used to decide between silent-init-on-boot (returning
 * visitor) and an "Install" CTA (first-time visitor). The OPFS cache
 * is the source of truth for the actual model bytes; this flag is a
 * cheap pre-check so we don't have to probe OPFS on every page load.
 *
 * When `modelId` is omitted, reads the legacy Hermes flag so callers
 * predating the picker still compile-time typecheck against a boolean.
 *
 * @param {string} [modelId]
 */
export function hasInstalledModel(modelId) {
  try {
    if (!modelId) {
      return localStorage.getItem(LEGACY_HERMES_INSTALLED_KEY) === '1';
    }
    if (localStorage.getItem(`${INSTALLED_KEY_PREFIX}${modelId}`) === '1') {
      return true;
    }
    if (modelId === HERMES_MODEL_ID && localStorage.getItem(LEGACY_HERMES_INSTALLED_KEY) === '1') {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

/** @param {string} [modelId] */
export function markModelInstalled(modelId) {
  try {
    if (modelId) {
      localStorage.setItem(`${INSTALLED_KEY_PREFIX}${modelId}`, '1');
      return;
    }
    localStorage.setItem(LEGACY_HERMES_INSTALLED_KEY, '1');
  } catch {
    /* quota — silent init will re-confirm next visit */
  }
}

/** @param {string} [modelId] */
export function clearModelInstalledFlag(modelId) {
  try {
    if (modelId) {
      localStorage.removeItem(`${INSTALLED_KEY_PREFIX}${modelId}`);
      if (modelId === HERMES_MODEL_ID) {
        localStorage.removeItem(LEGACY_HERMES_INSTALLED_KEY);
      }
      return;
    }
    localStorage.removeItem(LEGACY_HERMES_INSTALLED_KEY);
  } catch {
    /* ignore */
  }
}

/** @param {StoredMessage[]} messages */
function trimHistory(messages) {
  if (messages.length <= MAX_MESSAGES) return messages;
  const systemMessages = messages.filter((m) => m.role === 'system');
  const nonSystem = messages.filter((m) => m.role !== 'system');
  const recent = nonSystem.slice(-(MAX_MESSAGES - systemMessages.length));
  return [...systemMessages, ...recent];
}

/** @param {StoredMessage[]} messages @param {number} maxChars */
function pruneByChars(messages, maxChars) {
  const systemMessages = messages.filter((m) => m.role === 'system');
  let recent = messages.filter((m) => m.role !== 'system');
  while (recent.length && JSON.stringify([...systemMessages, ...recent]).length > maxChars) {
    recent = recent.slice(1);
  }
  return [...systemMessages, ...recent];
}
