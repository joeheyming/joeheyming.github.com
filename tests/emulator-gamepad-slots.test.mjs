import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { JSDOM } from 'jsdom';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const source = readFileSync(join(root, 'emulator', 'ejs-mount.js'), 'utf8');

function load() {
  const dom = new JSDOM('<!doctype html><html><body><div id="game"></div></body></html>', {
    url: 'http://localhost/emulator/nes/',
    runScripts: 'outside-only'
  });
  dom.window.eval(source);
  return dom.window;
}

describe('packGamepadSlots', () => {
  let pack;

  beforeEach(() => {
    pack = load().emulatorEjsMount.packGamepadSlots;
  });

  it('moves a DualShock 4 sitting in slot 1 down to slot 0', () => {
    const pad = {
      index: 1,
      id: 'DUALSHOCK 4 Wireless Controller (STANDARD GAMEPAD)',
      mapping: 'standard',
      buttons: [{ pressed: true }],
      axes: [0.2, -0.4, 0, 0]
    };
    const packed = pack([null, pad, null, null]);
    assert.equal(packed[0].index, 0);
    assert.equal(packed[0].id, pad.id);
    assert.equal(packed[0].buttons[0].pressed, true);
    assert.equal(packed[0].axes[1], -0.4);
    assert.equal(packed[1], null);
  });

  it('leaves a pad that is already in slot 0 alone', () => {
    const pad = { index: 0, id: 'already-first' };
    const packed = pack([pad, null]);
    assert.equal(packed[0], pad);
  });

  it('places a standard-mapped controller in slot 0 ahead of an unmapped TV remote', () => {
    const remote = { id: 'SONY TV VRC 001', index: 0, mapping: '' };
    const ps4 = { id: 'Wireless Controller', index: 1, mapping: 'standard' };
    const packed = pack([remote, ps4]);
    assert.equal(packed[0].id, 'Wireless Controller');
    assert.equal(packed[0].index, 0);
    assert.equal(packed[1].id, 'SONY TV VRC 001');
    assert.equal(packed[1].index, 1);
  });
});

describe('flycast core URL', () => {
  it('sends EmulatorJS flycast downloads to the vendored core', () => {
    const rewrite = load().emulatorEjsMount.flycastCoreUrl;
    assert.equal(
      rewrite('https://cdn.emulatorjs.org/latest/data/cores/reports/flycast.json?v=123'),
      '/emulator/dreamcast/flycast-report.json'
    );
    assert.equal(
      rewrite('https://cdn.emulatorjs.org/latest/data/cores/flycast-wasm.data?v=2026'),
      '/emulator/dreamcast/flycast-wasm.data'
    );
    assert.equal(
      rewrite('https://cdn.emulatorjs.org/latest/data/cores/flycast-legacy-wasm.data?v=1'),
      '/emulator/dreamcast/flycast-wasm.data'
    );
    assert.equal(rewrite('https://cdn.emulatorjs.org/latest/data/cores/nes-wasm.data'), null);
  });
});
