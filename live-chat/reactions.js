/**
 * Emoji reactions for a live-chat line.
 *
 * A tap is one form row whose message is `react:{"t","e","d"}` and whose id
 * is the react id. Apps Script folds those rows into the message's
 * reactions cell, `{"c":{"👍":2},"r":["react-…"]}`. Until that runs, the
 * client folds the same rows so the count still shows.
 * Keep the payload and the emoji check in sync with live-chat/apps-script.local.gs
 * and posts/reactions.js.
 */

import {
  QUICK_EMOJI,
  MAX_EMOJI_UNITS,
  MAX_DISTINCT_REACTIONS,
  MAX_RECENT_REACT_IDS,
  formatReactionCount,
  isReactId,
  isReactionEmoji,
  reactionEntries
} from '../posts/reactions.js';

export { QUICK_EMOJI, isReactId };

/** Form message prefix. The next character must be `{` so "react: hello" stays chat. */
export const REACTION_PREFIX = 'react:';

const REACTED_KEY = 'heyming-live-chat-reacted';
const PENDING_TTL_MS = 15000;

/**
 * @param {string} value
 * @returns {boolean}
 */
function isTargetId(value) {
  if (!value || value.length > 80) return false;
  for (const char of value) {
    const code = char.codePointAt(0) ?? 0;
    if (code < 32) return false;
  }
  return true;
}

export class ReactionSubmitError extends Error {}

/**
 * @param {unknown} message
 * @returns {boolean}
 */
export function isReactionRowMessage(message) {
  return typeof message === 'string' && message.startsWith(`${REACTION_PREFIX}{`);
}

/**
 * @param {string} targetId
 * @param {string} emoji
 * @param {1|-1} delta
 */
export function encodeReactionPayload(targetId, emoji, delta) {
  return `${REACTION_PREFIX}${JSON.stringify({ t: targetId, e: emoji, d: delta })}`;
}

/**
 * @param {unknown} message
 * @returns {{ targetId: string, emoji: string, delta: 1|-1 }|null}
 */
export function parseReactionPayload(message) {
  if (!isReactionRowMessage(message)) return null;
  /** @type {unknown} */
  let data;
  try {
    data = JSON.parse(/** @type {string} */ (message).slice(REACTION_PREFIX.length));
  } catch {
    return null;
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
  const record = /** @type {Record<string, unknown>} */ (data);
  const targetId = typeof record.t === 'string' ? record.t.trim() : '';
  const emoji = typeof record.e === 'string' ? record.e.trim() : '';
  const delta = record.d === 1 ? 1 : record.d === -1 ? -1 : 0;
  if (!isTargetId(targetId) || !isReactionEmoji(emoji) || !delta) return null;
  return { targetId, emoji, delta };
}

/**
 * @param {unknown} value
 * @returns {{ reactions: Record<string, number>, recentReactIds: string[] }}
 */
export function reactionsFromCell(value) {
  /** @type {{ reactions: Record<string, number>, recentReactIds: string[] }} */
  const empty = { reactions: {}, recentReactIds: [] };
  if (value == null || value === '') return empty;
  /** @type {unknown} */
  let data = value;
  if (typeof value === 'string') {
    try {
      data = JSON.parse(value);
    } catch {
      return empty;
    }
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return empty;
  const record = /** @type {Record<string, unknown>} */ (data);
  /** @type {Record<string, number>} */
  const reactions = {};
  const rawCounts = record.c;
  if (rawCounts && typeof rawCounts === 'object' && !Array.isArray(rawCounts)) {
    for (const [emoji, count] of Object.entries(rawCounts)) {
      if (!isReactionEmoji(emoji)) continue;
      const n = Number(count);
      if (!Number.isFinite(n) || n <= 0) continue;
      reactions[emoji.trim()] = Math.floor(n);
    }
  }
  /** @type {string[]} */
  const recentReactIds = [];
  if (Array.isArray(record.r)) {
    for (const id of record.r) {
      if (isReactId(id) && !recentReactIds.includes(id)) recentReactIds.push(id);
    }
  }
  return {
    reactions,
    recentReactIds:
      recentReactIds.length > MAX_RECENT_REACT_IDS
        ? recentReactIds.slice(recentReactIds.length - MAX_RECENT_REACT_IDS)
        : recentReactIds
  };
}

/**
 * Fold unfolded react rows into message counts. A reactId already on the
 * message is a no-op, so a later poll does not count it twice.
 * @param {Array<{ id: string, reactions?: Record<string, number>, recentReactIds?: string[] }>} messages
 * @param {Array<{ targetId: string, emoji: string, delta: number, reactId: string }>} events
 */
export function applyReactionEvents(messages, events) {
  /** @type {Map<string, { reactions: Record<string, number>, recentReactIds: string[] }>} */
  const byId = new Map();
  for (const message of messages) {
    if (!message.reactions) message.reactions = {};
    if (!message.recentReactIds) message.recentReactIds = [];
    byId.set(
      message.id,
      /** @type {{ reactions: Record<string, number>, recentReactIds: string[] }} */ (message)
    );
  }
  for (const event of events) {
    const message = byId.get(event.targetId);
    if (!message || !isReactId(event.reactId)) continue;
    if (message.recentReactIds.includes(event.reactId)) continue;
    if (!isReactionEmoji(event.emoji)) continue;
    if (event.delta !== 1 && event.delta !== -1) continue;
    const emoji = event.emoji.trim();
    const count = message.reactions[emoji] || 0;
    if (
      event.delta > 0 &&
      count <= 0 &&
      Object.keys(message.reactions).length >= MAX_DISTINCT_REACTIONS
    ) {
      pushRecent(message, event.reactId);
      continue;
    }
    const next = count + event.delta;
    if (next <= 0) delete message.reactions[emoji];
    else message.reactions[emoji] = next;
    pushRecent(message, event.reactId);
  }
}

/**
 * @param {{ recentReactIds: string[] }} message
 * @param {string} reactId
 */
function pushRecent(message, reactId) {
  message.recentReactIds.push(reactId);
  if (message.recentReactIds.length > MAX_RECENT_REACT_IDS) {
    message.recentReactIds.splice(0, message.recentReactIds.length - MAX_RECENT_REACT_IDS);
  }
}

/**
 * @param {Array<{ recentReactIds?: string[] }>} messages
 * @returns {Set<string>}
 */
export function seenReactIds(messages) {
  /** @type {Set<string>} */
  const seen = new Set();
  for (const message of messages) {
    for (const id of message.recentReactIds || []) seen.add(id);
  }
  return seen;
}

/**
 * @typedef {{
 *   id: string,
 *   reactions?: Record<string, number>,
 *   recentReactIds?: string[]
 * }} ReactionMessage
 */

/**
 * @typedef {{
 *   submit: (message: { targetId: string, emoji: string, delta: 1|-1, reactId: string }) => Promise<void>,
 *   setStatus: (msg: string, isError?: boolean) => void,
 *   onChange: () => void,
 *   foldLocally?: boolean
 * }} ChatReactionDeps
 */

/**
 * @param {ChatReactionDeps} deps
 */
export function createChatReactions(deps) {
  /** @type {Map<string, { messageId: string, emoji: string, delta: 1|-1, reactId: string, at: number }>} */
  const pending = new Map();
  /** @type {Map<string, string>} */
  const retryIds = new Map();
  /** @type {string|null} */
  let openMessageId = null;

  function loadMine() {
    try {
      const raw = localStorage.getItem(REACTED_KEY);
      if (!raw) return {};
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch {
      return {};
    }
  }

  /**
   * @param {Record<string, Record<string, string>>} mine
   */
  function saveMine(mine) {
    try {
      localStorage.setItem(REACTED_KEY, JSON.stringify(mine));
    } catch {
      /* private mode — the highlight just won't stick */
    }
  }

  /**
   * @param {string} messageId
   * @param {string} emoji
   */
  function mineHas(messageId, emoji) {
    const bucket = loadMine()[messageId];
    return Boolean(bucket && typeof bucket === 'object' && typeof bucket[emoji] === 'string');
  }

  /**
   * @param {string} messageId
   * @param {string} emoji
   * @param {string|null} reactId
   */
  function setMine(messageId, emoji, reactId) {
    const mine = loadMine();
    const bucket =
      mine[messageId] && typeof mine[messageId] === 'object' ? { ...mine[messageId] } : {};
    if (reactId) bucket[emoji] = reactId;
    else delete bucket[emoji];
    if (Object.keys(bucket).length) mine[messageId] = bucket;
    else delete mine[messageId];
    saveMine(mine);
  }

  /**
   * @param {ReactionMessage} message
   * @returns {Record<string, number>}
   */
  function displayReactions(message) {
    /** @type {Record<string, number>} */
    const out = { ...(message.reactions || {}) };
    for (const item of pending.values()) {
      if (item.messageId !== message.id) continue;
      const next = (out[item.emoji] || 0) + item.delta;
      if (next <= 0) delete out[item.emoji];
      else out[item.emoji] = next;
    }
    return out;
  }

  /**
   * @param {ReactionMessage} message
   * @param {string} emoji
   */
  function isPending(message, emoji) {
    for (const item of pending.values()) {
      if (item.messageId === message.id && item.emoji === emoji) return true;
    }
    return false;
  }

  /**
   * @param {ReactionMessage} message
   */
  function signature(message) {
    const entries = reactionEntries(displayReactions(message))
      .map(([emoji, count]) => `${emoji}${count}`)
      .join('|');
    const mine = loadMine()[message.id];
    const mineKey = mine && typeof mine === 'object' ? Object.keys(mine).sort().join(',') : '';
    const pendingKey = [...pending.values()]
      .filter((item) => item.messageId === message.id)
      .map((item) => `${item.emoji}${item.delta}`)
      .join(',');
    return `${entries}#${mineKey}#${pendingKey}#${openMessageId === message.id ? 'open' : ''}`;
  }

  /**
   * @param {Set<string>|Iterable<string>} seenIds
   */
  function reconcile(seenIds) {
    const seen = seenIds instanceof Set ? seenIds : new Set(seenIds);
    const now = Date.now();
    for (const [id, item] of pending) {
      if (seen.has(item.reactId) || now - item.at >= PENDING_TTL_MS) pending.delete(id);
    }
  }

  function mintReactId() {
    return `react-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  }

  /**
   * @param {ReactionMessage} message
   * @param {string} emoji
   * @param {{ toggle?: boolean }} [opts]
   */
  async function react(message, emoji, opts = {}) {
    const normalized = typeof emoji === 'string' ? emoji.trim() : '';
    if (!isReactionEmoji(normalized)) {
      deps.setStatus("That's not an emoji", true);
      return;
    }
    if (mineHas(message.id, normalized) && opts.toggle === false) return;
    if (isPending(message, normalized)) return;

    const already = mineHas(message.id, normalized);
    const delta = already ? -1 : 1;
    const shown = displayReactions(message);
    if (
      delta > 0 &&
      (shown[normalized] || 0) <= 0 &&
      Object.keys(shown).length >= MAX_DISTINCT_REACTIONS
    ) {
      deps.setStatus('This message already has 12 reactions', true);
      return;
    }

    const retryKey = `${message.id}\n${normalized}\n${delta}`;
    const reactId = retryIds.get(retryKey) || mintReactId();
    retryIds.set(retryKey, reactId);
    pending.set(reactId, {
      messageId: message.id,
      emoji: normalized,
      delta,
      reactId,
      at: Date.now()
    });
    setMine(message.id, normalized, delta > 0 ? reactId : null);
    openMessageId = null;
    deps.onChange();

    try {
      await deps.submit({ targetId: message.id, emoji: normalized, delta, reactId });
      retryIds.delete(retryKey);
      if (deps.foldLocally) {
        reconcile([reactId]);
        deps.onChange();
      }
    } catch (err) {
      console.error(err);
      pending.delete(reactId);
      setMine(message.id, normalized, delta > 0 ? null : reactId);
      deps.onChange();
      deps.setStatus(
        err instanceof ReactionSubmitError ? err.message : "Couldn't add your reaction — try again",
        true
      );
    }
  }

  /**
   * @param {ReactionMessage} message
   * @returns {HTMLElement}
   */
  function renderControls(message) {
    const bar = document.createElement('div');
    bar.className = 'live-chat__reacts';
    bar.addEventListener('pointerdown', (event) => event.stopPropagation());

    const shown = displayReactions(message);
    for (const [emoji, count] of reactionEntries(shown)) {
      bar.append(renderChip(message, emoji, count));
    }

    const add = document.createElement('button');
    add.type = 'button';
    add.className = 'live-chat__react-add';
    add.textContent = '☺+';
    add.setAttribute('aria-label', 'Add a reaction');
    add.setAttribute('aria-expanded', openMessageId === message.id ? 'true' : 'false');
    add.addEventListener('click', () => {
      openMessageId = openMessageId === message.id ? null : message.id;
      deps.onChange();
      if (openMessageId === message.id && typeof globalThis.requestAnimationFrame === 'function') {
        globalThis.requestAnimationFrame(() => {
          const escape = globalThis.CSS?.escape || ((value) => value);
          const field = document.querySelector(
            `[data-id="${escape(message.id)}"] .live-chat__react-custom`
          );
          if (field instanceof HTMLInputElement) field.focus();
        });
      }
    });
    bar.append(add);

    if (openMessageId === message.id) bar.append(renderTray(message));
    return bar;
  }

  /**
   * @param {ReactionMessage} message
   * @param {string} emoji
   * @param {number} count
   */
  function renderChip(message, emoji, count) {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'live-chat__react';
    if (mineHas(message.id, emoji)) chip.classList.add('is-mine');
    if (isPending(message, emoji)) chip.classList.add('is-pending');
    chip.setAttribute('aria-pressed', mineHas(message.id, emoji) ? 'true' : 'false');
    chip.setAttribute('aria-label', `${emoji} ${count}`);

    const glyph = document.createElement('span');
    glyph.className = 'live-chat__react-emoji';
    glyph.textContent = emoji;
    const num = document.createElement('span');
    num.className = 'live-chat__react-count';
    num.textContent = formatReactionCount(count);
    chip.append(glyph, num);
    chip.addEventListener('click', () => {
      void react(message, emoji);
    });
    return chip;
  }

  /**
   * @param {ReactionMessage} message
   */
  function renderTray(message) {
    const tray = document.createElement('div');
    tray.className = 'live-chat__react-tray';

    const quick = document.createElement('div');
    quick.className = 'live-chat__react-quick';
    for (const emoji of QUICK_EMOJI) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'live-chat__react-quick-btn';
      if (mineHas(message.id, emoji)) button.classList.add('is-mine');
      button.textContent = emoji;
      button.setAttribute('aria-label', `React with ${emoji}`);
      button.addEventListener('click', () => {
        void react(message, emoji);
      });
      quick.append(button);
    }

    const field = document.createElement('input');
    field.type = 'text';
    field.className = 'live-chat__react-custom';
    field.maxLength = MAX_EMOJI_UNITS;
    field.placeholder = 'Or type an emoji';
    field.setAttribute('aria-label', 'Type an emoji');
    field.autocomplete = 'off';
    field.enterKeyHint = 'send';
    for (const type of ['keydown', 'keyup', 'keypress']) {
      field.addEventListener(type, (event) => event.stopPropagation());
    }

    const commit = () => {
      const value = field.value.trim();
      if (!value) return;
      if (!isReactionEmoji(value)) {
        deps.setStatus("That's not an emoji", true);
        return;
      }
      field.value = '';
      void react(message, value, { toggle: false });
    };
    field.addEventListener('input', () => {
      if (isReactionEmoji(field.value.trim())) commit();
    });
    field.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        commit();
      }
    });

    tray.append(quick, field);
    return tray;
  }

  return { renderControls, reconcile, signature, displayReactions, react };
}
