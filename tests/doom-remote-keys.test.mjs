// doom/remote-keys.js: TV remote keys arrive with an empty `code`, which
// SDL ignores. The module re-sends them with the code while the engine runs.

import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';
import { JSDOM } from 'jsdom';

const __dirname = dirname(fileURLToPath(import.meta.url));
const DOOM = join(__dirname, '..', 'doom');

let remoteBinding;

before(async () => {
  const dom = new JSDOM('<!doctype html><html><body><canvas id="canvas"></canvas></body></html>', {
    url: 'http://localhost/doom/?flavor=classic'
  });
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  globalThis.KeyboardEvent = dom.window.KeyboardEvent;
  ({ remoteBinding } = await import(pathToFileURL(join(DOOM, 'remote-keys.js')).href));
});

function remoteEvent(key, extra) {
  return Object.assign({ isTrusted: true, code: '', key, target: { tagName: 'CANVAS' } }, extra);
}

describe('remoteBinding', () => {
  it('fills in the code for a code-less remote OK while the engine runs', () => {
    assert.deepEqual(remoteBinding(remoteEvent('Enter'), true), { code: 'Enter', keyCode: 13 });
    assert.equal(remoteBinding(remoteEvent('ArrowDown'), true).code, 'ArrowDown');
  });

  it('leaves keys alone before the engine runs', () => {
    assert.equal(remoteBinding(remoteEvent('Enter'), false), null);
  });

  it('leaves keyboard keys that already carry a code alone', () => {
    assert.equal(remoteBinding(remoteEvent('Enter', { code: 'Enter' }), true), null);
  });

  it('leaves synthetic events alone so the forwarded key is not re-forwarded', () => {
    assert.equal(remoteBinding(remoteEvent('Enter', { isTrusted: false }), true), null);
  });

  it('leaves a focused button its native Enter', () => {
    assert.equal(
      remoteBinding(remoteEvent('Enter', { target: { tagName: 'BUTTON' } }), true),
      null
    );
  });

  it('ignores keys the engine menu does not need', () => {
    assert.equal(remoteBinding(remoteEvent('k'), true), null);
  });
});
