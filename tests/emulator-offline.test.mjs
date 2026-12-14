// The emulator keeps one service worker (the isolation worker). A second
// worker would steal the page and drop the headers the cores need, so
// offline copies live in that same fetch handler.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, globSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import vm from 'node:vm';
import { JSDOM } from 'jsdom';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const workerSrc = readFileSync(join(repoRoot, 'coi-serviceworker.js'), 'utf8');

/**
 * @param {Map<string, Response>} stored
 */
function bootWorker(stored) {
  /** @type {Record<string, Function[]>} */
  const listeners = {};
  const cache = {
    put: async (request, response) => {
      stored.set(request.url, response);
    },
    match: async (request, opts) => {
      if (stored.has(request.url)) return stored.get(request.url);
      if (opts && opts.ignoreSearch) {
        const bare = request.url.split('?')[0];
        for (const [key, value] of stored) {
          if (key.split('?')[0] === bare) return value;
        }
      }
      return undefined;
    },
    keys: async () => [...stored.keys()].map((url) => ({ url })),
    delete: async (request) => stored.delete(request.url)
  };
  const clients = {
    emu: { url: 'https://joeheyming.github.io/emulator/gb/' },
    doom: { url: 'https://joeheyming.github.io/doom/' }
  };
  const context = {
    self: {
      location: { origin: 'https://joeheyming.github.io' },
      addEventListener(type, fn) {
        if (!listeners[type]) listeners[type] = [];
        listeners[type].push(fn);
      },
      skipWaiting() {},
      clients: {
        claim: () => Promise.resolve(),
        get: async (id) => clients[id] || null
      }
    },
    caches: { open: async () => cache },
    fetch: async () => {
      throw new Error('offline');
    },
    Response,
    Headers,
    URL,
    console
  };
  vm.runInNewContext(workerSrc, context);
  return { context, listeners };
}

/**
 * @param {Function} handler
 * @param {object} request
 * @param {string} [clientId]
 */
async function respond(handler, request, clientId) {
  /** @type {Promise<Response> | undefined} */
  let pending;
  const waits = [];
  handler({
    request,
    clientId: clientId || '',
    waitUntil(task) {
      waits.push(task);
    },
    respondWith(task) {
      pending = task;
    }
  });
  const response = await pending;
  await Promise.all(waits);
  return response;
}

function request(url, mode) {
  return {
    method: 'GET',
    url,
    mode: mode || 'same-origin',
    headers: { has: () => false }
  };
}

describe('emulator offline cache inside the isolation worker', () => {
  const stored = new Map();
  const { context, listeners } = bootWorker(stored);
  const kind = context.self.emulatorCacheKind;
  const onFetch = listeners.fetch[0];

  it('caches the emulator shell and the EmulatorJS core, not the rest of the site', () => {
    const origin = 'https://joeheyming.github.io';
    assert.equal(kind(new URL(origin + '/emulator/gb/'), ''), 'shell');
    assert.equal(kind(new URL(origin + '/emulator/launch.js'), ''), 'shell');
    assert.equal(kind(new URL('https://cdn.emulatorjs.org/latest/data/loader.js'), ''), 'core');
    assert.equal(kind(new URL(origin + '/brand.css'), ''), '');
    assert.equal(kind(new URL(origin + '/brand.css'), '/emulator/gb/'), 'shell');
    assert.equal(kind(new URL(origin + '/shared/lazy.js'), '/emulator/gb/'), 'shell');
    assert.equal(kind(new URL(origin + '/brand.css'), '/doom/'), '');
    assert.equal(kind(new URL(origin + '/doom/engine.js'), '/doom/'), '');
    assert.equal(kind(new URL('https://example.com/rom.zip'), '/emulator/gb/'), '');
  });

  it('serves a cached console page with isolation headers when the network fails', async () => {
    const page = request('https://joeheyming.github.io/emulator/gb/', 'navigate');
    context.fetch = async () => new Response('<p>gb</p>', { status: 200 });
    const live = await respond(onFetch, page);
    assert.equal(live.headers.get('cross-origin-opener-policy'), 'same-origin');
    assert.equal(live.headers.get('cross-origin-embedder-policy'), 'credentialless');
    assert.equal(stored.has(page.url), true);

    context.fetch = async () => {
      throw new Error('offline');
    };
    const offline = await respond(
      onFetch,
      request('https://joeheyming.github.io/emulator/gb/?rom=tetris', 'navigate')
    );
    assert.equal(await offline.text(), '<p>gb</p>');
    assert.equal(offline.headers.get('cross-origin-opener-policy'), 'same-origin');
  });

  it('serves a cached EmulatorJS file when only its ?v= differs', async () => {
    const url = 'https://cdn.emulatorjs.org/latest/data/emulator.min.js';
    context.fetch = async () => new Response('ejs', { status: 200 });
    await respond(onFetch, request(url + '?v=1', 'no-cors'));
    context.fetch = async () => {
      throw new Error('offline');
    };
    const offline = await respond(onFetch, request(url + '?v=2', 'no-cors'));
    assert.equal(await offline.text(), 'ejs');
  });

  it('keeps a Doom response on the network path and ignores other CDNs', async () => {
    const before = stored.size;
    context.fetch = async () => new Response('doom', { status: 200 });
    const doom = await respond(
      onFetch,
      request('https://joeheyming.github.io/doom/engine.js'),
      'doom'
    );
    assert.equal(await doom.text(), 'doom');
    assert.equal(doom.headers.get('cross-origin-resource-policy'), 'same-origin');
    assert.equal(stored.size, before);

    let intercepted = false;
    onFetch({
      request: request('https://www.youtube.com/embed/x', 'no-cors'),
      respondWith() {
        intercepted = true;
      }
    });
    assert.equal(intercepted, false);
  });

  it('stores an EmulatorJS file without rewriting it', async () => {
    context.fetch = async () => new Response('loader', { status: 200 });
    const core = await respond(
      onFetch,
      request('https://cdn.emulatorjs.org/latest/data/loader.js', 'no-cors')
    );
    assert.equal(core.headers.get('cross-origin-resource-policy'), null);
    assert.equal(await core.text(), 'loader');
    assert.equal(stored.has('https://cdn.emulatorjs.org/latest/data/loader.js'), true);
  });
  it('ignores only-if-cached requests outside same-origin mode', () => {
    let called = false;
    onFetch({
      request: {
        method: 'GET',
        url: 'https://joeheyming.github.io/emulator/gb/',
        mode: 'navigate',
        cache: 'only-if-cached',
        headers: { has: () => false }
      },
      respondWith() {
        called = true;
      }
    });
    assert.equal(called, false);
  });

  it('does not block live responses on clients.get or caches.open', async () => {
    const hung = bootWorker(new Map());
    hung.context.fetch = async () => new Response('ok', { status: 200 });
    hung.context.self.clients.get = () => new Promise(() => {});
    hung.context.caches.open = () => new Promise(() => {});
    const handler = hung.listeners.fetch[0];

    let pending;
    handler({
      request: request('https://joeheyming.github.io/site.js'),
      clientId: 'emu',
      waitUntil() {},
      respondWith(task) {
        pending = task;
      }
    });
    const res = await pending;
    assert.equal(res.status, 200);
    assert.equal(await res.text(), 'ok');
    assert.equal(res.headers.get('Cross-Origin-Resource-Policy'), 'same-origin');
  });

  it('handles 204 null-body responses without throwing in withIsolation', async () => {
    context.fetch = async () => new Response(null, { status: 204 });
    const res = await respond(onFetch, request('https://joeheyming.github.io/site.js'), 'doom');
    assert.equal(res.status, 204);
    assert.equal(res.headers.get('Cross-Origin-Embedder-Policy'), 'credentialless');
  });
});

describe('emulator install surface', () => {
  const pages = ['emulator/index.html', ...globSync('emulator/*/index.html', { cwd: repoRoot })];

  it('points every emulator page at the manifest', () => {
    const manifest = JSON.parse(readFileSync(join(repoRoot, 'emulator/manifest.json'), 'utf8'));
    assert.equal(manifest.start_url, '/emulator/');
    assert.equal(manifest.scope, '/emulator/');
    assert.equal(manifest.display, 'standalone');
    for (const icon of manifest.icons) {
      assert.ok(readFileSync(join(repoRoot, icon.src.replace(/^\//, ''))).length > 8);
    }
    const template = readFileSync(join(repoRoot, 'scripts/sync-emulator-shell.mjs'), 'utf8');
    assert.match(template, /rel="manifest" href="\/emulator\/manifest.json"/);
    for (const page of pages) {
      const html = readFileSync(join(repoRoot, page), 'utf8');
      assert.match(html, /rel="manifest" href="\/emulator\/manifest.json"/, page);
    }
  });

  it('shows the install button on a phone and stays quiet on a desktop', () => {
    const src = readFileSync(join(repoRoot, 'emulator/install-prompt.js'), 'utf8');
    const launch = readFileSync(join(repoRoot, 'emulator/launch.js'), 'utf8');
    assert.match(launch, /\/emulator\/install-prompt\.js/);

    function boot(coarse) {
      const dom = new JSDOM('<!doctype html><html><head></head><body></body></html>', {
        url: 'https://joeheyming.github.io/emulator/gb/',
        runScripts: 'outside-only'
      });
      dom.window.matchMedia = (query) => ({
        matches: coarse && query.includes('pointer: coarse'),
        addEventListener() {}
      });
      dom.window.eval(src);
      dom.window.document.dispatchEvent(new dom.window.Event('DOMContentLoaded'));
      return dom;
    }

    const phone = boot(true);
    const button = phone.window.document.querySelector('.emu-install-button');
    assert.ok(button);
    assert.match(button.textContent, /Add to home screen/);
    button
      .querySelector('.ei-close')
      .dispatchEvent(new phone.window.Event('click', { bubbles: true }));
    assert.equal(phone.window.document.querySelector('.emu-install-button'), null);
    assert.equal(phone.window.localStorage.getItem('emulator.install-prompt.dismissed.v1'), '1');

    assert.equal(boot(false).window.document.querySelector('.emu-install-button'), null);
  });
});
