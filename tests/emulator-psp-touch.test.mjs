// PSP has no touchscreen. A finger drives the on-screen pad, and that pad
// only listens for touch events. A Windows touchscreen often sends pointer
// events instead, so the bridge replays a finger or pen as touch.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { JSDOM } from 'jsdom';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const source = readFileSync(join(repoRoot, 'emulator/ejs-mount.js'), 'utf8');

function boot(html) {
  const dom = new JSDOM(`<!doctype html><html><body>${html}</body></html>`, {
    runScripts: 'outside-only'
  });
  dom.window.eval(source);
  return dom;
}

function pointer(window, type, props) {
  const ev = new window.MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX: props.clientX,
    clientY: props.clientY,
    screenX: props.screenX || 0,
    screenY: props.screenY || 0
  });
  Object.defineProperties(ev, {
    pointerType: { value: props.pointerType },
    pointerId: { value: props.pointerId },
    pageX: { value: props.clientX },
    pageY: { value: props.clientY }
  });
  return ev;
}

function mount(dom, id) {
  dom.window.emulatorEjsMount.mount({
    cfg: { id, ejsCore: id, accentHex: '#475569' },
    romSource: { name: 'game.' + id },
    romName: 'game.' + id
  });
}

describe('PSP touch controls', () => {
  it('gives PSP an on-screen pad with the face buttons and the analog stick', () => {
    const dom = boot('<div id="game"></div>');
    mount(dom, 'psp');
    const pad = dom.window.EJS_VirtualGamepadSettings;
    const byId = Object.fromEntries(pad.map((control) => [control.id, control]));
    assert.equal(byId.cross.input_value, 0);
    assert.equal(byId.circle.input_value, 8);
    assert.equal(byId.square.input_value, 1);
    assert.equal(byId.triangle.input_value, 9);
    assert.equal(byId.l.input_value, 10);
    assert.equal(byId.r.input_value, 11);
    assert.deepEqual(Array.from(byId.stick.inputValues), [16, 17, 18, 19]);
    assert.equal(byId.stick.joystickInput, true);
    assert.deepEqual(Array.from(byId.dpad.inputValues), [4, 5, 6, 7]);
  });

  it('gives PlayStation shapes, both shoulder pairs, and no dead stick', () => {
    const dom = boot('<div id="game"></div>');
    mount(dom, 'psx');
    const pad = dom.window.EJS_VirtualGamepadSettings;
    const byId = Object.fromEntries(pad.map((control) => [control.id, control]));
    assert.equal(byId.cross.input_value, 0);
    assert.equal(byId.circle.input_value, 8);
    assert.equal(byId.square.input_value, 1);
    assert.equal(byId.triangle.input_value, 9);
    assert.equal(byId.l.text, 'L1');
    assert.equal(byId.l2.input_value, 12);
    assert.equal(byId.r2.input_value, 13);
    assert.equal(byId.stick, undefined);
    assert.equal(byId.select.input_value, 2);
  });

  it('gives Dreamcast its stick, triggers, and Flycast face-button order', () => {
    const dom = boot('<div id="game"></div>');
    mount(dom, 'flycast');
    const pad = dom.window.EJS_VirtualGamepadSettings;
    const byId = Object.fromEntries(pad.map((control) => [control.id, control]));
    assert.equal(byId.a.input_value, 0);
    assert.equal(byId.b.input_value, 8);
    assert.equal(byId.x.input_value, 1);
    assert.equal(byId.y.input_value, 9);
    assert.equal(byId.lt.input_value, 12);
    assert.equal(byId.rt.input_value, 13);
    assert.deepEqual(Array.from(byId.stick.inputValues), [16, 17, 18, 19]);
    assert.equal(byId.dpad.type, 'dpad');
    assert.equal(byId.select, undefined);
  });

  it('labels Neo Geo A/B/C/D and Coin instead of SNES letters', () => {
    const dom = boot('<div id="game"></div>');
    mount(dom, 'arcade');
    const pad = dom.window.EJS_VirtualGamepadSettings;
    const labels = Object.fromEntries(pad.map((control) => [control.text, control.input_value]));
    assert.deepEqual(
      { A: labels.A, B: labels.B, C: labels.C, D: labels.D, Coin: labels.Coin },
      { A: 0, B: 8, C: 1, D: 9, Coin: 2 }
    );
    assert.equal(labels.X, undefined);
  });

  it('never leaves a console on EmulatorJS’s SNES fallback pad', () => {
    // Control schemes EmulatorJS has its own layout for (frontend.js).
    const ejsLayouts = new Set([
      'nes',
      'snes',
      'gb',
      'gba',
      'n64',
      'nds',
      'vb',
      'segaMD',
      'segaCD',
      'sega32x',
      'segaMS',
      'segaGG',
      'segaSaturn',
      'atari2600',
      'atari7800',
      'lynx',
      'jaguar',
      'ngp'
    ]);
    const consoles = readFileSync(join(repoRoot, 'emulator/consoles.js'), 'utf8');
    const cores = [...new Set([...consoles.matchAll(/ejsCore:\s*'([^']+)'/g)].map((m) => m[1]))];
    for (const core of cores) {
      const dom = boot('<div id="game"></div>');
      mount(dom, core);
      assert.ok(
        ejsLayouts.has(core) || Array.isArray(dom.window.EJS_VirtualGamepadSettings),
        `${core} has no on-screen layout`
      );
    }
  });

  it('leaves other consoles on EmulatorJS’s own pad', () => {
    const dom = boot('<div id="game"></div>');
    mount(dom, 'nes');
    assert.equal(dom.window.EJS_VirtualGamepadSettings, undefined);
    assert.equal(dom.window.EJS_defaultOptions['virtual-gamepad'], undefined);
    assert.equal(dom.window.document.getElementById('game').dataset.pspTouch, undefined);
  });

  it('shows the pad when the device has a touchscreen', () => {
    const dom = boot('<div id="game"></div>');
    delete dom.window.ontouchstart;
    Object.defineProperty(dom.window.navigator, 'maxTouchPoints', { value: 1 });
    mount(dom, 'psp');
    assert.equal(dom.window.EJS_defaultOptions['virtual-gamepad'], 'enabled');
    assert.equal(dom.window.EJS_defaultOptions['save-state-location'], 'browser');
  });

  it('keeps the pad hidden on a mouse-only desktop', () => {
    const dom = boot('<div id="game"></div>');
    delete dom.window.ontouchstart;
    Object.defineProperty(dom.window.navigator, 'maxTouchPoints', { value: 0 });
    mount(dom, 'psp');
    assert.equal(dom.window.EJS_defaultOptions['virtual-gamepad'], undefined);
  });

  it('puts the pad back when a resize hides it after the game starts', async () => {
    const dom = boot('<div id="game"></div>');
    const pad = { style: { display: 'none' } };
    let setting = 'enabled';
    const emu = {
      getSettingValue: () => setting,
      frontend: {
        virtualGamepad: pad,
        showVirtualGamepad() {
          pad.style.display = '';
        }
      }
    };
    assert.equal(dom.window.emulatorEjsMount.keepTouchPadVisible(emu), true);
    await new Promise((resolve) => setTimeout(resolve, 150));
    assert.equal(pad.style.display, '');
    pad.style.display = 'none';
    setting = 'disabled';
    await new Promise((resolve) => setTimeout(resolve, 150));
    assert.equal(pad.style.display, 'none');
  });

  it('shows the pad for every console when the primary pointer is a finger', () => {
    const consoles = readFileSync(join(repoRoot, 'emulator/consoles.js'), 'utf8');
    const cores = [...consoles.matchAll(/ejsCore:\s*'([^']+)'/g)].map((m) => m[1]);
    assert.ok(cores.includes('segaGG'));
    for (const core of cores) {
      const dom = boot('<div id="game"></div>');
      dom.window.matchMedia = (query) => ({ matches: query === '(pointer: coarse)' });
      mount(dom, core);
      assert.equal(dom.window.EJS_defaultOptions['virtual-gamepad'], 'enabled', core);
    }
  });

  it('keeps the pad off for non-PSP consoles when the primary pointer is a mouse', () => {
    const dom = boot('<div id="game"></div>');
    Object.defineProperty(dom.window.navigator, 'maxTouchPoints', { value: 10 });
    dom.window.matchMedia = () => ({ matches: false });
    mount(dom, 'segaGG');
    assert.equal(dom.window.EJS_defaultOptions['virtual-gamepad'], undefined);
  });

  it('replays a finger as touch start, move, and end', () => {
    const dom = boot('<div id="game"><button type="button">×</button></div>');
    const { window } = dom;
    const button = window.document.querySelector('button');
    const seen = [];
    button.addEventListener('touchstart', (ev) =>
      seen.push(['start', ev.targetTouches[0].clientX, ev.targetTouches[0].clientY])
    );
    button.addEventListener('touchmove', (ev) =>
      seen.push(['move', ev.targetTouches[0].clientX, ev.targetTouches[0].clientY])
    );
    button.addEventListener('touchend', (ev) => seen.push(['end', ev.targetTouches.length]));

    assert.equal(window.emulatorEjsMount.installPspTouch(), true);
    button.dispatchEvent(
      pointer(window, 'pointerdown', {
        pointerType: 'touch',
        pointerId: 4,
        clientX: 12,
        clientY: 30
      })
    );
    button.dispatchEvent(
      pointer(window, 'pointermove', {
        pointerType: 'touch',
        pointerId: 4,
        clientX: 18,
        clientY: 36
      })
    );
    button.dispatchEvent(
      pointer(window, 'pointerup', { pointerType: 'touch', pointerId: 4, clientX: 18, clientY: 36 })
    );

    assert.deepEqual(seen, [
      ['start', 12, 30],
      ['move', 18, 36],
      ['end', 0]
    ]);
  });

  it('does not add a second touch when the browser already sent one', () => {
    const dom = boot('<div id="game"><button type="button">×</button></div>');
    const { window } = dom;
    const button = window.document.querySelector('button');
    let starts = 0;
    button.addEventListener('touchstart', () => {
      starts += 1;
    });
    window.emulatorEjsMount.installPspTouch();
    button.dispatchEvent(new window.Event('touchstart', { bubbles: true }));
    button.dispatchEvent(
      pointer(window, 'pointerdown', { pointerType: 'touch', pointerId: 1, clientX: 2, clientY: 3 })
    );
    assert.equal(starts, 1);
  });

  it('leaves a mouse click alone', () => {
    const dom = boot('<div id="game"><button type="button">×</button></div>');
    const { window } = dom;
    const button = window.document.querySelector('button');
    let starts = 0;
    button.addEventListener('touchstart', () => {
      starts += 1;
    });
    window.emulatorEjsMount.installPspTouch();
    button.dispatchEvent(
      pointer(window, 'pointerdown', { pointerType: 'mouse', pointerId: 1, clientX: 2, clientY: 3 })
    );
    assert.equal(starts, 0);
  });
});

describe('VR headset laser', () => {
  function bootXr() {
    const dom = boot(
      '<div id="game"><div class="ejs_virtualGamepad_parent"><div class="ejs_virtualGamepad_button">A</div></div><div class="ejs_menu_bar"><button type="button">⚙</button></div></div>'
    );
    dom.window.deviceProfile = { kind: 'xr', pointerOnly: true, source: 'userAgent' };
    dom.window.matchMedia = () => ({ matches: false });
    return dom;
  }

  it('shows the on-screen pad for every console', () => {
    for (const core of ['nes', 'psp', 'segaGG']) {
      const dom = bootXr();
      mount(dom, core);
      assert.equal(dom.window.EJS_defaultOptions['virtual-gamepad'], 'enabled', core);
      assert.equal(dom.window.document.getElementById('game').dataset.pspTouch, 'on', core);
    }
  });

  it('replays a laser press on a pad button as touch, and leaves the menu bar alone', () => {
    const dom = bootXr();
    const { window } = dom;
    mount(dom, 'nes');
    const padButton = window.document.querySelector('.ejs_virtualGamepad_button');
    const menuButton = window.document.querySelector('.ejs_menu_bar button');
    const seen = [];
    padButton.addEventListener('touchstart', () => seen.push('pad start'));
    padButton.addEventListener('touchend', () => seen.push('pad end'));
    menuButton.addEventListener('touchstart', () => seen.push('menu start'));

    const laser = { pointerType: 'mouse', pointerId: 2, clientX: 5, clientY: 5 };
    padButton.dispatchEvent(pointer(window, 'pointerdown', laser));
    padButton.dispatchEvent(pointer(window, 'pointerup', laser));
    menuButton.dispatchEvent(pointer(window, 'pointerdown', { ...laser, pointerId: 3 }));
    assert.deepEqual(seen, ['pad start', 'pad end']);
  });
});

describe('PSP drag-to-aim', () => {
  function bootAim() {
    const dom = boot(
      '<div id="game"><div class="ejs_canvas_parent"><canvas></canvas></div>' +
        '<button type="button">×</button></div>'
    );
    const calls = [];
    dom.window.EJS_emulator = {
      gameManager: { simulateInput: (player, index, value) => calls.push([player, index, value]) }
    };
    assert.equal(dom.window.emulatorEjsMount.installPspDragAim(), true);
    return { dom, calls, canvas: dom.window.document.querySelector('canvas') };
  }

  const last = (calls, index) => [...calls].reverse().find((c) => c[1] === index)?.[2];

  it('pushes the stick the way the finger drags, from where it landed', () => {
    const { dom, calls, canvas } = bootAim();
    const { window } = dom;
    canvas.dispatchEvent(
      pointer(window, 'pointerdown', {
        pointerType: 'touch',
        pointerId: 1,
        clientX: 200,
        clientY: 200
      })
    );
    // 45px left and 90px down of the start: half stick left, full stick down.
    canvas.dispatchEvent(
      pointer(window, 'pointermove', {
        pointerType: 'touch',
        pointerId: 1,
        clientX: 155,
        clientY: 290
      })
    );
    assert.equal(last(calls, 17), Math.round(0x7fff * 0.5));
    assert.equal(last(calls, 16), 0);
    assert.equal(last(calls, 18), 0x7fff);
    assert.equal(last(calls, 19), 0);
  });

  it('clamps a long drag to full deflection', () => {
    const { dom, calls, canvas } = bootAim();
    const { window } = dom;
    canvas.dispatchEvent(
      pointer(window, 'pointerdown', {
        pointerType: 'touch',
        pointerId: 1,
        clientX: 400,
        clientY: 400
      })
    );
    canvas.dispatchEvent(
      pointer(window, 'pointermove', {
        pointerType: 'touch',
        pointerId: 1,
        clientX: 400,
        clientY: 0
      })
    );
    assert.equal(last(calls, 19), 0x7fff);
  });

  it('centres the stick on release, and a drag is not a tap', () => {
    const { dom, calls, canvas } = bootAim();
    const { window } = dom;
    canvas.dispatchEvent(
      pointer(window, 'pointerdown', {
        pointerType: 'touch',
        pointerId: 1,
        clientX: 50,
        clientY: 50
      })
    );
    canvas.dispatchEvent(
      pointer(window, 'pointermove', {
        pointerType: 'touch',
        pointerId: 1,
        clientX: 150,
        clientY: 50
      })
    );
    canvas.dispatchEvent(
      pointer(window, 'pointerup', {
        pointerType: 'touch',
        pointerId: 1,
        clientX: 150,
        clientY: 50
      })
    );
    for (const index of [16, 17, 18, 19]) assert.equal(last(calls, index), 0);
    assert.equal(
      calls.some((c) => c[1] === 0),
      false
    );
  });

  it('turns a quick tap into a Cross press', async () => {
    const { dom, calls, canvas } = bootAim();
    const { window } = dom;
    canvas.dispatchEvent(
      pointer(window, 'pointerdown', {
        pointerType: 'touch',
        pointerId: 1,
        clientX: 50,
        clientY: 50
      })
    );
    canvas.dispatchEvent(
      pointer(window, 'pointerup', { pointerType: 'touch', pointerId: 1, clientX: 51, clientY: 50 })
    );
    assert.deepEqual(
      calls.filter((c) => c[1] === 0),
      [[0, 0, 1]]
    );
    await new Promise((resolve) => setTimeout(resolve, 120));
    assert.deepEqual(
      calls.filter((c) => c[1] === 0),
      [
        [0, 0, 1],
        [0, 0, 0]
      ]
    );
  });

  it('also works once EmulatorJS makes the canvas ignore the pointer', () => {
    const { dom, calls } = bootAim();
    const { window } = dom;
    const wrapper = window.document.querySelector('.ejs_canvas_parent');
    wrapper.dispatchEvent(
      pointer(window, 'pointerdown', {
        pointerType: 'touch',
        pointerId: 2,
        clientX: 10,
        clientY: 10
      })
    );
    wrapper.dispatchEvent(
      pointer(window, 'pointermove', {
        pointerType: 'touch',
        pointerId: 2,
        clientX: 100,
        clientY: 10
      })
    );
    assert.equal(last(calls, 16), 0x7fff);
  });

  it('leaves the on-screen buttons alone', () => {
    const { dom, calls } = bootAim();
    const { window } = dom;
    const button = window.document.querySelector('button');
    button.dispatchEvent(
      pointer(window, 'pointerdown', {
        pointerType: 'touch',
        pointerId: 3,
        clientX: 10,
        clientY: 10
      })
    );
    button.dispatchEvent(
      pointer(window, 'pointermove', {
        pointerType: 'touch',
        pointerId: 3,
        clientX: 90,
        clientY: 10
      })
    );
    assert.deepEqual(calls, []);
  });

  it('installs when the PSP core mounts', () => {
    const dom = boot('<div id="game"></div>');
    mount(dom, 'psp');
    assert.equal(dom.window.document.getElementById('game').dataset.pspDrag, 'on');
  });

  it('slides the Dreamcast stick with the trackpad and lets it spring back', () => {
    const dom = boot('<div id="game"><button class="ejs_menu_button"></button></div>');
    const { window } = dom;
    const api = window.emulatorEjsMount;
    const full = api.trackpadAxes(24, -24);
    assert.equal(full[16], 0x7fff);
    assert.equal(full[17], 0);
    assert.equal(full[18], 0);
    assert.equal(full[19], 0x7fff);
    const rest = api.trackpadAxes(0, 0);
    assert.equal(rest[16] + rest[17] + rest[18] + rest[19], 0);

    mount(dom, 'flycast');
    const calls = [];
    window.EJS_emulator = {
      gameManager: {
        simulateInput(player, index, value) {
          calls.push([player, index, value]);
        }
      }
    };
    api.installTrackpadStick();
    const game = window.document.getElementById('game');
    const slide = (target) => {
      const event = new window.MouseEvent('pointermove', { bubbles: true });
      Object.defineProperties(event, {
        pointerType: { value: 'mouse' },
        movementX: { value: 24 },
        movementY: { value: -24 }
      });
      target.dispatchEvent(event);
    };
    slide(game);
    assert.equal(calls.find((call) => call[1] === 16)[2], 0x7fff);
    assert.equal(calls.find((call) => call[1] === 19)[2], 0x7fff);

    calls.length = 0;
    slide(game.querySelector('button'));
    assert.deepEqual(calls, []);

    const finger = new window.MouseEvent('pointermove', { bubbles: true });
    Object.defineProperties(finger, {
      pointerType: { value: 'touch' },
      movementX: { value: 24 },
      movementY: { value: 24 }
    });
    game.dispatchEvent(finger);
    assert.deepEqual(calls, []);

    game.dispatchEvent(new window.MouseEvent('pointerleave', { bubbles: true }));
    assert.ok(calls.length > 0);
    assert.ok(calls.every((call) => call[2] === 0));
  });

  it('drags the N64 stick with the mouse and ignores the on-screen buttons', () => {
    const dom = boot(
      '<div id="game"><canvas></canvas><button class="ejs_virtualGamepad_button b_a"></button></div>'
    );
    const { window } = dom;
    mount(dom, 'n64');
    const calls = [];
    window.EJS_emulator = {
      gameManager: {
        simulateInput(player, index, value) {
          calls.push([index, value]);
        }
      }
    };
    assert.equal(window.emulatorEjsMount.installMouseStickDrag(), undefined);
    const game = window.document.getElementById('game');
    const canvas = game.querySelector('canvas');
    const down = new window.MouseEvent('pointerdown', {
      bubbles: true,
      clientX: 100,
      clientY: 100,
      button: 0
    });
    Object.defineProperty(down, 'pointerType', { value: 'mouse' });
    Object.defineProperty(down, 'pointerId', { value: 1 });
    canvas.dispatchEvent(down);
    const move = new window.MouseEvent('pointermove', {
      bubbles: true,
      clientX: 150,
      clientY: 100,
      button: 0
    });
    Object.defineProperty(move, 'pointerType', { value: 'mouse' });
    Object.defineProperty(move, 'pointerId', { value: 1 });
    game.dispatchEvent(move);
    assert.equal(calls.find((call) => call[0] === 16)[1], 0x7fff);

    const up = new window.MouseEvent('pointerup', { bubbles: true, clientX: 150, clientY: 100 });
    Object.defineProperty(up, 'pointerId', { value: 1 });
    game.dispatchEvent(up);
    assert.ok(calls.some((call) => call[1] === 0));

    calls.length = 0;
    const button = game.querySelector('button');
    const onButton = new window.MouseEvent('pointerdown', {
      bubbles: true,
      clientX: 10,
      clientY: 10,
      button: 0
    });
    Object.defineProperty(onButton, 'pointerType', { value: 'mouse' });
    Object.defineProperty(onButton, 'pointerId', { value: 2 });
    button.dispatchEvent(onButton);
    assert.deepEqual(calls, []);
  });

  it('pushes the N64 stick with the arrow keys and leaves a text field alone', () => {
    const dom = boot('<div id="game"><canvas></canvas></div><input id="chat">');
    const { window } = dom;
    mount(dom, 'n64');
    const calls = [];
    window.EJS_emulator = {
      gameManager: {
        simulateInput(player, index, value) {
          calls.push([index, value]);
        }
      }
    };
    window.emulatorEjsMount.installArrowStick();
    const canvas = window.document.querySelector('canvas');
    const right = new window.KeyboardEvent('keydown', {
      key: 'ArrowRight',
      code: 'ArrowRight',
      bubbles: true,
      cancelable: true
    });
    canvas.dispatchEvent(right);
    assert.equal(right.defaultPrevented, false);
    assert.equal(calls.find((call) => call[0] === 16)[1], 0x7fff);

    calls.length = 0;
    const up = new window.KeyboardEvent('keyup', {
      key: 'ArrowRight',
      code: 'ArrowRight',
      bubbles: true,
      cancelable: true
    });
    canvas.dispatchEvent(up);
    assert.ok(calls.some((call) => call[0] === 16 && call[1] === 0));

    calls.length = 0;
    const field = window.document.getElementById('chat');
    const typed = new window.KeyboardEvent('keydown', {
      key: 'ArrowUp',
      code: 'ArrowUp',
      bubbles: true,
      cancelable: true
    });
    field.dispatchEvent(typed);
    assert.equal(typed.defaultPrevented, false);
    assert.deepEqual(calls, []);
  });

  it('pushes the Dreamcast stick with the arrow keys and still lets the D-pad see them', () => {
    const dom = boot('<div id="game"><canvas></canvas></div>');
    const { window } = dom;
    mount(dom, 'flycast');
    const calls = [];
    window.EJS_emulator = {
      gameManager: {
        simulateInput(player, index, value) {
          calls.push([index, value]);
        }
      }
    };
    window.emulatorEjsMount.installArrowStick();
    const canvas = window.document.querySelector('canvas');
    const right = new window.KeyboardEvent('keydown', {
      key: 'ArrowRight',
      code: 'ArrowRight',
      bubbles: true,
      cancelable: true
    });
    canvas.dispatchEvent(right);
    assert.equal(right.defaultPrevented, false);
    assert.equal(calls.find((call) => call[0] === 16)[1], 0x7fff);
    canvas.dispatchEvent(
      new window.KeyboardEvent('keyup', {
        key: 'ArrowRight',
        code: 'ArrowRight',
        bubbles: true,
        cancelable: true
      })
    );

    calls.length = 0;
    window.EJS_emulator.controls = { 0: { 7: { value: 68 } } };
    canvas.dispatchEvent(right);
    assert.deepEqual(calls, []);
    const rebound = new window.KeyboardEvent('keydown', {
      key: 'd',
      bubbles: true,
      cancelable: true
    });
    Object.defineProperty(rebound, 'keyCode', { value: 68 });
    canvas.dispatchEvent(rebound);
    assert.equal(rebound.defaultPrevented, false);
    assert.equal(calls.find((call) => call[0] === 16)[1], 0x7fff);
    window.EJS_emulator.frontend = { isRemapping: () => true };
    calls.length = 0;
    canvas.dispatchEvent(rebound);
    assert.deepEqual(calls, []);

    const snes = boot('<div id="game"><canvas></canvas></div>');
    mount(snes, 'snes');
    const snesCalls = [];
    snes.window.EJS_emulator = {
      gameManager: {
        simulateInput(player, index, value) {
          snesCalls.push([index, value]);
        }
      }
    };
    snes.window.emulatorEjsMount.installArrowStick();
    const snesRight = new snes.window.KeyboardEvent('keydown', {
      key: 'ArrowRight',
      code: 'ArrowRight',
      bubbles: true,
      cancelable: true
    });
    snes.window.document.querySelector('canvas').dispatchEvent(snesRight);
    assert.deepEqual(snesCalls, []);
  });
});
