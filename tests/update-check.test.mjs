// update-check.js: a tab that stays open should be told when its page changed.
// Runs the script in jsdom with a stubbed fetch and a captured timer; no network.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';
import { ROOT } from './import-graph-helpers.mjs';

const SOURCE = readFileSync(join(ROOT, 'update-check.js'), 'utf8');

/**
 * Load update-check.js into a page whose HEAD requests return `etags` in order.
 * @param {string[]} etags
 */
function boot(etags) {
  // pretendToBeVisual keeps document.hidden false; without it jsdom reports hidden.
  const dom = new JSDOM('<!doctype html><body></body>', {
    runScripts: 'outside-only',
    pretendToBeVisual: true,
    url: 'https://joeheyming.github.io/doom/'
  });
  const { window } = dom;
  const requests = [];
  let tick = /** @type {() => void} */ (() => {});
  window.fetch = (url, init) => {
    requests.push({ url, init });
    const etag = etags.shift() ?? null;
    return Promise.resolve({
      ok: true,
      headers: { get: (name) => (name === 'etag' ? etag : null) }
    });
  };
  window.setInterval = (fn) => {
    tick = fn;
    return 1;
  };
  window.eval(SOURCE);
  return {
    window,
    requests,
    runCheck: async () => {
      tick();
      await new Promise((resolve) => setTimeout(resolve, 0));
    },
    settle: () => new Promise((resolve) => setTimeout(resolve, 0))
  };
}

describe('update check', () => {
  it('records the page ETag with a cache-bypassing HEAD request', async () => {
    const page = boot(['"a"']);
    await page.settle();
    assert.equal(page.requests.length, 1);
    assert.equal(page.requests[0].url, '/doom/');
    assert.equal(page.requests[0].init.method, 'HEAD');
    assert.equal(page.requests[0].init.cache, 'no-store');
  });

  it('shows no banner while the page ETag is unchanged', async () => {
    const page = boot(['"a"', '"a"']);
    await page.settle();
    await page.runCheck();
    assert.equal(page.window.document.querySelector('[role="status"]'), null);
  });

  it('offers a reload once the page ETag changes', async () => {
    const page = boot(['"a"', '"b"']);
    await page.settle();
    await page.runCheck();
    const bar = page.window.document.querySelector('[role="status"]');
    assert.ok(bar, 'banner is shown');
    assert.equal(bar.textContent, 'This page was updated.Reload');
  });

  it('does not check while the tab is hidden', async () => {
    const page = boot(['"a"']);
    await page.settle();
    Object.defineProperty(page.window.document, 'hidden', { value: true, configurable: true });
    await page.runCheck();
    assert.equal(page.requests.length, 1);
  });
});
