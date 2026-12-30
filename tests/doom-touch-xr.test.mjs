// Meta Quest: the overlay turns on for the headset profile, and laser
// clicks (pointerType 'mouse') press its buttons. Desktop mice still don't.

import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { JSDOM } from 'jsdom';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');
const TOUCH_HREF = pathToFileURL(join(ROOT, 'doom', 'touch-input.js')).href;

/** The #touch-ui markup straight from doom/index.html. */
function overlayHtml() {
  const html = readFileSync(join(ROOT, 'doom', 'index.html'), 'utf8');
  const start = html.indexOf('<div id="touch-ui"');
  const end = html.indexOf('<!-- Boot / picker overlay.');
  return html.slice(start, end);
}

/** @type {import('jsdom').DOMWindow} */
let w;
/** @type {string[]} */
const keys = [];

before(async () => {
  const dom = new JSDOM(
    `<!doctype html><html><body><canvas id="canvas"></canvas>${overlayHtml()}</body></html>`,
    { url: 'https://joeheyming.github.io/doom/' }
  );
  w = dom.window;
  w.deviceProfile = { kind: 'xr', pointerOnly: true, source: 'userAgent' };
  w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  globalThis.window = w;
  globalThis.document = w.document;
  globalThis.KeyboardEvent = w.KeyboardEvent;
  globalThis.MutationObserver = w.MutationObserver;
  globalThis.requestAnimationFrame = (cb) => setTimeout(cb, 0);
  Object.defineProperty(globalThis, 'navigator', {
    value: w.navigator,
    configurable: true,
    writable: true
  });
  // sendKey dispatches on the canvas (which bubbles) and on window; count the window copy.
  w.addEventListener('keydown', (e) => e.target === w && keys.push('down:' + e.code));
  w.addEventListener('keyup', (e) => e.target === w && keys.push('up:' + e.code));
  await import(TOUCH_HREF + '?t=xr');
});

/** @param {Element} target @param {string} type @param {string} pointerType */
function pointer(target, type, pointerType) {
  // jsdom has no PointerEvent constructor; the handlers only read these two fields.
  const ev = new w.MouseEvent(type, { bubbles: true, clientX: 0, clientY: 0 });
  Object.defineProperty(ev, 'pointerType', { value: pointerType });
  Object.defineProperty(ev, 'pointerId', { value: 7 });
  target.dispatchEvent(ev);
}

describe('Doom overlay on a headset', () => {
  it('is enabled and marks the body for headset-only rows', () => {
    assert.equal(w.UZDoomTouchInput.isMobile(), true);
    assert.ok(w.document.body.classList.contains('mobile'));
    assert.ok(w.document.body.classList.contains('xr'));
  });

  it('a laser click holds the key until release', () => {
    keys.length = 0;
    const fwd = w.document.querySelector('[data-action="forward"]');
    pointer(fwd, 'pointerdown', 'mouse');
    assert.deepEqual(keys, ['down:KeyW']);
    pointer(fwd, 'pointerup', 'mouse');
    assert.deepEqual(keys, ['down:KeyW', 'up:KeyW']);
  });

  it('turn, menu and automap buttons send their keys', () => {
    for (const [action, code] of [
      ['turnL', 'ArrowLeft'],
      ['menuDown', 'ArrowDown'],
      ['map', 'Tab'],
      ['jump', 'KeyJ']
    ]) {
      keys.length = 0;
      const btn = w.document.querySelector(`[data-action="${action}"]`);
      pointer(btn, 'pointerdown', 'mouse');
      pointer(btn, 'pointerup', 'mouse');
      assert.deepEqual(keys, ['down:' + code, 'up:' + code], action);
    }
  });
});
