/**
 * Emoji reactions for Posts.
 * Counts live on the post. This module owns the validator, the tray,
 * the optimistic count, and which emoji this browser already used.
 */

import { once } from '../shared/lazy.js';

export const QUICK_EMOJI = ['👍', '👎', '❤️', '😂', '🎉', '🤔'];
/** @type {Record<string, string>} */
export const QUICK_EMOJI_NAMES = {
  '👍': 'thumbs up',
  '👎': 'thumbs down',
  '❤️': 'red heart',
  '😂': 'face with tears of joy',
  '🎉': 'party popper',
  '🤔': 'thinking face'
};
/** Search, frequently used, and category tabs: emoji-picker-element, defines <emoji-picker>. */
export const EMOJI_PICKER_URL = 'https://cdn.jsdelivr.net/npm/emoji-picker-element@1.30.0/index.js';
/** The picker's own default is a `^1` range; pin the data too. */
export const EMOJI_DATA_URL =
  'https://cdn.jsdelivr.net/npm/emoji-picker-element-data@1.9.0/en/emojibase/data.json';

/** @param {string} emoji */
function emojiNameKey(emoji) {
  return emoji.trim().replace(/\uFE0F/g, '');
}

/** @type {Map<string, string>} */
const emojiNames = new Map(
  Object.entries(QUICK_EMOJI_NAMES).map(([emoji, name]) => [emojiNameKey(emoji), name])
);

/**
 * Look up a known emoji name synchronously (quick emoji or already-loaded data).
 * @param {string} emoji
 * @returns {string|null}
 */
export function getEmojiName(emoji) {
  return emojiNames.get(emojiNameKey(emoji)) || null;
}

/**
 * Index emojibase-format records (`{ emoji, annotation, skins }`) into the
 * shared emoji name map.
 * @param {unknown} data
 */
export function indexEmojiData(data) {
  if (!Array.isArray(data)) return emojiNames;
  for (const item of data) {
    if (!item || typeof item !== 'object') continue;
    const record = /** @type {{ emoji?: unknown, annotation?: unknown, skins?: unknown }} */ (item);
    if (typeof record.annotation !== 'string' || !record.annotation) continue;
    if (typeof record.emoji === 'string' && record.emoji) {
      emojiNames.set(emojiNameKey(record.emoji), record.annotation);
    }
    if (Array.isArray(record.skins)) {
      for (const skin of record.skins) {
        if (skin && typeof skin === 'object' && typeof skin.emoji === 'string' && skin.emoji) {
          emojiNames.set(emojiNameKey(skin.emoji), record.annotation);
        }
      }
    }
  }
  return emojiNames;
}

/**
 * Lazily fetch the pinned emojibase dataset and populate the name lookup map.
 * Uses `once` so a failed fetch retries on the next call.
 */
export const loadEmojiNames = once(async () => {
  const response = await fetch(EMOJI_DATA_URL);
  if (!response.ok) throw new Error(`Emoji data ${response.status}`);
  return indexEmojiData(await response.json());
});

/**
 * Attach a hover/focus tooltip (`data-tooltip`) with the emoji's name. Quick
 * emoji get their tooltip immediately; any other emoji loads the pinned
 * dataset once and populates `data-tooltip` as soon as it resolves.
 * @param {HTMLElement} element
 * @param {string} emoji
 * @param {() => Promise<Map<string, string>>} [loader]
 */
export function applyEmojiTooltip(element, emoji, loader = loadEmojiNames) {
  const known = getEmojiName(emoji);
  if (known) {
    element.dataset.tooltip = known;
    return;
  }
  loader().then(
    (map) => {
      const name = map.get(emojiNameKey(emoji)) || getEmojiName(emoji);
      if (name && !element.dataset.tooltip) element.dataset.tooltip = name;
    },
    () => {
      /* non-critical: leave tooltip unset if offline */
    }
  );
}
export const MAX_EMOJI_UNITS = 16;
export const MAX_DISTINCT_REACTIONS = 12;
export const MAX_RECENT_REACT_IDS = 40;
export const REACTED_KEY = 'posts-reacted-v1';
/** Drop an unconfirmed tap after this, so a refused submit doesn't stick. */
const PENDING_TTL_MS = 15000;

/**
 * One grapheme emoji: pictographic (with optional modifier / ZWJ run), a flag,
 * or a keycap. Keep the pattern in sync with posts/apps-script.local.gs.
 */
const EMOJI_PATTERN =
  /^(?:\p{Regional_Indicator}{2}|[0-9#*]\uFE0F?\u20E3|\p{Extended_Pictographic}(?:\uFE0F|\p{Emoji_Modifier})?(?:\u200D(?:\p{Extended_Pictographic}|\p{Emoji_Component})(?:\uFE0F|\p{Emoji_Modifier})?)*)$/u;

const REACT_ID_PATTERN = /^[A-Za-z0-9-]{8,64}$/;

/**
 * @param {unknown} value
 * @returns {boolean}
 */
export function isReactionEmoji(value) {
  if (typeof value !== 'string') return false;
  const text = value.trim();
  if (!text || text.length > MAX_EMOJI_UNITS) return false;
  return EMOJI_PATTERN.test(text);
}

export const loadEmojiPicker = once(() => import(EMOJI_PICKER_URL));

/**
 * A "+" button at the end of the quick row, and the emoji picker under the
 * row while it is open. The picker module loads on the first tap.
 * @param {HTMLElement} quick
 * @param {HTMLElement} tray
 * @param {{
 *   moreClass: string,
 *   pickerClass: string,
 *   theme: 'light'|'dark',
 *   float?: boolean,
 *   open: boolean,
 *   setOpen: (open: boolean) => void,
 *   onPick: (emoji: string) => void,
 *   setStatus: (msg: string, isError?: boolean) => void,
 *   loadPicker?: () => Promise<unknown>,
 *   loadEmojiNames?: () => Promise<Map<string, string>>
 * }} opts
 */
export function appendEmojiPicker(quick, tray, opts) {
  const more = document.createElement('button');
  more.type = 'button';
  more.className = opts.moreClass;
  more.setAttribute('aria-label', 'More emoji');
  more.setAttribute('aria-expanded', opts.open ? 'true' : 'false');
  more.addEventListener('click', () => {
    if (opts.open) {
      opts.setOpen(false);
      return;
    }
    more.disabled = true;
    more.setAttribute('aria-busy', 'true');
    (opts.loadPicker || loadEmojiPicker)().then(
      () => opts.setOpen(true),
      (err) => {
        console.error(err);
        more.disabled = false;
        more.removeAttribute('aria-busy');
        opts.setStatus("Emoji didn't load — try again", true);
      }
    );
  });
  quick.append(more);

  if (!opts.open || !document.defaultView?.customElements.get('emoji-picker')) return;
  const picker = document.createElement('emoji-picker');
  picker.className = `${opts.pickerClass} ${opts.theme}`;
  picker.setAttribute('data-source', EMOJI_DATA_URL);
  picker.addEventListener('emoji-click', (event) => {
    const detail = /** @type {CustomEvent<{ unicode?: unknown }>} */ (event).detail;
    if (typeof detail?.unicode === 'string') opts.onPick(detail.unicode);
  });
  for (const type of ['keydown', 'keyup', 'keypress', 'wheel']) {
    picker.addEventListener(type, (event) => event.stopPropagation());
  }
  tray.append(picker);
  attachPickerTooltips(picker, opts.loadEmojiNames);
  if (opts.float) floatPicker(picker, more, () => opts.setOpen(false));
  else focusPickerSearch(picker);
}

/**
 * Show an instant, clamped hover/focus tooltip for every emoji button inside
 * `<emoji-picker>`'s shadow root, using the emojibase annotation name.
 * @param {HTMLElement} picker
 * @param {() => Promise<Map<string, string>>} [loader]
 */
function attachPickerTooltips(picker, loader = loadEmojiNames) {
  const setup = () => {
    const root = picker.shadowRoot;
    if (!root || root.querySelector('.heyming-emoji-tip')) return Boolean(root);

    const style = document.createElement('style');
    style.textContent = `
      :host { position: relative; }
      .heyming-emoji-tip {
        position: absolute;
        top: 0;
        left: 0;
        pointer-events: none;
        padding: 3px 7px;
        border-radius: 5px;
        background: rgba(12, 14, 18, 0.94);
        border: 1px solid rgba(255, 255, 255, 0.16);
        color: #f8fafc;
        font: 500 11px/1.2 system-ui, -apple-system, sans-serif;
        white-space: nowrap;
        z-index: 9999;
        opacity: 0;
        transition: opacity 0.1s ease;
      }
      .heyming-emoji-tip[data-visible='true'] {
        opacity: 1;
      }
    `;
    const tip = document.createElement('div');
    tip.className = 'heyming-emoji-tip';
    tip.setAttribute('aria-hidden', 'true');
    root.append(style, tip);

    loader().catch(() => {
      /* non-critical: falls back to aria-label/title */
    });

    /** @param {HTMLElement} button */
    const labelFor = (button) => {
      const glyph = button.textContent?.trim() || '';
      const fromData = glyph ? getEmojiName(glyph) : null;
      if (fromData) return fromData;
      const raw = (button.getAttribute('title') || button.getAttribute('aria-label') || '').trim();
      if (!raw) return '';
      return raw.split(',')[0].trim();
    };

    /** @param {HTMLElement} button */
    const show = (button) => {
      const text = labelFor(button);
      if (!text) return hide();
      tip.textContent = text;
      tip.dataset.visible = 'true';
      const hostRect = picker.getBoundingClientRect();
      const btnRect = button.getBoundingClientRect();
      const tipW = tip.offsetWidth || 80;
      const tipH = tip.offsetHeight || 20;
      const pad = 4;
      const rawLeft = btnRect.left - hostRect.left + btnRect.width / 2 - tipW / 2;
      const left = Math.max(pad, Math.min(rawLeft, hostRect.width - tipW - pad));
      let top = btnRect.top - hostRect.top - tipH - 6;
      if (top < pad) top = btnRect.bottom - hostRect.top + 6;
      tip.style.left = `${left}px`;
      tip.style.top = `${top}px`;
    };

    const hide = () => {
      tip.dataset.visible = 'false';
    };

    /** @param {Event} event */
    const onEnter = (event) => {
      const target = event.target;
      const button =
        target && typeof (/** @type {Element} */ (target).closest) === 'function'
          ? /** @type {HTMLElement|null} */ (
              /** @type {Element} */ (target).closest('button.emoji')
            )
          : null;
      if (button) show(button);
    };

    /** @param {Event} event */
    const onLeave = (event) => {
      const related = /** @type {MouseEvent|FocusEvent} */ (event).relatedTarget;
      if (
        related &&
        typeof (/** @type {Element} */ (related).closest) === 'function' &&
        /** @type {Element} */ (related).closest('button.emoji')
      ) {
        return;
      }
      hide();
    };

    root.addEventListener('pointerover', onEnter);
    root.addEventListener('focusin', onEnter);
    root.addEventListener('pointerout', onLeave);
    root.addEventListener('focusout', onLeave);
    root.addEventListener('scroll', hide, true);
    return true;
  };

  if (setup()) return;
  queueMicrotask(() => {
    if (setup() || !picker.isConnected) return;
    const frame = document.defaultView?.requestAnimationFrame;
    if (typeof frame === 'function') {
      frame(() => {
        if (picker.isConnected) setup();
      });
    }
  });
}

const PICKER_GAP = 6;
const PICKER_MARGIN = 8;

/**
 * The search field lives in the picker's shadow tree, which is built when the
 * element connects. Focus is ignored while a popover is still closed, so
 * callers run this after the dialog is shown.
 * @param {HTMLElement} picker
 */
function focusPickerSearch(picker) {
  const focus = () => {
    if (!picker.isConnected) return false;
    const input = picker.shadowRoot?.querySelector('input.search');
    if (!(input instanceof HTMLInputElement)) return false;
    input.focus({ preventScroll: true });
    return true;
  };
  if (focus()) return;
  queueMicrotask(() => {
    if (focus() || !picker.isConnected) return;
    const frame = document.defaultView?.requestAnimationFrame;
    if (typeof frame !== 'function') return;
    frame(() => {
      if (picker.isConnected) focus();
    });
  });
}

/**
 * Lifts the picker into the top layer so the note's scroll box cannot clip
 * or stretch it, anchored under the More button (above when there is no room).
 * The note is still detached while it is being built, and showPopover throws
 * unless the element is connected, so this waits for that.
 * @param {HTMLElement} picker
 * @param {HTMLElement} anchor
 * @param {() => void} close
 */
function floatPicker(picker, anchor, close) {
  const view = document.defaultView;
  if (!view || typeof picker.showPopover !== 'function') return;

  const place = () => {
    const rect = anchor.getBoundingClientRect();
    const width = picker.offsetWidth;
    const height = picker.offsetHeight;
    const maxTop = view.innerHeight - height - PICKER_MARGIN;
    const maxLeft = view.innerWidth - width - PICKER_MARGIN;
    let top = rect.bottom + PICKER_GAP;
    if (top > maxTop) top = rect.top - height - PICKER_GAP;
    picker.style.top = `${Math.max(PICKER_MARGIN, Math.min(top, maxTop))}px`;
    picker.style.left = `${Math.max(PICKER_MARGIN, Math.min(rect.right - width, maxLeft))}px`;
  };

  /** @param {Event} event */
  const dismiss = (event) => {
    if (!picker.isConnected) return cleanup();
    const target = event.target;
    if (target instanceof view.Node && (picker.contains(target) || anchor.contains(target))) return;
    cleanup();
    close();
  };
  /** @param {KeyboardEvent} event */
  const onKey = (event) => {
    if (event.key !== 'Escape') return;
    cleanup();
    close();
    anchor.focus();
  };
  const onResize = () => {
    if (picker.isConnected) place();
    else cleanup();
  };
  function cleanup() {
    document.removeEventListener('pointerdown', dismiss, true);
    document.removeEventListener('wheel', dismiss, true);
    view.removeEventListener('resize', onResize);
    picker.removeEventListener('keydown', onKey);
  }

  let opened = false;
  const open = () => {
    if (opened || !picker.isConnected) return;
    picker.popover = 'manual';
    try {
      picker.showPopover();
    } catch (err) {
      picker.removeAttribute('popover');
      console.error(err);
      return;
    }
    opened = true;
    place();
    focusPickerSearch(picker);
    document.addEventListener('pointerdown', dismiss, true);
    document.addEventListener('wheel', dismiss, { capture: true, passive: true });
    view.addEventListener('resize', onResize);
    picker.addEventListener('keydown', onKey);
    if (typeof view.requestAnimationFrame === 'function') {
      view.requestAnimationFrame(() => {
        if (picker.isConnected) place();
      });
    }
  };

  if (picker.isConnected) open();
  else queueMicrotask(open);
}

/**
 * @param {unknown} value
 * @returns {boolean}
 */
export function isReactId(value) {
  return typeof value === 'string' && REACT_ID_PATTERN.test(value);
}

/**
 * @param {Record<string, number>|null|undefined} reactions
 * @returns {Array<[string, number]>}
 */
export function reactionEntries(reactions) {
  if (!reactions) return [];
  return Object.entries(reactions)
    .filter((entry) => isReactionEmoji(entry[0]) && Number(entry[1]) > 0)
    .map((entry) => /** @type {[string, number]} */ ([entry[0], Math.floor(Number(entry[1]))]))
    .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}

/**
 * @param {Record<string, number>|null|undefined} reactions
 */
export function reactionTotal(reactions) {
  return reactionEntries(reactions).reduce((sum, entry) => sum + entry[1], 0);
}

/**
 * @param {number} count
 */
export function formatReactionCount(count) {
  return count > 99 ? '99+' : String(count);
}

/**
 * Folded counts from post metadata. Unknown emoji and non-positive counts drop.
 * @param {Record<string, unknown>|null|undefined} metadata
 * @returns {Record<string, number>}
 */
export function reactionsFromMetadata(metadata) {
  const raw = metadata?.reactions;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  /** @type {Record<string, number>} */
  const reactions = {};
  for (const [emoji, count] of Object.entries(raw)) {
    if (!isReactionEmoji(emoji)) continue;
    const n = Number(count);
    if (!Number.isFinite(n) || n <= 0) continue;
    reactions[emoji.trim()] = Math.floor(n);
  }
  return reactions;
}

/**
 * @param {Record<string, unknown>|null|undefined} metadata
 * @returns {string[]}
 */
export function recentReactIdsFromMetadata(metadata) {
  const raw = metadata?.recentReactIds;
  if (!Array.isArray(raw)) return [];
  /** @type {string[]} */
  const ids = [];
  for (const id of raw) {
    if (isReactId(id) && !ids.includes(id)) ids.push(id);
  }
  return ids.length > MAX_RECENT_REACT_IDS ? ids.slice(ids.length - MAX_RECENT_REACT_IDS) : ids;
}

/**
 * @typedef {{
 *   id: string,
 *   reactions?: Record<string, number>,
 *   pending?: boolean
 * }} ReactionPost
 */

/**
 * @typedef {{
 *   submit: (message: { targetId: string, emoji: string, delta: 1|-1, reactId: string }) => Promise<void>,
 *   setStatus: (msg: string, isError?: boolean) => void,
 *   onChange: () => void,
 *   loadEmojiPicker?: () => Promise<unknown>,
 *   loadEmojiNames?: () => Promise<Map<string, string>>
 * }} ReactionDeps
 */

/**
 * @param {ReactionDeps} deps
 */
export function createReactions(deps) {
  /** @type {Map<string, { postId: string, emoji: string, delta: 1|-1, reactId: string, at: number }>} */
  const pending = new Map();
  /** reactId to reuse when the same toggle is sent again after a failed submit. */
  /** @type {Map<string, string>} */
  const retryIds = new Map();
  /** @type {string|null} */
  let openPostId = null;
  let pickerOpen = false;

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
   * @param {string} postId
   * @param {string} emoji
   */
  function mineHas(postId, emoji) {
    const mine = loadMine();
    const bucket = mine[postId];
    return Boolean(bucket && typeof bucket === 'object' && typeof bucket[emoji] === 'string');
  }

  /**
   * @param {string} postId
   * @param {string} emoji
   * @param {string|null} reactId
   */
  function setMine(postId, emoji, reactId) {
    const mine = loadMine();
    const bucket = mine[postId] && typeof mine[postId] === 'object' ? { ...mine[postId] } : {};
    if (reactId) bucket[emoji] = reactId;
    else delete bucket[emoji];
    if (Object.keys(bucket).length) mine[postId] = bucket;
    else delete mine[postId];
    saveMine(mine);
  }

  /**
   * Counts the board should show: sheet counts plus taps still in flight.
   * @param {ReactionPost} post
   * @returns {Record<string, number>}
   */
  function displayReactions(post) {
    /** @type {Record<string, number>} */
    const out = { ...(post.reactions || {}) };
    for (const item of pending.values()) {
      if (item.postId !== post.id) continue;
      const next = (out[item.emoji] || 0) + item.delta;
      if (next <= 0) delete out[item.emoji];
      else out[item.emoji] = next;
    }
    return out;
  }

  /**
   * @param {ReactionPost} post
   * @param {string} emoji
   */
  function isPending(post, emoji) {
    for (const item of pending.values()) {
      if (item.postId === post.id && item.emoji === emoji) return true;
    }
    return false;
  }

  /**
   * @param {ReactionPost} post
   */
  function signature(post) {
    const entries = reactionEntries(displayReactions(post))
      .map(([emoji, count]) => `${emoji}${count}`)
      .join('|');
    const mine = loadMine()[post.id];
    const mineKey = mine && typeof mine === 'object' ? Object.keys(mine).sort().join(',') : '';
    const pendingKey = [...pending.values()]
      .filter((item) => item.postId === post.id)
      .map((item) => `${item.emoji}${item.delta}`)
      .join(',');
    const open = openPostId === post.id;
    return `${entries}#${mineKey}#${pendingKey}#${open ? 'open' : ''}${
      open && pickerOpen ? '#picker' : ''
    }`;
  }

  /**
   * Drop a tap once the sheet has its reactId. Drop it anyway after
   * PENDING_TTL_MS so a no-cors submit the sheet refused doesn't stick.
   * @param {Set<string>|Iterable<string>} seenReactIds
   */
  function reconcile(seenReactIds) {
    const seen = seenReactIds instanceof Set ? seenReactIds : new Set(seenReactIds);
    const now = Date.now();
    for (const [id, item] of pending) {
      if (seen.has(item.reactId) || now - item.at >= PENDING_TTL_MS) pending.delete(id);
    }
  }

  function mintReactId() {
    return `react-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  }

  /**
   * @param {ReactionPost} post
   * @param {string} emoji
   * @param {{ toggle?: boolean }} [opts]
   */
  async function react(post, emoji, opts = {}) {
    const normalized = typeof emoji === 'string' ? emoji.trim() : '';
    if (!isReactionEmoji(normalized)) {
      deps.setStatus("That's not an emoji", true);
      return;
    }
    if (post.pending) return;

    const already = mineHas(post.id, normalized);
    if (opts.toggle === false && already) return;

    if (isPending(post, normalized)) return;

    const delta = already ? -1 : 1;
    const shown = displayReactions(post);
    const count = shown[normalized] || 0;
    if (delta > 0 && count <= 0 && Object.keys(shown).length >= MAX_DISTINCT_REACTIONS) {
      deps.setStatus('This note already has 12 reactions', true);
      return;
    }

    const retryKey = `${post.id}\n${normalized}\n${delta}`;
    const reactId = retryIds.get(retryKey) || mintReactId();
    retryIds.set(retryKey, reactId);
    pending.set(reactId, { postId: post.id, emoji: normalized, delta, reactId, at: Date.now() });
    setMine(post.id, normalized, delta > 0 ? reactId : null);
    openPostId = null;
    pickerOpen = false;
    deps.onChange();

    try {
      await deps.submit({ targetId: post.id, emoji: normalized, delta, reactId });
      retryIds.delete(retryKey);
    } catch (err) {
      console.error(err);
      pending.delete(reactId);
      setMine(post.id, normalized, delta > 0 ? null : reactId);
      deps.onChange();
      deps.setStatus("Couldn't add your reaction — try again", true);
    }
  }

  /**
   * @param {ReactionPost} post
   * @returns {HTMLElement}
   */
  function renderBar(post) {
    const bar = document.createElement('div');
    bar.className = 'react-bar';
    bar.addEventListener('pointerdown', (event) => event.stopPropagation());

    const shown = displayReactions(post);
    for (const [emoji, count] of reactionEntries(shown)) {
      bar.append(renderChip(post, emoji, count));
    }

    const add = document.createElement('button');
    add.type = 'button';
    add.className = 'react-add';
    add.textContent = '☺ +';
    add.setAttribute('aria-label', 'Add a reaction');
    add.setAttribute('aria-expanded', openPostId === post.id ? 'true' : 'false');
    add.addEventListener('click', () => {
      openPostId = openPostId === post.id ? null : post.id;
      pickerOpen = false;
      deps.onChange();
    });
    bar.append(add);

    if (openPostId === post.id) bar.append(renderTray(post));
    return bar;
  }

  /**
   * @param {ReactionPost} post
   * @param {string} emoji
   * @param {number} count
   */
  function renderChip(post, emoji, count) {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'react-chip';
    if (mineHas(post.id, emoji)) chip.classList.add('is-mine');
    if (isPending(post, emoji)) chip.classList.add('is-pending');
    chip.setAttribute('aria-pressed', mineHas(post.id, emoji) ? 'true' : 'false');
    chip.setAttribute('aria-label', `${emoji} ${count}`);
    applyEmojiTooltip(chip, emoji, deps.loadEmojiNames);

    const glyph = document.createElement('span');
    glyph.className = 'react-chip-emoji';
    glyph.textContent = emoji;
    const num = document.createElement('span');
    num.className = 'react-chip-count';
    num.textContent = formatReactionCount(count);
    chip.append(glyph, num);
    chip.addEventListener('click', () => {
      void react(post, emoji);
    });
    return chip;
  }

  /**
   * @param {ReactionPost} post
   */
  function renderTray(post) {
    const tray = document.createElement('div');
    tray.className = 'react-tray';

    const quick = document.createElement('div');
    quick.className = 'react-quick';
    for (const emoji of QUICK_EMOJI) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'react-quick-btn';
      if (mineHas(post.id, emoji)) button.classList.add('is-mine');
      button.textContent = emoji;
      button.setAttribute('aria-label', `React with ${emoji}`);
      applyEmojiTooltip(button, emoji, deps.loadEmojiNames);
      button.addEventListener('click', () => {
        void react(post, emoji);
      });
      quick.append(button);
    }
    tray.append(quick);
    appendEmojiPicker(quick, tray, {
      moreClass: 'react-more',
      pickerClass: 'react-picker',
      theme: 'light',
      float: true,
      open: pickerOpen,
      setOpen: (open) => {
        if (openPostId !== post.id) return;
        pickerOpen = open;
        deps.onChange();
      },
      onPick: (emoji) => {
        void react(post, emoji);
      },
      setStatus: deps.setStatus,
      loadPicker: deps.loadEmojiPicker,
      loadEmojiNames: deps.loadEmojiNames
    });
    return tray;
  }

  return {
    renderBar,
    reconcile,
    signature,
    displayReactions,
    react
  };
}
