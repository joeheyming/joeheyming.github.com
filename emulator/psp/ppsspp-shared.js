// Helpers shared by the PSP page (ppsspp-player.js) and its worker
// (ppsspp-worker.js). Pure functions, no DOM: the worker loads this with
// importScripts, the page with a <script>.
(function (root) {
  'use strict';

  // The core's button mask (core/source/pa_ppsspp.cpp, pa_set_keys).
  // PlayAgain names them A/B/X/Y: △ = X, ○ = A, ✕ = B, □ = Y.
  const BUTTONS = Object.freeze({
    up: 1 << 0,
    down: 1 << 1,
    left: 1 << 2,
    right: 1 << 3,
    circle: 1 << 4,
    cross: 1 << 5,
    triangle: 1 << 6,
    square: 1 << 7,
    start: 1 << 8,
    select: 1 << 9,
    l: 1 << 10,
    r: 1 << 11
  });

  // EmulatorJS's PSP keys, which this page used before it ran its own core.
  const KEYBOARD = Object.freeze({
    38: 'up',
    40: 'down',
    37: 'left',
    39: 'right',
    88: 'cross',
    90: 'circle',
    83: 'square',
    65: 'triangle',
    81: 'l',
    69: 'r',
    86: 'select',
    13: 'start'
  });

  // T F G H push the analog nub. The arrow keys push it too: most PSP games
  // walk with the nub, and the D-pad alone leaves the player standing.
  const STICK_KEYS = Object.freeze({
    84: [0, -1],
    70: [-1, 0],
    71: [0, 1],
    72: [1, 0],
    38: [0, -1],
    37: [-1, 0],
    40: [0, 1],
    39: [1, 0]
  });

  const AXIS_MAX = 32767;
  const AUDIO_RATE = 44100;
  const FRAME_US = 16683;
  // Behind by more than this, the game runs slow instead of racing to catch up.
  const MAX_LAG_US = 250000;

  /** @param {number} value @returns {number} */
  function clampAxis(value) {
    if (!Number.isFinite(value)) return 0;
    return Math.max(-AXIS_MAX, Math.min(AXIS_MAX, Math.round(value)));
  }

  /**
   * @param {Iterable<number>} held key codes now down
   * @returns {{ mask: number, x: number, y: number }}
   */
  function keyboardState(held) {
    let mask = 0;
    let dx = 0;
    let dy = 0;
    for (const code of held) {
      const name = KEYBOARD[code];
      if (name) mask |= BUTTONS[name];
      const push = STICK_KEYS[code];
      if (push) {
        dx += push[0];
        dy += push[1];
      }
    }
    dx = Math.max(-1, Math.min(1, dx));
    dy = Math.max(-1, Math.min(1, dy));
    return { mask, x: clampAxis(dx * AXIS_MAX), y: clampAxis(dy * AXIS_MAX) };
  }

  /**
   * A standard-mapped pad from /gamepad-core.js standardSnapshot. The
   * triggers double as L and R, as they do on EmulatorJS's PSP pad.
   * @param {{ buttons: Record<string, boolean>, axes: { leftX: number, leftY: number } } | null} snap
   * @returns {{ mask: number, x: number, y: number }}
   */
  function padState(snap) {
    if (!snap) return { mask: 0, x: 0, y: 0 };
    const b = snap.buttons || {};
    let mask = 0;
    if (b.dpadUp) mask |= BUTTONS.up;
    if (b.dpadDown) mask |= BUTTONS.down;
    if (b.dpadLeft) mask |= BUTTONS.left;
    if (b.dpadRight) mask |= BUTTONS.right;
    if (b.south) mask |= BUTTONS.cross;
    if (b.east) mask |= BUTTONS.circle;
    if (b.west) mask |= BUTTONS.square;
    if (b.north) mask |= BUTTONS.triangle;
    if (b.leftBumper || b.leftTrigger) mask |= BUTTONS.l;
    if (b.rightBumper || b.rightTrigger) mask |= BUTTONS.r;
    if (b.select) mask |= BUTTONS.select;
    if (b.start) mask |= BUTTONS.start;
    const axes = snap.axes || { leftX: 0, leftY: 0 };
    return { mask, x: clampAxis(axes.leftX * AXIS_MAX), y: clampAxis(axes.leftY * AXIS_MAX) };
  }

  /**
   * A finger dragged from where it landed, as a stick push: full at `radius`
   * pixels, kept inside the circle so a diagonal is no stronger than a straight push.
   * @param {number} dx @param {number} dy @param {number} radius
   * @returns {{ x: number, y: number }}
   */
  function stickFromDrag(dx, dy, radius) {
    const r = radius > 0 ? radius : 1;
    let x = dx / r;
    let y = dy / r;
    const len = Math.hypot(x, y);
    if (len > 1) {
      x /= len;
      y /= len;
    }
    return { x: clampAxis(x * AXIS_MAX), y: clampAxis(y * AXIS_MAX) };
  }

  /**
   * Keyboard and pad together: buttons add, the stronger push on each axis wins.
   * @param {{ mask: number, x: number, y: number }} a
   * @param {{ mask: number, x: number, y: number }} b
   */
  function combineInput(a, b) {
    const pick = (p, q) => (Math.abs(q) > Math.abs(p) ? q : p);
    return { mask: (a.mask | b.mask) & 0xffff, x: pick(a.x, b.x), y: pick(a.y, b.y) };
  }

  /**
   * Interleaved stereo s16 to interleaved float.
   * @param {Int16Array} pcm
   * @param {number} frames
   * @returns {Float32Array}
   */
  function s16ToFloat(pcm, frames) {
    const count = Math.min(pcm.length, frames * 2);
    const out = new Float32Array(count);
    for (let i = 0; i < count; i++) out[i] = pcm[i] / 32768;
    return out;
  }

  /**
   * Paces frames on emulated time. pa_run_frame returns the microseconds a
   * call covered: one vblank at 60 fps, two at 30, up to ten on a still
   * picture. A fixed one-frame-per-tick loop runs a 30 fps game at double speed.
   * @param {number} nowMs
   */
  function createPacer(nowMs) {
    let start = nowMs;
    let emulatedUs = 0;
    return {
      /** @param {number} now */
      behind(now) {
        return emulatedUs <= (now - start) * 1000;
      },
      /** @param {number} us @param {number} now */
      ran(us, now) {
        emulatedUs += us > 0 ? us : FRAME_US;
        const lag = (now - start) * 1000 - emulatedUs;
        if (lag > MAX_LAG_US) emulatedUs += lag - MAX_LAG_US;
      },
      /** @param {number} now */
      reset(now) {
        start = now;
        emulatedUs = 0;
      }
    };
  }

  /**
   * The name the ROM gets in the core's file system. PPSSPP reads the type
   * from the bytes, but keep the extension for its logs.
   * @param {string} name
   * @returns {string}
   */
  function romFileName(name) {
    const base = String(name || '')
      .split(/[\\/]/)
      .pop()
      .replace(/[^\w.\- ()[\]]+/g, '_')
      .trim();
    return base && base !== '.' && base !== '..' ? base : 'game.iso';
  }

  /**
   * Disc reads in big blocks. Chrome's FileReaderSync costs about 60 ms a call
   * on a large File whatever the length, and PPSSPP reads a CSO a few KB at a
   * time; read that way, a game that streams its music and movies from disc
   * runs at a quarter speed. Reads are served from cached blocks, and the block
   * after the one just read is fetched ahead without blocking.
   * @param {{ size: number, readSync: (start: number, end: number) => Uint8Array,
   *   readAsync?: (start: number, end: number) => Promise<Uint8Array>,
   *   blockSize?: number, maxBlocks?: number }} opts
   */
  function createBlockCache(opts) {
    const size = opts.size;
    const blockSize = opts.blockSize || 4 * 1024 * 1024;
    const maxBlocks = Math.max(2, opts.maxBlocks || 16);
    /** @type {Map<number, Uint8Array>} least recently used first */
    const blocks = new Map();
    /** @type {Set<number>} */
    const pending = new Set();
    const counts = { syncReads: 0, asyncReads: 0, hits: 0 };

    /** @param {number} index @param {Uint8Array} data */
    function store(index, data) {
      blocks.delete(index);
      blocks.set(index, data);
      while (blocks.size > maxBlocks) blocks.delete(blocks.keys().next().value);
    }

    /** @param {number} index */
    function block(index) {
      const cached = blocks.get(index);
      if (cached) {
        counts.hits++;
        store(index, cached);
        return cached;
      }
      const start = index * blockSize;
      counts.syncReads++;
      const data = opts.readSync(start, Math.min(size, start + blockSize));
      store(index, data);
      return data;
    }

    /** @param {number} index */
    function prefetch(index) {
      if (!opts.readAsync || index * blockSize >= size) return;
      if (blocks.has(index) || pending.has(index)) return;
      pending.add(index);
      const start = index * blockSize;
      counts.asyncReads++;
      opts.readAsync(start, Math.min(size, start + blockSize)).then(
        (data) => {
          pending.delete(index);
          if (!blocks.has(index)) store(index, data);
        },
        () => pending.delete(index)
      );
    }

    /**
     * @param {Uint8Array} target
     * @param {number} offset where in target
     * @param {number} length
     * @param {number} position where in the file
     * @returns {number} bytes copied
     */
    function read(target, offset, length, position) {
      const end = Math.min(size, position + Math.max(0, length));
      let at = position;
      let last = -1;
      while (at < end) {
        const index = Math.floor(at / blockSize);
        const data = block(index);
        const from = at - index * blockSize;
        const n = Math.min(end - at, data.length - from);
        if (n <= 0) break;
        target.set(data.subarray(from, from + n), offset + (at - position));
        at += n;
        last = index;
      }
      if (last >= 0) prefetch(last + 1);
      return Math.max(0, at - position);
    }

    return { read, counts, blockSize };
  }

  root.ppssppShared = Object.freeze({
    BUTTONS,
    KEYBOARD,
    STICK_KEYS,
    AXIS_MAX,
    AUDIO_RATE,
    FRAME_US,
    MAX_LAG_US,
    keyboardState,
    padState,
    combineInput,
    stickFromDrag,
    s16ToFloat,
    createPacer,
    createBlockCache,
    romFileName
  });
})(typeof self !== 'undefined' ? self : globalThis);
