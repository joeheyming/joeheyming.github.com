import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import {
  QUICK_EMOJI,
  createReactions,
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

test('reaction bar lists counts and opens a tray with a free emoji field', async () => {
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
  /** @type {HTMLElement|null} */
  let bar = null;

  const api = createReactions({
    submit: async (message) => {
      sent.push(message);
    },
    setStatus: (msg) => {
      statuses.push(msg);
    },
    onChange: () => {
      const next = api.renderBar(post);
      if (bar) bar.replaceWith(next);
      bar = next;
    }
  });

  bar = api.renderBar(post);
  document.body.append(bar);

  const chip = bar.querySelector('.react-chip');
  assert.ok(chip);
  assert.equal(chip?.textContent, '👍2');
  assert.equal(bar.querySelector('.react-tray'), null);

  bar
    .querySelector('.react-add')
    ?.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
  assert.ok(bar);
  assert.equal(bar.querySelectorAll('.react-quick-btn').length, QUICK_EMOJI.length);
  assert.ok(bar.querySelector('.react-custom'));
  assert.equal(bar.querySelector('.react-add')?.getAttribute('aria-expanded'), 'true');

  const laugh = [...bar.querySelectorAll('.react-quick-btn')].find(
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
  assert.equal(bar?.querySelector('.react-tray'), null);
  const labels = [...(bar?.querySelectorAll('.react-chip') || [])].map((node) => node.textContent);
  assert.deepEqual(labels.sort(), ['👍2', '😂1']);
  assert.equal(reactionTotal(api.displayReactions(post)), 3);

  bar
    ?.querySelector('.react-add')
    ?.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
  const custom = bar?.querySelector('.react-custom');
  assert.ok(custom instanceof dom.window.HTMLInputElement);
  custom.value = 'nope';
  custom.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  assert.deepEqual(statuses, ["That's not an emoji"]);
  assert.equal(sent.length, 1);
});
