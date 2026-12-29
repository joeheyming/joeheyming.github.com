// PSP runs PlayAgain's PPSSPP build in a worker, not EmulatorJS. The core
// itself needs a browser, so these check what can go wrong around it: the
// vendored binary, the C functions the worker calls, input, pacing, and sound.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import vm from 'node:vm';
import { JSDOM } from 'jsdom';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const pspDir = join(repoRoot, 'emulator/psp');
const read = (rel) => readFileSync(join(repoRoot, rel), 'utf8');

function loadShared() {
  const context = { globalThis: {} };
  context.self = context;
  vm.createContext(context);
  vm.runInContext(read('emulator/psp/ppsspp-shared.js'), context);
  return context.ppssppShared;
}

const shared = loadShared();
const B = shared.BUTTONS;

describe('vendored PPSSPP core', () => {
  it('matches the SHA-256 sums pinned in core/SHA256SUMS', () => {
    const sums = readFileSync(join(pspDir, 'core/SHA256SUMS'), 'utf8')
      .trim()
      .split('\n')
      .map((line) => line.split(/\s+/));
    assert.ok(sums.length >= 13, 'expected the sources plus ppsspp.js and ppsspp.wasm');
    for (const [hash, file] of sums) {
      if (file.startsWith('source/') && !existsSync(join(pspDir, 'core', file))) continue;
      const bytes = readFileSync(join(pspDir, 'core', file));
      const actual = createHash('sha256').update(bytes).digest('hex');
      assert.equal(actual, hash, file);
    }
  });

  it('fetches the source from PlayAgain at the pinned sums', () => {
    const fetchScript = read('emulator/psp/core/fetch-source.sh');
    assert.match(fetchScript, /https:\/\/playagain\.app\/cores\/ppsspp/);
    assert.match(fetchScript, /SHA256SUMS/);
    assert.match(read('.gitignore'), /\/emulator\/psp\/core\/source\//);
  });

  it('ships the licences next to the binary', () => {
    for (const name of ['ppsspp', 'gpl-3.0', 'ffmpeg-lgpl', 'notices']) {
      assert.ok(readFileSync(join(pspDir, `core/LICENSE.${name}.txt`)).length > 0, name);
    }
    assert.match(read('emulator/psp/PPSSPP.txt'), /267700baf996270cbc17dc8df31d6f817f6a25b2/);
  });

  it('only calls C functions the glue exports', () => {
    const glue = read('emulator/psp/core/ppsspp.js');
    const worker = read('emulator/psp/ppsspp-worker.js');
    const called = new Set([...worker.matchAll(/M\._(\w+)\(/g)].map((m) => m[1]));
    assert.ok(called.has('pa_run_frame'));
    for (const name of called) {
      assert.ok(glue.includes(`Module["_${name}"]`), `${name} is not exported by ppsspp.js`);
    }
  });

  it('loads in the worker from the paths it is vendored at', () => {
    const worker = read('emulator/psp/ppsspp-worker.js');
    assert.match(
      worker,
      /importScripts\('\/emulator\/psp\/ppsspp-shared\.js', '\/emulator\/psp\/core\/ppsspp\.js'\)/
    );
    assert.match(worker, /locateFile: \(path\) => '\/emulator\/psp\/core\/' \+ path/);
    assert.match(read('emulator/psp/core/ppsspp.js'), /createPpssppModule/);
  });
});

describe('PSP play wiring', () => {
  it('loads the shared helpers before the player, and no EmulatorJS', () => {
    const launch = read('emulator/launch.js');
    const block = launch.match(/const PPSSPP_PLAY_SCRIPTS = \[([\s\S]*?)\];/);
    assert.ok(block, 'PPSSPP_PLAY_SCRIPTS');
    const scripts = [...block[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
    assert.ok(
      scripts.indexOf('/emulator/psp/ppsspp-shared.js') <
        scripts.indexOf('/emulator/psp/ppsspp-player.js')
    );
    assert.ok(scripts.includes('/emulator/play.js'));
    assert.ok(!scripts.includes('/emulator/ejs-mount.js'));
  });
});

describe('PSP input', () => {
  it('maps EmulatorJS’s PSP keys onto the core’s button mask', () => {
    const state = shared.keyboardState([88, 90, 83, 65, 81, 69, 86, 13]);
    assert.equal(
      state.mask,
      B.cross | B.circle | B.square | B.triangle | B.l | B.r | B.select | B.start
    );
    assert.equal(state.x, 0);
    assert.equal(state.y, 0);
  });

  it('pushes the nub with the arrow keys as well as the D-pad', () => {
    const state = shared.keyboardState([37, 38]);
    assert.equal(state.mask, B.left | B.up);
    assert.equal(state.x, -shared.AXIS_MAX);
    assert.equal(state.y, -shared.AXIS_MAX);
  });

  it('cancels opposite stick keys instead of overflowing', () => {
    const state = shared.keyboardState([70, 72, 39]);
    assert.equal(state.x, shared.AXIS_MAX);
    assert.equal(shared.keyboardState([70, 72]).x, 0);
  });

  it('maps a standard pad, triggers doubling as L and R', () => {
    const state = shared.padState({
      buttons: { south: true, east: true, leftTrigger: true, rightBumper: true, dpadDown: true },
      axes: { leftX: 0.5, leftY: -1 }
    });
    assert.equal(state.mask, B.cross | B.circle | B.l | B.r | B.down);
    assert.equal(state.x, Math.round(0.5 * shared.AXIS_MAX));
    assert.equal(state.y, -shared.AXIS_MAX);
    assert.deepEqual({ ...shared.padState(null) }, { mask: 0, x: 0, y: 0 });
  });

  it('adds buttons and keeps the stronger push on each axis', () => {
    const merged = shared.combineInput(
      { mask: B.cross, x: 100, y: -20000 },
      { mask: B.start, x: -5000, y: 10 }
    );
    assert.equal(merged.mask, B.cross | B.start);
    assert.equal(merged.x, -5000);
    assert.equal(merged.y, -20000);
  });
});

describe('PSP frame pacing', () => {
  it('runs one 60 fps frame per 16.7 ms of wall time', () => {
    const pacer = shared.createPacer(0);
    let frames = 0;
    for (let now = 0; now <= 1000; now += 4) {
      while (pacer.behind(now)) {
        pacer.ran(16683, now);
        frames++;
      }
    }
    assert.ok(frames >= 59 && frames <= 61, `ran ${frames} frames in a second`);
  });

  it('runs a 30 fps game at its own speed, not double', () => {
    const pacer = shared.createPacer(0);
    let frames = 0;
    for (let now = 0; now <= 1000; now += 4) {
      while (pacer.behind(now)) {
        pacer.ran(33367, now);
        frames++;
      }
    }
    assert.ok(frames >= 29 && frames <= 31, `ran ${frames} frames in a second`);
  });

  it('drops debt past the lag cap instead of racing to catch up', () => {
    const pacer = shared.createPacer(0);
    pacer.ran(16683, 5000);
    let catchUp = 0;
    while (pacer.behind(5000) && catchUp < 1000) {
      pacer.ran(16683, 5000);
      catchUp++;
    }
    assert.ok(catchUp <= Math.ceil(shared.MAX_LAG_US / 16683) + 1, `caught up ${catchUp} frames`);
  });
});

describe('PSP touch', () => {
  function setup({ tv = false, touchPoints = 5 } = {}) {
    const dom = new JSDOM(
      '<!doctype html><div id="game"><canvas class="psp-screen"></canvas></div>',
      { runScripts: 'outside-only', pretendToBeVisual: true }
    );
    const { window } = dom;
    Object.defineProperty(window.navigator, 'maxTouchPoints', { value: touchPoints });
    if (tv) window.__WATCH_TV__ = true;
    window.eval(read('emulator/psp/ppsspp-shared.js'));
    window.eval(read('emulator/psp/ppsspp-touch.js'));
    const host = window.document.getElementById('game');
    const canvas = host.querySelector('canvas');
    const seen = [];
    const touch = window.ppssppTouch.install({ host, canvas, onChange: (s) => seen.push(s) });
    return { window, host, canvas, touch, seen };
  }

  function fire(window, target, type, props) {
    const ev = new window.MouseEvent(type, {
      bubbles: true,
      cancelable: true,
      clientX: props.x || 0,
      clientY: props.y || 0,
      button: 0
    });
    Object.defineProperties(ev, {
      pointerId: { value: props.id || 1 },
      pointerType: { value: props.type || 'touch' }
    });
    target.dispatchEvent(ev);
    return ev;
  }

  const btn = (host, name) => host.querySelector(`[data-btn="${name}"]`);

  it('shows the pad on a touch device, with every PSP button', () => {
    const { host } = setup();
    const names = [...host.querySelectorAll('.psp-touch [data-btn]')].map((el) => el.dataset.btn);
    assert.deepEqual(names.sort(), Object.keys(shared.BUTTONS).sort());
    assert.ok(host.querySelector('.psp-touch-stick'));
  });

  it('leaves the pad off without touch, and on the TV shell', () => {
    assert.equal(setup({ touchPoints: 0 }).host.querySelector('.psp-touch'), null);
    assert.equal(setup({ tv: true }).host.querySelector('.psp-touch'), null);
  });

  it('holds a button while the finger is down, several at once', () => {
    const { window, host, touch } = setup();
    fire(window, btn(host, 'cross'), 'pointerdown', { id: 1 });
    fire(window, btn(host, 'r'), 'pointerdown', { id: 2 });
    assert.equal(touch.state().mask, B.cross | B.r);
    assert.ok(btn(host, 'cross').classList.contains('is-pressed'));
    fire(window, btn(host, 'cross'), 'pointerup', { id: 1 });
    assert.equal(touch.state().mask, B.r);
    fire(window, btn(host, 'r'), 'pointercancel', { id: 2 });
    assert.equal(touch.state().mask, 0);
  });

  it('follows a thumb that slides onto the next button', () => {
    const { window, host, touch } = setup();
    fire(window, btn(host, 'left'), 'pointerdown', { id: 1 });
    window.document.elementFromPoint = () => btn(host, 'up');
    fire(window, btn(host, 'left'), 'pointermove', { id: 1, x: 5, y: 5 });
    assert.equal(touch.state().mask, B.up);
  });

  it('pushes the analog stick from the on-screen nub', () => {
    const { window, host, touch } = setup();
    const stick = host.querySelector('.psp-touch-stick');
    stick.getBoundingClientRect = () => ({ left: 0, top: 0, width: 100, height: 100 });
    fire(window, stick, 'pointerdown', { id: 3, x: 50, y: 50 });
    fire(window, stick, 'pointermove', { id: 3, x: 100, y: 50 });
    assert.deepEqual({ x: touch.state().x, y: touch.state().y }, { x: shared.AXIS_MAX, y: 0 });
    fire(window, stick, 'pointerup', { id: 3, x: 100, y: 50 });
    assert.deepEqual({ ...touch.state() }, { mask: 0, x: 0, y: 0 });
  });

  it('aims with a drag on the game screen, and lets go on release', () => {
    const { window, canvas, touch } = setup({ touchPoints: 0 });
    fire(window, canvas, 'pointerdown', { id: 4, x: 200, y: 200 });
    fire(window, canvas, 'pointermove', { id: 4, x: 155, y: 200 });
    assert.equal(touch.state().x, Math.round(-shared.AXIS_MAX / 2));
    assert.equal(touch.state().y, 0);
    fire(window, canvas, 'pointerup', { id: 4, x: 155, y: 200 });
    assert.deepEqual({ ...touch.state() }, { mask: 0, x: 0, y: 0 });
  });

  it('turns a quick tap on the game screen into Cross', async () => {
    const { window, canvas, touch, seen } = setup({ touchPoints: 0 });
    fire(window, canvas, 'pointerdown', { id: 5, x: 10, y: 10, type: 'mouse' });
    fire(window, canvas, 'pointerup', { id: 5, x: 12, y: 11, type: 'mouse' });
    assert.equal(touch.state().mask, B.cross);
    await new Promise((resolve) => setTimeout(resolve, 120));
    assert.equal(touch.state().mask, 0);
    assert.deepEqual(
      seen.map((s) => s.mask),
      [B.cross, 0]
    );
  });

  it('lets go of everything when the window loses focus, and removes itself', () => {
    const { window, host, touch } = setup();
    fire(window, btn(host, 'start'), 'pointerdown', { id: 1 });
    window.dispatchEvent(new window.Event('blur'));
    assert.equal(touch.state().mask, 0);
    touch.destroy();
    assert.equal(host.querySelector('.psp-touch'), null);
  });

  it('keeps a diagonal drag inside the stick circle', () => {
    const s = shared.stickFromDrag(90, 90, 90);
    assert.ok(Math.hypot(s.x, s.y) <= shared.AXIS_MAX + 1);
    assert.equal(s.x, s.y);
    assert.deepEqual({ ...shared.stickFromDrag(0, 0, 90) }, { x: 0, y: 0 });
  });
});

describe('PSP disc block cache', () => {
  const disc = Uint8Array.from({ length: 100 }, (_, i) => i);
  function cache(extra = {}) {
    const calls = [];
    const c = shared.createBlockCache({
      size: disc.length,
      blockSize: 16,
      maxBlocks: 3,
      readSync: (start, end) => {
        calls.push([start, end]);
        return disc.slice(start, end);
      },
      ...extra
    });
    return { c, calls };
  }

  it('serves many small reads from one block read', () => {
    const { c, calls } = cache();
    const out = new Uint8Array(4);
    for (let pos = 0; pos < 16; pos += 4) {
      assert.equal(c.read(out, 0, 4, pos), 4);
      assert.deepEqual([...out], [pos, pos + 1, pos + 2, pos + 3]);
    }
    assert.deepEqual(calls, [[0, 16]]);
  });

  it('reads across blocks into the right offset', () => {
    const { c } = cache();
    const out = new Uint8Array(30).fill(255);
    assert.equal(c.read(out, 5, 20, 10), 20);
    assert.deepEqual([...out.subarray(5, 25)], [...disc.subarray(10, 30)]);
    assert.equal(out[4], 255);
    assert.equal(out[25], 255);
  });

  it('stops at the end of the disc', () => {
    const { c } = cache();
    const out = new Uint8Array(16);
    assert.equal(c.read(out, 0, 16, 92), 8);
    assert.deepEqual([...out.subarray(0, 8)], [92, 93, 94, 95, 96, 97, 98, 99]);
    assert.equal(c.read(out, 0, 16, 100), 0);
    assert.equal(c.read(out, 0, 16, 500), 0);
  });

  it('keeps only the newest blocks', () => {
    const { c, calls } = cache();
    const out = new Uint8Array(1);
    for (const pos of [0, 16, 32, 0, 48, 16]) c.read(out, 0, 1, pos);
    // 0, 16, 32 load; 0 hits; 48 evicts 16 (least recently used); 16 loads again.
    assert.deepEqual(
      calls.map(([start]) => start),
      [0, 16, 32, 48, 16]
    );
  });

  it('fetches the next block ahead so streaming does not block', async () => {
    const asyncCalls = [];
    const { c, calls } = cache({
      readAsync: async (start, end) => {
        asyncCalls.push(start);
        return disc.slice(start, end);
      }
    });
    const out = new Uint8Array(4);
    c.read(out, 0, 4, 0);
    await new Promise((resolve) => setImmediate(resolve));
    c.read(out, 0, 4, 16);
    assert.deepEqual([...out], [16, 17, 18, 19]);
    assert.deepEqual(calls, [[0, 16]]);
    assert.deepEqual(asyncCalls, [16, 32]);
    assert.equal(c.counts.syncReads, 1);
  });

  it('falls back to a blocking read when a prefetch fails', async () => {
    const { c, calls } = cache({ readAsync: () => Promise.reject(new Error('gone')) });
    const out = new Uint8Array(1);
    c.read(out, 0, 1, 0);
    await new Promise((resolve) => setImmediate(resolve));
    c.read(out, 0, 1, 16);
    assert.equal(out[0], 16);
    assert.deepEqual(calls, [
      [0, 16],
      [16, 32]
    ]);
  });
});

describe('PSP helpers', () => {
  it('turns stereo s16 into float', () => {
    const out = shared.s16ToFloat(new Int16Array([32767, -32768, 0, 16384]), 2);
    assert.equal(out.length, 4);
    assert.ok(Math.abs(out[0] - 1) < 1e-4);
    assert.equal(out[1], -1);
    assert.equal(out[2], 0);
    assert.equal(out[3], 0.5);
  });

  it('keeps a ROM name inside the core’s game directory', () => {
    assert.equal(shared.romFileName('Lumines (USA).cso'), 'Lumines (USA).cso');
    assert.equal(shared.romFileName('../../etc/passwd'), 'passwd');
    assert.equal(shared.romFileName('a\\b\\Game.iso'), 'Game.iso');
    assert.equal(shared.romFileName(''), 'game.iso');
    assert.equal(shared.romFileName('..'), 'game.iso');
  });
});

describe('PSP sound worklet', () => {
  function loadWorklet(rate) {
    /** @type {any} */
    let Processor = null;
    const context = {
      sampleRate: rate,
      registerProcessor: (_name, cls) => {
        Processor = cls;
      },
      AudioWorkletProcessor: class {
        constructor() {
          this.port = { onmessage: null };
        }
      },
      Float32Array,
      Math
    };
    vm.createContext(context);
    vm.runInContext(read('emulator/psp/ppsspp-audio.js'), context);
    return new Processor();
  }

  function render(proc, frames) {
    const left = new Float32Array(frames);
    const right = new Float32Array(frames);
    proc.process([], [[left, right]]);
    return { left, right };
  }

  it('plays silence when nothing has arrived', () => {
    const { left, right } = render(loadWorklet(44100), 8);
    assert.deepEqual([...left, ...right], new Array(16).fill(0));
  });

  it('plays the worker’s chunks in order at the same rate', () => {
    const proc = loadWorklet(44100);
    proc.push(new Float32Array([0.1, -0.1, 0.2, -0.2]));
    proc.push(new Float32Array([0.3, -0.3]));
    const { left, right } = render(proc, 4);
    assert.deepEqual(
      [...left].map((v) => +v.toFixed(2)),
      [0.1, 0.2, 0.3, 0]
    );
    assert.deepEqual(
      [...right].map((v) => +v.toFixed(2)),
      [-0.1, -0.2, -0.3, 0]
    );
  });

  it('stretches 44.1 kHz sound over a 48 kHz context', () => {
    const proc = loadWorklet(48000);
    proc.push(new Float32Array(441 * 2).fill(0.5));
    const { left } = render(proc, 480);
    assert.ok(left.slice(0, 478).every((v) => v === 0.5));
  });

  it('drops the oldest sound once a fifth of a second is queued', () => {
    const proc = loadWorklet(44100);
    for (let i = 0; i < 4; i++) proc.push(new Float32Array(4410 * 2).fill(i));
    assert.ok(proc.queuedFrames <= 44100 / 5);
    const { left } = render(proc, 1);
    assert.equal(left[0], 2);
  });
});
