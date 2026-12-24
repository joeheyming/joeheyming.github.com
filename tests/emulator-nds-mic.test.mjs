// The DS core listens for "Make microphone noise" on RetroPad L2 (index 12).
// Holding the Blow key on the DS page presses that button and releases it on keyup.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { JSDOM } from 'jsdom';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const source = readFileSync(join(repoRoot, 'emulator', 'ejs-mount.js'), 'utf8');

function boot(cfg) {
  const dom = new JSDOM('<!doctype html><html><body><div id="game"></div></body></html>', {
    url: 'http://localhost/emulator/nds/',
    runScripts: 'outside-only'
  });
  const { window } = dom;
  window.eval(source);
  window.EJS_emulator = { started: true, gameManager: { calls: [] } };
  window.EJS_emulator.gameManager.simulateInput = (...args) =>
    window.EJS_emulator.gameManager.calls.push(args);
  window.emulatorEjsMount.mount({ cfg, romSource: { name: 'x.nds' }, romName: 'x.nds' });
  window.emulatorEjsMount.installBlowMic();
  return window;
}

const DS = { id: 'nds', ejsCore: 'nds', accentHex: '#e11d48' };

function key(window, type, code, extra = {}) {
  const ev = new window.KeyboardEvent(type, { bubbles: true, cancelable: true, code, ...extra });
  window.dispatchEvent(ev);
  return ev;
}

describe('DS blow into microphone', () => {
  it('presses RetroPad L2 while M is held and releases it on keyup', () => {
    const window = boot(DS);
    const calls = window.EJS_emulator.gameManager.calls;
    const down = key(window, 'keydown', 'KeyM');
    key(window, 'keydown', 'KeyM', { repeat: true });
    key(window, 'keyup', 'KeyM');
    assert.deepEqual(calls, [
      [0, 12, 1],
      [0, 12, 0]
    ]);
    assert.equal(down.defaultPrevented, true);
  });

  it('leaves M alone when the player bound it to a control', () => {
    const window = boot(DS);
    window.EJS_emulator.controls = [[{ value: 77 }]];
    key(window, 'keydown', 'KeyM');
    assert.deepEqual(window.EJS_emulator.gameManager.calls, []);
  });

  it('releases the button when the window loses focus while held', () => {
    const window = boot(DS);
    const calls = window.EJS_emulator.gameManager.calls;
    key(window, 'keydown', 'KeyM');
    window.dispatchEvent(new window.Event('blur'));
    assert.deepEqual(calls, [
      [0, 12, 1],
      [0, 12, 0]
    ]);
  });

  it('is not installed on other consoles', () => {
    const window = boot({ id: 'nes', ejsCore: 'nes', accentHex: '#dc2626' });
    key(window, 'keydown', 'KeyM');
    assert.deepEqual(window.EJS_emulator.gameManager.calls, []);
  });

  it('adds Mic (L2) and Swap (R2) buttons to the DS virtual gamepad', () => {
    const window = boot(DS);
    const pad = window.EJS_VirtualGamepadSettings;
    assert.ok(Array.isArray(pad));
    const mic = pad.find((item) => item.id === 'mic');
    const swap = pad.find((item) => item.id === 'swap');
    assert.equal(mic && mic.input_value, 12);
    assert.equal(swap && swap.input_value, 13);
  });
});
