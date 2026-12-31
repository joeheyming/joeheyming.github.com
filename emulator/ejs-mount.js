// EmulatorJS mount helper for the unified /emulator/ shell.
//
// Sets EJS_* globals, installs SOCD cleaning, and injects loader.js.
// Analytics, achievements, and play chrome stay in launch.js — call
// `emulatorEjsMount.mount(...)` after those side effects.
//
// Public surface: window.emulatorEjsMount
(function () {
  'use strict';

  /**
   * @param {object} opts
   * @param {object} opts.cfg — console registry entry
   * @param {File|string} opts.romSource
   * @param {string} [opts.romName]
   * @param {File|null} [opts.biosFile]
   * @param {() => void} [opts.onExit] — Exit Emulation toolbar callback
   */
  // Chrome often leaves slot 0 empty and puts a DualShock 4 at index 1, and
  // Android TV can put its own unmapped remote in slot 0 ahead of a PS4 pad.
  // EmulatorJS looks up Player 1 by slot 0, so repack connected pads with
  // standard-mapped controllers first and report the new slot as `index`.
  function packGamepadSlots(pads) {
    const list = pads ? Array.from(pads) : [];
    const standard = [];
    const other = [];
    for (let i = 0; i < list.length; i++) {
      const pad = list[i];
      if (!pad) continue;
      if (pad.mapping === 'standard') standard.push(pad);
      else other.push(pad);
    }
    const connected = standard.concat(other);
    let alreadyPacked = true;
    for (let i = 0; i < connected.length; i++) {
      if (connected[i].index !== i || list[i] !== connected[i]) alreadyPacked = false;
    }
    if (alreadyPacked) return list;

    const packed = new Array(list.length).fill(null);
    for (let slot = 0; slot < connected.length; slot++) {
      const pad = connected[slot];
      packed[slot] = new Proxy(pad, {
        get(target, prop) {
          if (prop === 'index') return slot;
          const value = target[prop];
          return typeof value === 'function' ? value.bind(target) : value;
        }
      });
    }
    return packed;
  }

  /**
   * EmulatorJS core URLs that should be served from this site.
   * The query string is a cache buster, so match the path, not the whole URL.
   * @param {string} url
   * @returns {string|null}
   */
  function flycastCoreUrl(url) {
    const path = String(url || '').split('?')[0];
    if (path.endsWith('/cores/reports/flycast.json')) {
      return '/emulator/dreamcast/flycast-report.json';
    }
    if (/\/cores\/flycast(?:-thread)?(?:-legacy)?-wasm\.data$/.test(path)) {
      return '/emulator/dreamcast/flycast-wasm.data';
    }
    return null;
  }

  function installFlycastCorePaths() {
    if (installFlycastCorePaths.installed) return;
    const origFetch = window.fetch ? window.fetch.bind(window) : null;
    if (origFetch) {
      window.fetch = function fetchFlycastCore(input, init) {
        const raw = typeof input === 'string' ? input : input && input.url;
        const next = flycastCoreUrl(raw);
        if (!next) return origFetch(input, init);
        if (typeof input === 'string' || input instanceof URL) return origFetch(next, init);
        return origFetch(new Request(next, input), init);
      };
    }
    if (typeof XMLHttpRequest === 'function') {
      const origOpen = XMLHttpRequest.prototype.open;
      XMLHttpRequest.prototype.open = function openFlycastCore(method, url) {
        const next = flycastCoreUrl(url);
        const args = Array.prototype.slice.call(arguments);
        if (next) args[1] = next;
        return origOpen.apply(this, args);
      };
    }
    installFlycastCorePaths.installed = true;
  }

  function installCompactGamepadSlots() {
    if (installCompactGamepadSlots.installed) return;
    const nav = navigator;
    if (!nav || typeof nav.getGamepads !== 'function') return;
    const original = nav.getGamepads.bind(nav);
    function packedGetGamepads() {
      return packGamepadSlots(original());
    }
    try {
      nav.getGamepads = packedGetGamepads;
      installCompactGamepadSlots.installed = true;
    } catch (err) {
      console.warn('Could not compact gamepad slots', err);
    }
  }

  /** @type {{ console: string, file: string, title: string } | null} */
  let mountedGame = null;
  let pendingResume = false;
  /** @type {(() => void) | null} */
  let activeOnExit = null;

  const FATAL_WASM_ERROR_RE =
    /RuntimeError:\s*(?:memory access out of bounds|null function)|out of memory|Aborted\(/i;

  /**
   * @param {unknown} message
   * @returns {boolean}
   */
  function isFatalWasmError(message) {
    return typeof message === 'string' && FATAL_WASM_ERROR_RE.test(message);
  }

  /**
   * Show a recovery overlay when a WASM core aborts or hits out-of-bounds
   * memory so the player is not stranded on a frozen canvas.
   * @param {{ onExit?: (() => void) | null, onReload?: () => void }} [opts]
   * @returns {HTMLElement | null}
   */
  function showCrashOverlay(opts) {
    const existing = document.getElementById('emu-crash-overlay');
    if (existing) return existing;
    const host = document.getElementById('game-container') || document.body;
    if (!host) return null;

    const onExit = (opts && opts.onExit) || activeOnExit;
    const onReload =
      (opts && opts.onReload) ||
      function () {
        window.location.reload();
      };

    const overlay = document.createElement('div');
    overlay.id = 'emu-crash-overlay';
    overlay.className = 'emu-crash-overlay';
    overlay.setAttribute('role', 'alertdialog');
    overlay.setAttribute('aria-labelledby', 'emu-crash-title');

    const card = document.createElement('div');
    card.className = 'emu-crash-card';

    const title = document.createElement('h2');
    title.id = 'emu-crash-title';
    title.textContent = 'The emulator crashed';

    const copy = document.createElement('p');
    copy.textContent =
      'The core ran out of memory or hit a fatal error. Reloading usually recovers it.';

    const actions = document.createElement('div');
    actions.className = 'emu-crash-actions';

    const reloadBtn = document.createElement('button');
    reloadBtn.type = 'button';
    reloadBtn.className = 'btn btn-primary';
    reloadBtn.dataset.action = 'reload';
    reloadBtn.textContent = 'Reload game';
    reloadBtn.addEventListener('click', onReload);
    actions.appendChild(reloadBtn);

    if (typeof onExit === 'function') {
      const exitBtn = document.createElement('button');
      exitBtn.type = 'button';
      exitBtn.className = 'btn';
      exitBtn.dataset.action = 'exit';
      exitBtn.textContent = 'Back to game list';
      exitBtn.addEventListener('click', onExit);
      actions.appendChild(exitBtn);
    }

    card.appendChild(title);
    card.appendChild(copy);
    card.appendChild(actions);
    overlay.appendChild(card);
    host.appendChild(overlay);
    return overlay;
  }

  function installCrashGuard(onExit) {
    activeOnExit = typeof onExit === 'function' ? onExit : null;
    if (installCrashGuard.installed) return;
    installCrashGuard.installed = true;
    const handle = function (msg) {
      if (!mountedGame || !isFatalWasmError(msg)) return;
      showCrashOverlay({ onExit: activeOnExit });
    };
    window.addEventListener('error', function (event) {
      handle(event && (event.message || (event.error && event.error.message)));
    });
    window.addEventListener('unhandledrejection', function (event) {
      const reason = event && event.reason;
      handle(reason ? String(reason.message || reason) : '');
    });
  }

  /**
   * Phones and cheap laptops. deviceMemory is Chrome-only; core count covers
   * the rest. Smoothing is the cheap default to drop. It does not make N64
   * feel like NES.
   * @param {Navigator | { deviceMemory?: number, hardwareConcurrency?: number }} [nav]
   */
  function prefersLightVideo(nav) {
    const info = nav || {};
    const mem = Number(info.deviceMemory);
    const cores = Number(info.hardwareConcurrency);
    if (Number.isFinite(mem) && mem > 0 && mem <= 4) return true;
    if (Number.isFinite(cores) && cores > 0 && cores <= 4) return true;
    return false;
  }

  /**
   * @param {Record<string, string>} options
   * @param {Navigator | { deviceMemory?: number, hardwareConcurrency?: number }} [nav]
   */
  function applyVideoDefaults(options, nav) {
    const next = Object.assign({}, options);
    // Smoothing is a per-frame filter. Drop it on the TV shell and on phones
    // whatever the reported core count says.
    if (prefersLightVideo(nav) || wantsLightCore(deviceClass())) {
      next['video-smoothing'] = 'disabled';
    }
    return next;
  }

  /**
   * The core's frame runs on the main thread, so a tap during play waits for
   * it. The Bravia shell and phones get the cheaper core settings.
   * @param {{ tv?: boolean, touch?: boolean }} device
   */
  function wantsLightCore(device) {
    return !!(device && (device.tv || device.touch));
  }

  /**
   * On the Bravia shell, audio_sync held NES near 33 fps and ~59 fps without
   * it. Without it RetroArch runs one core frame per display frame, so a 90 or
   * 120 Hz phone would play games too fast. Phones drop it only after a frame
   * sample shows a ~60 Hz screen.
   * @param {{ tv?: boolean, touch?: boolean, frameMs?: number }} device
   */
  function canDropAudioSync(device) {
    if (!device) return false;
    if (device.tv) return true;
    const frameMs = Number(device.frameMs);
    return !!device.touch && Number.isFinite(frameMs) && frameMs >= 15 && frameMs <= 20;
  }

  function deviceClass() {
    const win = typeof window === 'undefined' ? null : window;
    return {
      tv: !!win && win.__WATCH_TV__ === true,
      touch: primaryPointerIsTouch(),
      // Sampled by launch.js while the game list is up.
      frameMs: win ? Number(win.emulatorFrameMs) || 0 : 0
    };
  }

  function mount(opts) {
    opts = opts || {};
    const cfg = opts.cfg;
    if (!cfg) {
      console.error('emulatorEjsMount.mount: no console cfg; bailing.');
      return;
    }
    pendingResume = !!opts.resume;
    const fileName =
      opts.romName ||
      (opts.romSource && typeof opts.romSource === 'object' && opts.romSource.name) ||
      '';
    mountedGame = {
      console: cfg.id || '',
      file: fileName,
      title: opts.title || fileName
    };
    window.__heymingErrorContext = function () {
      if (!mountedGame) return '';
      const label = mountedGame.title || mountedGame.file;
      return mountedGame.console ? mountedGame.console + ':' + label : label;
    };
    installCrashGuard(opts.onExit);

    installCompactGamepadSlots();

    const romSource = opts.romSource;
    const romName = opts.romName;

    window.EJS_player = '#game';
    window.EJS_core = cfg.ejsCore;
    window.EJS_gameUrl = romSource;
    window.EJS_gameName =
      romName || (romSource && typeof romSource === 'object' && romSource.name) || '';
    window.EJS_pathtodata = 'https://cdn.emulatorjs.org/latest/data/';
    window.EJS_startOnLoaded = true;
    // Threads need SharedArrayBuffer. When SAB exists we leave EJS_threads
    // alone so EmulatorJS keeps offering its own opt-in; without SAB, pin it
    // off so the loader picks the single-thread core instead of tripping over
    // a missing SharedArrayBuffer constructor.
    if (!window.crossOriginIsolated) {
      window.EJS_threads = false;
    } else if (
      cfg.requiresThreads ||
      cfg.ejsCore === 'psx' ||
      (cfg.ejsCore === 'n64' && window.__WATCH_TV__ === true)
    ) {
      // PPSSPP has no single-thread build; PS1 benefits from threaded WASM;
      // test threaded N64 on the TV shell.
      window.EJS_threads = true;
    }
    // EJS_color wants a string; pull from the computed accent so a
    // future identity tweak only has to touch consoles.js.
    window.EJS_color =
      getComputedStyle(document.documentElement).getPropertyValue('--accent-bright').trim() ||
      cfg.accentHex;
    // 1 means "use EmulatorJS's built-in key map". Fast forward has no key
    // there; Space is handled here, as a toggle, once the game has started.
    window.EJS_defaultControls = 1;
    // EmulatorJS defaults save states to "Download". That writes a file the
    // load button then has to re-import, and the import path does not restore
    // GBA (or other) games. Keep states in this browser, which is what the
    // page already tells players. A previous session may have stored
    // "download"; keepSavesInBrowser flips it back once the core is up.
    window.EJS_defaultOptions = applyVideoDefaults(
      Object.assign({}, window.EJS_defaultOptions, {
        'save-state-location': 'browser'
      }),
      navigator
    );
    // EmulatorJS has no PSP on-screen layout, so a touch falls through to a
    // SNES pad with no analog stick. Supply the PSP one, and show it when
    // this device actually has a touchscreen. A saved "disabled" still wins,
    // because loadSettings runs after these defaults.
    // Genesis, CD, 32X, and Saturn place A/X at right:145 inside a 130px
    // cluster, which clips that column. Supply a layout that fits.
    // Every other console uses EmulatorJS's own pad, which it only enables
    // when the user agent looks like a phone. An iPad (which reports itself
    // as a Mac), a phone on "desktop site", or an emulated phone view misses
    // that sniff and gets no buttons. Turn the pad on whenever the primary
    // pointer is a finger; touch laptops keep their mouse-first default.
    // PlayStation, Dreamcast, and Neo Geo have no EmulatorJS layout either.
    // They fall back to a SNES pad: Y/X/B/A, no shoulders, no stick.
    trackpadStickWanted = cfg.ejsCore === 'flycast';
    mouseStickWanted = cfg.ejsCore === 'n64';
    blowMicWanted = cfg.ejsCore === 'nds';
    // Left stick is how you walk on these. The keys bound to the D-pad also
    // push that stick, and the emulator still receives them, so Control
    // Settings keeps working.
    arrowStickWanted =
      cfg.ejsCore === 'n64' || cfg.ejsCore === 'flycast' || cfg.ejsCore === 'psx' || isPsp(cfg);
    if (isPsp(cfg)) {
      window.EJS_VirtualGamepadSettings = pspTouchControls();
    } else if (cfg.ejsCore === 'psx') {
      window.EJS_VirtualGamepadSettings = psxTouchControls();
    } else if (cfg.ejsCore === 'flycast') {
      window.EJS_VirtualGamepadSettings = dreamcastTouchControls();
    } else if (cfg.ejsCore === 'arcade') {
      window.EJS_VirtualGamepadSettings = neogeoTouchControls();
    } else if (cfg.ejsCore === 'pce') {
      window.EJS_VirtualGamepadSettings = pceTouchControls();
    } else if (cfg.ejsCore === 'nds') {
      window.EJS_VirtualGamepadSettings = ndsTouchControls();
    } else if (isSixButtonSega(cfg)) {
      window.EJS_VirtualGamepadSettings = segaTouchControls(cfg.ejsCore);
    } else {
      delete window.EJS_VirtualGamepadSettings;
    }
    // A VR headset's laser reports a fine mouse and no touch, but it has no
    // keyboard or gamepad either: the on-screen pad is its only controller.
    if (isXrDevice() || (isPsp(cfg) ? deviceHasTouch() : primaryPointerIsTouch())) {
      window.EJS_defaultOptions['virtual-gamepad'] = 'enabled';
    } else {
      delete window.EJS_defaultOptions['virtual-gamepad'];
    }

    const retroarchOpts = [];
    if (cfg.ejsCore === 'flycast') {
      // EmulatorJS asks the CDN for cores/flycast-wasm.data. That file is
      // not there; the vendored zip in this repo is the core.
      installFlycastCorePaths();
      retroarchOpts.push({ name: 'system_directory', value: '/', isString: true });
    }
    if (canDropAudioSync(deviceClass())) {
      retroarchOpts.push({ name: 'audio_sync', value: 'false', isString: false });
    }
    if (retroarchOpts.length > 0) {
      window.EJS_retroarchOpts = retroarchOpts;
    } else {
      delete window.EJS_retroarchOpts;
    }

    if (cfg.biosRequired && opts.biosFile) {
      // Same shape as EJS_gameUrl (File). EmulatorJS reads .name so the
      // canonical neogeo.zip filename is preserved for FBNeo.
      window.EJS_biosUrl = opts.biosFile;
    }

    if (typeof opts.onExit === 'function') {
      // Exit Emulation: by default EmulatorJS leaves the user staring at an
      // "EmulatorJS has exited" message because a WASM instance can't be
      // unloaded in place. Override the toolbar button to reload back to the
      // console lander.
      window.EJS_Buttons = Object.assign({}, window.EJS_Buttons, {
        exitEmulation: {
          callback: opts.onExit
        }
      });
    }

    // Arrow keys are the d-pad from here on, so opposing pairs have to be
    // cleaned before EmulatorJS binds its own key handler. Deferred to now
    // because the boot card and ROM browser navigate with the same keys.
    window.emulatorSocd?.install();

    // DS only. Other cores use the mouse for light guns, and replaying a
    // finger as a click would fire those by accident.
    if (cfg.id === 'nds' || cfg.ejsCore === 'nds') {
      installNdsStylus();
    }
    // The PSP on-screen pad listens for touch events. A Windows touchscreen
    // often sends only pointer events, so replay a finger or pen as touch.
    if (isPsp(cfg)) {
      installPspTouch(undefined, { mouse: isXrDevice() });
      installPspDragAim();
    } else if (isXrDevice()) {
      // Every EmulatorJS pad button listens for touch only, and a headset
      // laser sends mouse-type pointers. Same replay, any console.
      installPspTouch(undefined, { mouse: true });
    }

    const attachLoader = function () {
      const loaderUrl = 'https://cdn.emulatorjs.org/latest/data/loader.js';
      if (document.querySelector('script[src="' + loaderUrl + '"]')) {
        attachBrowserSaves();
        return;
      }
      const script = document.createElement('script');
      script.src = loaderUrl;
      script.crossOrigin = 'anonymous';
      script.onload = function () {
        attachBrowserSaves();
      };
      (document.body || document.documentElement).appendChild(script);
    };
    if (cfg.ejsCore === 'flycast') {
      // The WebGL2 shim has to patch getContext before EmulatorJS creates its
      // canvas. A failed shim still boots the loader; the core may not draw.
      import('/shared/lazy.js')
        .then((lazy) => lazy.loadScript('/emulator/dreamcast/webgl2-compat.js'))
        .catch((err) => console.warn('WebGL2 compat shim did not load:', err))
        .finally(attachLoader);
    } else {
      attachLoader();
    }
  }

  /**
   * Save State / Load State stay in IndexedDB. Import Save File writes the
   * battery file, then restarts so mGBA actually reads it — a refresh of the
   * SRAM while the game is already running does not.
   * @param {object} [emu]
   * @returns {boolean}
   */
  function keepSavesInBrowser(emu) {
    if (!emu || typeof emu.menuOptionChanged !== 'function') return false;
    try {
      emu.menuOptionChanged('save-state-location', 'browser');
    } catch (err) {
      console.warn('Could not keep save states in this browser', err);
    }
    const gm = emu.gameManager;
    if (gm && typeof gm.loadSaveFiles === 'function' && !gm._heymingImportRestarts) {
      const orig = gm.loadSaveFiles.bind(gm);
      gm.loadSaveFiles = function loadSaveFilesAndRestart() {
        orig();
        if (typeof gm.restart === 'function') gm.restart();
      };
      gm._heymingImportRestarts = true;
    }
    // F5 / F9 are the keys this page documents. EmulatorJS binds quick
    // save to 1 and quick load to 2, and those slots live in the WASM
    // heap, so a refresh forgets them. Keep each slot in IndexedDB and
    // treat F5 / F9 as that quick save.
    // The current EmulatorJS script reads states with Module.EmulatorJSGetState.
    // Cores it still ships as "-legacy" (NES fceumm, when the core report
    // leaves WebGL2 off) do not export that function, so quick save returns
    // false. Those cores still report the bytes through save_state_info.
    patchLegacyGetState(emu);
    persistQuickStates(emu);
    installSaveHotkeys();
    return true;
  }

  /**
   * @param {object} emu
   * @returns {boolean}
   */
  function patchLegacyGetState(emu) {
    const gm = emu && emu.gameManager;
    const mod = gm && gm.Module;
    if (!gm || gm._heymingGetState || typeof gm.getState !== 'function') return false;
    if (!mod || typeof mod.EmulatorJSGetState === 'function' || typeof mod.cwrap !== 'function') {
      return false;
    }
    let info;
    try {
      info = mod.cwrap('save_state_info', 'string', []);
    } catch (err) {
      console.warn('Could not read legacy save states', err);
      return false;
    }
    const orig = gm.getState.bind(gm);
    gm.getState = function getStateLegacy() {
      if (typeof mod.EmulatorJSGetState === 'function') return orig();
      const state = String(info()).split('|');
      if (state[2] !== '1') throw new Error(state[0] || 'save state failed');
      const size = parseInt(state[0], 10);
      const dataStart = parseInt(state[1], 10);
      const heap = mod.HEAPU8;
      if (!heap || !Number.isFinite(size) || size <= 0 || !Number.isFinite(dataStart)) {
        throw new Error('save state failed');
      }
      // Copy. The heap view is invalid once the core writes again.
      return new Uint8Array(heap.subarray(dataStart, dataStart + size));
    };
    gm._heymingGetState = true;
    return true;
  }

  /**
   * EmulatorJS names a slot `1-quick.state` and writes it on the WASM
   * filesystem. The same string is the IndexedDB key, prefixed with the
   * core and the ROM name so two games do not share a slot.
   * @param {object} emu
   * @param {number|string} slot
   * @returns {string}
   */
  function slotFileName(slot) {
    if (!slot) slot = 1;
    return slot + '-quick.state';
  }

  /**
   * @param {object} emu
   * @returns {string}
   */
  function gameStateName(emu) {
    if (emu && typeof emu.getBaseFileName === 'function') {
      const name = emu.getBaseFileName();
      if (name) return name;
    }
    const cfg = emu && emu.config;
    if (cfg && typeof cfg.gameName === 'string' && cfg.gameName.trim()) return cfg.gameName.trim();
    return '';
  }

  /**
   * @param {object} emu
   * @param {number|string} slot
   * @returns {string}
   */
  function stateStorageKey(emu, slot) {
    const name = gameStateName(emu);
    if (!name) return '';
    const system = (emu.config && (emu.config.system || emu.config.core)) || '';
    return system + '/' + name + '/' + slotFileName(slot);
  }

  /**
   * Read an EmulatorJS setting without throwing when `emu.settings` has not
   * been populated yet (e.g. key events arriving while the core is loading).
   * @param {object} emu
   * @param {string} key
   * @param {unknown} [fallback]
   * @returns {unknown}
   */
  function readSetting(emu, key, fallback) {
    if (!emu || typeof emu.getSettingValue !== 'function') return fallback;
    try {
      return emu.getSettingValue(key);
    } catch (err) {
      return fallback;
    }
  }

  /**
   * @param {object} emu
   * @returns {number|string}
   */
  function currentSlot(emu) {
    const raw = readSetting(emu, 'save-state-slot');
    return raw || 1;
  }

  /**
   * @param {object} emu
   * @returns {{ put: Function, get: Function } | null}
   */
  function statesStore(emu) {
    const states = emu && emu.storage && emu.storage.states;
    if (!states || typeof states.put !== 'function' || typeof states.get !== 'function')
      return null;
    return states;
  }

  /**
   * @param {object} gm
   * @param {number|string} slot
   * @returns {Uint8Array | string | null}
   */
  function readSlotFile(gm, slot) {
    if (!gm || !gm.FS || typeof gm.FS.readFile !== 'function') return null;
    const name = slotFileName(slot);
    const paths = ['/' + name, name];
    for (let i = 0; i < paths.length; i++) {
      try {
        return gm.FS.readFile(paths[i]);
      } catch (err) {
        /* the other path, or the slot was never written */
      }
    }
    return null;
  }

  /**
   * @param {object} emu
   * @param {string} message
   * @param {string} severity
   * @param {string} [suffix]
   */
  function toast(emu, message, severity, suffix) {
    const fe = emu && emu.frontend;
    if (!fe || typeof fe.displayMessage !== 'function') return;
    fe.displayMessage(message, undefined, suffix, severity);
  }

  /**
   * Copy quick-save slots into IndexedDB, and read them back when the
   * WASM file is gone (a reload).
   * @param {object} emu
   * @returns {boolean}
   */
  function persistQuickStates(emu) {
    const gm = emu && emu.gameManager;
    if (!gm || gm._heymingQuickPersisted) return false;
    if (typeof gm.quickSave !== 'function' || typeof gm.quickLoad !== 'function') return false;
    const origSave = gm.quickSave.bind(gm);
    const origLoad = gm.quickLoad.bind(gm);
    gm.quickSave = function quickSaveAndKeep(slot) {
      const ok = origSave(slot);
      if (!ok) return false;
      const store = statesStore(emu);
      const key = stateStorageKey(emu, slot || 1);
      const data = readSlotFile(gm, slot || 1);
      if (store && key && data) store.put(key, data);
      return true;
    };
    gm.quickLoad = function quickLoadFromBrowser(slot) {
      if (readSlotFile(gm, slot || 1)) {
        origLoad(slot);
        return Promise.resolve(true);
      }
      const store = statesStore(emu);
      const key = stateStorageKey(emu, slot || 1);
      if (!store || !key) return Promise.resolve(false);
      return store.get(key).then(function (data) {
        if (!data || !gm.FS || typeof gm.FS.writeFile !== 'function') return false;
        gm.FS.writeFile('/' + slotFileName(slot || 1), data);
        origLoad(slot);
        return true;
      });
    };
    gm._heymingQuickPersisted = true;
    return true;
  }

  /**
   * @returns {object | null}
   */
  function playingEmulator() {
    const emu = window.EJS_emulator;
    if (!emu || !emu.started || !emu.gameManager) return null;
    return emu;
  }

  /**
   * @returns {boolean}
   */
  function saveQuickState() {
    const emu = playingEmulator();
    if (!emu || typeof emu.gameManager.quickSave !== 'function') return false;
    persistQuickStates(emu);
    const slot = currentSlot(emu);
    let ok = false;
    try {
      ok = emu.gameManager.quickSave(slot) !== false;
    } catch (err) {
      console.warn('Could not save state', err);
      ok = false;
    }
    if (ok) {
      toast(emu, 'SAVED STATE TO SLOT', 'success', ' ' + slot);
      rememberResume();
    } else toast(emu, 'FAILED TO SAVE STATE', 'error');
    return ok;
  }

  /**
   * A small JPEG of the game screen for the card and the home page.
   * A tainted canvas, or a core that has not drawn yet, yields nothing.
   * @returns {string}
   */
  function captureShot() {
    const canvas = document.querySelector('#game canvas') || document.querySelector('canvas');
    if (!canvas || !canvas.width || !canvas.height) return '';
    const width = 160;
    const height = Math.max(1, Math.min(120, Math.round((canvas.height * width) / canvas.width)));
    const copy = document.createElement('canvas');
    copy.width = width;
    copy.height = height;
    const ctx = copy.getContext('2d');
    if (!ctx) return '';
    try {
      ctx.drawImage(canvas, 0, 0, width, height);
      const url = copy.toDataURL('image/jpeg', 0.55);
      return url.startsWith('data:image/jpeg') ? url : '';
    } catch (err) {
      return '';
    }
  }

  function rememberResume() {
    const api = window.emulatorResumes;
    if (!api || typeof api.remember !== 'function' || !mountedGame || !mountedGame.file) return;
    api.remember(window.localStorage, {
      console: mountedGame.console,
      file: mountedGame.file,
      title: mountedGame.title,
      shot: captureShot()
    });
  }

  /**
   * @returns {boolean}
   */
  function loadQuickState() {
    const emu = playingEmulator();
    if (!emu || typeof emu.gameManager.quickLoad !== 'function') return false;
    persistQuickStates(emu);
    const slot = currentSlot(emu);
    let pending;
    try {
      pending = emu.gameManager.quickLoad(slot);
    } catch (err) {
      console.warn('Could not load state', err);
      toast(emu, 'FAILED TO SAVE STATE', 'error');
      return false;
    }
    Promise.resolve(pending).then(function (ok) {
      if (ok) toast(emu, 'LOADED STATE FROM SLOT', 'success', ' ' + slot);
      else toast(emu, 'No save state in this browser yet', 'error');
    });
    return true;
  }

  /**
   * @param {KeyboardEvent} event
   * @returns {boolean} true when this handler claimed the key
   */
  function gameIsOnScreen() {
    const box = document.getElementById('game-container');
    return !!(box && box.classList.contains('visible'));
  }

  function onSaveHotkey(event) {
    if (event.ctrlKey || event.metaKey || event.altKey) return false;
    const keyCode = keyCodeOf(event);
    const keys = siteKeys();
    const reload = keyCode === 116;
    const save = !!keyCode && keyCode === keys.save;
    const load = !!keyCode && keyCode === keys.load;
    if (!save && !load && !reload) return false;
    const emu = window.EJS_emulator;
    const coreUp = !!(emu && emu.started);
    // F5 is the browser's reload key. Once the game screen is up, that
    // reload throws the running game away, so claim the key before any
    // other check. The boot card still lets F5 refresh the page.
    if (!gameIsOnScreen() && !coreUp) return false;
    // Stop the browser reloading. Leave the key for the emulator when the
    // player turned extra shortcuts off, is remapping, or bound this key.
    if (reload) event.preventDefault();
    if (!save && !load) return true;
    if (!siteShortcutsOn() || emulatorTakesKey(keyCode)) return true;
    event.preventDefault();
    event.stopPropagation();
    if (event.repeat || event.type !== 'keydown' || !coreUp) return true;
    const target = event.target;
    const tag = target && target.tagName;
    if (
      tag === 'INPUT' ||
      tag === 'TEXTAREA' ||
      tag === 'SELECT' ||
      (target && target.isContentEditable)
    ) {
      return true;
    }
    if (save) saveQuickState();
    else loadQuickState();
    return true;
  }

  let saveHotkeysInstalled = false;

  function installSaveHotkeys() {
    if (saveHotkeysInstalled) return;
    saveHotkeysInstalled = true;
    window.addEventListener('keydown', onSaveHotkey, true);
    window.addEventListener('keyup', onSaveHotkey, true);
  }

  /**
   * Bravia shell and phones. mupen64plus_next's defaults (640x480 with
   * GLideN64 framebuffer, LOD and hybrid filtering) ran Super Mario 64 at
   * about 7 fps on the TV. Native-size output with those effects off measured
   * ~28 fps. ThreadedRenderer needs the threaded core, which only the TV shell
   * runs. Core variables are applied when the core starts; the menu can still
   * change them afterwards.
   * @param {{ coreName?: string, gameManager?: { setVariable?: Function } }} emu
   * @param {{ tv?: boolean, touch?: boolean }} [device]
   */
  function applyLightCoreDefaults(emu, device) {
    const dev = device || deviceClass();
    if (!emu || !wantsLightCore(dev)) return false;
    if (emu.coreName !== 'mupen64plus_next') return false;
    const gm = emu.gameManager;
    if (!gm || typeof gm.setVariable !== 'function') return false;
    const variables = {
      'mupen64plus-43screensize': '320x240',
      'mupen64plus-169screensize': '640x360',
      'mupen64plus-HybridFilter': 'False',
      'mupen64plus-EnableLODEmulation': 'False',
      'mupen64plus-EnableFBEmulation': 'False'
    };
    if (dev.tv) variables['mupen64plus-ThreadedRenderer'] = 'True';
    for (const name of Object.keys(variables)) {
      try {
        gm.setVariable(name, variables[name]);
      } catch (err) {
        console.warn('Could not set ' + name, err);
      }
    }
    return true;
  }

  function attachBrowserSaves() {
    let tries = 0;
    const tryAttach = function () {
      const emu = window.EJS_emulator;
      if (!emu || typeof emu.on !== 'function') {
        tries += 1;
        if (tries > 200) return;
        window.setTimeout(tryAttach, 50);
        return;
      }
      if (emu.started) keepSavesInBrowser(emu);
      installGameKeys();
      installTrackpadStick();
      installMouseStickDrag();
      installArrowStick();
      installBlowMic();
      emu.on('start', function () {
        keepSavesInBrowser(emu);
        keepTouchPadVisible(emu);
        applyLightCoreDefaults(emu);
        installTrackpadStick();
        installMouseStickDrag();
        installArrowStick();
        installBlowMic();
        if (!pendingResume) return;
        pendingResume = false;
        loadQuickState();
      });
    };
    tryAttach();
  }

  function isPsp(cfg) {
    return !!(cfg && (cfg.id === 'psp' || cfg.ejsCore === 'psp'));
  }

  function isSixButtonSega(cfg) {
    const core = cfg && cfg.ejsCore;
    return core === 'segaMD' || core === 'segaCD' || core === 'sega32x' || core === 'segaSaturn';
  }

  function deviceHasTouch() {
    const nav = typeof navigator === 'undefined' ? null : navigator;
    if (nav && Number(nav.maxTouchPoints) > 0) return true;
    return typeof window !== 'undefined' && 'ontouchstart' in window;
  }

  function isXrDevice() {
    return (
      typeof window !== 'undefined' && !!window.deviceProfile && window.deviceProfile.kind === 'xr'
    );
  }

  function primaryPointerIsTouch() {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
    return window.matchMedia('(pointer: coarse)').matches;
  }

  /**
   * Space toggles fast forward. EmulatorJS button 27 is a hold with no
   * default key, so a tap never sticks.
   * @param {object} emu
   * @returns {boolean | null} the new state, or null when the core is not up
   */
  function toggleFastForward(emu) {
    if (
      !emu ||
      !emu.started ||
      !emu.gameManager ||
      typeof emu.gameManager.toggleFastForward !== 'function'
    ) {
      return null;
    }
    const next = !emu.isFastForward;
    emu.isFastForward = next;
    emu.gameManager.toggleFastForward(next ? 1 : 0);
    return next;
  }

  /**
   * @param {KeyboardEvent} event
   * @returns {boolean}
   */
  function onGameSpace(event) {
    const keyCode = keyCodeOf(event);
    const keys = siteKeys();
    if (!keyCode || keyCode !== keys.fastForward) return false;
    if (event.ctrlKey || event.metaKey || event.altKey) return false;
    if (!siteShortcutsOn()) return false;
    // A key the player chose in the Keys sheet belongs to this shortcut.
    // The default Space still steps aside when the emulator uses that key.
    const chosen = keys.fastForward !== SITE_KEY_DEFAULTS.fastForward;
    if (!chosen && emulatorTakesKey(keyCode)) return false;
    const emu = window.EJS_emulator;
    const game = document.getElementById('game');
    const target = event.target;
    const inGame = !!(
      game &&
      target &&
      typeof game.contains === 'function' &&
      game.contains(target)
    );
    if (!inGame && !gameIsOnScreen() && !(emu && emu.started)) return false;
    const tag = target && target.tagName;
    if (
      tag === 'INPUT' ||
      tag === 'TEXTAREA' ||
      tag === 'SELECT' ||
      (target && target.isContentEditable)
    ) {
      return false;
    }
    event.preventDefault();
    event.stopImmediatePropagation();
    if (event.type !== 'keydown' || event.repeat) return true;
    const next = toggleFastForward(emu);
    const hint = document.querySelector('#emu-key-help-panel:not([hidden]) .emu-keys__hint');
    if (hint && next != null)
      hint.textContent = next ? 'Fast forward is on.' : 'Fast forward is off.';
    return true;
  }

  /**
   * A toolbar button takes focus when clicked, and the page then spends
   * arrow keys on focus order. Hand focus back to the game surface.
   * @param {MouseEvent} event
   * @returns {boolean}
   */
  function restoreGameFocus(event) {
    const game = document.getElementById('game');
    const target = event.target;
    const button = target && target.closest && target.closest('.ejs_menu_button');
    if (!game || !button || !game.contains(button)) return false;
    try {
      game.focus({ preventScroll: true });
    } catch (err) {
      game.focus();
    }
    return document.activeElement === game;
  }

  let gameKeysInstalled = false;
  let trackpadStickWanted = false;
  let mouseStickWanted = false;
  let arrowStickWanted = false;

  /** D-pad buttons in EmulatorJS's map, and the stick axis each one mirrors. */
  const DPAD_STICK = { 4: [0, -1], 5: [0, 1], 6: [-1, 0], 7: [1, 0] };
  const ARROW_KEY_CODE = { ArrowUp: 38, ArrowDown: 40, ArrowLeft: 37, ArrowRight: 39 };

  function siteShortcutsOn() {
    try {
      return window.localStorage.getItem('emu-site-shortcuts') !== 'off';
    } catch (err) {
      return true;
    }
  }

  /** Keys for the shortcuts this site adds. null means the player cleared it. */
  const SITE_KEY_DEFAULTS = { save: 116, load: 120, fastForward: 32, keysList: 192, blow: 77 };
  const SITE_KEYS_STORAGE = 'emu-site-keys';
  /** This visit's keys, kept when private mode refuses localStorage. */
  let siteKeysThisVisit = null;

  /** @returns {{ save: number | null, load: number | null, fastForward: number | null, keysList: number | null }} */
  function siteKeys() {
    const keys = Object.assign({}, SITE_KEY_DEFAULTS);
    let saved = siteKeysThisVisit;
    if (!saved) {
      try {
        saved = JSON.parse(window.localStorage.getItem(SITE_KEYS_STORAGE) || 'null');
      } catch (err) {
        saved = null;
      }
    }
    if (saved && typeof saved === 'object') {
      for (const name of Object.keys(SITE_KEY_DEFAULTS)) {
        if (!(name in saved)) continue;
        const value = saved[name];
        if (value === null) keys[name] = null;
        else if (Number.isInteger(value) && value > 0) keys[name] = value;
      }
    }
    return keys;
  }

  /**
   * @param {string} name
   * @param {number | null} keyCode
   * @returns {boolean}
   */
  function setSiteKey(name, keyCode) {
    if (!(name in SITE_KEY_DEFAULTS)) return false;
    const keys = siteKeys();
    keys[name] = Number.isInteger(keyCode) && keyCode > 0 ? keyCode : null;
    siteKeysThisVisit = keys;
    try {
      window.localStorage.setItem(SITE_KEYS_STORAGE, JSON.stringify(keys));
    } catch (err) {
      return false;
    }
    return true;
  }

  function resetSiteKeys() {
    siteKeysThisVisit = null;
    try {
      window.localStorage.removeItem(SITE_KEYS_STORAGE);
    } catch (err) {
      // Nothing was saved to clear.
    }
  }

  const NAMED_CODES = {
    Space: 32,
    Enter: 13,
    NumpadEnter: 13,
    Tab: 9,
    Backspace: 8,
    Escape: 27,
    ShiftLeft: 16,
    ShiftRight: 16,
    ControlLeft: 17,
    ControlRight: 17,
    AltLeft: 18,
    AltRight: 18,
    ArrowLeft: 37,
    ArrowUp: 38,
    ArrowRight: 39,
    ArrowDown: 40,
    Insert: 45,
    Delete: 46,
    Home: 36,
    End: 35,
    PageUp: 33,
    PageDown: 34,
    Semicolon: 186,
    Equal: 187,
    Comma: 188,
    Minus: 189,
    Period: 190,
    Slash: 191,
    Backquote: 192,
    BracketLeft: 219,
    Backslash: 220,
    BracketRight: 221,
    Quote: 222
  };
  const NAMED_KEYS = { ' ': 32, '`': 192, Enter: 13, Tab: 9, Escape: 27, Backspace: 8 };

  /**
   * EmulatorJS matches keys by keyCode. Some engines leave it 0 on
   * synthetic events, so fall back to `code`, then `key`.
   * @param {KeyboardEvent} event
   * @returns {number}
   */
  function keyCodeOf(event) {
    if (!event) return 0;
    if (typeof event.keyCode === 'number' && event.keyCode > 0) return event.keyCode;
    const code = event.code || '';
    if (NAMED_CODES[code]) return NAMED_CODES[code];
    let match = /^Key([A-Z])$/.exec(code);
    if (match) return match[1].charCodeAt(0);
    match = /^Digit([0-9])$/.exec(code);
    if (match) return 48 + Number(match[1]);
    match = /^Numpad([0-9])$/.exec(code);
    if (match) return 96 + Number(match[1]);
    match = /^F([0-9]{1,2})$/.exec(code);
    if (match && Number(match[1]) >= 1 && Number(match[1]) <= 12) return 111 + Number(match[1]);
    const key = event.key || '';
    if (NAMED_KEYS[key]) return NAMED_KEYS[key];
    if (ARROW_KEY_CODE[key]) return ARROW_KEY_CODE[key];
    if (/^[a-z0-9]$/i.test(key)) return key.toUpperCase().charCodeAt(0);
    match = /^F([0-9]{1,2})$/.exec(key);
    if (match && Number(match[1]) >= 1 && Number(match[1]) <= 12) return 111 + Number(match[1]);
    return 0;
  }

  function emulatorIsListening(emu) {
    const fe = emu && emu.frontend;
    if (fe) {
      try {
        if (typeof fe.isRemapping === 'function' && fe.isRemapping()) return true;
        if (typeof fe.isSettingsMenuOpen === 'function' && fe.isSettingsMenuOpen()) return true;
        if (typeof fe.isPopupOpen === 'function' && fe.isPopupOpen()) return true;
      } catch (err) {
        // The menu is not built yet, so nothing is waiting for a key.
      }
    }
    return readSetting(emu, 'keyboardInput') === 'enabled';
  }

  /**
   * True when EmulatorJS should hear this key: its menu is open, it is
   * waiting for a new binding, or the player already assigned the key.
   * @param {number} keyCode
   * @returns {boolean}
   */
  function emulatorTakesKey(keyCode) {
    const emu = window.EJS_emulator;
    return emulatorIsListening(emu) || controlUsesKey(emu, keyCode);
  }

  /**
   * @param {object | undefined} emu
   * @param {number} keyCode
   * @returns {boolean}
   */
  function controlUsesKey(emu, keyCode) {
    if (!keyCode || !emu || !emu.controls) return false;
    for (let player = 0; player < 4; player += 1) {
      const row = emu.controls[player];
      if (!row) continue;
      for (let button = 0; button < 30; button += 1) {
        const value = row[button] && row[button].value;
        if (value == null || value === '') continue;
        if (Number(value) === keyCode) return true;
      }
    }
    return false;
  }

  /**
   * @param {KeyboardEvent} event
   * @returns {number}
   */
  function eventKeyCode(event) {
    return keyCodeOf(event);
  }

  /**
   * Which D-pad button this key is bound to, or null when the player gave
   * that direction a different key. Before the emulator has a map, the
   * arrow keys are the defaults.
   * @param {KeyboardEvent} event
   * @returns {number | null}
   */
  function dpadButtonFor(event) {
    const code = eventKeyCode(event);
    if (!code) return null;
    const row =
      window.EJS_emulator && window.EJS_emulator.controls && window.EJS_emulator.controls[0];
    const arrows = { 38: 4, 40: 5, 37: 6, 39: 7 };
    if (!row) return arrows[code] || null;
    for (const button of [4, 5, 6, 7]) {
      const value = row[button] && row[button].value;
      if (value == null || value === '') continue;
      if (Number(value) === code) return button;
      const word = String(value).toLowerCase();
      if (word === 'up arrow' && button === 4 && code === 38) return button;
      if (word === 'down arrow' && button === 5 && code === 40) return button;
      if (word === 'left arrow' && button === 6 && code === 37) return button;
      if (word === 'right arrow' && button === 7 && code === 39) return button;
    }
    return null;
  }

  /** Pixels of trackpad travel that push the Dreamcast stick all the way. */
  const TRACKPAD_STICK_FULL = 24;

  /**
   * Turn a trackpad slide into the left-stick axes EmulatorJS already
   * understands. 16/17 are right/left, 18/19 are down/up, each 0…32767.
   * @param {number} dx
   * @param {number} dy
   * @returns {{ 16: number, 17: number, 18: number, 19: number }}
   */
  function trackpadAxes(dx, dy) {
    const mag = (delta) => {
      if (!delta) return 0;
      const scaled = Math.round((delta / TRACKPAD_STICK_FULL) * 0x7fff);
      return Math.max(-0x7fff, Math.min(0x7fff, scaled));
    };
    const split = (delta, positive, negative) => {
      const value = mag(delta);
      return {
        [positive]: value > 0 ? value : 0,
        [negative]: value < 0 ? -value : 0
      };
    };
    return Object.assign(split(dx, 16, 17), split(dy, 18, 19));
  }

  /**
   * @param {object} emu
   * @param {number} dx
   * @param {number} dy
   * @returns {ReturnType<typeof trackpadAxes> | null}
   */
  function applyTrackpadStick(emu, dx, dy) {
    const gm = emu && emu.gameManager;
    if (!gm || typeof gm.simulateInput !== 'function') return null;
    const axes = trackpadAxes(dx, dy);
    for (const index of [16, 17, 18, 19]) gm.simulateInput(0, index, axes[index]);
    return axes;
  }

  /**
   * Flycast reads the controller stick from the analog axes, not the mouse.
   * A laptop trackpad arrives as mouse movement, so a slide over the game
   * pushes the stick and it springs back when the finger lifts.
   */
  function installTrackpadStick() {
    if (!trackpadStickWanted || installTrackpadStick.installed) return;
    const game = document.getElementById('game');
    if (!game) return;
    installTrackpadStick.installed = true;
    let release = 0;
    const push = (dx, dy) => applyTrackpadStick(window.EJS_emulator, dx, dy);
    game.addEventListener('pointermove', (event) => {
      if (event.pointerType && event.pointerType !== 'mouse') return;
      const target = event.target;
      if (target && target.closest && target.closest('.ejs_menu_bar, .ejs_menu_button')) return;
      if (!event.movementX && !event.movementY) return;
      push(event.movementX, event.movementY);
      window.clearTimeout(release);
      release = window.setTimeout(() => push(0, 0), 90);
    });
    game.addEventListener('pointerleave', () => {
      window.clearTimeout(release);
      push(0, 0);
    });
  }

  /** Drag this far from the click to push the N64 stick all the way. */
  const MOUSE_STICK_RADIUS = 50;

  /**
   * The on-screen N64 stick is a touch target. A mouse click on the picture,
   * then a drag, pushes that same stick. Face buttons and the stick itself
   * keep their own presses. Releasing the button recenters it.
   */
  function installMouseStickDrag() {
    if (!mouseStickWanted || installMouseStickDrag.installed) return;
    const game = document.getElementById('game');
    if (!game) return;
    installMouseStickDrag.installed = true;
    let activeId = null;
    let startX = 0;
    let startY = 0;

    function onPicture(target) {
      if (!target || typeof target.closest !== 'function' || !game.contains(target)) return false;
      if (target.closest('.ejs_menu_bar, .ejs_menu_button, .ejs_virtualGamepad_button')) {
        return false;
      }
      return true;
    }

    function push(dx, dy) {
      applyTrackpadStick(
        window.EJS_emulator,
        (dx / MOUSE_STICK_RADIUS) * TRACKPAD_STICK_FULL,
        (dy / MOUSE_STICK_RADIUS) * TRACKPAD_STICK_FULL
      );
    }

    game.addEventListener(
      'pointerdown',
      (event) => {
        if (activeId !== null) return;
        if (event.pointerType && event.pointerType !== 'mouse') return;
        if (event.button !== 0) return;
        if (!onPicture(event.target)) return;
        activeId = event.pointerId;
        startX = event.clientX;
        startY = event.clientY;
        const cap = event.target;
        if (cap && typeof cap.setPointerCapture === 'function') {
          try {
            cap.setPointerCapture(event.pointerId);
          } catch (err) {
            // Moves still arrive on #game when capture is refused.
          }
        }
      },
      true
    );

    game.addEventListener(
      'pointermove',
      (event) => {
        if (event.pointerId !== activeId) return;
        push(event.clientX - startX, event.clientY - startY);
      },
      true
    );

    const end = (event) => {
      if (event.pointerId !== activeId) return;
      activeId = null;
      push(0, 0);
    };
    game.addEventListener('pointerup', end, true);
    game.addEventListener('pointercancel', end, true);
  }

  /**
   * The keys bound to the D-pad also push the left stick, on consoles where
   * that stick is how you walk. The event is left alone, so the emulator's
   * Control Settings and the D-pad itself still see it. Extra shortcuts can
   * be turned off from the Keys list.
   */
  function installArrowStick() {
    if (!arrowStickWanted || installArrowStick.installed) return;
    const game = document.getElementById('game');
    if (!game) return;
    installArrowStick.installed = true;
    const held = new Set();

    function push() {
      let dx = 0;
      let dy = 0;
      for (const button of held) {
        const step = DPAD_STICK[button];
        if (!step) continue;
        dx += step[0] * TRACKPAD_STICK_FULL;
        dy += step[1] * TRACKPAD_STICK_FULL;
      }
      applyTrackpadStick(window.EJS_emulator, dx, dy);
    }

    function forTheGame(event) {
      const target = event.target;
      if (!target || !target.tagName) return false;
      const tag = target.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable) {
        return false;
      }
      if (target.closest && target.closest('#game, .ejs_parent')) return true;
      return (tag === 'BODY' || tag === 'HTML') && gameIsOnScreen();
    }

    function onKey(event) {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (!siteShortcutsOn() || emulatorIsListening(window.EJS_emulator)) return;
      const button = dpadButtonFor(event);
      if (button == null || !forTheGame(event)) return;
      const already = held.has(button);
      if (event.type === 'keydown') held.add(button);
      else held.delete(button);
      if (event.type === 'keydown' && already) return;
      push();
    }

    function release() {
      if (held.size === 0) return;
      held.clear();
      push();
    }

    window.addEventListener('keydown', onKey, true);
    window.addEventListener('keyup', onKey, true);
    window.addEventListener('blur', release);
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) release();
    });
  }

  let blowMicWanted = false;
  let blowMicHeld = false;
  /**
   * melonDS feeds its microphone while RetroPad L2 (index 12) is held. The
   * DS core's default option is "Blow Noise", so holding L2 is the whole
   * blow. Index 12 is the same L2 the PSX pad uses above.
   */
  const BLOW_MIC_INDEX = 12;

  /**
   * @param {boolean} down
   * @returns {boolean} false when the core is not running yet
   */
  function setBlowMic(down) {
    const emu = window.EJS_emulator;
    const gm = emu && emu.gameManager;
    if (!gm || typeof gm.simulateInput !== 'function') return false;
    gm.simulateInput(0, BLOW_MIC_INDEX, down ? 1 : 0);
    return true;
  }

  function releaseBlowMic() {
    if (!blowMicHeld) return;
    blowMicHeld = false;
    setBlowMic(false);
  }

  /**
   * Hold the Blow key (M by default) to blow into the DS microphone. A key
   * the player bound in Control settings belongs to the emulator, so this
   * stays out of its way.
   * @param {KeyboardEvent} event
   */
  function onBlowKey(event) {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const keyCode = keyCodeOf(event);
    if (!keyCode || keyCode !== siteKeys().blow) return;
    if (event.type === 'keyup') {
      if (!blowMicHeld) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      releaseBlowMic();
      return;
    }
    if (!siteShortcutsOn()) return;
    const target = event.target;
    const tag = target && target.tagName;
    if (
      tag === 'INPUT' ||
      tag === 'TEXTAREA' ||
      tag === 'SELECT' ||
      (target && target.isContentEditable)
    ) {
      return;
    }
    const emu = window.EJS_emulator;
    if (!gameIsOnScreen() && !(emu && emu.started)) return;
    if (emulatorTakesKey(keyCode)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (event.repeat || blowMicHeld) return;
    if (setBlowMic(true)) blowMicHeld = true;
  }

  function installBlowMic() {
    if (!blowMicWanted || installBlowMic.installed) return;
    installBlowMic.installed = true;
    window.addEventListener('keydown', onBlowKey, true);
    window.addEventListener('keyup', onBlowKey, true);
    window.addEventListener('blur', releaseBlowMic);
    document.addEventListener('visibilitychange', function () {
      if (document.hidden) releaseBlowMic();
    });
  }

  function installGameKeys() {
    if (gameKeysInstalled) return;
    gameKeysInstalled = true;
    window.addEventListener('keydown', onGameSpace, true);
    window.addEventListener('keyup', onGameSpace, true);
    document.addEventListener('click', restoreGameFocus);
  }

  /**
   * EmulatorJS builds the on-screen pad, then sets display:none. It turns
   * the pad back on when the game starts, but its resize handler also
   * measures a hidden pad by showing it and hiding it again 250ms later.
   * A resize while the core is still loading — the address bar, or turning
   * the phone landscape — schedules that hide, and the hide lands after
   * the game has shown the pad. For a couple of seconds after start, put
   * a pad back if this session asked for one. A saved "disabled" still wins.
   * @param {object} emu
   * @returns {boolean}
   */
  function keepTouchPadVisible(emu) {
    const fe = emu && emu.frontend;
    if (!fe || typeof fe.showVirtualGamepad !== 'function' || emu._heymingPadGuard) return false;
    const wanted = function () {
      return readSetting(emu, 'virtual-gamepad', 'disabled') !== 'disabled';
    };
    if (!wanted()) return false;
    emu._heymingPadGuard = true;
    let ticks = 0;
    const timer = window.setInterval(function () {
      ticks += 1;
      if (ticks > 25 || !wanted()) {
        window.clearInterval(timer);
        return;
      }
      const pad = fe.virtualGamepad;
      if (pad && pad.style.display === 'none') fe.showVirtualGamepad();
    }, 100);
    return true;
  }

  /**
   * On-screen PSP pad. Indexes match EmulatorJS's own PSP control scheme:
   * 0 cross, 8 circle, 1 square, 9 triangle, 16–19 the analog stick.
   * @returns {object[]}
   */
  function pspTouchControls() {
    return [
      {
        type: 'button',
        text: '△',
        id: 'triangle',
        location: 'right',
        left: 40,
        top: 0,
        bold: true,
        input_value: 9
      },
      {
        type: 'button',
        text: '○',
        id: 'circle',
        location: 'right',
        left: 81,
        top: 40,
        bold: true,
        input_value: 8
      },
      {
        type: 'button',
        text: '×',
        id: 'cross',
        location: 'right',
        left: 40,
        top: 80,
        bold: true,
        input_value: 0
      },
      {
        type: 'button',
        text: '□',
        id: 'square',
        location: 'right',
        left: 0,
        top: 40,
        bold: true,
        input_value: 1
      },
      {
        type: 'zone',
        id: 'stick',
        location: 'left',
        left: '50%',
        top: '100%',
        joystickInput: true,
        inputValues: [16, 17, 18, 19]
      },
      {
        type: 'dpad',
        id: 'dpad',
        location: 'left',
        left: '50%',
        top: '0%',
        joystickInput: false,
        inputValues: [4, 5, 6, 7]
      },
      {
        type: 'button',
        text: 'L',
        id: 'l',
        location: 'left',
        left: 3,
        top: -90,
        bold: true,
        block: true,
        input_value: 10
      },
      {
        type: 'button',
        text: 'R',
        id: 'r',
        location: 'right',
        right: 3,
        top: -90,
        bold: true,
        block: true,
        input_value: 11
      },
      {
        type: 'button',
        text: 'Select',
        id: 'select',
        location: 'center',
        left: -5,
        fontSize: 15,
        block: true,
        input_value: 2
      },
      {
        type: 'button',
        text: 'Start',
        id: 'start',
        location: 'center',
        left: 60,
        fontSize: 15,
        block: true,
        input_value: 3
      }
    ];
  }

  /**
   * Nintendo DS pad for melonDS: A/B/X/Y, L/R, Select/Start, plus Mic (L2,
   * index 12) for blowing into the microphone and Swap (R2, index 13) for
   * swapping screens.
   * @returns {object[]}
   */
  function ndsTouchControls() {
    const face = [
      { text: 'X', id: 'x', left: 40, top: 0, input_value: 9 },
      { text: 'A', id: 'a', left: 81, top: 40, input_value: 8 },
      { text: 'B', id: 'b', left: 40, top: 80, input_value: 0 },
      { text: 'Y', id: 'y', left: 0, top: 40, input_value: 1 }
    ].map((button) => Object.assign({ type: 'button', location: 'right', bold: true }, button));
    return face.concat([
      {
        type: 'dpad',
        id: 'dpad',
        location: 'left',
        left: '50%',
        top: '50%',
        joystickInput: false,
        inputValues: [4, 5, 6, 7]
      },
      {
        type: 'button',
        text: 'L',
        id: 'l',
        location: 'left',
        left: 3,
        top: -90,
        bold: true,
        block: true,
        input_value: 10
      },
      {
        type: 'button',
        text: 'R',
        id: 'r',
        location: 'right',
        right: 3,
        top: -90,
        bold: true,
        block: true,
        input_value: 11
      },
      {
        type: 'button',
        text: 'Mic',
        id: 'mic',
        location: 'left',
        left: 3,
        top: -135,
        fontSize: 15,
        bold: true,
        block: true,
        input_value: BLOW_MIC_INDEX
      },
      {
        type: 'button',
        text: 'Swap',
        id: 'swap',
        location: 'right',
        right: 3,
        top: -135,
        fontSize: 15,
        bold: true,
        block: true,
        input_value: 13
      },
      {
        type: 'button',
        text: 'Select',
        id: 'select',
        location: 'center',
        left: -5,
        fontSize: 15,
        block: true,
        input_value: 2
      },
      {
        type: 'button',
        text: 'Start',
        id: 'start',
        location: 'center',
        left: 60,
        fontSize: 15,
        block: true,
        input_value: 3
      }
    ]);
  }

  /**
   * PlayStation pad for pcsx_rearmed. Same face-button indexes as PSP, plus
   * L2/R2 (12/13). No stick: the core's default controller is the digital
   * pad, which ignores analog input.
   * @returns {object[]}
   */
  function psxTouchControls() {
    const pad = pspTouchControls().filter((control) => control.id !== 'stick');
    const dpad = pad.find((control) => control.id === 'dpad');
    if (dpad) dpad.top = '50%';
    for (const control of pad) {
      if (control.id === 'l') control.text = 'L1';
      if (control.id === 'r') control.text = 'R1';
    }
    pad.push(
      {
        type: 'button',
        text: 'L2',
        id: 'l2',
        location: 'left',
        left: 3,
        top: -135,
        bold: true,
        block: true,
        input_value: 12
      },
      {
        type: 'button',
        text: 'R2',
        id: 'r2',
        location: 'right',
        right: 3,
        top: -135,
        bold: true,
        block: true,
        input_value: 13
      }
    );
    return pad;
  }

  /**
   * Dreamcast pad for Flycast. Flycast maps RetroPad B/A/Y/X to Dreamcast
   * A/B/X/Y and L2/R2 to the triggers; RetroPad L/R are C/Z, which the
   * standard controller lacks. No Select button on this controller.
   * @returns {object[]}
   */
  function dreamcastTouchControls() {
    return [
      {
        type: 'button',
        text: 'Y',
        id: 'y',
        location: 'right',
        left: 40,
        top: 0,
        bold: true,
        input_value: 9
      },
      {
        type: 'button',
        text: 'B',
        id: 'b',
        location: 'right',
        left: 81,
        top: 40,
        bold: true,
        input_value: 8
      },
      {
        type: 'button',
        text: 'A',
        id: 'a',
        location: 'right',
        left: 40,
        top: 80,
        bold: true,
        input_value: 0
      },
      {
        type: 'button',
        text: 'X',
        id: 'x',
        location: 'right',
        left: 0,
        top: 40,
        bold: true,
        input_value: 1
      },
      {
        type: 'zone',
        id: 'stick',
        location: 'left',
        left: '50%',
        top: '100%',
        joystickInput: true,
        inputValues: [16, 17, 18, 19]
      },
      {
        type: 'dpad',
        id: 'dpad',
        location: 'left',
        left: '50%',
        top: '0%',
        joystickInput: false,
        inputValues: [4, 5, 6, 7]
      },
      {
        type: 'button',
        text: 'L',
        id: 'lt',
        location: 'left',
        left: 3,
        top: -90,
        bold: true,
        block: true,
        input_value: 12
      },
      {
        type: 'button',
        text: 'R',
        id: 'rt',
        location: 'right',
        right: 3,
        top: -90,
        bold: true,
        block: true,
        input_value: 13
      },
      {
        type: 'button',
        text: 'Start',
        id: 'start',
        location: 'center',
        left: 30,
        fontSize: 15,
        block: true,
        input_value: 3
      }
    ];
  }

  /**
   * TurboGrafx-16 pad for Mednafen PCE: I and II are RetroPad B and A,
   * Select and Run are Select and Start. There is no shoulder or stick.
   * @returns {object[]}
   */
  function pceTouchControls() {
    const buttons = [
      { text: 'II', id: 'ii', left: 81, top: 60, input_value: 8 },
      { text: 'I', id: 'i', left: 40, top: 20, input_value: 0 }
    ].map((button) => Object.assign({ type: 'button', location: 'right', bold: true }, button));
    return buttons.concat([
      {
        type: 'dpad',
        id: 'dpad',
        location: 'left',
        left: '50%',
        top: '50%',
        joystickInput: false,
        inputValues: [4, 5, 6, 7]
      },
      {
        type: 'button',
        text: 'Select',
        id: 'select',
        location: 'center',
        left: -30,
        fontSize: 15,
        block: true,
        input_value: 2
      },
      {
        type: 'button',
        text: 'Run',
        id: 'run',
        location: 'center',
        left: 30,
        fontSize: 15,
        block: true,
        input_value: 3
      }
    ]);
  }

  /**
   * Neo Geo pad for FBNeo: A/B/C/D are RetroPad B/A/Y/X, Coin is Select.
   * @returns {object[]}
   */
  function neogeoTouchControls() {
    const face = [
      { text: 'D', id: 'd', left: 40, top: 0, input_value: 9 },
      { text: 'C', id: 'c', left: 0, top: 40, input_value: 1 },
      { text: 'B', id: 'b', left: 81, top: 40, input_value: 8 },
      { text: 'A', id: 'a', left: 40, top: 80, input_value: 0 }
    ].map((button) => Object.assign({ type: 'button', location: 'right', bold: true }, button));
    return face.concat([
      {
        type: 'dpad',
        id: 'dpad',
        location: 'left',
        left: '50%',
        top: '50%',
        joystickInput: false,
        inputValues: [4, 5, 6, 7]
      },
      {
        type: 'button',
        text: 'Coin',
        id: 'coin',
        location: 'center',
        left: -5,
        fontSize: 15,
        block: true,
        input_value: 2
      },
      {
        type: 'button',
        text: 'Start',
        id: 'start',
        location: 'center',
        left: 60,
        fontSize: 15,
        block: true,
        input_value: 3
      }
    ]);
  }

  /**
   * Six face buttons in EmulatorJS's 130×130 right cluster. The stock
   * layout puts A/X at right:145, past the left edge, and the player
   * clips them. These sit in two rows of three. emulator.css draws the
   * face buttons at 40px, so right + 40 stays inside the cluster.
   * Saturn's X/Y indexes differ from Genesis, and it has L/R instead of Mode.
   * @param {string} core
   * @returns {object[]}
   */
  function segaTouchControls(core) {
    const saturn = core === 'segaSaturn';
    const pad = [
      {
        type: 'button',
        text: 'X',
        id: 'x',
        location: 'right',
        right: 88,
        top: 0,
        bold: true,
        fontSize: 16,
        input_value: saturn ? 9 : 10
      },
      {
        type: 'button',
        text: 'Y',
        id: 'y',
        location: 'right',
        right: 45,
        top: 0,
        bold: true,
        fontSize: 16,
        input_value: saturn ? 10 : 9
      },
      {
        type: 'button',
        text: 'Z',
        id: 'z',
        location: 'right',
        right: 2,
        top: 0,
        bold: true,
        fontSize: 16,
        input_value: 11
      },
      {
        type: 'button',
        text: 'A',
        id: 'a',
        location: 'right',
        right: 88,
        top: 45,
        bold: true,
        fontSize: 16,
        input_value: 1
      },
      {
        type: 'button',
        text: 'B',
        id: 'b',
        location: 'right',
        right: 45,
        top: 45,
        bold: true,
        fontSize: 16,
        input_value: 0
      },
      {
        type: 'button',
        text: 'C',
        id: 'c',
        location: 'right',
        right: 2,
        top: 45,
        bold: true,
        fontSize: 16,
        input_value: 8
      },
      {
        type: 'dpad',
        id: 'dpad',
        location: 'left',
        left: '50%',
        right: '50%',
        joystickInput: false,
        inputValues: [4, 5, 6, 7]
      },
      {
        type: 'button',
        text: 'Start',
        id: 'start',
        location: 'center',
        left: saturn ? 30 : 60,
        fontSize: 15,
        block: true,
        input_value: 3
      },
      {
        type: 'button',
        text: 'Fast',
        id: 'speed_fast',
        location: 'center',
        left: -35,
        top: 50,
        fontSize: 15,
        block: true,
        input_value: 27
      },
      {
        type: 'button',
        text: 'Slow',
        id: 'speed_slow',
        location: 'center',
        left: 95,
        top: 50,
        fontSize: 15,
        block: true,
        input_value: 29
      }
    ];
    if (saturn) {
      pad.push(
        {
          type: 'button',
          text: 'L',
          id: 'l',
          location: 'left',
          left: 3,
          top: -90,
          bold: true,
          block: true,
          input_value: 12
        },
        {
          type: 'button',
          text: 'R',
          id: 'r',
          location: 'right',
          right: 3,
          top: -90,
          bold: true,
          block: true,
          input_value: 13
        }
      );
    } else {
      pad.push({
        type: 'button',
        text: 'Mode',
        id: 'mode',
        location: 'center',
        left: -5,
        fontSize: 15,
        block: true,
        input_value: 2
      });
    }
    return pad;
  }

  /**
   * Replay a finger or pen as the touch events the on-screen PSP pad listens
   * for. Chrome already emits both, so a real touch event suppresses this.
   * With `mouse`, a left-button mouse pointer on a pad button replays too:
   * that is a VR headset's laser, and the pad has no other way to hear it.
   * Mouse clicks elsewhere (the menu bar, the picture) are left alone.
   * @param {Document} [doc]
   * @param {{ mouse?: boolean }} [opts]
   * @returns {boolean}
   */
  function installPspTouch(doc, opts) {
    const replayMouse = !!(opts && opts.mouse);
    const root = doc || document;
    const game = root.getElementById('game');
    const view = root.defaultView || window;
    if (!game || game.dataset.pspTouch === 'on') return false;
    game.dataset.pspTouch = 'on';
    game.style.touchAction = 'none';

    const synthetic = new WeakSet();
    let nativeTouch = false;
    const active = new Set();

    // Desktop Firefox has no TouchEvent. The pad only reads targetTouches
    // and the event type, so a plain Event with those fields is enough.
    function touchPoint(ev) {
      const point = {
        identifier: ev.pointerId,
        target: ev.target,
        clientX: ev.clientX,
        clientY: ev.clientY,
        screenX: ev.screenX,
        screenY: ev.screenY,
        pageX: ev.pageX,
        pageY: ev.pageY
      };
      if (typeof view.Touch !== 'function') return point;
      try {
        return new view.Touch(point);
      } catch (err) {
        return point;
      }
    }

    function dispatchTouch(type, ev) {
      const ended = type === 'touchend' || type === 'touchcancel';
      const touches = ended ? [] : [touchPoint(ev)];
      const changed = [touchPoint(ev)];
      let te;
      if (typeof view.TouchEvent === 'function') {
        try {
          te = new view.TouchEvent(type, {
            bubbles: true,
            cancelable: true,
            touches: touches,
            targetTouches: touches,
            changedTouches: changed
          });
        } catch (err) {
          te = null;
        }
      }
      if (!te) {
        te = new view.Event(type, { bubbles: true, cancelable: true });
        te.touches = touches;
        te.targetTouches = touches;
        te.changedTouches = changed;
      }
      synthetic.add(te);
      ev.target.dispatchEvent(te);
    }

    function noteNative(ev) {
      if (synthetic.has(ev)) return;
      nativeTouch = ev.type !== 'touchend' && ev.type !== 'touchcancel';
    }

    function onPadMouse(ev) {
      if (!replayMouse || ev.pointerType !== 'mouse' || ev.button !== 0) return false;
      const target = ev.target;
      return !!(
        target &&
        typeof target.closest === 'function' &&
        target.closest('.ejs_virtualGamepad_parent')
      );
    }

    function begin(ev) {
      if (nativeTouch) return;
      const mouse = onPadMouse(ev);
      if (!mouse && ev.pointerType !== 'touch' && ev.pointerType !== 'pen') return;
      active.add(ev.pointerId);
      if (ev.cancelable) ev.preventDefault();
      // The laser wobbles; capture keeps the release on the pressed button.
      if (mouse && typeof ev.target.setPointerCapture === 'function') {
        try {
          ev.target.setPointerCapture(ev.pointerId);
        } catch (err) {
          /* capture is best-effort */
        }
      }
      dispatchTouch('touchstart', ev);
    }

    function move(ev) {
      if (!active.has(ev.pointerId)) return;
      if (ev.cancelable) ev.preventDefault();
      dispatchTouch('touchmove', ev);
    }

    function end(ev) {
      if (!active.has(ev.pointerId)) return;
      active.delete(ev.pointerId);
      if (ev.cancelable) ev.preventDefault();
      dispatchTouch(ev.type === 'pointercancel' ? 'touchcancel' : 'touchend', ev);
    }

    game.addEventListener('touchstart', noteNative, true);
    game.addEventListener('touchmove', noteNative, true);
    game.addEventListener('touchend', noteNative, true);
    game.addEventListener('touchcancel', noteNative, true);
    game.addEventListener('pointerdown', begin, { capture: true, passive: false });
    game.addEventListener('pointermove', move, { capture: true, passive: false });
    game.addEventListener('pointerup', end, { capture: true, passive: false });
    game.addEventListener('pointercancel', end, { capture: true, passive: false });
    return true;
  }

  // Full stick deflection after this many pixels of drag.
  const PSP_DRAG_RADIUS = 90;
  // Less movement than this on release is a tap, not a drag.
  const PSP_TAP_SLOP = 12;
  const PSP_TAP_MS = 500;
  // Input indexes in EmulatorJS's PSP scheme: left stick right, left, down, up; Cross.
  const PSP_STICK = { right: 16, left: 17, down: 18, up: 19 };
  const PSP_CROSS = 0;
  const STICK_MAX = 0x7fff;

  /**
   * PPSSPP's libretro core reads only the joypad and sticks, never a
   * pointer, so a finger on the game screen goes nowhere. Games built around
   * dragging (Angry Birds' slingshot) read the stick instead. Turn a drag on
   * the screen into stick deflection from where the finger landed, and a
   * quick tap into Cross.
   * @param {Document} [doc]
   * @returns {boolean}
   */
  function installPspDragAim(doc) {
    const root = doc || document;
    const game = root.getElementById('game');
    const view = root.defaultView || window;
    if (!game || game.dataset.pspDrag === 'on') return false;
    game.dataset.pspDrag = 'on';
    game.style.touchAction = 'none';

    let activeId = null;
    let startX = 0;
    let startY = 0;
    let startedAt = 0;
    let travelled = 0;

    function manager() {
      const emu = view.EJS_emulator;
      return emu && emu.gameManager && typeof emu.gameManager.simulateInput === 'function'
        ? emu.gameManager
        : null;
    }

    function send(index, value) {
      const gm = manager();
      if (gm) gm.simulateInput(0, index, value);
    }

    // The game canvas, or the wrapper under it once EmulatorJS turns the
    // canvas pointer-events: none for its on-screen pad. Buttons, the pad,
    // and the menu bar are inside #game too and must keep their own taps.
    function onSurface(ev) {
      const target = ev.target;
      if (!target || !target.classList) return false;
      if (target === game || target.tagName === 'CANVAS') return true;
      return target.classList.contains('ejs_canvas_parent');
    }

    function aim(ev) {
      const dx = (ev.clientX - startX) / PSP_DRAG_RADIUS;
      const dy = (ev.clientY - startY) / PSP_DRAG_RADIUS;
      const x = Math.max(-1, Math.min(1, dx));
      const y = Math.max(-1, Math.min(1, dy));
      send(PSP_STICK.right, x > 0 ? Math.round(STICK_MAX * x) : 0);
      send(PSP_STICK.left, x < 0 ? Math.round(STICK_MAX * -x) : 0);
      send(PSP_STICK.down, y > 0 ? Math.round(STICK_MAX * y) : 0);
      send(PSP_STICK.up, y < 0 ? Math.round(STICK_MAX * -y) : 0);
      travelled = Math.max(travelled, Math.hypot(ev.clientX - startX, ev.clientY - startY));
    }

    function release() {
      send(PSP_STICK.right, 0);
      send(PSP_STICK.left, 0);
      send(PSP_STICK.down, 0);
      send(PSP_STICK.up, 0);
    }

    function begin(ev) {
      if (activeId !== null || !onSurface(ev)) return;
      if (ev.pointerType === 'mouse' && ev.button !== 0) return;
      activeId = ev.pointerId;
      startX = ev.clientX;
      startY = ev.clientY;
      startedAt = Date.now();
      travelled = 0;
      if (ev.cancelable) ev.preventDefault();
      const cap = ev.target;
      if (cap && typeof cap.setPointerCapture === 'function') {
        try {
          cap.setPointerCapture(ev.pointerId);
        } catch (err) {
          // Moves still arrive on #game when capture is refused.
        }
      }
    }

    function move(ev) {
      if (ev.pointerId !== activeId) return;
      if (ev.cancelable) ev.preventDefault();
      aim(ev);
    }

    function end(ev) {
      if (ev.pointerId !== activeId) return;
      activeId = null;
      if (ev.cancelable) ev.preventDefault();
      release();
      const quick = Date.now() - startedAt <= PSP_TAP_MS;
      if (ev.type === 'pointerup' && quick && travelled < PSP_TAP_SLOP) {
        send(PSP_CROSS, 1);
        view.setTimeout(() => send(PSP_CROSS, 0), 80);
      }
    }

    game.addEventListener('pointerdown', begin, { capture: true, passive: false });
    game.addEventListener('pointermove', move, { capture: true, passive: false });
    game.addEventListener('pointerup', end, { capture: true, passive: false });
    game.addEventListener('pointercancel', end, { capture: true, passive: false });
    return true;
  }

  /**
   * melonDS reads the stylus from RetroArch's mouse device. A trackpad
   * produces mouse events, so it already works. A Windows touchscreen
   * produces touch and pointer events, which RetroArch files on a separate
   * pointer device the core ignores. Replay a finger or pen as mouse
   * events on the canvas. `touch-action: none` keeps the browser from
   * taking the gesture as a page scroll before the core sees it.
   * @param {Document} [doc]
   * @returns {boolean}
   */
  function installNdsStylus(doc) {
    const root = doc || document;
    const game = root.getElementById('game');
    if (!game || game.dataset.ndsStylus === 'on') return false;
    game.dataset.ndsStylus = 'on';
    game.style.touchAction = 'none';

    const synthetic = new WeakSet();
    let activeId = null;

    function canvasEl() {
      return game.querySelector('canvas');
    }

    function arm(node) {
      if (!node || node.tagName !== 'CANVAS') return;
      if (node.style.touchAction !== 'none') node.style.touchAction = 'none';
      if (node.classList.contains('ejs-canvas-no-pointer')) {
        node.classList.remove('ejs-canvas-no-pointer');
      }
    }

    arm(canvasEl());
    const observer = new MutationObserver(function () {
      arm(canvasEl());
    });
    observer.observe(game, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['class', 'style']
    });

    function onSurface(ev) {
      const canvas = canvasEl();
      if (!canvas) return false;
      return ev.target === canvas || ev.target === game;
    }

    function dispatch(type, ev, buttons) {
      const canvas = canvasEl();
      if (!canvas) return;
      const view = root.defaultView || window;
      const mouse = new view.MouseEvent(type, {
        bubbles: true,
        cancelable: true,
        view: view,
        clientX: ev.clientX,
        clientY: ev.clientY,
        screenX: ev.screenX,
        screenY: ev.screenY,
        button: 0,
        buttons: buttons,
        movementX: ev.movementX || 0,
        movementY: ev.movementY || 0
      });
      synthetic.add(mouse);
      canvas.dispatchEvent(mouse);
    }

    function begin(ev) {
      if (ev.pointerType !== 'touch' && ev.pointerType !== 'pen') return;
      if (!onSurface(ev) || activeId !== null) return;
      activeId = ev.pointerId;
      if (ev.cancelable) ev.preventDefault();
      const cap = ev.target;
      if (cap && typeof cap.setPointerCapture === 'function') {
        try {
          cap.setPointerCapture(ev.pointerId);
        } catch (err) {
          // The hit target can refuse capture when the canvas was
          // pointer-events: none. Moves still arrive on #game.
        }
      }
      dispatch('mousemove', ev, 1);
      dispatch('mousedown', ev, 1);
    }

    function move(ev) {
      if (ev.pointerId !== activeId) return;
      if (ev.cancelable) ev.preventDefault();
      dispatch('mousemove', ev, 1);
    }

    function end(ev) {
      if (ev.pointerId !== activeId) return;
      activeId = null;
      if (ev.cancelable) ev.preventDefault();
      dispatch('mouseup', ev, 0);
    }

    // Chrome also synthesizes mouse events after a touch. RetroArch would
    // see both and double-tap the stylus. Drop the compatibility ones.
    function swallowCompatibility(ev) {
      if (synthetic.has(ev)) return;
      const fromTouch = ev.sourceCapabilities && ev.sourceCapabilities.firesTouchEvents;
      if (!fromTouch) return;
      ev.stopImmediatePropagation();
    }

    game.addEventListener('pointerdown', begin, { capture: true, passive: false });
    game.addEventListener('pointermove', move, { capture: true, passive: false });
    game.addEventListener('pointerup', end, { capture: true, passive: false });
    game.addEventListener('pointercancel', end, { capture: true, passive: false });
    game.addEventListener('mousedown', swallowCompatibility, true);
    game.addEventListener('mousemove', swallowCompatibility, true);
    game.addEventListener('mouseup', swallowCompatibility, true);
    return true;
  }

  window.emulatorEjsMount = {
    mount,
    prefersLightVideo,
    applyVideoDefaults,
    wantsLightCore,
    canDropAudioSync,
    applyLightCoreDefaults,
    flycastCoreUrl,
    packGamepadSlots,
    keepSavesInBrowser,
    keepTouchPadVisible,
    toggleFastForward,
    onGameSpace,
    restoreGameFocus,
    installGameKeys,
    trackpadAxes,
    applyTrackpadStick,
    installTrackpadStick,
    installMouseStickDrag,
    installArrowStick,
    installBlowMic,
    onBlowKey,
    emulatorTakesKey,
    siteShortcutsOn,
    siteKeys,
    setSiteKey,
    resetSiteKeys,
    keyCodeOf,
    patchLegacyGetState,
    persistQuickStates,
    saveQuickState,
    loadQuickState,
    onSaveHotkey,
    installNdsStylus,
    installPspTouch,
    installPspDragAim,
    pspTouchControls,
    ndsTouchControls,
    psxTouchControls,
    dreamcastTouchControls,
    neogeoTouchControls,
    readSetting,
    isFatalWasmError,
    showCrashOverlay,
    installCrashGuard
  };
})();
