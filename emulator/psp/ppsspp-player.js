// PSP play path: PlayAgain's PPSSPP build in a worker (ppsspp-worker.js)
// instead of EmulatorJS's libretro core, which on the web runs PPSSPP's
// slowest CPU interpreter and needs SharedArrayBuffer. This build runs the IR
// interpreter plus a WebAssembly JIT on one thread.
//
// play.js calls `window.emulatorPpsspp.mount(...)`. Memory-stick saves and
// quick states stay in IndexedDB on this device.
//
// Public surface: window.emulatorPpsspp
(function () {
  'use strict';

  const shared = window.ppssppShared;
  const WORKER_URL = '/emulator/psp/ppsspp-worker.js';
  const AUDIO_URL = '/emulator/psp/ppsspp-audio.js';
  const DB_NAME = 'ppsspp';
  const STORE = 'kv';
  const KEY_SAVE = 116;
  const KEY_LOAD = 120;

  /** @type {Worker | null} */
  let worker = null;
  /** @type {AudioContext | null} */
  let audioCtx = null;
  /** @type {{ console: string, file: string, title: string, resume: boolean } | null} */
  let game = null;
  let toastTimer = 0;
  let started = false;
  let requestId = 0;
  /** @type {Map<number, (msg: any) => void>} */
  const pending = new Map();
  /** @type {Record<string, unknown> | null} */
  let lastStats = null;

  // --- IndexedDB -------------------------------------------------------------

  /** @type {Promise<IDBDatabase> | null} */
  let dbPromise = null;

  function openDb() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(STORE);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    dbPromise.catch(() => {
      dbPromise = null;
    });
    return dbPromise;
  }

  /** @param {string} key @returns {Promise<any>} */
  async function dbGet(key) {
    try {
      const db = await openDb();
      return await new Promise((resolve, reject) => {
        const req = db.transaction(STORE).objectStore(STORE).get(key);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
    } catch (err) {
      console.warn('PSP storage read failed', err);
      return undefined;
    }
  }

  /** @param {string} key @param {unknown} value */
  async function dbPut(key, value) {
    try {
      const db = await openDb();
      await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE, 'readwrite');
        tx.objectStore(STORE).put(value, key);
        tx.oncomplete = () => resolve(undefined);
        tx.onerror = () => reject(tx.error);
      });
      return true;
    } catch (err) {
      console.warn('PSP storage write failed', err);
      return false;
    }
  }

  function savesKey() {
    return 'saves/' + (game ? game.file : '');
  }

  function stateKey() {
    return 'state/' + (game ? game.file : '') + '/1';
  }

  // --- worker messages -------------------------------------------------------

  /** @param {Record<string, any>} msg @param {Transferable[]} [transfer] */
  function request(msg, transfer) {
    if (!worker) return Promise.resolve(null);
    const id = ++requestId;
    return new Promise((resolve) => {
      pending.set(id, resolve);
      worker.postMessage(Object.assign({ id }, msg), transfer || []);
    });
  }

  /** @param {MessageEvent} event */
  function onWorkerMessage(event) {
    const msg = event.data || {};
    if (msg.id && pending.has(msg.id)) {
      const resolve = pending.get(msg.id);
      pending.delete(msg.id);
      resolve(msg);
      return;
    }
    switch (msg.type) {
      case 'started':
        started = true;
        if (game && game.resume) loadQuickState();
        break;
      case 'saves':
        if (msg.data) dbPut(savesKey(), msg.data);
        break;
      case 'stats':
        lastStats = msg;
        break;
      case 'error':
        showMessage(msg.message || 'The PSP core stopped.');
        break;
    }
  }

  // --- screen and messages ---------------------------------------------------

  /** @param {string} text */
  function showMessage(text) {
    const host = document.getElementById('game');
    if (!host) return;
    let box = document.getElementById('psp-message');
    if (!box) {
      box = document.createElement('div');
      box.id = 'psp-message';
      box.className = 'psp-message';
      box.setAttribute('role', 'alert');
      host.appendChild(box);
    }
    box.textContent = text;
  }

  /** @param {string} text */
  function toast(text) {
    const host = document.getElementById('game');
    if (!host) return;
    let el = document.getElementById('psp-toast');
    if (!el) {
      el = document.createElement('div');
      el.id = 'psp-toast';
      el.className = 'psp-toast';
      el.setAttribute('role', 'status');
      host.appendChild(el);
    }
    el.textContent = text;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.hidden = true;
    }, 1800);
  }

  /** A small JPEG of the screen for the resume card. Empty when the canvas will not give one up. */
  function captureShot() {
    const canvas = document.querySelector('#game canvas.psp-screen');
    if (!canvas || !canvas.width) return '';
    const copy = document.createElement('canvas');
    copy.width = 160;
    copy.height = Math.round((160 * 272) / 480);
    const ctx = copy.getContext('2d');
    if (!ctx) return '';
    try {
      ctx.drawImage(canvas, 0, 0, copy.width, copy.height);
      const url = copy.toDataURL('image/jpeg', 0.55);
      return url.startsWith('data:image/jpeg') ? url : '';
    } catch (err) {
      return '';
    }
  }

  // --- audio -----------------------------------------------------------------

  /** @returns {Promise<MessagePort | null>} the port the worker posts sound to */
  async function startAudio() {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx || typeof window.AudioWorkletNode !== 'function') return null;
    try {
      try {
        audioCtx = new Ctx({ sampleRate: shared.AUDIO_RATE, latencyHint: 'interactive' });
      } catch (err) {
        audioCtx = new Ctx({ latencyHint: 'interactive' });
      }
      await audioCtx.audioWorklet.addModule(AUDIO_URL);
      const node = new AudioWorkletNode(audioCtx, 'ppsspp-audio', {
        numberOfInputs: 0,
        outputChannelCount: [2]
      });
      node.connect(audioCtx.destination);
      const channel = new MessageChannel();
      node.port.postMessage({ port: channel.port1 }, [channel.port1]);
      return channel.port2;
    } catch (err) {
      console.warn('PSP sound did not start; the game will be silent', err);
      return null;
    }
  }

  function resumeAudio() {
    if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
  }

  // --- input -----------------------------------------------------------------

  /** @type {Set<number>} */
  const held = new Set();
  let padInput = { mask: 0, x: 0, y: 0 };
  let touchInput = { mask: 0, x: 0, y: 0 };
  /** @type {{ destroy: () => void, releaseAll: () => void } | null} */
  let touch = null;
  let sent = '';

  function sendInput() {
    if (!worker) return;
    const input = shared.combineInput(
      shared.combineInput(shared.keyboardState(held), padInput),
      touchInput
    );
    const key = input.mask + ',' + input.x + ',' + input.y;
    if (key === sent) return;
    sent = key;
    worker.postMessage({ type: 'input', mask: input.mask, x: input.x, y: input.y });
  }

  function gameOnScreen() {
    const box = document.getElementById('game-container');
    return !!(box && box.classList.contains('visible'));
  }

  /** @param {KeyboardEvent} event */
  function typingInField(event) {
    const target = event.target;
    const tag = target && target.tagName;
    return (
      tag === 'INPUT' ||
      tag === 'TEXTAREA' ||
      tag === 'SELECT' ||
      !!(target && target.isContentEditable)
    );
  }

  /** @param {KeyboardEvent} event */
  function onKey(event) {
    if (!gameOnScreen() || event.ctrlKey || event.metaKey || event.altKey) return;
    if (typingInField(event)) return;
    const code = event.keyCode;
    if (code === KEY_SAVE || code === KEY_LOAD) {
      // F5 is also the browser's reload, which would throw the game away.
      event.preventDefault();
      if (event.type === 'keydown' && !event.repeat) {
        if (code === KEY_SAVE) saveQuickState();
        else loadQuickState();
      }
      return;
    }
    const mapped = code in shared.KEYBOARD || code in shared.STICK_KEYS;
    if (!mapped) return;
    event.preventDefault();
    resumeAudio();
    if (event.type === 'keydown') held.add(code);
    else held.delete(code);
    sendInput();
  }

  function releaseAll() {
    held.clear();
    padInput = { mask: 0, x: 0, y: 0 };
    if (touch) touch.releaseAll();
    touchInput = { mask: 0, x: 0, y: 0 };
    sendInput();
  }

  /**
   * #emu-play-chrome sits outside #game-container, so it disappears when the
   * game goes fullscreen. Keep Save, Load, and Exit reachable inside #game.
   * @param {HTMLElement} host
   */
  function installFullscreenBar(host) {
    const bar = document.createElement('div');
    bar.className = 'psp-fs-bar';
    bar.setAttribute('role', 'toolbar');
    bar.setAttribute('aria-label', 'Fullscreen controls');

    /** @param {string} label @param {() => void} onClick */
    function addButton(label, onClick) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'emu-chrome-btn';
      btn.textContent = label;
      btn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        onClick();
      });
      bar.appendChild(btn);
    }

    addButton('Save (F5)', () => saveQuickState());
    addButton('Load (F9)', () => loadQuickState());
    addButton('Exit fullscreen', () => {
      if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    });
    host.appendChild(bar);
  }

  /** @param {HTMLElement} host @param {HTMLCanvasElement} canvas */
  function installTouch(host, canvas) {
    if (touch) touch.destroy();
    touch = null;
    touchInput = { mask: 0, x: 0, y: 0 };
    if (!window.ppssppTouch) return;
    touch = window.ppssppTouch.install({
      host,
      canvas,
      onChange(state) {
        touchInput = state;
        if (state.mask || state.x || state.y) resumeAudio();
        sendInput();
      }
    });
  }

  let padLoop = 0;

  async function startGamepads() {
    if (typeof navigator.getGamepads !== 'function') return;
    let core;
    try {
      core = await import('/gamepad-core.js');
    } catch (err) {
      console.warn('Gamepad support did not load', err);
      return;
    }
    const poll = () => {
      const pad = core.firstConnectedPad(core.readGamepads());
      const next = shared.padState(core.standardSnapshot(pad));
      if (next.mask || next.x || next.y) resumeAudio();
      if (next.mask !== padInput.mask || next.x !== padInput.x || next.y !== padInput.y) {
        padInput = next;
        sendInput();
      }
      padLoop = requestAnimationFrame(poll);
    };
    cancelAnimationFrame(padLoop);
    padLoop = requestAnimationFrame(poll);
  }

  let inputInstalled = false;

  function installInput() {
    if (inputInstalled) return;
    inputInstalled = true;
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('keyup', onKey, true);
    window.addEventListener('blur', releaseAll);
    document.addEventListener('visibilitychange', () => {
      if (!worker) return;
      if (document.hidden) {
        releaseAll();
        worker.postMessage({ type: 'pause' });
        if (audioCtx) audioCtx.suspend().catch(() => {});
      } else {
        worker.postMessage({ type: 'resume' });
        resumeAudio();
      }
    });
    window.addEventListener('pagehide', () => {
      if (worker) worker.postMessage({ type: 'flush-saves' });
    });
  }

  // --- quick states ----------------------------------------------------------

  async function saveQuickState() {
    if (!started) return false;
    const reply = await request({ type: 'save-state' });
    const ok = !!(reply && reply.data) && (await dbPut(stateKey(), reply.data));
    toast(ok ? 'Saved state' : 'Could not save state');
    if (ok) rememberResume();
    return ok;
  }

  async function loadQuickState() {
    if (!started) return false;
    const data = await dbGet(stateKey());
    if (!data) {
      toast('No save state in this browser yet');
      return false;
    }
    const reply = await request({ type: 'load-state', data });
    const ok = !!(reply && reply.ok);
    toast(ok ? 'Loaded state' : 'Could not load state');
    return ok;
  }

  function rememberResume() {
    const api = window.emulatorResumes;
    if (!api || typeof api.remember !== 'function' || !game) return;
    api.remember(window.localStorage, {
      console: game.console,
      file: game.file,
      title: game.title,
      shot: captureShot()
    });
  }

  // --- mount -----------------------------------------------------------------

  /**
   * @param {{ cfg: { id: string }, romSource: Blob, romName?: string, title?: string, resume?: boolean }} opts
   */
  async function mount(opts) {
    const host = document.getElementById('game');
    if (!host) return;
    host.replaceChildren();
    const romName =
      opts.romName || (opts.romSource && /** @type {File} */ (opts.romSource).name) || 'game.iso';
    game = {
      console: opts.cfg.id,
      file: romName,
      title: opts.title || romName,
      resume: !!opts.resume
    };
    window.__heymingErrorContext = () => 'psp:' + (game ? game.title : '');

    const canvas = document.createElement('canvas');
    canvas.className = 'psp-screen';
    canvas.width = 480;
    canvas.height = 272;
    canvas.tabIndex = 0;
    canvas.setAttribute('aria-label', 'PSP screen');
    host.appendChild(canvas);
    canvas.addEventListener('dblclick', () => {
      const box = document.getElementById('game-container') || host;
      if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
      else if (box.requestFullscreen) box.requestFullscreen().catch(() => {});
    });
    canvas.addEventListener('pointerdown', resumeAudio);
    installFullscreenBar(host);
    installTouch(host, canvas);

    if (typeof canvas.transferControlToOffscreen !== 'function' || typeof Worker !== 'function') {
      showMessage(
        'This browser cannot run the PSP player. Try a current Chrome, Edge, Firefox, or Safari.'
      );
      return;
    }

    installInput();
    const audioPort = await startAudio();
    const saves = await dbGet(savesKey());
    const offscreen = canvas.transferControlToOffscreen();

    worker = new Worker(WORKER_URL);
    worker.onmessage = onWorkerMessage;
    worker.onerror = (event) => {
      console.error('PSP worker error', event);
      showMessage('The PSP player did not load. Check your connection and reload.');
    };
    const transfer = [offscreen];
    if (audioPort) transfer.push(audioPort);
    worker.postMessage(
      {
        type: 'boot',
        canvas: offscreen,
        audioPort,
        file: opts.romSource,
        name: romName,
        saves: saves || null
      },
      transfer
    );
    startGamepads();
    canvas.focus({ preventScroll: true });
  }

  window.emulatorPpsspp = {
    mount,
    saveQuickState,
    loadQuickState,
    stats: () => lastStats
  };
})();
