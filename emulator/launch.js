// Boot orchestrator for the unified /emulator/ shell.
//
// Reads `/emulator/<console>/` (or legacy `?console=`) and either:
//   - specializes the static boot card (brand, file-accept, controls
//     help, identity accent CSS variables) for that console, OR
//   - swaps the static boot card out for a console picker so the
//     visitor can choose between NES / Sega / Game Boy / ...
//
// Also defines `window.launchEmulator(romSource, romName)`. The local-file
// picker calls it, and so does a tile click and a `?rom=` deep link after
// the Archive bytes are wrapped in a File. A tile writes `?rom=<name>` with
// pushHistorySilent so Back returns to the list without a second page view.
// Sega CD and Saturn deep links stay on the download handoff. Once a game is
// chosen, launchEmulator loads the play path (emulator/play.js: play chrome,
// achievements, Ruffle or emulator/ejs-mount.js) and hands it the ROM. Live
// chat mounts with the page and is awaited first, so its keyboard guard
// wraps addEventListener before SOCD and EmulatorJS bind keys. BIOS lives
// in emulator/bios.js. This file keeps boot-card orchestration.
//
// Lean-back (TV / console): hides the file picker, starts `?rom=<name>`
// in the page when that console streams, and wires D-pad focus via
// emulatorLeanback.applyRovingTabindex.
//
// Without cross-origin isolation there is no SharedArrayBuffer, so EmulatorJS
// boots its normal single-thread cores with EJS_threads pinned off. The game
// list does not wait for that isolation. A core with no single-thread build
// waits when the visitor starts a game. Missing WebAssembly itself is fatal.
(function () {
  'use strict';

  // A console page paints a static fallback card, and this script then swaps
  // in the real header and game list. Keep the fallback invisible (its space
  // stays reserved) until that swap is done, so nothing visible moves. This
  // runs while <head> parses, before the first paint. emulator.css reveals the
  // page after a delay if the swap never happens.
  if (window.getEmulatorConsoleIdFromPathname?.(window.location.pathname)) {
    document.documentElement.classList.add('emu-pending');
  }

  window.heymingAnalytics?.enable('play-counts');

  // Median display frame interval, read by ejs-mount.js when it decides
  // whether a phone can run without audio_sync. Unset until the sample ends.
  if (typeof window.requestAnimationFrame === 'function') {
    const gaps = [];
    let last = 0;
    const tick = (now) => {
      if (last) gaps.push(now - last);
      last = now;
      if (gaps.length < 15) {
        window.requestAnimationFrame(tick);
        return;
      }
      gaps.sort((a, b) => a - b);
      window.emulatorFrameMs = gaps[Math.floor(gaps.length / 2)];
    };
    window.requestAnimationFrame(tick);
  }

  let runtimeBlocked = false;
  /** True when we booted a core without cross-origin isolation (no threads). */
  let singleThreadMode = false;
  let pickerRoving = null;
  /** Last console library we fetched. The in-page browser's list wins when it has one. */
  let listedRoms = null;

  // Pages list only what their first screen renders. The game list (a
  // console page) and the play path load here, in this order, when needed.
  // bios.js is not in this list: only a console with biosRequired uses it,
  // and that console's page loads it (or the game list does, below).
  const LISTING_SCRIPTS = [
    '/emulator/internet-archive.js',
    '/emulator/rom-acquire.js',
    '/emulator/games-sheet.js',
    '/emulator/resumes.js',
    '/emulator/rom-browser.js'
  ];
  const PLAY_SCRIPTS = [
    '/emulator/resumes.js',
    '/emulator/socd.js',
    '/emulator/ejs-mount.js',
    '/emulator/key-sheet.js',
    '/emulator/play.js'
  ];
  const RUFFLE_PLAY_SCRIPTS = ['/emulator/key-sheet.js', '/emulator/play.js'];
  const PPSSPP_PLAY_SCRIPTS = [
    '/emulator/resumes.js',
    '/emulator/psp/ppsspp-shared.js',
    '/emulator/psp/ppsspp-touch.js',
    '/emulator/psp/ppsspp-player.js',
    '/emulator/play.js'
  ];

  /**
   * Flash runs in Ruffle, which the flash page loads itself. PSP runs its own
   * PPSSPP build in a worker. Neither mounts EmulatorJS.
   */
  function playScripts(cfg) {
    if (cfg.player === 'ruffle') return RUFFLE_PLAY_SCRIPTS;
    if (cfg.player === 'ppsspp') return PPSSPP_PLAY_SCRIPTS;
    return PLAY_SCRIPTS;
  }

  /** What to fetch when the pointer heads for the game list. */
  function playPreloads(cfg) {
    if (cfg.player === 'ruffle') return [];
    if (cfg.player === 'ppsspp') return ['/emulator/psp/ppsspp-worker.js'];
    return ['https://cdn.emulatorjs.org/latest/data/loader.js'];
  }

  /**
   * iPadOS "Request Desktop Website" reports a Mac and hides the iPad token.
   * A touch Mac is that iPad. iPhone/iPad in the UA covers mobile site mode.
   */
  function iosFilesPicker() {
    const nav = navigator;
    if (!nav) return false;
    const ua = nav.userAgent || '';
    if (/iPad|iPhone|iPod/i.test(ua)) return true;
    const touch = nav.maxTouchPoints || 0;
    if (touch < 2) return false;
    return /Macintosh/i.test(ua) || nav.platform === 'MacIntel';
  }

  /**
   * iPad Safari greys out a file whose type it does not know. .swf is one of
   * those, and so is a .zip while accept lists only the Flash MIME type.
   * Drop the filter there; prepareFlashRom checks the bytes.
   * @param {HTMLInputElement | null} input
   * @param {object | null | undefined} cfg
   */
  function applyRomAccept(input, cfg) {
    if (!input) return;
    input.multiple = !!(cfg && cfg.discSets);
    if (cfg && cfg.player === 'ruffle' && iosFilesPicker()) {
      input.removeAttribute('accept');
      return;
    }
    if (cfg && cfg.fileAccept) input.setAttribute('accept', cfg.fileAccept);
  }

  function openRomFilePicker() {
    const input = document.getElementById('romFileInput');
    if (!input) return;
    const cfg = window.getEmulatorConsole && window.getEmulatorConsole();
    applyRomAccept(input, cfg);
    input.value = '';
    input.click();
  }

  window.openEmulatorRomPicker = openRomFilePicker;

  function playingTitleFrom(romName) {
    return (
      String(romName || 'game')
        .replace(
          /\.(zip|7z|chd|cdi|gdi|pbp|iso|cue|bin|gba|nes|sfc|smc|md|gen|n64|z64|v64|gb|gbc|nds|gg|ngp|ngc|swf|32x|a26|cso)$/i,
          ''
        )
        .trim() || 'game'
    );
  }

  /**
   * A named .swf plays as itself. A .zip, or a file iPad saved with no
   * extension, goes through flash-file.js, which stays off the first screen.
   * @param {Blob} romSource
   * @param {string} romName
   * @returns {Promise<{ file: Blob, name: string } | { error: string }>}
   */
  async function prepareFlashRom(romSource, romName) {
    const name = String(romName || '').trim();
    if (/\.swf$/i.test(name)) return { file: romSource, name };
    try {
      await loadInOrder(['/emulator/flash-file.js']);
    } catch (err) {
      console.error('launchEmulator: flash file helper did not load', err);
      return { error: 'The Flash player did not load. Check your connection and try again.' };
    }
    const api = window.emulatorFlashFile;
    if (!api || typeof api.prepare !== 'function') {
      return { error: 'The Flash player did not load. Check your connection and try again.' };
    }
    try {
      return await api.prepare(romSource, name);
    } catch (err) {
      return {
        error: err && err.userMessage ? err.userMessage : 'Could not read that Flash file.'
      };
    }
  }

  function lazy() {
    return import('/shared/lazy.js');
  }

  function loadInOrder(srcs) {
    return lazy().then((l) => l.loadScriptsInOrder(srcs));
  }

  // One room for the hub and every console. The guard inside mountLiveChat
  // has to exist before the play path registers key handlers.
  /** @type {Promise<void> | null} */
  let emulatorChat = null;
  function mountEmulatorChat() {
    if (!emulatorChat) {
      emulatorChat = import('/emulator/live-chat-mount.js')
        .then((mod) => mod.mountEmulatorChat())
        .catch((err) => {
          console.warn('[emulator] live chat did not load:', err);
        });
    }
    return emulatorChat;
  }

  function ready(fn) {
    if (document.readyState !== 'loading') fn();
    else document.addEventListener('DOMContentLoaded', fn);
  }

  function leanback() {
    return window.emulatorLeanback || null;
  }

  function isTv() {
    return !!(leanback() && leanback().isTv);
  }

  function bios() {
    return window.emulatorBios || null;
  }

  function romAcquire() {
    return window.emulatorRomAcquire || null;
  }

  function escapeHtml(s) {
    return String(s).replace(
      /[&<>"']/g,
      (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])
    );
  }

  /**
   * Console photo when the registry has one; emoji otherwise (Flash), and
   * while offline, when the photo's host cannot answer.
   */
  function logoHtml(cfg, kind) {
    const emoji = (cfg && cfg.emoji) || '🎮';
    if (!cfg || !cfg.logo || navigator.onLine === false) {
      const cls = kind === 'picker' ? 'picker-emoji' : 'brand-logo';
      return `<span class="${cls}">${emoji}</span>`;
    }
    const cls = kind === 'picker' ? 'picker-logo' : 'brand-logo';
    return `<img class="${cls}" data-emoji="${escapeHtml(emoji)}" src="${escapeHtml(
      cfg.logo
    )}" alt="" width="320" height="180" />`;
  }

  // A console photo that fails to load (offline, or its host is down) turns
  // into the console's emoji. Image errors do not bubble, so listen in the
  // capture phase. This runs before the pages' own images are parsed, so it
  // also covers the static photo in each console page.
  document.addEventListener(
    'error',
    (event) => {
      const img = event.target;
      if (!img || img.tagName !== 'IMG' || !img.matches('img.brand-logo, img.picker-logo')) return;
      const cfg = window.getEmulatorConsole && window.getEmulatorConsole();
      const emoji = img.dataset.emoji || (cfg && cfg.emoji) || '🎮';
      const stand = document.createElement('span');
      stand.className = img.classList.contains('picker-logo') ? 'picker-emoji' : 'brand-logo';
      stand.textContent = emoji;
      stand.setAttribute('aria-hidden', 'true');
      img.replaceWith(stand);
    },
    true
  );

  function hexToRgba(hex, alpha) {
    const m = /^#?([0-9a-f]{6})$/i.exec(hex);
    if (!m) return hex;
    const n = parseInt(m[1], 16);
    return `rgba(${(n >> 16) & 0xff}, ${(n >> 8) & 0xff}, ${n & 0xff}, ${alpha})`;
  }

  /** Mix hex toward white so console identity colors clear AA on dark surfaces. */
  function mixHexWithWhite(hex, amount) {
    const m = /^#?([0-9a-f]{6})$/i.exec(hex);
    if (!m) return hex;
    const n = parseInt(m[1], 16);
    const mix = (c) => Math.round(c + (255 - c) * amount);
    const r = mix((n >> 16) & 0xff);
    const g = mix((n >> 8) & 0xff);
    const b = mix(n & 0xff);
    return `#${((1 << 24) | (r << 16) | (g << 8) | b).toString(16).slice(1)}`;
  }

  function isDarkTheme() {
    const explicit = document.documentElement.getAttribute('data-theme');
    if (explicit === 'dark') return true;
    if (explicit === 'light') return false;
    return window.matchMedia('(prefers-color-scheme: dark)').matches;
  }

  /**
   * Console landers already have their SEO title in <title>. Replacing it
   * made a later history page view look like a different screen. Restore
   * that base; a running game prepends its name instead.
   */
  function setDocumentTitle() {
    if (typeof window.prependBaseTitle === 'function') window.prependBaseTitle('');
  }

  function applyConsoleIdentity(cfg) {
    // Identity tokens live on :root so brand.css cascades pick them up
    // and the rom-browser shadow DOM inherits them automatically. One
    // source of truth per console — no per-page CSS overrides.
    //
    // Dark mode: brand.css lifts --accent-primary for AA on dark cards;
    // console accents (PS1 navy, SNES deep purple) need the same treatment
    // or buttons/status text fail contrast.
    const root = document.documentElement;
    const dark = isDarkTheme();
    const bright = dark ? mixHexWithWhite(cfg.accentHex, 0.38) : cfg.accentHex;
    const goldBase = cfg.accentGoldHex || cfg.accentHex;
    const gold = dark ? mixHexWithWhite(goldBase, 0.5) : goldBase;
    root.style.setProperty('--accent-bright', bright);
    root.style.setProperty('--accent-bright-soft', hexToRgba(bright, dark ? 0.16 : 0.08));
    root.style.setProperty('--accent-bright-ring', hexToRgba(bright, dark ? 0.35 : 0.25));
    root.style.setProperty('--accent-gold', gold);
    root.setAttribute('data-emulator-console', cfg.id);
    setDocumentTitle();
  }

  let identityCfg = null;

  function watchThemeForIdentity() {
    if (watchThemeForIdentity._wired) return;
    watchThemeForIdentity._wired = true;
    const reapply = () => {
      if (identityCfg) applyConsoleIdentity(identityCfg);
    };
    window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', reapply);
    new MutationObserver(reapply).observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme']
    });
  }

  function hasGamepadApi() {
    return typeof navigator.getGamepads === 'function';
  }

  function gamepadBannerHtml() {
    const lb = leanback();
    const show = isTv() || (lb && lb.hasGamepad);
    if (!show) return '';
    const connected = lb && lb.hasGamepad;
    const msg = !hasGamepadApi()
      ? 'Use the D-pad to navigate'
      : connected
      ? 'Controller connected — use D-pad to pick a game'
      : 'Connect a controller, or use the remote D-pad to navigate';
    return `<p class="leanback-banner" id="leanbackBanner" data-connected="${
      connected ? '1' : '0'
    }">${escapeHtml(msg)}</p>`;
  }

  function refreshGamepadBanner() {
    const el = document.getElementById('leanbackBanner');
    const lb = leanback();
    if (!el || !lb) return;
    const connected = lb.hasGamepad;
    el.dataset.connected = connected ? '1' : '0';
    el.textContent = !hasGamepadApi()
      ? 'Use the D-pad to navigate'
      : connected
      ? 'Controller connected — use D-pad to pick a game'
      : 'Connect a controller, or use the remote D-pad to navigate';
  }

  function wasmSupported() {
    if (typeof WebAssembly !== 'object' || typeof WebAssembly.Module !== 'function') return false;
    try {
      // Empty valid WASM module: namespace presence alone is not proof that
      // this embedded engine permits compilation.
      new WebAssembly.Module(new Uint8Array([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0]));
      return true;
    } catch (_) {
      return false;
    }
  }

  /** @param {object|null} cfg */
  function canRunWithoutCoi(cfg) {
    // Picker page: nothing to emulate yet, always let it render.
    if (!cfg) return true;
    // EmulatorJS defaults EJS_threads to false. COI improves performance by
    // making threaded builds available; it is not required by most cores in
    // this registry. A browser without WebAssembly cannot run any of them,
    // and a core marked requiresThreads ships only a threaded build.
    if (cfg.requiresThreads) return false;
    return wasmSupported();
  }

  /**
   * PPSSPP (PSP) is single-threaded by design, so missing isolation costs it
   * nothing and the single-thread banner would only alarm.
   * @param {{ player?: string }} cfg
   */
  function hasThreadedBuild(cfg) {
    return cfg.player !== 'ppsspp';
  }

  function webgl2Supported() {
    try {
      const canvas = document.createElement('canvas');
      if (!canvas || typeof canvas.getContext !== 'function') return false;
      return !!canvas.getContext('webgl2');
    } catch (_) {
      return false;
    }
  }

  /** @param {'threads' | 'webgl2' | undefined} [reason] */
  function renderRuntimeUnavailable(reason) {
    const bootCard = document.getElementById('boot-card');
    if (!bootCard) return;
    if (reason === 'webgl2') {
      bootCard.innerHTML = `
      <h2>WebGL2 unavailable</h2>
      <p class="coi-fail-copy">
        This console draws with WebGL2. This browser does not have it, so the
        emulator cannot start.
      </p>
      <p class="picker-help">
        Desktop Chrome, Edge, Firefox, or Safari can run it.
        <a href="/emulator/">All consoles</a>
      </p>
    `;
      return;
    }
    if (reason === 'threads') {
      bootCard.innerHTML = `
      <h2>Threads unavailable</h2>
      <p class="coi-fail-copy">
        This console needs SharedArrayBuffer, which the browser only allows on a
        cross-origin isolated page. Reload once so the page can isolate itself.
      </p>
      <p class="picker-help">
        A plain local static server cannot isolate the page; open the live site instead.
        <a href="/emulator/">All consoles</a>
      </p>
    `;
      return;
    }
    bootCard.innerHTML = `
      <h2>Emulator unavailable</h2>
      <p class="coi-fail-copy">
        This browser has no WebAssembly support, so no emulator core can run here.
      </p>
      <p class="picker-help">
        Desktop Chrome, Edge, Firefox, and Safari support every console here.
      </p>
    `;
  }

  /** Boot-card banner for single-thread mode; expectation-setting, not an error. */
  function singleThreadNoticeHtml() {
    if (!singleThreadMode) return '';
    return `<p class="leanback-banner" data-single-thread="1" data-connected="0">
        Single-thread mode — this browser has no SharedArrayBuffer, so frame
        rates may dip. Save states still work.
      </p>`;
  }

  /**
   * Isolation may arrive after the list is already on screen. Place a late
   * notice inside the collapsed controls drawer rather than growing
   * .boot-card-header above the scroll viewport (which shifts the whole
   * game list down on mobile — CLS).
   */
  function ensureSingleThreadNotice() {
    if (!singleThreadMode) return;
    const bootCard = document.getElementById('boot-card');
    if (!bootCard || bootCard.querySelector('[data-single-thread]')) return;
    const panel = bootCard.querySelector('.controls-panel');
    const target = panel || bootCard.querySelector('.boot-card-header');
    if (!target) return;
    const wrap = document.createElement('div');
    wrap.innerHTML = singleThreadNoticeHtml();
    const node = wrap.firstElementChild;
    if (!node) return;
    if (panel) {
      panel.prepend(node);
      return;
    }
    const banner = target.querySelector('#leanbackBanner');
    if (banner) target.insertBefore(node, banner.nextSibling);
    else target.insertBefore(node, target.children[1] || null);
  }

  /** One in-flight wait. The list never blocks on it. */
  let coiPromise = null;
  function coiReady() {
    if (window.crossOriginIsolated) return Promise.resolve(true);
    if (!coiPromise) {
      const lb = leanback();
      coiPromise =
        lb && typeof lb.whenCoiSettled === 'function'
          ? lb.whenCoiSettled()
          : Promise.resolve(false);
    }
    return coiPromise;
  }

  // Keyboard, a remote, and a controller all move from the focused control.
  // The nav toggle does not count: it takes focus on load.
  function focusWhenIdle(el, force) {
    if (!el) return false;
    const remote = window.heymingRemote;
    if (remote && typeof remote.focusIfIdle === 'function') {
      return remote.focusIfIdle(el, !!force, true);
    }
    if (!force) {
      const active = document.activeElement;
      const idle =
        !active ||
        active === document.body ||
        active === document.documentElement ||
        (active.classList && active.classList.contains('heyming-nav-toggle'));
      if (!idle) return false;
    }
    try {
      el.focus({ preventScroll: true, focusVisible: true });
    } catch (err) {
      try {
        el.focus();
      } catch (err2) {
        return false;
      }
    }
    return document.activeElement === el;
  }

  function deepActive() {
    let active = document.activeElement;
    let guard = 0;
    while (active && active.shadowRoot && active.shadowRoot.activeElement && guard < 8) {
      active = active.shadowRoot.activeElement;
      guard += 1;
    }
    return active;
  }

  // wireTvFocus runs before any card exists, so it can only reach the
  // search toggle. Once the list paints, take that focus if the visitor
  // has not moved to another control.
  function focusFirstRomCardIfIdle(bootCard) {
    if (!isTv()) return;
    const browser = bootCard.querySelector('rom-browser');
    const root = browser && browser.shadowRoot;
    if (!root) return;
    const card = root.querySelector('.rom-card');
    if (!card) return;
    const active = deepActive();
    const toggle = root.getElementById('searchToggleBtn');
    const idle =
      !active ||
      active === document.body ||
      active === document.documentElement ||
      active === bootCard ||
      active === toggle ||
      (active.classList && active.classList.contains('heyming-nav-toggle'));
    if (!idle) return;
    try {
      card.focus({ preventScroll: false });
    } catch (err) {
      try {
        card.focus();
      } catch (err2) {
        return;
      }
    }
  }

  function wireTvFocus(bootCard) {
    const lb = leanback();
    if (lb && isTv()) {
      wireTvGrid(bootCard, lb);
      return;
    }

    // Desktop and a phone: land on the first console, or Load ROM while
    // the collection is still on its way. The game list takes over once
    // it paints, if focus is still on this placeholder.
    const start = bootCard.querySelector('.picker-grid .picker-tile, #loadRomBtn');
    if (!start) return;
    const previous = document.querySelector('[data-initial-focus]');
    if (previous && previous !== start) previous.removeAttribute('data-initial-focus');
    start.setAttribute('data-initial-focus', '');
    focusWhenIdle(start, false);
  }

  function wireTvGrid(bootCard, lb) {
    if (pickerRoving) {
      pickerRoving.dispose();
      pickerRoving = null;
    }

    const grid = bootCard.querySelector('.picker-grid');
    if (grid) {
      // Include showcase tiles outside the console grid (e.g. Flash).
      const focusRoot = bootCard;
      pickerRoving = lb.applyRovingTabindex(focusRoot, {
        selector: '.picker-grid .picker-tile, .picker-extra .picker-tile'
      });
      pickerRoving.focusFirst();
      return;
    }

    // Console boot card: focus a game card once the list is painted, or the
    // search toggle while the collection is still loading. The ready event
    // covers the usual case, where this runs before any card exists.
    const browser = bootCard.querySelector('rom-browser');
    if (browser) {
      browser.addEventListener('rom-list-ready', () => {
        focusFirstRomCardIfIdle(bootCard);
      });
    }
    const romRoot = browser?.shadowRoot;
    const focusTarget =
      romRoot?.querySelector('.rom-card') || romRoot?.getElementById('searchToggleBtn') || null;
    if (focusTarget) focusTarget.focus({ preventScroll: false });
  }

  function gameListHref() {
    const url = new URL(window.location.href);
    url.searchParams.delete('rom');
    url.hash = '';
    return `${url.pathname}${url.search}`;
  }

  /**
   * @param {{ emoji?: string, title?: string } | null} cfg
   * @param {string} [playingTitle] while a game is up, the console crumb returns to the list
   */
  function renderEmuBreadcrumbs(cfg, playingTitle) {
    const nav = document.getElementById('emu-breadcrumbs');
    const header = document.getElementById('emu-header');
    if (!nav || typeof window.renderBreadcrumbs !== 'function') return;

    // Lean-back / TV: D-pad focuses the picker; hide the trail so it
    // doesn't steal visual hierarchy (same idea as watch fullscreen).
    if (isTv()) {
      if (header) header.hidden = true;
      return;
    }
    if (header) header.hidden = false;

    if (!cfg) {
      window.renderBreadcrumbs(nav, [{ emoji: '🎮', label: 'Emulator' }]);
      return;
    }
    /** @type {Array<{ emoji?: string, label: string, href?: string }>} */
    const crumbs = [
      { emoji: '🎮', label: 'Emulator', href: '/emulator/' },
      { emoji: cfg.emoji, label: cfg.title }
    ];
    if (playingTitle) {
      crumbs[1].href = gameListHref();
      crumbs.push({ label: playingTitle });
    }
    window.renderBreadcrumbs(nav, crumbs);
    if (playingTitle) mountGameSwitcher(nav, cfg, playingTitle);
  }

  /**
   * Games already on the page, or the library fetched for a deep link.
   * @returns {object[] | null}
   */
  function knownRoms() {
    const browser = document.querySelector('rom-browser');
    if (browser && Array.isArray(browser.allRoms) && browser.allRoms.length) return browser.allRoms;
    return listedRoms;
  }

  /**
   * Sheet box art is either an https URL or a small data-URI image.
   * @param {string} value
   */
  function sheetArtUrl(value) {
    const url = String(value || '').trim();
    if (/^https:\/\//i.test(url)) return url;
    if (/^data:image\/(?:jpeg|png|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(url)) return url;
    return '';
  }

  /**
   * The running game's crumb is a typeahead over this console's library.
   * Picking one reloads into `?rom=`, because a live core cannot be swapped in place.
   * @param {HTMLElement} nav
   * @param {{ id?: string }} cfg
   * @param {string} playingTitle
   */
  function mountGameSwitcher(nav, cfg, playingTitle) {
    const current = nav.querySelector('.app-crumb--current');
    if (!current) return;

    const wrap = document.createElement('div');
    wrap.className = 'emu-game-switch';
    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'app-crumb app-crumb--current emu-game-switch-input';
    input.value = playingTitle;
    input.autocomplete = 'off';
    input.spellcheck = false;
    input.setAttribute('role', 'combobox');
    input.setAttribute('aria-autocomplete', 'list');
    input.setAttribute('aria-expanded', 'false');
    input.setAttribute('aria-label', 'Choose a game');
    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'emu-game-switch-toggle';
    toggle.setAttribute('aria-label', 'Show games');
    toggle.textContent = '▾';
    const list = document.createElement('ul');
    list.className = 'emu-game-switch-list';
    list.id = 'emu-game-listbox';
    list.setAttribute('role', 'listbox');
    list.hidden = true;
    input.setAttribute('aria-controls', list.id);
    wrap.append(input, toggle, list);
    current.replaceWith(wrap);

    const PAGE = 12;
    /** @type {object[]} */
    let sorted = [];
    /** @type {object[]} */
    let pool = [];
    /** @type {object[]} */
    let hits = [];
    let shown = 0;
    let active = -1;
    let navigating = false;
    let failed = false;
    /** @type {object | null} */
    let playing = null;

    const isCurrent = (rom) =>
      playing
        ? rom === playing
        : romQueryId(rom).toLowerCase() === playingTitle.trim().toLowerCase();

    const close = () => {
      list.hidden = true;
      list.replaceChildren();
      pool = [];
      hits = [];
      shown = 0;
      active = -1;
      input.setAttribute('aria-expanded', 'false');
      input.removeAttribute('aria-activedescendant');
    };

    const go = (rom) => {
      const id = romQueryId(rom);
      if (!id || isCurrent(rom)) {
        input.value = playingTitle;
        close();
        return;
      }
      navigating = true;
      const url = new URL(window.location.href);
      url.searchParams.set('rom', id);
      url.hash = '';
      window.location.assign(`${url.pathname}${url.search}`);
    };

    const paintActive = () => {
      const options = [...list.querySelectorAll('[role="option"]')];
      options.forEach((el, i) => {
        el.setAttribute('aria-selected', i === active ? 'true' : 'false');
      });
      const chosen = options[active];
      if (chosen) {
        input.setAttribute('aria-activedescendant', chosen.id);
        if (typeof chosen.scrollIntoView === 'function') {
          chosen.scrollIntoView({ block: 'nearest' });
        }
      } else {
        input.removeAttribute('aria-activedescendant');
      }
    };

    /**
     * @param {object} rom
     * @param {number} index
     */
    const optionNode = (rom, index) => {
      const option = document.createElement('li');
      option.className = 'emu-game-switch-option';
      option.id = `emu-game-opt-${index}`;
      option.setAttribute('role', 'option');
      const art = sheetArtUrl(rom.thumbnailUrl);
      if (art) {
        const img = document.createElement('img');
        img.alt = '';
        img.decoding = 'async';
        const mirror = romAcquire()?.thumbnailMirrorUrl?.(art) || '';
        if (mirror) {
          img.addEventListener(
            'error',
            () => {
              img.src = mirror;
            },
            { once: true }
          );
        }
        img.src = art;
        option.appendChild(img);
      } else {
        const blank = document.createElement('span');
        blank.className = 'emu-game-switch-art';
        blank.setAttribute('aria-hidden', 'true');
        option.appendChild(blank);
      }
      const name = document.createElement('span');
      name.textContent = rom.title || rom.name || romQueryId(rom);
      option.appendChild(name);
      option.addEventListener('pointerdown', (event) => {
        event.preventDefault();
        go(rom);
      });
      return option;
    };

    const matches = (query) => {
      const q = String(query || '')
        .trim()
        .toLowerCase();
      if (!sorted.length) return [];
      if (!q) return sorted;
      if (q === playingTitle.trim().toLowerCase()) {
        const at = Math.max(
          0,
          sorted.findIndex((rom) => isCurrent(rom))
        );
        return sorted.slice(at);
      }
      return sorted.filter((rom) =>
        String(rom.title || rom.name || '')
          .toLowerCase()
          .includes(q)
      );
    };

    const appendPage = () => {
      const next = pool.slice(shown, shown + PAGE);
      next.forEach((rom, offset) => list.appendChild(optionNode(rom, shown + offset)));
      shown += next.length;
      hits = pool.slice(0, shown);
    };

    const render = (query) => {
      pool = matches(query);
      shown = 0;
      hits = [];
      list.replaceChildren();
      active = -1;
      if (!pool.length) {
        const note = document.createElement('li');
        note.className = 'emu-game-switch-empty';
        note.textContent = failed
          ? 'Game list did not load'
          : sorted.length
          ? 'No matching games'
          : 'Loading games…';
        list.appendChild(note);
      } else {
        appendPage();
      }
      const rect = wrap.getBoundingClientRect();
      list.style.top = `${rect.bottom + 6}px`;
      list.style.left = `${Math.max(8, rect.left)}px`;
      list.hidden = false;
      list.scrollTop = 0;
      input.setAttribute('aria-expanded', 'true');
      const currentHit = hits.findIndex((rom) => isCurrent(rom));
      if (currentHit >= 0) active = currentHit;
      paintActive();
    };

    list.addEventListener('scroll', () => {
      if (list.hidden || shown >= pool.length) return;
      if (list.scrollHeight <= list.clientHeight + 1) return;
      if (list.scrollTop + list.clientHeight < list.scrollHeight - 32) return;
      appendPage();
    });

    const renderInput = window.debounceTask(() => render(input.value), 100);
    const scheduleRender = () => renderInput.schedule();

    const open = () => {
      input.focus();
      if (list.hidden) render(input.value);
    };

    input.addEventListener('focus', () => {
      input.select();
      if (list.hidden) render(input.value);
    });
    input.addEventListener('click', () => {
      if (list.hidden) render(input.value);
    });
    input.addEventListener('input', scheduleRender);
    toggle.addEventListener('pointerdown', (event) => {
      event.preventDefault();
      open();
    });
    input.addEventListener('keydown', (event) => {
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        if (list.hidden || !hits.length) render(input.value);
        if (hits.length) {
          if (active < 0) active = 0;
          else if (active < hits.length - 1) active += 1;
          else if (shown < pool.length) {
            appendPage();
            active += 1;
          }
          paintActive();
        }
        return;
      }
      if (event.key === 'ArrowUp') {
        event.preventDefault();
        if (!hits.length) return;
        active = active < 0 ? hits.length - 1 : (active - 1 + hits.length) % hits.length;
        paintActive();
        return;
      }
      if (event.key === 'Enter') {
        event.preventDefault();
        if (list.hidden) render(input.value);
        else if (hits[active]) go(hits[active]);
        return;
      }
      if (event.key === 'Escape') {
        event.preventDefault();
        input.value = playingTitle;
        close();
      }
    });
    input.addEventListener('blur', () => {
      if (navigating) return;
      // A keystroke just before blur must not reopen the list after close.
      renderInput.cancel();
      close();
      input.value = playingTitle;
    });

    const useRoms = (roms) => {
      const named = (roms || []).filter((rom) => rom && typeof rom.name === 'string' && rom.name);
      named.sort((a, b) =>
        String(a.title || a.name || '').localeCompare(String(b.title || b.name || ''))
      );
      const acquire = romAcquire();
      playing =
        acquire && typeof acquire.findRomByQuery === 'function'
          ? acquire.findRomByQuery(named, playingTitle)
          : null;
      sorted = named;
      failed = false;
      if (document.activeElement === input || !list.hidden) render(input.value);
    };

    const ready = knownRoms();
    if (ready && ready.length) useRoms(ready);
    else {
      listRoms(cfg)
        .then(useRoms)
        .catch(() => {
          failed = true;
          if (!list.hidden) render(input.value);
        });
    }
  }

  /**
   * A console with no browser core. The card is the whole page: say so,
   * and link to the desktop build. No ROM list, no core preload.
   * @param {object} cfg
   */
  function renderDesktopDownload(cfg) {
    const brand = document.getElementById('brand');
    const bootCard = document.getElementById('boot-card');
    if (!brand || !bootCard) return;

    renderEmuBreadcrumbs(cfg);
    bootCard.classList.remove('boot-card-picker');
    brand.innerHTML = `
      ${logoHtml(cfg, 'brand')}
      <h1>
        ${escapeHtml(cfg.title)}
        <span class="sub">${escapeHtml(cfg.subtitle)}</span>
      </h1>
    `;

    let href = '';
    try {
      const url = new URL(cfg.desktopUrl);
      if (url.protocol === 'https:') href = url.href;
    } catch (_) {
      href = '';
    }
    const name = cfg.desktopName || 'the desktop emulator';
    const button = href
      ? `<a class="btn btn-primary" href="${escapeHtml(
          href
        )}" target="_blank" rel="noopener noreferrer">Download ${escapeHtml(name)}</a>`
      : '';

    bootCard.innerHTML = `
      <h2>Not in this browser</h2>
      <p class="picker-help">
        Nintendo 3DS games do not run on this page. Play them in ${escapeHtml(name)},
        a free emulator for your computer or Android device.
      </p>
      ${button ? `<div class="btn-stack">${button}</div>` : ''}
      <p class="picker-help">
        Windows, macOS, Linux, and Android. Load a game you dumped from a 3DS you own.
      </p>
      <p class="picker-help"><a href="/emulator/">All consoles</a></p>
    `;
    wireTvFocus(bootCard);
  }

  function renderBootCard(cfg) {
    const brand = document.getElementById('brand');
    const bootCard = document.getElementById('boot-card');
    if (!brand || !bootCard) return;

    renderEmuBreadcrumbs(cfg);
    bootCard.classList.remove('boot-card-picker');

    brand.innerHTML = `
      ${logoHtml(cfg, 'brand')}
      <h1>
        ${cfg.title}
        <span class="sub">${cfg.subtitle}</span>
      </h1>
    `;

    // cfg.controls comes from consoles-copy.js; a page with cached HTML may lack it.
    const controlsRows = (cfg.controls || [])
      .map(
        (c) =>
          `<div class="key-row"><span>${escapeHtml(c.label)}</span><kbd>${escapeHtml(
            c.key
          )}</kbd></div>`
      )
      .join('');

    const tv = isTv();
    const biosSelectHtml =
      Array.isArray(cfg.biosOptions) && cfg.biosOptions.length > 1
        ? `<select class="bios-select" id="biosSelect" aria-label="BIOS region">
            ${cfg.biosOptions
              .map(
                (opt) => `<option value="${escapeHtml(opt.id)}">${escapeHtml(opt.label)}</option>`
              )
              .join('')}
          </select>`
        : '';
    const biosPanelHtml =
      cfg.biosRequired && !tv
        ? `
        <div class="bios-panel" id="biosPanel">
          <p class="bios-status" id="biosStatus" data-ready="0"></p>
          <div class="bios-progress" id="biosProgress" hidden>
            <div class="bios-progress-track" aria-hidden="true">
              <div class="bios-progress-bar" id="biosProgressBar"></div>
            </div>
            <p class="bios-progress-label" id="biosProgressLabel"></p>
          </div>
          <div class="bios-actions">
            ${biosSelectHtml}
            <button class="btn btn-secondary" id="loadBiosBtn" type="button" hidden>
              <span>🧬</span>
              <span>Load BIOS (${escapeHtml(cfg.biosFileName || 'bios.bin')})</span>
            </button>
            <button class="btn-text" id="clearBiosBtn" type="button" hidden>Clear BIOS</button>
          </div>
          <p class="bios-help">${escapeHtml(cfg.biosHelp || '')}</p>
        </div>`
        : '';

    const tvNoCollectionHtml =
      tv && !cfg.iaBaseUrl
        ? `<p class="picker-help">
            This console has no built-in collection yet. Open it on a desktop browser
            to load a local BIOS + ROM.
          </p>`
        : '';

    const romHelpHtml = cfg.romHelp ? `<p class="rom-help">${escapeHtml(cfg.romHelp)}</p>` : '';
    const howtoStepsHtml =
      cfg.howto && cfg.howto.length
        ? `<ol>${cfg.howto.map((step) => `<li>${escapeHtml(step)}</li>`).join('')}</ol>`
        : '';
    const howtoHtml =
      romHelpHtml || howtoStepsHtml
        ? `<details class="howto">
        <summary>How to play</summary>
        <div class="howto-panel">${romHelpHtml}${howtoStepsHtml}</div>
      </details>`
        : '';

    const controlsSummary = tv ? 'Controls' : 'Keyboard Controls';
    const gamepadHint =
      tv ||
      cfg.id === 'ps1' ||
      cfg.id === 'psp' ||
      cfg.id === 'n64' ||
      cfg.id === 'segacd' ||
      cfg.id === 'saturn' ||
      cfg.id === 'dreamcast'
        ? hasGamepadApi()
          ? `<p class="controls-gamepad-hint">A gamepad works best if you have one plugged in.</p>`
          : `<p class="controls-gamepad-hint">Use the keyboard or on-screen controls; this browser does not support gamepads.</p>`
        : '';

    const isDisc = !!cfg.iaExternalDownload;
    const isFlash = cfg.player === 'ruffle';
    const loadLabel = isFlash ? 'Load .swf / .zip' : isDisc ? 'Load disc' : 'Load ROM';
    const loadTitle = isFlash
      ? `Load a local Flash game (${cfg.fileExtsLabel})`
      : isDisc
      ? `Load a local disc image (${cfg.fileExtsLabel})`
      : `Load a local ROM (${cfg.fileExtsLabel})`;

    const filePickerHtml = tv
      ? ''
      : `
        <button class="btn btn-secondary" id="loadRomBtn" type="button" title="${escapeHtml(
          loadTitle
        )}">
          <span>📁</span>
          <span>${loadLabel}</span>
        </button>`;
    const fileStack = filePickerHtml ? `<div class="btn-stack">${filePickerHtml}</div>` : '';

    bootCard.innerHTML = `
      <div class="boot-card-header">
        <h2>🕹️ Load a ${isFlash ? 'game' : isDisc ? 'disc' : 'ROM'}</h2>
        ${gamepadBannerHtml()}
        ${singleThreadNoticeHtml()}
        ${
          cfg.audioNote
            ? `<p class="audio-note" role="status">${escapeHtml(cfg.audioNote)}</p>`
            : ''
        }
        ${biosPanelHtml}
        ${tvNoCollectionHtml}
        ${fileStack}
        ${howtoHtml}
        <details class="controls-info">
          <summary>${controlsSummary}</summary>
          <div class="controls-panel">
            ${gamepadHint}
            <div class="controls-grid">${controlsRows}</div>
          </div>
        </details>
      </div>
      <div class="boot-card-scroll">
        <rom-browser console="${cfg.id}"></rom-browser>
      </div>
    `;

    applyRomAccept(document.getElementById('romFileInput'), cfg);

    const loadBtn = document.getElementById('loadRomBtn');
    if (loadBtn) loadBtn.addEventListener('click', openRomFilePicker);

    // How to play and Controls open into the same spot under the header.
    const popovers = bootCard.querySelectorAll('.boot-card-header > details');
    popovers.forEach((d) =>
      d.addEventListener('toggle', () => {
        if (!d.open) return;
        popovers.forEach((other) => {
          if (other !== d) other.open = false;
        });
      })
    );

    bios()?.wireBiosControls(cfg);
    wireTvFocus(bootCard);
    lazy().then(
      (l) => l.preloadOnIntent(bootCard, playScripts(cfg).concat(playPreloads(cfg))),
      () => {}
    );
  }

  /**
   * Archive file name. `?rom=` already matches this in findRomByQuery.
   * @param {{ name?: string, title?: string } | null | undefined} rom
   * @returns {string}
   */
  function romQueryId(rom) {
    if (!rom) return '';
    return String(rom.name || rom.title || '').trim();
  }

  /**
   * Remember the chosen game in the query string without leaving the page.
   * Back then returns to the list entry underneath this one.
   * @param {{ name?: string, title?: string }} rom
   */
  function pushRomQuery(rom, opts) {
    const id = romQueryId(rom);
    if (!id) return;
    const url = new URL(window.location.href);
    if (opts && opts.resume) url.searchParams.set('resume', '1');
    else url.searchParams.delete('resume');
    if (
      url.searchParams.get('rom') === id &&
      history.state &&
      history.state.emulatorRom === id &&
      url.searchParams.get('resume') === new URL(window.location.href).searchParams.get('resume')
    ) {
      return;
    }
    url.searchParams.set('rom', id);
    const next = `${url.pathname}${url.search}${url.hash}`;
    if (typeof window.pushHistorySilent === 'function') {
      window.pushHistorySilent({ emulatorRom: id }, next);
    } else {
      History.prototype.pushState.call(history, { emulatorRom: id }, '', next);
    }
  }

  /** Drop `?rom=` in place when the visitor leaves a game that has not started yet. */
  function clearRomQuery() {
    const url = new URL(window.location.href);
    if (!url.searchParams.has('rom') && !url.searchParams.has('resume')) return;
    url.searchParams.delete('rom');
    url.searchParams.delete('resume');
    const next = `${url.pathname}${url.search}${url.hash}`;
    if (typeof window.replaceHistorySilent === 'function') {
      window.replaceHistorySilent(history.state, next);
    } else {
      History.prototype.replaceState.call(history, history.state, '', next);
    }
  }

  /**
   * The browser Back button restores the list URL. EmulatorJS cannot unload
   * a running core in place, so a visible game reloads into that URL.
   * Before the canvas is up, re-render the boot card.
   */
  function onRomPopState() {
    const playing = document.getElementById('game-container')?.classList.contains('visible');
    if (playing) {
      window.location.reload();
      return;
    }
    const cfg = window.getEmulatorConsole && window.getEmulatorConsole();
    if (!cfg) {
      window.location.reload();
      return;
    }
    const rom = new URLSearchParams(window.location.search).get('rom');
    if (rom) tryDeeplinkRom(cfg, rom);
    else renderBootCard(cfg);
  }

  function returnToGameList() {
    const url = new URL(window.location.href);
    url.searchParams.delete('rom');
    url.hash = '';
    window.location.assign(`${url.pathname}${url.search}`);
  }

  function renderPicker() {
    const brand = document.getElementById('brand');
    const bootCard = document.getElementById('boot-card');
    if (!brand || !bootCard) return;

    setDocumentTitle();
    renderEmuBreadcrumbs(null);
    bootCard.classList.add('boot-card-picker');

    brand.innerHTML = `
      <span class="brand-logo">🎮</span>
      <h1>
        Retro Game Emulator
        <span class="sub">NES · Sega · Game Gear · 32X · Sega CD · SNES · Game Boy · GBA · Neo Geo · N64 · PS1 · Flash</span>
      </h1>
    `;

    const pathFor = window.emulatorConsolePath || ((id) => `/emulator/${encodeURIComponent(id)}/`);
    const tiles = Object.values(window.EMULATOR_CONSOLES || {})
      .map((cfg) => {
        return `
          <a class="picker-tile" href="${pathFor(cfg.id)}" data-console="${cfg.id}">
            ${logoHtml(cfg, 'picker')}
            <span class="picker-title">${escapeHtml(cfg.title)}</span>
            <span class="picker-sub">${escapeHtml(cfg.subtitle)}</span>
          </a>
        `;
      })
      .join('');

    bootCard.innerHTML = `
      <h2>🕹️ Pick a console</h2>
      ${gamepadBannerHtml()}
      <form class="game-finder" id="game-finder" role="search">
        <label class="game-finder-label" for="game-finder-input">Find a game</label>
        <input id="game-finder-input" class="game-finder-input" type="search" placeholder="Mario, Tetris, Sonic…" autocomplete="off" enterkeyhint="search" />
        <div id="game-finder-results" class="game-finder-results" aria-live="polite"></div>
      </form>
      <div class="picker-grid">${tiles}</div>
      <p class="picker-help">
        Free, browser-based emulators. No install, no ads. Bring your own ROM
        or browse the built-in collection. Flash games play here too, via Ruffle.
        Console photos by <a href="https://commons.wikimedia.org/wiki/User:Evan-Amos">Evan Amos</a>, Wikimedia Commons.
      </p>
    `;

    wireTvFocus(bootCard);
    wireGameFinder(bootCard);
  }

  /** @type {Promise<object> | null} */
  let gameFinderPromise = null;

  function gameFinder() {
    if (window.emulatorGameFinder && window.emulatorGamesSheet) {
      return Promise.resolve(window.emulatorGameFinder);
    }
    if (!gameFinderPromise) {
      /** @type {string[]} */
      const scripts = [];
      if (!window.emulatorGamesSheet) scripts.push('/emulator/games-sheet.js');
      if (!window.emulatorGameFinder) scripts.push('/emulator/game-finder.js');
      gameFinderPromise = loadInOrder(scripts)
        .then(() => window.emulatorGameFinder)
        .catch((err) => {
          gameFinderPromise = null;
          throw err;
        });
    }
    return gameFinderPromise;
  }

  /**
   * The form is on the hub immediately. Its script loads on the first search
   * so the console grid still focuses without downloading the finder.
   * @param {ParentNode} root
   */
  function wireGameFinder(root) {
    const form = root.querySelector('#game-finder');
    const input = /** @type {HTMLInputElement | null} */ (root.querySelector('#game-finder-input'));
    const results = /** @type {HTMLElement | null} */ (root.querySelector('#game-finder-results'));
    if (!form || !input || !results) return;
    let timer = 0;
    let token = 0;
    let activeIndex = -1;

    const links = () =>
      /** @type {HTMLAnchorElement[]} */ (Array.from(results.querySelectorAll('a[href]')));

    /** @param {number} next */
    const setActive = (next) => {
      const items = links();
      if (!items.length) {
        activeIndex = -1;
        return;
      }
      activeIndex = ((next % items.length) + items.length) % items.length;
      items.forEach((a, i) => {
        if (i === activeIndex) {
          a.setAttribute('aria-selected', 'true');
          a.scrollIntoView({ block: 'nearest' });
        } else {
          a.removeAttribute('aria-selected');
        }
      });
    };

    const close = () => {
      token += 1;
      activeIndex = -1;
      results.replaceChildren();
    };

    const run = () => {
      const mine = ++token;
      activeIndex = -1;
      const q = input.value;
      if (q.trim().length < 2) {
        results.replaceChildren();
        return;
      }
      results.innerHTML = '<p class="game-finder-status">Searching…</p>';
      gameFinder()
        .then((finder) => {
          if (mine !== token || !finder) return null;
          return finder.searchGames(q).then((games) => ({ finder, games }));
        })
        .then((found) => {
          if (!found || mine !== token) return;
          found.finder.showResults(results, found.games || [], q);
        })
        .catch(() => {
          if (mine !== token) return;
          results.innerHTML =
            '<p class="game-finder-status">The library did not load. Try again.</p>';
        });
    };

    input.addEventListener('input', () => {
      clearTimeout(timer);
      if (input.value.trim().length < 2) {
        close();
        return;
      }
      timer = setTimeout(run, 300);
    });

    input.addEventListener('focus', () => {
      if (input.value.trim().length >= 2 && !results.childElementCount) {
        run();
      }
    });

    input.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        if (results.childElementCount) {
          event.preventDefault();
          close();
        }
        return;
      }
      if (event.key === 'ArrowDown') {
        if (links().length) {
          event.preventDefault();
          setActive(activeIndex + 1);
        }
        return;
      }
      if (event.key === 'ArrowUp') {
        if (links().length) {
          event.preventDefault();
          setActive(activeIndex < 0 ? links().length - 1 : activeIndex - 1);
        }
        return;
      }
      if (event.key === 'Enter' && activeIndex >= 0) {
        const current = links()[activeIndex];
        if (current) {
          event.preventDefault();
          current.click();
        }
      }
    });

    form.addEventListener('submit', (event) => {
      event.preventDefault();
      clearTimeout(timer);
      run();
    });

    document.addEventListener('pointerdown', (event) => {
      if (!form.contains(/** @type {Node} */ (event.target))) {
        close();
      }
    });
  }

  /** @param {string} message */
  function insertBootNotice(message) {
    const boot = document.getElementById('boot-card');
    if (!boot) return;
    const header = boot.querySelector('.boot-card-header') || boot;
    const note = document.createElement('p');
    note.className = 'deeplink-error';
    note.textContent = message;
    const heading = header.querySelector('h2');
    if (heading) header.insertBefore(note, heading.nextSibling);
    else header.prepend(note);
  }

  /**
   * Insert a panel in the boot-card header handing the visitor the Archive
   * download link plus the local file picker. Used for Sega CD and Saturn
   * deep links, whose discs are too large to stream.
   *
   * @param {object} cfg
   * @param {{ title: string, downloadUrl?: string, fileExtension?: string }} rom
   */
  function renderDeeplinkHandoff(cfg, rom) {
    renderBootCard(cfg);
    const boot = document.getElementById('boot-card');
    if (!boot || !boot.firstChild) return;

    const panel = document.createElement('div');
    panel.className = 'deeplink-handoff';
    panel.innerHTML = `
      <h3>${escapeHtml(rom.title)}</h3>
      <p>
        This ${cfg.iaAllowInBrowser ? 'game' : 'disc'} is too large to load in the page. Download
        the ${cfg.iaAllowInBrowser ? 'file' : 'disc image'}
        from Internet Archive, then load the saved file below.
      </p>
      <div class="deeplink-handoff-actions">
        <a class="btn btn-secondary" id="deeplinkDownloadLink" href="${escapeHtml(
          rom.downloadUrl || '#'
        )}" target="_blank" rel="noopener noreferrer">Download from Internet Archive</a>
        <button type="button" class="btn btn-secondary" id="deeplinkLoadLocalBtn">
          I have the file — load it
        </button>
      </div>
    `;
    const header = boot.querySelector('.boot-card-header') || boot;
    const heading = header.querySelector('h2');
    if (heading) header.insertBefore(panel, heading.nextSibling);
    else header.prepend(panel);

    document.getElementById('deeplinkLoadLocalBtn')?.addEventListener('click', openRomFilePicker);
  }

  /**
   * Sheet library when games-sheet.js is configured, otherwise the live
   * Archive listing. Play still downloads through an IA client.
   *
   * @param {object} cfg
   * @returns {Promise<object[]>}
   */
  async function listRoms(cfg) {
    const acquire = romAcquire();
    const ia = acquire && acquire.createIaClient(cfg);
    // The live list needs the network. Without it, a game this device
    // already saved can still be found and played.
    const saved = async () => {
      try {
        return ia && typeof ia.listSaved === 'function' ? await ia.listSaved() : [];
      } catch (err) {
        return [];
      }
    };
    if (navigator.onLine === false) {
      const offline = await saved();
      if (offline.length) return offline;
    }
    try {
      return await listLiveRoms(cfg, ia);
    } catch (err) {
      const offline = await saved();
      if (offline.length) return offline;
      throw err;
    }
  }

  /**
   * @param {object} cfg
   * @param {{ fetchRomList: () => Promise<object[]> } | null} ia
   * @returns {Promise<object[]>}
   */
  async function listLiveRoms(cfg, ia) {
    const sheet = window.emulatorGamesSheet;
    if (sheet && typeof sheet.isConfigured === 'function' && sheet.isConfigured()) {
      try {
        const roms = await sheet.loadConsoleGames(cfg.id, {
          descriptionPrefix: cfg.iaDescriptionPrefix
        });
        // A console added after the sheet was filled has no rows. The
        // Archive listing is the same library the sheet was dumped from.
        if (roms && roms.length) {
          listedRoms = roms;
          return roms;
        }
        if (ia) {
          console.warn(
            'Games sheet has no rows for this console; listing Internet Archive instead.'
          );
        } else {
          listedRoms = roms;
          return roms;
        }
      } catch (err) {
        console.warn('Games sheet unavailable; listing Internet Archive instead.', err);
        if (!ia) throw err;
      }
    }
    if (!ia) throw new Error('ROM browser is not configured for this console.');
    const roms = await ia.fetchRomList();
    listedRoms = roms;
    return roms;
  }

  /**
   * Cartridge screen shown while a deep-linked game is looked up or downloaded.
   * @param {string} title
   * @param {string} status
   */
  function romLoadScreen(title, status) {
    return `
      <div class="rom-crt" role="status" aria-live="polite">
        <div class="rom-crt-bezel">
          <p class="rom-crt-kicker"><span class="rom-crt-led" aria-hidden="true"></span> Now loading</p>
          <p class="rom-crt-title">${escapeHtml(title)}</p>
          <div class="rom-crt-meter" aria-hidden="true"><div class="rom-crt-fill"></div></div>
          <p class="rom-crt-status">${escapeHtml(status)}</p>
        </div>
      </div>`;
  }

  /**
   * Deep link: /emulator/nes/?rom=<IA rom.name> (legacy: ?console=nes&rom=…)
   *
   * Cartridge consoles (and PS1) fetch the bytes and start the emulator.
   * Sega CD and Saturn resolve to the download handoff — those discs are
   * too large to stream.
   *
   * @param {object} cfg
   * @param {string} romQuery
   */
  async function tryDeeplinkRom(cfg, romQuery) {
    const bootCard = document.getElementById('boot-card');
    const wanted = romQuery.trim();
    if (!wanted || !bootCard) return;
    // Count the click before the ROM download. A failed fetch is still a start.
    if (typeof window.trackEmulatorGame === 'function') {
      window.trackEmulatorGame(cfg.id, wanted);
    }
    if (window.heymingAnalytics && typeof window.heymingAnalytics.whenCounts === 'function') {
      window.heymingAnalytics.whenCounts((counts) => {
        if (typeof counts.recordEmulatorPlay === 'function') {
          counts.recordEmulatorPlay(cfg.id, wanted);
        }
      });
    }
    const acquire = romAcquire();
    const streams = !(cfg.iaExternalDownload && !cfg.iaAllowInBrowser);

    if (!streams) {
      bootCard.innerHTML = `
        ${romLoadScreen(wanted, 'Searching the library')}
        <button type="button" class="btn btn-secondary" id="cancelDeeplinkBtn">
          Cancel — back to game list
        </button>
      `;
      document.getElementById('cancelDeeplinkBtn')?.addEventListener('click', returnToGameList);

      // Paint the loading screen before fetching/searching the catalog so the
      // tap's INP closes on the visual feedback frame.
      await window.afterNextPaint();

      try {
        const roms = await listRoms(cfg);
        const rom = acquire.findRomByQuery(roms, wanted);
        if (!rom) throw new Error(`ROM not found: ${wanted}`);

        renderDeeplinkHandoff(cfg, rom);
      } catch (err) {
        console.error('Deep-link ROM lookup failed:', err);
        renderBootCard(cfg);
        insertBootNotice(
          'Could not find “' + wanted + '”. Pick a game from the collection instead.'
        );
      }
      return;
    }

    const controller = new AbortController();
    bootCard.innerHTML = `
      ${romLoadScreen(wanted, 'Reading cartridge')}
      <button type="button" class="btn btn-secondary" id="cancelDeeplinkBtn">
        Cancel — back to game list
      </button>
    `;
    document.getElementById('cancelDeeplinkBtn')?.addEventListener('click', () => {
      controller.abort();
      returnToGameList();
    });

    // Let the browser paint the "Reading cartridge" card before starting
    // catalog lookup / IndexedDB / network work so the tap's INP closes fast.
    await window.afterNextPaint();
    if (controller.signal.aborted) return;

    try {
      const ia = acquire && acquire.createIaClient(cfg);
      if (!ia) throw new Error('ROM browser is not configured for this console.');

      const roms = await listRoms(cfg);
      if (controller.signal.aborted) return;
      const rom = acquire.findRomByQuery(roms, wanted);
      if (!rom) throw new Error(`ROM not found: ${wanted}`);
      if (acquire.exceedsInBrowserLimit(cfg, rom)) {
        renderDeeplinkHandoff(cfg, rom);
        return;
      }

      const romData = await ia.loadRom(rom, {
        signal: controller.signal,
        onProgress: (progress) => {
          const paint = window.emulatorRomCache && window.emulatorRomCache.paintProgress;
          if (paint) paint(bootCard, progress);
        }
      });
      if (controller.signal.aborted) return;
      const romFile = acquire.fileFromRomBytes(romData, rom);
      window.launchEmulator(romFile, romFile.name, {
        tracked: true,
        resume: new URLSearchParams(window.location.search).get('resume') === '1'
      });
    } catch (err) {
      if (controller.signal.aborted || (err && err.name === 'AbortError')) return;
      console.error('Deep-link ROM load failed:', err);
      renderBootCard(cfg);
      insertBootNotice('Could not load “' + wanted + '”. Pick a ROM from the collection instead.');
    }
  }

  /** @param {'threads' | undefined} [reason] */
  function markRuntimeUnavailable(reason) {
    if (runtimeBlocked) return;
    runtimeBlocked = true;
    renderRuntimeUnavailable(reason);
  }

  window.addEventListener('popstate', onRomPopState);

  // A recent on this console is a normal link. Following it reloads the
  // page while Cross is still held, and the new page reads that as Cancel.
  // Start the game here instead. A recent for another console still navigates.
  document.addEventListener(
    'click',
    function (event) {
      if (
        event.defaultPrevented ||
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey ||
        event.shiftKey
      ) {
        return;
      }
      const raw =
        event.target && event.target.nodeType === 1
          ? event.target
          : event.target && event.target.parentElement;
      const link = raw && raw.closest ? raw.closest('a.play-top-link') : null;
      if (!link || !link.href) return;
      const cfg = window.getEmulatorConsole && window.getEmulatorConsole();
      if (!cfg) return;
      let url;
      try {
        url = new URL(link.href, window.location.href);
      } catch (err) {
        return;
      }
      const rom = url.searchParams.get('rom');
      if (!rom) return;
      const dest = url.pathname.replace(/\/+$/, '');
      const here = window.location.pathname.replace(/\/+$/, '');
      if (dest !== here) return;
      event.preventDefault();
      pushRomQuery({ name: rom, title: rom });
      tryDeeplinkRom(cfg, rom);
    },
    true
  );
  window.emulatorPushRomQuery = pushRomQuery;
  window.emulatorClearRomQuery = clearRomQuery;

  // Phones get the same install button Play uses. The manifest link in
  // the page head is what makes the browser willing to install.
  function mountInstallPrompt() {
    if (window.self !== window.top) return;
    let mobile = false;
    try {
      mobile =
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(hover: none) and (pointer: coarse)').matches;
    } catch (err) {
      mobile = false;
    }
    if (!mobile || !document.head) return;
    if (document.querySelector('script[data-emulator-install]')) return;
    const script = document.createElement('script');
    script.src = '/emulator/install-prompt.js';
    script.defer = true;
    script.dataset.emulatorInstall = '1';
    document.head.appendChild(script);
  }

  ready(() => {
    // The first render into the boot card ends the pending state. The
    // observer fires after the render task and before the next paint.
    const pendingCard = document.getElementById('boot-card');
    if (pendingCard && document.documentElement.classList.contains('emu-pending')) {
      new MutationObserver((_records, observer) => {
        observer.disconnect();
        document.documentElement.classList.remove('emu-pending');
      }).observe(pendingCard, { childList: true });
    }

    window.addEventListener('emulator-gamepad-change', refreshGamepadBanner);

    // Hub + ?console=nes → /emulator/nes/ (keeps rom=/tv=/hash).
    if (window.canonicalizeEmulatorConsoleUrl && window.canonicalizeEmulatorConsoleUrl()) {
      return;
    }

    mountInstallPrompt();
    void mountEmulatorChat();

    const cfg = window.getEmulatorConsole && window.getEmulatorConsole();
    applyRomAccept(document.getElementById('romFileInput'), cfg);
    const params = new URLSearchParams(window.location.search);
    const romQuery = params.get('rom');
    let booted = false;

    const bootUi = () => {
      if (booted || runtimeBlocked) return;
      booted = true;
      if (cfg && cfg.desktopOnly) {
        identityCfg = cfg;
        applyConsoleIdentity(cfg);
        watchThemeForIdentity();
        renderDesktopDownload(cfg);
        return;
      }
      if (cfg && !romAcquire()) {
        // The hub lists consoles, not games. A console reached from it
        // without its own page loads the game list first.
        loadInOrder(
          cfg.biosRequired && !bios()
            ? LISTING_SCRIPTS.concat('/emulator/bios.js')
            : LISTING_SCRIPTS
        ).then(
          () => {
            booted = false;
            bootUi();
          },
          (err) => {
            console.error('emulator: game list did not load', err);
            insertBootNotice('The game list did not load. Refresh the page and try again.');
          }
        );
        return;
      }
      if (cfg) {
        identityCfg = cfg;
        applyConsoleIdentity(cfg);
        watchThemeForIdentity();
        if (romQuery) {
          tryDeeplinkRom(cfg, romQuery);
        } else {
          renderBootCard(cfg);
        }
      } else {
        renderPicker();
      }
    };

    // WebAssembly and WebGL2 are known immediately. Isolation is not, and
    // the list does not need it: most cores run single-threaded, and the
    // service worker may still reload the page once it can isolate.
    if (cfg && cfg.desktopOnly) {
      bootUi();
    } else if (cfg && !wasmSupported()) {
      markRuntimeUnavailable();
    } else if (cfg && cfg.requiresWebGL2 && !webgl2Supported()) {
      markRuntimeUnavailable('webgl2');
    } else {
      bootUi();
    }

    coiReady().then((ok) => {
      if (runtimeBlocked || ok || window.crossOriginIsolated || !cfg) return;
      if (!canRunWithoutCoi(cfg) || !hasThreadedBuild(cfg)) return;
      singleThreadMode = true;
      ensureSingleThreadNotice();
    });

    const romInput = document.getElementById('romFileInput');
    if (romInput) {
      romInput.addEventListener('change', function () {
        const picked = Array.from(this.files || []);
        this.value = '';
        window.loadEmulatorFiles(picked);
      });
    }

    if (cfg && !cfg.desktopOnly) {
      let dragDepth = 0;
      let overlay = null;
      const hasFiles = (e) =>
        !!(e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files'));
      const hideOverlay = () => {
        dragDepth = 0;
        if (overlay) overlay.hidden = true;
      };
      const showOverlay = () => {
        if (!overlay) {
          overlay = document.createElement('div');
          overlay.id = 'emu-drop-overlay';
          overlay.className = 'emu-drop-overlay';
          const exts = cfg.fileExtsLabel || cfg.fileAccept || '';
          overlay.innerHTML =
            `<span>Drop ${cfg.title} ${cfg.discSets ? 'disc(s)' : 'file'} to play</span>` +
            (exts ? `<small>${exts}</small>` : '');
          document.body.appendChild(overlay);
        }
        overlay.hidden = false;
      };
      window.addEventListener('dragenter', (e) => {
        if (!hasFiles(e)) return;
        e.preventDefault();
        dragDepth++;
        showOverlay();
      });
      window.addEventListener('dragover', (e) => {
        if (!hasFiles(e)) return;
        e.preventDefault();
      });
      window.addEventListener('dragleave', (e) => {
        if (!hasFiles(e)) return;
        dragDepth = Math.max(0, dragDepth - 1);
        if (dragDepth === 0) hideOverlay();
      });
      window.addEventListener('drop', (e) => {
        if (!hasFiles(e)) return;
        e.preventDefault();
        hideOverlay();
        const files = Array.from((e.dataTransfer && e.dataTransfer.files) || []);
        if (!files.length) return;
        document.querySelector('rom-browser')?.closeBrowser?.();
        window.loadEmulatorFiles(files);
      });
    }
  });

  function acceptedFilesFor(files, cfg) {
    const raw = (cfg && cfg.fileAccept) || '';
    const exts = raw
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter((s) => s.startsWith('.'));
    if (!exts.length) return files;
    return files.filter((f) => {
      const name = String((f && f.name) || '').toLowerCase();
      return exts.some((ext) => name.endsWith(ext));
    });
  }

  window.loadEmulatorFiles = function loadEmulatorFiles(files) {
    const picked = Array.from(files || []);
    if (!picked.length) return;
    const cfg = window.getEmulatorConsole && window.getEmulatorConsole();
    const valid = acceptedFilesFor(picked, cfg);
    if (!valid.length) {
      const exts = (cfg && (cfg.fileExtsLabel || cfg.fileAccept)) || 'a supported file';
      insertBootNotice(`Expected ${exts} for ${(cfg && cfg.title) || 'this console'}.`);
      return;
    }
    if (valid.length > 1 && cfg && cfg.discSets) {
      import('/emulator/disc-set.js').then((m) => m.launchDiscSet(valid, insertBootNotice));
      return;
    }
    window.launchEmulator(valid[0], valid[0].name);
  };

  window.launchEmulator = async function launchEmulator(romSource, romName, options) {
    const cfg = window.getEmulatorConsole && window.getEmulatorConsole();
    if (!cfg || cfg.desktopOnly) {
      if (!cfg) console.error('launchEmulator: no active console; bailing.');
      return;
    }

    if (!wasmSupported()) {
      markRuntimeUnavailable();
      return;
    }
    if (cfg.requiresWebGL2 && !webgl2Supported()) {
      markRuntimeUnavailable('webgl2');
      return;
    }
    if (!window.crossOriginIsolated) {
      if (cfg.requiresThreads) {
        // The list is already up. This is the only place that waits.
        insertBootNotice('Preparing the emulator runtime…');
        const ok = await coiReady();
        if (!ok && !window.crossOriginIsolated) {
          markRuntimeUnavailable('threads');
          return;
        }
      } else if (hasThreadedBuild(cfg)) {
        singleThreadMode = true;
      }
    }

    let source = romSource;
    let name = romName;
    if (cfg.player === 'ruffle') {
      const prepared = await prepareFlashRom(romSource, romName);
      if (prepared.error) {
        insertBootNotice(prepared.error);
        return;
      }
      source = prepared.file;
      name = prepared.name;
    }

    const playingTitle = playingTitleFrom(name);
    if (!options || !options.tracked) {
      if (typeof window.trackEmulatorGame === 'function') {
        window.trackEmulatorGame(cfg.id, playingTitle);
      }
      // Recording the play loads a script. The launch must not wait on it.
      const analytics = window.heymingAnalytics;
      if (analytics && typeof analytics.whenCounts === 'function') {
        analytics.whenCounts((counts) => {
          if (typeof counts.recordEmulatorPlay === 'function') {
            counts.recordEmulatorPlay(cfg.id, playingTitle);
          }
        });
      }
    }

    const biosApi = bios();
    if (cfg.biosRequired) {
      const ok = biosApi ? await biosApi.ensureActiveBios(cfg) : false;
      if (!ok || !biosApi?.getActiveFile()) {
        renderBootCard(cfg);
        biosApi?.statusBiosError(`Load ${cfg.biosFileName || 'bios.bin'} before starting a game.`);
        return;
      }
    }

    try {
      await mountEmulatorChat();
      await loadInOrder(playScripts(cfg));
    } catch (err) {
      console.error('launchEmulator: play scripts did not load', err);
      insertBootNotice('The emulator did not load. Check your connection and try again.');
      return;
    }

    renderEmuBreadcrumbs(cfg, playingTitle);
    const resume =
      !!(options && options.resume) ||
      new URLSearchParams(window.location.search).get('resume') === '1';
    await window.emulatorPlay.play(source, cfg, {
      romName: name,
      title: playingTitle,
      biosFile: biosApi ? biosApi.getActiveFile() : null,
      onExit: returnToGameList,
      resume
    });
  };
})();
