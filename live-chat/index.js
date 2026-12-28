/**
 * Live chat panel — reusable floating overlay (desktop only).
 *
 * Usage:
 *   import { mountLiveChat } from '/live-chat/index.js';
 *   mountLiveChat({ room: 'doom' });
 */

import { CONFIG, isConfigured, messagesTabForRoom } from './config.js';
import { fetchTab, isEnabledCell, parseMessages, parseReactionEvents } from './gviz.js';
import {
  applyReactionEvents,
  createChatReactions,
  encodeReactionPayload,
  ReactionSubmitError,
  seenReactIds
} from './reactions.js';
import { generateNick, loadStoredNick, sanitizeNick, storeNick, validateNick } from './nick.js';
import {
  assertChatTextSafe,
  canRunClientToxicity,
  preloadTextModel,
  validateMessageShape
} from './moderate.js';
import { chatTimeStamp, formatChatTime, formatChatTimeTitle, localTimeZoneLabel } from './time.js';

/**
 * @typedef {import('./gviz.js').ChatMessage} ChatMessage
 */

function isDesktop() {
  try {
    if (
      window.__WATCH_TV__ ||
      document.documentElement.dataset.shell === 'android-tv' ||
      new URLSearchParams(location.search).get('tv') === '1'
    ) {
      return false;
    }
    if (window.matchMedia('(max-width: 768px)').matches) return false;
    if (
      window.matchMedia('(pointer: coarse)').matches &&
      window.matchMedia('(hover: none)').matches
    ) {
      return false;
    }
  } catch {
    // Ignore.
  }
  return true;
}

/** @param {EventTarget|null|undefined} el */
function isLiveChatField(el) {
  return !!(el && /** @type {Element} */ (el).closest?.('.live-chat input, .live-chat textarea'));
}

/**
 * UZDoom/Emscripten registers window/document key handlers that call
 * preventDefault() when WASM returns true — that blocks typing in inputs.
 * Wrap those listeners (once) so they no-op while a live-chat field is focused.
 * Must run before the engine attaches its handlers (mount is at page load).
 */
let keyboardGuardInstalled = false;
function installKeyboardGuard() {
  if (keyboardGuardInstalled) return;
  keyboardGuardInstalled = true;

  /** @type {WeakMap<EventListenerOrEventListenerObject, EventListener>} */
  const wrapMap = new WeakMap();
  const origAdd = EventTarget.prototype.addEventListener;
  const origRemove = EventTarget.prototype.removeEventListener;
  const keyTypes = new Set(['keydown', 'keyup', 'keypress']);

  /** @param {EventTarget} target */
  function shouldWrapTarget(target) {
    return (
      target === window ||
      target === document ||
      target === document.documentElement ||
      target === document.body ||
      (target instanceof Element && target.id === 'canvas')
    );
  }

  EventTarget.prototype.addEventListener = function (type, listener, options) {
    if (!keyTypes.has(type) || !listener || !shouldWrapTarget(this)) {
      return origAdd.call(this, type, listener, options);
    }
    let wrapped = wrapMap.get(listener);
    if (!wrapped) {
      wrapped = function (e) {
        if (
          isLiveChatField(document.activeElement) ||
          isLiveChatField(/** @type {Node} */ (e.target))
        ) {
          return;
        }
        if (typeof listener === 'function') return listener.call(this, e);
        return listener.handleEvent(e);
      };
      wrapMap.set(listener, wrapped);
    }
    return origAdd.call(this, type, wrapped, options);
  };

  EventTarget.prototype.removeEventListener = function (type, listener, options) {
    const wrapped = listener ? wrapMap.get(listener) : null;
    return origRemove.call(this, type, wrapped || listener, options);
  };

  // Belt-and-suspenders: ignore preventDefault on keys while chatting.
  const origPD = Event.prototype.preventDefault;
  Event.prototype.preventDefault = function () {
    if (
      keyTypes.has(this.type) &&
      (isLiveChatField(document.activeElement) ||
        isLiveChatField(/** @type {Node} */ (this.target)))
    ) {
      return;
    }
    return origPD.call(this);
  };
}

function releaseGameKeyboard() {
  try {
    if (document.pointerLockElement) document.exitPointerLock();
  } catch {
    // Ignore.
  }
  try {
    const canvas = document.getElementById('canvas');
    if (canvas && typeof canvas.blur === 'function') canvas.blur();
  } catch {
    // Ignore.
  }
}

function getUuid() {
  try {
    let id = localStorage.getItem(CONFIG.uuidKey);
    if (id && /^[0-9a-f-]{36}$/i.test(id)) return id;
    id =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
            const r = (Math.random() * 16) | 0;
            const v = c === 'x' ? r : (r & 0x3) | 0x8;
            return v.toString(16);
          });
    localStorage.setItem(CONFIG.uuidKey, id);
    return id;
  } catch {
    return `ephemeral-${Date.now()}`;
  }
}

function loadOpenPref() {
  try {
    const v = localStorage.getItem(CONFIG.openKey);
    if (v === '1') return true;
    if (v === '0') return false;
  } catch {
    // Ignore.
  }
  return false; // default minimized
}

function storeOpenPref(open) {
  try {
    localStorage.setItem(CONFIG.openKey, open ? '1' : '0');
  } catch {
    // Ignore.
  }
}

function demoKey(room) {
  return CONFIG.demoKeyPrefix + room;
}

/** @param {string} room */
function loadDemoMessages(room) {
  try {
    const raw = localStorage.getItem(demoKey(room));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

/** @param {string} room @param {ChatMessage[]} messages */
function saveDemoMessages(room, messages) {
  try {
    const trimmed = messages.slice(-CONFIG.maxMessagesPerRoom);
    localStorage.setItem(demoKey(room), JSON.stringify(trimmed));
  } catch {
    // Ignore.
  }
}

function newMsgId() {
  return (
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : String(Date.now()) + '-' + Math.random().toString(16).slice(2)
  ).slice(0, 36);
}

/**
 * @param {object} opts
 * @param {string} opts.room
 * @param {boolean} [opts.toggle] Keep the chip visible and let it open and close the panel.
 * @returns {{ destroy: () => void } | null}
 */
export function mountLiveChat(opts = {}) {
  const room = String(opts.room || 'default').trim() || 'default';
  const toggle = !!opts.toggle;
  if (!isDesktop()) return null;

  installKeyboardGuard();

  const configured = isConfigured();
  /** @type {ChatMessage[]} */
  let messages = configured ? [] : loadDemoMessages(room);
  // Optimistic on: show chip immediately. Meta!A1 FALSE is the kill switch
  // (only applied after a successful gviz read — fetch failure must not hide UI).
  let enabled = true;
  let open = loadOpenPref();
  let nick = loadStoredNick();
  let lastSendAt = 0;
  let burstUntil = 0;
  let pollTimer = 0;
  let metaNextAt = 0;
  let destroyed = false;
  let stickToBottom = true;
  // Unread badge: IDs the reader has seen. Null until the first load while closed.
  let messagesLoaded = false;
  /** @type {Set<string> | null} */
  let readIds = null;
  let unreadCount = 0;

  const root = document.createElement('div');
  root.className = toggle ? 'live-chat live-chat--toggle' : 'live-chat';
  root.dataset.room = room;
  root.hidden = false;
  root.innerHTML = `
    <button type="button" class="live-chat__chip" aria-label="Open live chat">Chat<span class="live-chat__badge" hidden></span></button>
    <section class="live-chat__panel" aria-label="Live chat" hidden>
      <header class="live-chat__header">
        <div class="live-chat__title">Live chat<span class="live-chat__tz"></span></div>
        <button type="button" class="live-chat__min" aria-label="Minimize chat">−</button>
      </header>
      <div class="live-chat__demo" hidden>Demo mode — wire Form/Sheet to go live</div>
      <div class="live-chat__feed" role="log" aria-live="polite"></div>
      <div class="live-chat__nick-row">
        <label class="live-chat__nick-label" for="live-chat-nick">Name</label>
        <input id="live-chat-nick" class="live-chat__nick" type="text" maxlength="${CONFIG.maxNickChars}" autocomplete="nickname" spellcheck="false" />
        <button type="button" class="live-chat__regen" title="New name">↻</button>
      </div>
      <form class="live-chat__compose" autocomplete="off">
        <input type="text" name="website" class="live-chat__honeypot" tabindex="-1" autocomplete="off" aria-hidden="true" />
        <input class="live-chat__input" type="text" maxlength="${CONFIG.maxMessageChars}" placeholder="Say something…" />
        <button type="submit" class="live-chat__send" aria-label="Send">
          <span class="live-chat__send-label">Send</span>
          <span class="live-chat__spinner" hidden aria-hidden="true"></span>
        </button>
      </form>
      <p class="live-chat__status" role="status"></p>
    </section>
  `;

  document.body.appendChild(root);

  const tzEl = /** @type {HTMLElement} */ (root.querySelector('.live-chat__tz'));
  const tzLabel = localTimeZoneLabel();
  if (tzLabel) {
    tzEl.textContent = tzLabel;
    tzEl.title = 'Times are shown in your local time zone';
  }

  const chip = /** @type {HTMLButtonElement} */ (root.querySelector('.live-chat__chip'));
  const badge = /** @type {HTMLElement} */ (root.querySelector('.live-chat__badge'));
  const panel = /** @type {HTMLElement} */ (root.querySelector('.live-chat__panel'));
  const feed = /** @type {HTMLElement} */ (root.querySelector('.live-chat__feed'));
  const demoBanner = /** @type {HTMLElement} */ (root.querySelector('.live-chat__demo'));
  const nickInput = /** @type {HTMLInputElement} */ (root.querySelector('.live-chat__nick'));
  const regenBtn = /** @type {HTMLButtonElement} */ (root.querySelector('.live-chat__regen'));
  const form = /** @type {HTMLFormElement} */ (root.querySelector('.live-chat__compose'));
  const input = /** @type {HTMLInputElement} */ (root.querySelector('.live-chat__input'));
  const honeypot = /** @type {HTMLInputElement} */ (root.querySelector('.live-chat__honeypot'));
  const statusEl = /** @type {HTMLElement} */ (root.querySelector('.live-chat__status'));
  const minBtn = /** @type {HTMLButtonElement} */ (root.querySelector('.live-chat__min'));
  const sendBtn = /** @type {HTMLButtonElement} */ (root.querySelector('.live-chat__send'));
  const sendLabel = /** @type {HTMLElement} */ (root.querySelector('.live-chat__send-label'));
  const sendSpinner = /** @type {HTMLElement} */ (root.querySelector('.live-chat__spinner'));

  demoBanner.hidden = configured;
  let sending = false;

  function setStatus(text, { busy = false } = {}) {
    statusEl.textContent = text || '';
    statusEl.classList.toggle('live-chat__status--busy', busy && !!text);
  }

  const reactions = createChatReactions({
    foldLocally: !configured,
    submit: async ({ targetId, emoji, delta, reactId }) => {
      if (!configured) {
        const msg = messages.find((item) => item.id === targetId);
        if (!msg) throw new ReactionSubmitError("Couldn't add your reaction — try again");
        applyReactionEvents([msg], [{ targetId, emoji, delta, reactId }]);
        saveDemoMessages(room, messages);
        return;
      }
      const name = sanitizeNick(nickInput.value || nick || '');
      const nickErr = validateNick(name);
      if (nickErr) throw new ReactionSubmitError(nickErr);
      await postReaction(targetId, emoji, delta, reactId, name);
    },
    setStatus: (msg) => setStatus(msg),
    onChange: () => renderFeed()
  });

  /** @param {boolean} on @param {string} [label] */
  function setSending(on, label) {
    sending = on;
    form.classList.toggle('live-chat--sending', on);
    sendBtn.disabled = on;
    input.disabled = on;
    sendLabel.hidden = on;
    sendSpinner.hidden = !on;
    if (on) {
      setStatus(label || 'Sending…', { busy: true });
    }
  }

  /**
   * Unread = messages that arrived while the panel was closed. While open, the
   * reader sees everything; on close, the messages on screen become the baseline.
   */
  function refreshUnread() {
    if (messagesLoaded && (open || !readIds)) {
      readIds = new Set(messages.map((m) => m.id));
    }
    unreadCount = open || !readIds ? 0 : messages.filter((m) => !readIds?.has(m.id)).length;
    badge.hidden = unreadCount === 0;
    badge.textContent = unreadCount > 99 ? '99+' : String(unreadCount);
    let label = open ? 'Close live chat' : 'Open live chat';
    if (!open && unreadCount) label += `, ${unreadCount} unread`;
    chip.setAttribute('aria-label', label);
  }

  function applyOpen() {
    panel.hidden = !open;
    chip.hidden = toggle ? false : open;
    chip.setAttribute('aria-expanded', open ? 'true' : 'false');
    storeOpenPref(open);
    if (!open) readIds = null;
    refreshUnread();
    if (open) {
      preloadTextModel();
      schedulePoll(true);
      if (stickToBottom) feed.scrollTop = feed.scrollHeight;
    }
  }

  function colorFor(name) {
    let h = 0;
    const s = String(name || '');
    for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
    return `hsl(${h % 360} 55% 62%)`;
  }

  /**
   * A poll can replace a message we already timed (our own send, or a previous
   * read that had a clock) with a date-only sheet cell. Keep the clock we have.
   * @param {ChatMessage[]} incoming
   * @returns {ChatMessage[]}
   */
  function keepKnownTimes(incoming) {
    /** @type {Map<string, number>} */
    const known = new Map();
    for (const m of messages) {
      if (m.hasTime !== false) known.set(m.id, m.ts);
    }
    return incoming.map((m) => {
      if (m.hasTime !== false) return m;
      const ts = known.get(m.id);
      if (ts == null) return m;
      return { ...m, ts, hasTime: true };
    });
  }

  let feedSig = '';
  function renderFeed() {
    const sig = messages
      .map(
        (m) =>
          `${m.id}\t${m.name}\t${m.message}\t${m.ts}\t${
            m.hasTime !== false ? 1 : 0
          }\t${reactions.signature(m)}`
      )
      .join('\n');
    if (sig === feedSig && feed.childElementCount) return;
    feedSig = sig;

    const frag = document.createDocumentFragment();
    for (const m of messages) {
      const hasTime = m.hasTime !== false;
      const row = document.createElement('div');
      row.className = 'live-chat__msg';
      row.dataset.id = m.id;
      const line = document.createElement('div');
      line.className = 'live-chat__line';
      const body = document.createElement('div');
      body.className = 'live-chat__body';
      const who = document.createElement('span');
      who.className = 'live-chat__who';
      who.style.color = colorFor(m.name);
      who.textContent = m.name;
      const text = document.createElement('span');
      text.className = 'live-chat__text';
      text.textContent = m.message;
      body.append(who, document.createTextNode(' '), text);
      line.append(body);
      const label = formatChatTime(m.ts, { hasTime });
      if (label) {
        const when = document.createElement('time');
        when.className = 'live-chat__time';
        when.dateTime = chatTimeStamp(m.ts, hasTime);
        when.textContent = label;
        const title = formatChatTimeTitle(m.ts, { hasTime });
        if (title) when.title = title;
        line.append(when);
      }
      row.append(line, reactions.renderControls(m));
      frag.appendChild(row);
    }
    feed.replaceChildren(frag);
    if (stickToBottom) feed.scrollTop = feed.scrollHeight;
  }

  feed.addEventListener('scroll', () => {
    stickToBottom = feed.scrollHeight - feed.scrollTop - feed.clientHeight < 48;
  });

  async function ensureNick() {
    if (nick) {
      nickInput.value = nick;
      return;
    }
    nickInput.value = '…';
    nickInput.disabled = true;
    regenBtn.disabled = true;
    try {
      nick = storeNick(await generateNick());
      nickInput.value = nick;
    } finally {
      nickInput.disabled = false;
      regenBtn.disabled = false;
    }
  }

  async function refreshMeta() {
    if (!configured) {
      enabled = true;
      root.hidden = false;
      return;
    }
    try {
      const table = await fetchTab(CONFIG.metaTab);
      const cell = table.rows[0]?.[0];
      enabled = isEnabledCell(cell);
      root.hidden = !enabled;
      if (!enabled) {
        open = false;
        applyOpen();
      }
    } catch (err) {
      // Keep showing chat if Meta is unreachable (adblock / slow gviz).
      console.warn('Live chat Meta read failed — leaving UI visible', err);
    }
  }

  async function refreshMessages() {
    if (!enabled) return;
    if (!configured) {
      messages = loadDemoMessages(room);
      messagesLoaded = true;
      refreshUnread();
      renderFeed();
      return;
    }
    try {
      // headers=1: a text timestamp column otherwise comes back unlabeled,
      // and every row is dropped because no "message" column is found.
      const table = await fetchTab(messagesTabForRoom(room), { headers: 1 });
      const incoming = keepKnownTimes(parseMessages(table, room)).slice(-CONFIG.maxMessagesPerRoom);
      applyReactionEvents(incoming, parseReactionEvents(table, room));
      reactions.reconcile(seenReactIds(incoming));
      messages = incoming;
      messagesLoaded = true;
      refreshUnread();
      renderFeed();
    } catch (err) {
      console.warn('Live chat Messages read failed', err);
    }
  }

  function nextPollMs() {
    if (!open) return CONFIG.pollMinimizedMs;
    if (Date.now() < burstUntil) return CONFIG.pollBurstMs;
    return CONFIG.pollOpenMs;
  }

  function schedulePoll(immediate) {
    if (destroyed) return;
    clearTimeout(pollTimer);
    const run = async () => {
      if (destroyed) return;
      const now = Date.now();
      if (now >= metaNextAt) {
        metaNextAt = now + CONFIG.metaPollEveryMs;
        await refreshMeta();
      }
      if (enabled) await refreshMessages();
      pollTimer = window.setTimeout(run, nextPollMs());
    };
    pollTimer = window.setTimeout(run, immediate ? 0 : nextPollMs());
  }

  /**
   * @param {string} text
   * @param {string} name
   * @param {string} id
   */
  /**
   * @param {string} targetId
   * @param {string} emoji
   * @param {1|-1} delta
   * @param {string} reactId
   * @param {string} name
   */
  function postReaction(targetId, emoji, delta, reactId, name) {
    const payload = encodeReactionPayload(targetId, emoji, delta);
    if (payload.length > CONFIG.maxMessageChars) {
      return Promise.reject(new ReactionSubmitError("Couldn't add your reaction — try again"));
    }
    const body = new URLSearchParams();
    body.set(CONFIG.entryIds.uuid, getUuid());
    body.set(CONFIG.entryIds.room, room);
    body.set(CONFIG.entryIds.name, name);
    body.set(CONFIG.entryIds.message, payload);
    body.set(CONFIG.entryIds.honeypot, honeypot.value || '');
    body.set(CONFIG.entryIds.id, reactId);
    return fetch(CONFIG.formActionUrl, {
      method: 'POST',
      mode: 'no-cors',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body
    }).then(() => {});
  }

  function postForm(text, name, id) {
    if (!configured) return;
    const body = new URLSearchParams();
    body.set(CONFIG.entryIds.uuid, getUuid());
    body.set(CONFIG.entryIds.room, room);
    body.set(CONFIG.entryIds.name, name);
    body.set(CONFIG.entryIds.message, text);
    body.set(CONFIG.entryIds.honeypot, honeypot.value || '');
    body.set(CONFIG.entryIds.id, id);
    fetch(CONFIG.formActionUrl, {
      method: 'POST',
      mode: 'no-cors',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body
    }).catch(() => {});
  }

  chip.addEventListener('click', () => {
    open = toggle ? !open : true;
    applyOpen();
    if (open) input.focus();
  });
  minBtn.addEventListener('click', () => {
    open = false;
    applyOpen();
  });

  regenBtn.addEventListener('click', async () => {
    setStatus('');
    regenBtn.disabled = true;
    try {
      nick = storeNick(await generateNick());
      nickInput.value = nick;
    } finally {
      regenBtn.disabled = false;
    }
  });

  nickInput.addEventListener('change', () => {
    const cleaned = sanitizeNick(nickInput.value);
    const err = validateNick(cleaned);
    if (err) {
      setStatus(err);
      nickInput.value = nick || '';
      return;
    }
    nick = storeNick(cleaned);
    nickInput.value = nick;
    setStatus('');
  });

  // Keep key events in the chat fields; release pointer-lock so the game
  // does not keep eating WASD / preventDefault while typing.
  for (const el of [nickInput, input]) {
    el.addEventListener('focus', releaseGameKeyboard);
    for (const type of ['keydown', 'keyup', 'keypress']) {
      el.addEventListener(type, (e) => e.stopPropagation());
    }
  }

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (honeypot.value) return;
    if (!enabled || sending) return;

    const text = input.value.trim();
    const name = sanitizeNick(nickInput.value || nick || '');
    const nickErr = validateNick(name);
    if (nickErr) {
      setStatus(nickErr);
      return;
    }
    const shapeErr = validateMessageShape(text);
    if (shapeErr) {
      setStatus(shapeErr);
      return;
    }

    const now = Date.now();
    if (now - lastSendAt < CONFIG.minSendGapMs) {
      setStatus('Slow down a sec…');
      return;
    }

    const waitLabel = canRunClientToxicity() ? 'Checking text…' : 'Sending…';
    setSending(true, waitLabel);
    try {
      await assertChatTextSafe(name, 'nick');
      await assertChatTextSafe(text, 'message');
    } catch (err) {
      setSending(false);
      setStatus(err instanceof Error ? err.message : 'Blocked');
      return;
    }

    nick = storeNick(name);
    nickInput.value = nick;
    const id = newMsgId();
    /** @type {ChatMessage} */
    const optimistic = {
      id,
      ts: now,
      hasTime: true,
      uuid: getUuid(),
      room,
      name: nick,
      message: text,
      reactions: {},
      recentReactIds: []
    };

    lastSendAt = now;
    burstUntil = now + CONFIG.pollBurstForMs;
    input.value = '';

    if (!configured) {
      messages = [...messages, optimistic].slice(-CONFIG.maxMessagesPerRoom);
      saveDemoMessages(room, messages);
      renderFeed();
    } else {
      // Optimistic append until next poll / Apps Script drain.
      if (!messages.some((m) => m.id === id)) {
        messages = [...messages, optimistic].slice(-CONFIG.maxMessagesPerRoom);
        renderFeed();
      }
      postForm(text, nick, id);
    }
    setSending(false);
    setStatus('');
    schedulePoll(true);
  });

  function syncChromeVisibility() {
    const fs = !!document.fullscreenElement;
    const moddb = document.body.classList.contains('moddb-open');
    root.classList.toggle('live-chat--chrome-hidden', fs || moddb);
  }

  document.addEventListener('fullscreenchange', syncChromeVisibility);
  const moddbObs = new MutationObserver(syncChromeVisibility);
  moddbObs.observe(document.body, { attributes: true, attributeFilter: ['class'] });

  // Boot
  applyOpen();
  ensureNick().then(() => {
    renderFeed();
    metaNextAt = 0;
    schedulePoll(true);
  });

  return {
    destroy() {
      destroyed = true;
      clearTimeout(pollTimer);
      document.removeEventListener('fullscreenchange', syncChromeVisibility);
      moddbObs.disconnect();
      root.remove();
    }
  };
}
