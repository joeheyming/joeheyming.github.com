import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as gamepadCore from '../gamepad-core.js';
import { appWindow, loadClassic } from './load-app-script.mjs';
import { PROFILES, makePad } from './fixtures/gamepads.mjs';

/**
 * key-sheet.js is a classic script. Its gamepad-core import is an ES module
 * and is resolved through the harness's `imports` map.
 */
async function load() {
  const window = appWindow('<!doctype html><html><body></body></html>', {
    url: 'http://localhost/emulator/nes/',
    imports: { '/gamepad-core.js': gamepadCore }
  });
  loadClassic(window, 'emulator/key-sheet.js');
  await window.emulatorKeySheet.loadPadCore();
  return window;
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

/** A standard Xbox-style pad. `pressed` lists button indices held down. */
function pad(pressed = [], axes) {
  return makePad('xboxStandard', { pressed, ...(axes ? { axes } : {}) });
}

describe('pad press detection', () => {
  it('names a standard button the way EmulatorJS does', async () => {
    const { emulatorKeySheet: sheet } = await load();
    assert.equal(sheet.padPress(new Set(), [pad([1])]), 'BUTTON_2');
    assert.equal(sheet.padPress(new Set(), [pad([9])]), 'START');
    assert.equal(sheet.padPress(new Set(), [pad([15])]), 'DPAD_RIGHT');
  });

  it('names a stick push by axis and direction, and ignores resting noise', async () => {
    const { emulatorKeySheet: sheet } = await load();
    assert.equal(sheet.padPress(new Set(), [pad([], [0.9, 0, 0, 0])]), 'LEFT_STICK_X:+1');
    assert.equal(sheet.padPress(new Set(), [pad([], [0, -0.8, 0, 0])]), 'LEFT_STICK_Y:-1');
    assert.equal(sheet.padPress(new Set(), [pad([], [0.3, -0.3, 0, 0])]), null);
  });

  it('ignores inputs already held when capture began', async () => {
    const { emulatorKeySheet: sheet } = await load();
    const baseline = sheet.padHeld([pad([0])]);
    assert.equal(sheet.padPress(baseline, [pad([0])]), null);
    assert.equal(sheet.padPress(baseline, [pad([0, 1])]), 'BUTTON_2');
  });

  it('reads older browsers that report buttons as bare numbers', async () => {
    const { emulatorKeySheet: sheet } = await load();
    const legacy = { index: 0, buttons: [0, 1], axes: [] };
    assert.equal(sheet.padPress(new Set(), [legacy]), 'BUTTON_2');
  });

  it('reads nothing until gamepad-core has loaded', () => {
    const window = appWindow('<!doctype html><html><body></body></html>', {
      url: 'http://localhost/emulator/nes/',
      imports: { '/gamepad-core.js': gamepadCore }
    });
    loadClassic(window, 'emulator/key-sheet.js');
    assert.equal(window.emulatorKeySheet.padInputs([pad([1])]).length, 0);
  });

  it('turns a saved label into sheet text', async () => {
    const { emulatorKeySheet: sheet } = await load();
    assert.equal(sheet.padLabelText('BUTTON_2'), 'Button 2');
    assert.equal(sheet.padLabelText('LEFT_STICK_X:+1'), 'Left stick x +1');
    assert.equal(sheet.padLabelText(''), 'None');
  });
});

describe('pad capture on the Keys sheet', () => {
  it('writes the pressed pad button into EmulatorJS controls and saves', async () => {
    const window = await load();
    const { document } = window;
    const sheetApi = window.emulatorKeySheet;
    let saves = 0;
    let pads = [pad([])];
    Object.defineProperty(window.navigator, 'getGamepads', {
      configurable: true,
      value: () => pads
    });
    window.EJS_emulator = {
      started: true,
      controls: {
        0: { 0: { value: 88, value2: 'BUTTON_1' }, 8: { value: 90, value2: 'BUTTON_3' } },
        1: {},
        2: {},
        3: {}
      },
      defaultControllers: { 0: { 0: { value: 'x', value2: 'BUTTON_1' } }, 1: {}, 2: {}, 3: {} },
      setupKeys() {},
      saveSettings() {
        saves += 1;
      }
    };
    const cfg = {
      ejsCore: 'nes',
      controls: [
        { label: 'B button', key: 'X' },
        { label: 'A button', key: 'Z' }
      ]
    };
    document.body.insertAdjacentHTML('beforeend', '<div class="share-overlay"></div>');
    const overlay = document.querySelector('.share-overlay');
    const chip = sheetApi.mount(cfg, overlay);
    chip.click();
    const sheet = document.getElementById('emu-key-help-panel');

    const padButton = sheet.querySelector('[data-bind="pad:0"]');
    assert.equal(padButton.disabled, false);
    assert.equal(padButton.textContent, 'Button 1');
    padButton.click();
    // The baseline is taken once gamepad-core is ready, so let that settle
    // before the pad changes.
    await settle();
    assert.equal(sheet.querySelector('[data-bind="pad:0"]').textContent, 'Press a pad button…');

    // Nothing new is down yet, so nothing is captured.
    assert.equal(sheetApi.tickPadCapture(), false);

    // Button 2 (BUTTON_3) is taken from the A button, which had it.
    pads = [pad([2])];
    assert.equal(sheetApi.tickPadCapture(), true);
    assert.equal(window.EJS_emulator.controls[0][0].value2, 'BUTTON_3');
    assert.equal(window.EJS_emulator.controls[0][8].value2, '');
    assert.equal(saves, 1);
    assert.match(sheet.textContent, /Took it from A button/);
    assert.equal(sheet.querySelector('[data-bind="pad:0"]').textContent, 'Button 3');

    chip.click();
    window.close();
  });

  it('Escape cancels a pad capture without changing the binding', async () => {
    const window = await load();
    const { document } = window;
    const sheetApi = window.emulatorKeySheet;
    Object.defineProperty(window.navigator, 'getGamepads', {
      configurable: true,
      value: () => [pad([])]
    });
    window.EJS_emulator = {
      started: true,
      controls: { 0: { 0: { value: 88, value2: 'BUTTON_1' } }, 1: {}, 2: {}, 3: {} },
      setupKeys() {},
      saveSettings() {}
    };
    const cfg = { ejsCore: 'nes', controls: [{ label: 'B button', key: 'X' }] };
    document.body.insertAdjacentHTML('beforeend', '<div class="share-overlay"></div>');
    const chip = sheetApi.mount(cfg, document.querySelector('.share-overlay'));
    chip.click();
    const sheet = document.getElementById('emu-key-help-panel');

    sheet.querySelector('[data-bind="pad:0"]').click();
    await settle();
    const escape = new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true });
    sheet.dispatchEvent(escape);
    assert.equal(sheet.querySelector('[data-bind="pad:0"]').textContent, 'Button 1');
    assert.equal(window.EJS_emulator.controls[0][0].value2, 'BUTTON_1');
    assert.equal(sheetApi.tickPadCapture(), false);

    chip.click();
    window.close();
  });
});

describe('pad capture across controller profiles', () => {
  for (const name of Object.keys(PROFILES)) {
    it(`${name}: resting, the pad captures nothing`, async () => {
      const { emulatorKeySheet: sheet } = await load();
      const rest = makePad(name);
      assert.equal(sheet.padPress(sheet.padHeld([rest]), [rest]), null);
    });

    it(`${name}: a press of button 0 is captured as BUTTON_1`, async () => {
      const { emulatorKeySheet: sheet } = await load();
      const rest = makePad(name);
      const pressed = makePad(name, { pressed: [0] });
      assert.equal(sheet.padPress(sheet.padHeld([rest]), [pressed]), 'BUTTON_1');
    });
  }

  it('xboxDirectInput: a trigger resting at -1 is not a press until it is pulled', async () => {
    const { emulatorKeySheet: sheet } = await load();
    const rest = makePad('xboxDirectInput');
    const baseline = sheet.padHeld([rest]);
    const pulled = makePad('xboxDirectInput', { axes: [0, 0, 0, 0, 1, -1] });
    assert.equal(sheet.padPress(baseline, [rest]), null);
    assert.equal(sheet.padPress(baseline, [pulled]), 'EXTRA_STICK_4:+1');
  });

  it('eightBitdoHat: the D-pad hat resting near 1.29 is not a press, but pushing it is', async () => {
    const { emulatorKeySheet: sheet } = await load();
    const rest = makePad('eightBitdoHat');
    const baseline = sheet.padHeld([rest]);
    const up = makePad('eightBitdoHat', {
      axes: [0, 0, 0, 0, 0, 0, 0, 0, 0, -1]
    });
    assert.equal(sheet.padPress(baseline, [rest]), null);
    assert.equal(sheet.padPress(baseline, [up]), 'EXTRA_STICK_9:-1');
  });
});
