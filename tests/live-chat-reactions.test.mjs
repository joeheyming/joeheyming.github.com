import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { parseMessages, parseReactionEvents } from '../live-chat/gviz.js';
import {
  QUICK_EMOJI,
  applyReactionEvents,
  createChatReactions,
  encodeReactionPayload,
  parseReactionPayload
} from '../live-chat/reactions.js';

const cols = ['timestamp', 'uuid', 'room', 'name', 'message', 'id', 'reactions'];

test('chat lines keep folded reactions and hide tap rows', () => {
  const payload = encodeReactionPayload('message-1', '😂', 1);
  const table = {
    cols,
    rows: [
      [
        '2026-11-12T17:27:35.367Z',
        'user-1',
        'doom',
        'Marine',
        'hello',
        'message-1',
        JSON.stringify({ c: { '👍': 2 }, r: ['react-already'] })
      ],
      ['2026-11-12T17:28:00.000Z', 'user-2', 'doom', 'Imp', payload, 'react-new01', ''],
      ['2026-11-12T17:29:00.000Z', 'user-2', 'doom', 'Imp', 'react: hello', 'message-2', '']
    ]
  };

  const [hello, literal] = parseMessages(table, 'doom');
  assert.equal(hello.message, 'hello');
  assert.deepEqual(hello.reactions, { '👍': 2 });
  assert.deepEqual(hello.recentReactIds, ['react-already']);
  assert.equal(literal.message, 'react: hello');

  const events = parseReactionEvents(table, 'doom');
  assert.deepEqual(events, [
    { targetId: 'message-1', emoji: '😂', delta: 1, reactId: 'react-new01' }
  ]);

  applyReactionEvents([hello], events);
  assert.deepEqual(hello.reactions, { '👍': 2, '😂': 1 });
  applyReactionEvents([hello], events);
  assert.equal(hello.reactions['😂'], 1);
  applyReactionEvents(
    [hello],
    [{ targetId: 'message-1', emoji: '😂', delta: -1, reactId: 'react-off001' }]
  );
  assert.deepEqual(hello.reactions, { '👍': 2 });
});

test('parseReactionPayload accepts one tap and rejects chat', () => {
  assert.deepEqual(parseReactionPayload(encodeReactionPayload('message-1', '👍', -1)), {
    targetId: 'message-1',
    emoji: '👍',
    delta: -1
  });
  assert.equal(parseReactionPayload('react: hello'), null);
  assert.equal(parseReactionPayload('react:{"t":"message-1","e":"nope","d":1}'), null);
});

test('a tap adds a chip and the emoji picker reacts', async () => {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', {
    url: 'https://chat.test/'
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
  const message = { id: 'message-1', reactions: { '👍': 2 }, recentReactIds: [] };
  const row = document.createElement('div');
  row.dataset.id = message.id;
  document.body.append(row);

  let controlsSig = '';
  const api = createChatReactions({
    submit: async (event) => {
      sent.push(event);
    },
    setStatus: () => {},
    // The chat feed skips a line whose signature did not change.
    onChange: () => {
      const sig = api.signature(message);
      if (sig === controlsSig) return;
      controlsSig = sig;
      const next = api.renderControls(message);
      const current = row.querySelector('.live-chat__reacts');
      if (current) current.replaceWith(next);
      else row.append(next);
    },
    loadEmojiPicker: async () => {
      if (!dom.window.customElements.get('emoji-picker')) {
        dom.window.customElements.define('emoji-picker', class extends dom.window.HTMLElement {});
      }
    }
  });

  row.append(api.renderControls(message));
  const chip = row.querySelector('.live-chat__react');
  assert.equal(chip?.textContent, '👍2');
  assert.equal(row.querySelector('.live-chat__react-tray'), null);

  row
    .querySelector('.live-chat__react-add')
    ?.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
  assert.equal(row.querySelectorAll('.live-chat__react-quick-btn').length, QUICK_EMOJI.length);
  assert.equal(row.querySelector('input'), null);
  assert.equal(row.querySelector('emoji-picker'), null);

  const laugh = [...row.querySelectorAll('.live-chat__react-quick-btn')].find(
    (button) => button.textContent === '😂'
  );
  assert.ok(laugh);
  laugh.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
  await Promise.resolve();

  assert.equal(sent.length, 1);
  assert.equal(sent[0].emoji, '😂');
  assert.equal(sent[0].delta, 1);
  assert.equal(sent[0].targetId, 'message-1');
  assert.equal(row.querySelector('.live-chat__react-tray'), null);
  const labels = [...row.querySelectorAll('.live-chat__react')].map((node) => node.textContent);
  assert.deepEqual(labels.sort(), ['👍2', '😂1']);
  assert.equal(row.querySelector('.live-chat__react.is-mine')?.getAttribute('aria-label'), '😂 1');

  row
    .querySelector('.live-chat__react-add')
    ?.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
  row
    .querySelector('.live-chat__react-more')
    ?.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
  await new Promise((resolve) => setTimeout(resolve, 0));
  const picker = row.querySelector('emoji-picker');
  assert.ok(picker);
  assert.ok(picker.classList.contains('dark'));

  /** @type {string[]} */
  const leaked = [];
  row.addEventListener('keydown', (event) => leaked.push(event.key));
  picker.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'w', bubbles: true }));
  assert.deepEqual(leaked, []);

  picker.dispatchEvent(
    new dom.window.CustomEvent('emoji-click', { detail: { unicode: '🔥' }, bubbles: true })
  );
  await Promise.resolve();
  assert.equal(sent.length, 2);
  assert.equal(sent[1].emoji, '🔥');
  assert.equal(row.querySelector('.live-chat__react-tray'), null);
});

test('a second tap on your own emoji removes it once the first tap has landed', async () => {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', {
    url: 'https://chat.test/toggle'
  });
  globalThis.document = dom.window.document;
  globalThis.HTMLElement = dom.window.HTMLElement;
  globalThis.HTMLInputElement = dom.window.HTMLInputElement;
  globalThis.localStorage = dom.window.localStorage;
  localStorage.clear();

  const message = { id: 'message-2', reactions: {}, recentReactIds: [] };
  /** @type {Array<{ delta: number }>} */
  const sent = [];
  const row = document.createElement('div');
  row.dataset.id = message.id;
  document.body.append(row);

  const api = createChatReactions({
    foldLocally: true,
    submit: async (event) => {
      sent.push(event);
      applyReactionEvents([message], [event]);
    },
    setStatus: () => {},
    onChange: () => {
      const next = api.renderControls(message);
      const current = row.querySelector('.live-chat__reacts');
      if (current) current.replaceWith(next);
      else row.append(next);
    }
  });

  row.append(api.renderControls(message));
  row
    .querySelector('.live-chat__react-add')
    ?.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
  const laugh = [...row.querySelectorAll('.live-chat__react-quick-btn')].find(
    (button) => button.textContent === '😂'
  );
  laugh?.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(sent[0].delta, 1);
  assert.equal(row.querySelector('.live-chat__react.is-mine')?.textContent, '😂1');

  row
    .querySelector('.live-chat__react.is-mine')
    ?.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(sent[1].delta, -1);
  assert.equal(row.querySelector('.live-chat__react'), null);
  assert.deepEqual(message.reactions, {});
});
