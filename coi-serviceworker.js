/*! coi-serviceworker v0.1.7 - Guido Zuidhof and contributors, licensed under MIT */
// This service worker adds Cross-Origin Isolation headers to enable SharedArrayBuffer
// Based on https://github.com/niccokunzmann/coi-serviceworker

if (typeof window === 'undefined') {
  // Service Worker context
  self.addEventListener('install', () => self.skipWaiting());
  self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

  // Offline copies for /emulator/ live in this worker. A second worker
  // scoped at /emulator/ would take the page away from this one and drop
  // the isolation headers the cores need. Network first; the cache is
  // only the answer when the network fails.
  const EMULATOR_CACHE = 'heyming-emulator-v1';
  const EJS_HOST = 'cdn.emulatorjs.org';
  const EJS_CAP = 48;
  const SHELL_FILES = [
    '/brand.css',
    '/site.js',
    '/analytics.js',
    '/nav.js',
    '/feedback.js',
    '/share.js',
    '/achievements.js',
    '/proxy.js',
    '/apps-registry.json'
  ];

  /**
   * @param {URL} url
   * @param {string} clientPath pathname of the page that made the request
   * @returns {'shell' | 'core' | ''}
   */
  function emulatorCacheKind(url, clientPath) {
    if (!url || url.protocol === 'blob:' || url.protocol === 'data:') return '';
    if (url.hostname === EJS_HOST && url.pathname.indexOf('/latest/data/') === 0) return 'core';
    if (url.origin !== self.location.origin) return '';
    if (url.pathname.indexOf('/emulator/') === 0) return 'shell';
    if (!clientPath || clientPath.indexOf('/emulator/') !== 0) return '';
    if (SHELL_FILES.indexOf(url.pathname) !== -1) return 'shell';
    if (url.pathname.indexOf('/shared/') === 0) return 'shell';
    return '';
  }
  self.emulatorCacheKind = emulatorCacheKind;

  function shellCompanion(pathname) {
    return SHELL_FILES.indexOf(pathname) !== -1 || pathname.indexOf('/shared/') === 0;
  }

  function withIsolation(response, request) {
    if (
      !response ||
      response.status === 0 ||
      response.type === 'opaque' ||
      response.type === 'opaqueredirect'
    ) {
      return response;
    }
    const headers = new Headers(response.headers);
    if (request.mode === 'navigate') {
      headers.set('Cross-Origin-Opener-Policy', 'same-origin');
      headers.set('Cross-Origin-Embedder-Policy', 'credentialless');
      headers.set('Document-Isolation-Policy', 'isolate-and-credentialless');
    } else {
      headers.set('Cross-Origin-Embedder-Policy', 'credentialless');
      headers.set('Cross-Origin-Resource-Policy', 'same-origin');
    }
    const nullBody = response.status === 204 || response.status === 205 || response.status === 304;
    return new Response(nullBody ? null : response.body, {
      status: response.status,
      statusText: response.statusText,
      headers: headers
    });
  }

  async function clientPathOf(event) {
    if (!event.clientId || !self.clients || typeof self.clients.get !== 'function') return '';
    try {
      const client = await self.clients.get(event.clientId);
      return client && client.url ? new URL(client.url).pathname : '';
    } catch (_) {
      return '';
    }
  }

  async function storeEmulator(request, response, kind) {
    let cache;
    try {
      cache = await caches.open(EMULATOR_CACHE);
      await cache.put(request, response);
    } catch (_) {
      return;
    }
    if (kind !== 'core') return;
    const keys = await cache.keys();
    const cores = [];
    for (let i = 0; i < keys.length; i += 1) {
      if (keys[i].url.indexOf(EJS_HOST) !== -1) cores.push(keys[i]);
    }
    while (cores.length > EJS_CAP) {
      await cache.delete(cores.shift());
    }
  }

  // Header injection strategy:
  //
  //   - Navigation responses (the top-level HTML document): must carry
  //     Cross-Origin-Opener-Policy AND Cross-Origin-Embedder-Policy to
  //     elevate the document to a cross-origin-isolated browsing context.
  //     This is what makes window.crossOriginIsolated === true and enables
  //     SharedArrayBuffer.
  //
  //   - Subresource responses (scripts, workers, fetch(), importScripts):
  //     Emscripten pthread builds spawn a Web Worker via `new Worker(url)`,
  //     and in a COEP parent the WORKER SCRIPT RESPONSE must itself satisfy
  //     COEP — otherwise the worker silently fails to spawn and the runtime
  //     hangs forever on addRunDependency("loading-workers") without an
  //     observable error. The upstream uzdoom-wasm Caddy config sets COOP /
  //     COEP / CORP on every response; we mirror that here for same-origin
  //     subresources so the COI contract holds across the whole subtree.
  //
  // Cross-origin subresources (YouTube iframes, shared CDN scripts) are NOT
  // rewritten here. In 'credentialless' mode the browser fetches them
  // without credentials and won't block the page, so most embeds keep
  // working unchanged.
  self.addEventListener('fetch', function (event) {
    const request = event.request;
    if (request.method !== 'GET') return;
    if (request.cache === 'only-if-cached' && request.mode !== 'same-origin') return;

    let requestURL;
    try {
      requestURL = new URL(request.url);
    } catch (_) {
      return;
    }

    // cdn.emulatorjs.org is the core. Everything else cross-origin stays
    // untouched so COEP credentialless can fetch it itself.
    if (requestURL.origin !== self.location.origin && requestURL.hostname !== EJS_HOST) return;

    // Never intercept blob: or data: URLs — the browser handles them
    // natively and wrapping their response body in a new Response can
    // break consumers (e.g. EmulatorJS fetching blob ROM URLs).
    if (requestURL.protocol === 'blob:' || requestURL.protocol === 'data:') return;

    // /mc/ loads yee's game from another origin and does not need the isolation
    // headers. Let the browser fetch it directly.
    if (requestURL.origin === self.location.origin && requestURL.pathname.startsWith('/mc/'))
      return;

    event.respondWith(
      (async function () {
        const sameOrigin = requestURL.origin === self.location.origin;
        // Start the network fetch immediately so clients.get() or caches.open()
        // can never stall a live response.
        const fetchPromise = fetch(request);
        const directKind = emulatorCacheKind(requestURL, '');
        const needsClientLookup = !directKind && sameOrigin && shellCompanion(requestURL.pathname);
        const hasRange = request.headers.has('range');

        try {
          const response = await fetchPromise;
          if (!hasRange && (directKind || needsClientLookup)) {
            const store =
              response && response.status !== 206 && (response.type === 'opaque' || response.ok);
            if (store) {
              const cloned = response.clone();
              event.waitUntil(
                (async function () {
                  const kind =
                    directKind || emulatorCacheKind(requestURL, await clientPathOf(event));
                  if (kind) await storeEmulator(request, cloned, kind);
                })()
              );
            }
          }
          // A rewritten cross-origin response would carry our CORP and the
          // browser would refuse the EmulatorJS core. Leave CDN bytes as
          // the network sent them.
          return sameOrigin ? withIsolation(response, request) : response;
        } catch (err) {
          if (!hasRange && (directKind || needsClientLookup)) {
            const kind = directKind || emulatorCacheKind(requestURL, await clientPathOf(event));
            if (kind) {
              try {
                const cache = await caches.open(EMULATOR_CACHE);
                // Offline only. A page or a core file asked for with a different
                // ?v= or ?rom= than the copy on hand is still the right file.
                const cached =
                  (await cache.match(request)) ||
                  (await cache.match(request, { ignoreSearch: true }));
                if (cached) return sameOrigin ? withIsolation(cached, request) : cached;
              } catch (_) {
                /* fall through to network error */
              }
            }
          }
          console.error('[coi-sw] fetch error:', err);
          return fetch(request);
        }
      })()
    );
  });
} else {
  // Window context - register the service worker
  (function () {
    // Bootstrap race to watch for: on first visit the SW registers and hits
    // 'activated', then calls clients.claim(). But the page was fetched from
    // the network BEFORE the SW was the controller, so no COI headers made
    // it through. Reloading right after 'activated' is still racy — the
    // reload may dispatch before the client is actually under SW control,
    // and the reload goes to network again. The reliable signal is the
    // 'controllerchange' event on navigator.serviceWorker: that fires when
    // the SW is bound as this client's controller. Only reload after that.
    //
    // Allow up to 3 reload attempts (counted in sessionStorage) so that a
    // truly broken setup fails loud instead of infinite-looping.
    const attemptsKey = 'coi-serviceworker-attempts';
    const MAX_ATTEMPTS = 3;

    const urlParams = new URLSearchParams(window.location.search);
    const debugMode =
      urlParams.get('coi-debug') === '1' || localStorage.getItem('coi-debug') === '1';

    if (debugMode) {
      console.log('COI Service Worker: Debug mode enabled (auto-reload disabled)');
    }

    if (window.crossOriginIsolated) {
      sessionStorage.removeItem(attemptsKey);
      document.documentElement.classList.remove('coi-pending');
      console.log('✓ Cross-origin isolated - SharedArrayBuffer available');
      return;
    }

    if (!('serviceWorker' in navigator)) {
      console.warn('Service workers not supported - SharedArrayBuffer unavailable');
      return;
    }

    const currentScript = document.currentScript;
    const scriptPath = currentScript ? currentScript.src : '/coi-serviceworker.js';

    const attempt = parseInt(sessionStorage.getItem(attemptsKey) || '0', 10);

    function scheduleReload(reason) {
      if (debugMode) return;
      if (attempt >= MAX_ATTEMPTS) {
        console.warn(
          'COI: crossOriginIsolated still false after ' +
            attempt +
            ' reload(s). ' +
            'SharedArrayBuffer will be unavailable on this page.'
        );
        // Clear the counter so the next navigation is not trapped in
        // this branch. A manual refresh is what actually gets the active
        // worker controlling the document, so do that once ourselves.
        // doom/coi.js uses the same key and shows the error card if the
        // recovery navigation is still not isolated.
        sessionStorage.removeItem(attemptsKey);
        if (!debugMode && sessionStorage.getItem('coi-recover-reload') !== '1') {
          sessionStorage.setItem('coi-recover-reload', '1');
          console.log('COI: reloading (recover)');
          window.location.reload();
          return;
        }
        document.documentElement.classList.remove('coi-pending');
        return;
      }
      sessionStorage.setItem(attemptsKey, String(attempt + 1));
      console.log(
        'COI: reloading (' + reason + ', attempt ' + (attempt + 1) + '/' + MAX_ATTEMPTS + ')'
      );
      window.location.reload();
    }

    // Wait for the SW to actually become *this client's* controller before
    // triggering a reload. 'controllerchange' fires when navigator.
    // serviceWorker.controller flips from null to non-null. If the SW is
    // already the controller at script run time, reload is safe now.
    function waitForController(timeoutMs) {
      return new Promise(function (resolve) {
        if (navigator.serviceWorker.controller) {
          resolve('already-controlling');
          return;
        }
        var done = false;
        var timer = setTimeout(function () {
          if (done) return;
          done = true;
          resolve('timeout');
        }, timeoutMs);
        navigator.serviceWorker.addEventListener(
          'controllerchange',
          function () {
            if (done) return;
            done = true;
            clearTimeout(timer);
            resolve('controllerchange');
          },
          { once: true }
        );
      });
    }

    navigator.serviceWorker
      .register(scriptPath)
      .then(function (registration) {
        console.log('COI Service Worker registered:', registration.scope);

        // Hard reload (Cmd+Shift+R / Ctrl+Shift+R) bypasses the SW for
        // the navigation, so the document has no COOP/COEP and
        // crossOriginIsolated is false even though the SW is registered
        // and active from a previous session. Waiting for 'controller-
        // change' is pointless in that state: the SW won't go through a
        // new install/activate cycle, so clients.claim() won't fire
        // again and the event will never come. One normal reload puts
        // the active worker in control. Reloading again while we are
        // still uncontrolled just burns the attempt budget and strands
        // the page on the error card; a later manual refresh works.
        if (
          attempt === 0 &&
          registration.active &&
          !navigator.serviceWorker.controller &&
          !window.crossOriginIsolated
        ) {
          scheduleReload('hard-reload-bypass');
          return null;
        }

        return waitForController(5000);
      })
      .then(function (reason) {
        if (reason === null) return; // scheduleReload already fired
        if (!window.crossOriginIsolated) {
          scheduleReload(reason);
        } else {
          sessionStorage.removeItem(attemptsKey);
          document.documentElement.classList.remove('coi-pending');
          console.log('✓ Cross-origin isolated');
        }
      })
      .catch(function (err) {
        console.error('COI Service Worker registration failed:', err);
      });
  })();
}
