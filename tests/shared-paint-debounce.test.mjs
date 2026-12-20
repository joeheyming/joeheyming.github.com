// Behavior of the two page-wide helpers defined in analytics.js:
// window.afterNextPaint (paint gap with a hidden-tab fallback) and
// window.debounceTask (trailing debounce with schedule, flush, and cancel).

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { appWindow, loadClassic } from './load-app-script.mjs';

function page() {
  const window = appWindow('<!doctype html><html><body></body></html>', {
    url: 'http://localhost/'
  });
  loadClassic(window, 'analytics.js');
  return window;
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

describe('afterNextPaint', () => {
  it('resolves only after the frame callback has run', async () => {
    const window = page();
    const frames = [];
    window.requestAnimationFrame = (cb) => frames.push(cb);
    let resolved = false;
    window.afterNextPaint().then(() => {
      resolved = true;
    });
    await wait(5);
    assert.equal(resolved, false, 'nothing paints until the frame runs');
    frames.forEach((cb) => cb(0));
    await wait(5);
    assert.equal(resolved, true);
    window.close();
  });

  it('still resolves when the frame never runs, as in a hidden tab', async () => {
    const window = page();
    window.requestAnimationFrame = () => 0;
    const started = Date.now();
    await window.afterNextPaint();
    const waited = Date.now() - started;
    assert.ok(waited >= 200, `waited ${waited}ms, expected the fallback near 250ms`);
    assert.ok(waited < 1000, `waited ${waited}ms, the fallback should cap the wait`);
    window.close();
  });
});

describe('debounceTask', () => {
  it('runs once after the quiet period with the latest arguments', async () => {
    const window = page();
    const seen = [];
    const task = window.debounceTask((value) => seen.push(value), 20);
    task.schedule('a');
    task.schedule('ab');
    task.schedule('abc');
    assert.deepEqual(seen, []);
    await wait(40);
    assert.deepEqual(seen, ['abc']);
    window.close();
  });

  it('flush runs a pending call now and does not run it again', async () => {
    const window = page();
    const seen = [];
    const task = window.debounceTask((value) => seen.push(value), 20);
    task.schedule('x');
    task.flush();
    assert.deepEqual(seen, ['x']);
    await wait(40);
    assert.deepEqual(seen, ['x']);
    task.flush();
    assert.deepEqual(seen, ['x'], 'flush with nothing pending is a no-op');
    window.close();
  });

  it('cancel drops a pending call so nothing fires after the UI has closed', async () => {
    const window = page();
    const seen = [];
    const task = window.debounceTask((value) => seen.push(value), 20);
    task.schedule('late');
    task.cancel();
    await wait(40);
    assert.deepEqual(seen, []);
    window.close();
  });
});
