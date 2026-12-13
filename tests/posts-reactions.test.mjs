import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import {
  EMOJI_DATA_URL,
  EMOJI_PICKER_URL,
  QUICK_EMOJI,
  createReactions,
  getEmojiName,
  indexEmojiData,
  isReactionEmoji,
  reactionTotal
} from '../posts/reactions.js';

test('isReactionEmoji accepts one emoji and rejects text', () => {
  assert.equal(isReactionEmoji('👍'), true);
  assert.equal(isReactionEmoji('❤️'), true);
  assert.equal(isReactionEmoji('😂'), true);
  assert.equal(isReactionEmoji('👍🏻'), true);
  assert.equal(isReactionEmoji('🇺🇸'), true);
  assert.equal(isReactionEmoji('👨‍👩‍👧‍👦'), true);
  assert.equal(isReactionEmoji(' 🎉 '), true);
  assert.equal(isReactionEmoji('hello'), false);
  assert.equal(isReactionEmoji('👍👍'), false);
  assert.equal(isReactionEmoji('add a 👍'), false);
  assert.equal(isReactionEmoji(''), false);
  assert.equal(isReactionEmoji('a'.repeat(17)), false);
  assert.equal(isReactionEmoji('👨‍👩‍👧‍👦👨‍👩‍👧‍👦'), false);
});

test('the emoji picker and its data are pinned to exact versions', () => {
  assert.match(EMOJI_PICKER_URL, /\/emoji-picker-element@\d+\.\d+\.\d+\//);
  assert.match(EMOJI_DATA_URL, /\/emoji-picker-element-data@\d+\.\d+\.\d+\//);
});

/**
 * A board bar for one post, with the picker module stubbed so no network runs.
 * @param {{ loadEmojiPicker: (dom: JSDOM) => Promise<unknown> }} opts
 */
function mountBar(opts) {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', {
    url: 'https://posts.test/'
  });
  globalThis.document = dom.window.document;
  globalThis.HTMLElement = dom.window.HTMLElement;
  globalThis.HTMLInputElement = dom.window.HTMLInputElement;
  globalThis.localStorage = dom.window.localStorage;
  if (typeof globalThis.CSS === 'undefined') {
    globalThis.CSS = { escape: (value) => value };
  }
  localStorage.clear();

  /** @type {Array<{ targetId: string, emoji: string, delta: number, reactId: string }>} */
  const sent = [];
  /** @type {string[]} */
  const statuses = [];
  const post = { id: 'post-1', reactions: { '👍': 2 } };
  const state = {
    /** @type {HTMLElement|null} */ bar: null,
    /** @type {string} */ sig: ''
  };

  const api = createReactions({
    submit: async (message) => {
      sent.push(message);
    },
    setStatus: (msg) => {
      statuses.push(msg);
    },
    // The board skips a note whose signature did not change.
    onChange: () => {
      const sig = api.signature(post);
      if (sig === state.sig) return;
      state.sig = sig;
      const next = api.renderBar(post);
      if (state.bar) state.bar.replaceWith(next);
      state.bar = next;
    },
    loadEmojiPicker: () => opts.loadEmojiPicker(dom)
  });

  state.bar = api.renderBar(post);
  state.sig = api.signature(post);
  document.body.append(state.bar);
  const click = (selector) =>
    state.bar
      ?.querySelector(selector)
      ?.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
  return { dom, api, post, sent, statuses, state, click };
}

/** @param {JSDOM} dom */
async function definePicker(dom) {
  if (!dom.window.customElements.get('emoji-picker')) {
    dom.window.customElements.define(
      'emoji-picker',
      class extends dom.window.HTMLElement {
        constructor() {
          super();
          const input = this.ownerDocument.createElement('input');
          input.type = 'search';
          input.className = 'search';
          this.attachShadow({ mode: 'open' }).append(input);
        }
      }
    );
  }
}

test('reaction bar lists counts and the quick row reacts', async () => {
  const { dom, api, post, sent, state, click } = mountBar({ loadEmojiPicker: definePicker });

  assert.equal(state.bar?.querySelector('.react-chip')?.textContent, '👍2');
  assert.equal(state.bar?.querySelector('.react-tray'), null);

  click('.react-add');
  assert.equal(state.bar?.querySelectorAll('.react-quick-btn').length, QUICK_EMOJI.length);
  assert.equal(state.bar?.querySelector('input'), null);
  assert.equal(state.bar?.querySelector('emoji-picker'), null);
  assert.equal(state.bar?.querySelector('.react-add')?.getAttribute('aria-expanded'), 'true');

  const laugh = [...(state.bar?.querySelectorAll('.react-quick-btn') || [])].find(
    (button) => button.textContent === '😂'
  );
  assert.ok(laugh);
  laugh.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
  await Promise.resolve();

  assert.equal(sent.length, 1);
  assert.equal(sent[0].emoji, '😂');
  assert.equal(sent[0].delta, 1);
  assert.equal(sent[0].targetId, 'post-1');
  assert.match(sent[0].reactId, /^react-/);
  assert.equal(state.bar?.querySelector('.react-tray'), null);
  const labels = [...(state.bar?.querySelectorAll('.react-chip') || [])].map(
    (node) => node.textContent
  );
  assert.deepEqual(labels.sort(), ['👍2', '😂1']);
  assert.equal(reactionTotal(api.displayReactions(post)), 3);
});

test('+ opens the emoji picker and a pick reacts', async () => {
  const { dom, sent, state, click } = mountBar({ loadEmojiPicker: definePicker });

  click('.react-add');
  const more = state.bar?.querySelector('.react-more');
  assert.equal(more?.textContent, '', 'the opener is not a + emoji');
  assert.equal(more?.getAttribute('aria-label'), 'More emoji');
  assert.equal(more?.getAttribute('aria-expanded'), 'false');
  click('.react-more');
  await new Promise((resolve) => setTimeout(resolve, 0));

  const picker = state.bar?.querySelector('emoji-picker');
  assert.ok(picker);
  assert.equal(picker.getAttribute('data-source'), EMOJI_DATA_URL);
  assert.ok(picker.classList.contains('light'));
  assert.equal(state.bar?.querySelector('.react-more')?.getAttribute('aria-expanded'), 'true');

  picker.dispatchEvent(
    new dom.window.CustomEvent('emoji-click', { detail: { unicode: '🦃' }, bubbles: true })
  );
  await Promise.resolve();
  assert.equal(sent.length, 1);
  assert.equal(sent[0].emoji, '🦃');
  assert.equal(state.bar?.querySelector('.react-tray'), null);

  click('.react-add');
  assert.equal(state.bar?.querySelector('emoji-picker'), null);
});

test('the picker floats in the top layer and closes on Escape or an outside press', async () => {
  const { dom, state, click } = mountBar({ loadEmojiPicker: definePicker });
  const proto = dom.window.HTMLElement.prototype;
  let searchFocusedWhileOpen = false;
  const originalFocus = dom.window.HTMLInputElement.prototype.focus;
  dom.window.HTMLInputElement.prototype.focus = function (opts) {
    const root = this.getRootNode();
    const host = root instanceof dom.window.ShadowRoot ? root.host : null;
    if (this.classList.contains('search') && host?.dataset.shown === 'true') {
      searchFocusedWhileOpen = true;
    }
    return originalFocus.call(this, opts);
  };
  proto.showPopover = function showPopover() {
    if (!this.isConnected) {
      throw new dom.window.DOMException('Element is not connected', 'InvalidStateError');
    }
    this.dataset.shown = 'true';
  };
  dom.window.innerHeight = 600;
  dom.window.innerWidth = 800;
  const rect = (top) => () => ({ top, bottom: top + 32, left: 400, right: 432 });
  const openPicker = async (anchorTop) => {
    click('.react-add');
    dom.window.HTMLButtonElement.prototype.getBoundingClientRect = rect(anchorTop);
    Object.defineProperty(proto, 'offsetWidth', { configurable: true, get: () => 300 });
    Object.defineProperty(proto, 'offsetHeight', { configurable: true, get: () => 320 });
    click('.react-more');
    await new Promise((resolve) => setTimeout(resolve, 0));
    const picker = state.bar?.querySelector('emoji-picker');
    assert.ok(picker);
    return picker;
  };

  const below = await openPicker(100);
  assert.equal(searchFocusedWhileOpen, true, 'search is focused once the dialog is open');
  assert.equal(below.popover, 'manual');
  dom.window.HTMLInputElement.prototype.focus = originalFocus;
  assert.equal(below.dataset.shown, 'true');
  assert.equal(below.style.top, '138px');
  assert.equal(below.style.left, '132px');

  below.dispatchEvent(new dom.window.Event('pointerdown', { bubbles: true }));
  assert.ok(state.bar?.querySelector('emoji-picker'), 'a press inside keeps it open');
  below.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  assert.equal(state.bar?.querySelector('emoji-picker'), null);
  assert.ok(state.bar?.querySelector('.react-tray'), 'Escape closes only the picker');

  click('.react-add');
  const above = await openPicker(500);
  assert.equal(above.style.top, '174px', 'no room below, so it sits above the +');
  document.body.dispatchEvent(new dom.window.Event('pointerdown', { bubbles: true }));
  assert.equal(state.bar?.querySelector('emoji-picker'), null);
});

test('a picker that fails to load says so and can be tried again', async () => {
  let attempts = 0;
  const { statuses, state, click } = mountBar({
    loadEmojiPicker: async (dom) => {
      attempts += 1;
      if (attempts === 1) throw new Error('offline');
      await definePicker(dom);
    }
  });
  const previousError = console.error;
  console.error = () => {};

  click('.react-add');
  click('.react-more');
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(statuses, ["Emoji didn't load — try again"]);
  assert.equal(state.bar?.querySelector('emoji-picker'), null);
  const more = state.bar?.querySelector('.react-more');
  assert.equal(more?.hasAttribute('disabled'), false);
  assert.equal(more?.hasAttribute('aria-busy'), false);

  click('.react-more');
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.ok(state.bar?.querySelector('emoji-picker'));
  console.error = previousError;
});

test('reaction chips and quick buttons show emoji name tooltips', async () => {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', {
    url: 'https://posts.test/'
  });
  globalThis.document = dom.window.document;
  globalThis.HTMLElement = dom.window.HTMLElement;
  globalThis.localStorage = dom.window.localStorage;
  localStorage.clear();

  let loads = 0;
  const post = { id: 'post-tip', reactions: { '👍': 2, '🔥': 1 } };
  const api = createReactions({
    submit: async () => {},
    setStatus: () => {},
    onChange: () => {
      const next = api.renderBar(post);
      bar.replaceWith(next);
      bar = next;
    },
    loadEmojiNames: async () => {
      loads += 1;
      return new Map([['🔥', 'fire']]);
    }
  });

  let bar = api.renderBar(post);
  document.body.append(bar);

  const chips = [...bar.querySelectorAll('.react-chip')];
  assert.equal(chips[0].dataset.tooltip, 'thumbs up');
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(loads, 1);
  assert.equal(chips[1].dataset.tooltip, 'fire');

  bar
    .querySelector('.react-add')
    ?.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
  const quickTitles = [...bar.querySelectorAll('.react-quick-btn')].map(
    (btn) => btn.dataset.tooltip
  );
  assert.deepEqual(quickTitles, [
    'thumbs up',
    'thumbs down',
    'red heart',
    'face with tears of joy',
    'party popper',
    'thinking face'
  ]);
});

test('emoji-picker shadow buttons show a hover tooltip with the emoji name', async () => {
  const { dom, state, click } = mountBar({ loadEmojiPicker: definePicker });
  click('.react-add');
  click('.react-more');
  await new Promise((resolve) => setTimeout(resolve, 0));

  const picker = state.bar?.querySelector('emoji-picker');
  assert.ok(picker?.shadowRoot);
  const emojiBtn = dom.window.document.createElement('button');
  emojiBtn.className = 'emoji';
  emojiBtn.textContent = '📉';
  emojiBtn.setAttribute('aria-label', 'chart decreasing, 📉');
  picker.shadowRoot.append(emojiBtn);

  emojiBtn.dispatchEvent(new dom.window.Event('pointerover', { bubbles: true }));
  const tip = picker.shadowRoot.querySelector('.heyming-emoji-tip');
  assert.ok(tip);
  assert.equal(tip.textContent, 'chart decreasing');
  assert.equal(tip.getAttribute('data-visible'), 'true');

  emojiBtn.dispatchEvent(new dom.window.Event('pointerout', { bubbles: true }));
  assert.equal(tip.getAttribute('data-visible'), 'false');
});

test('indexEmojiData reads emojibase emoji and skins entries', () => {
  indexEmojiData([
    { emoji: '📉', annotation: 'chart decreasing' },
    { emoji: '👋', annotation: 'waving hand', skins: [{ emoji: '👋🏽', tone: 3 }] }
  ]);
  assert.equal(getEmojiName('📉'), 'chart decreasing');
  assert.equal(getEmojiName('👋'), 'waving hand');
  assert.equal(getEmojiName('👋🏽'), 'waving hand');
});
