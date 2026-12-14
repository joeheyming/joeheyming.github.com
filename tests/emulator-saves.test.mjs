// GBA (and every other console) used to download a save state and then fail
// to load that file back. Saves stay in this browser, and importing a battery
// file restarts the core so the game actually reads it.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { JSDOM } from 'jsdom';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const source = readFileSync(join(repoRoot, 'emulator/ejs-mount.js'), 'utf8');

function boot() {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', {
    runScripts: 'outside-only'
  });
  dom.window.eval(source);
  return dom;
}

describe('emulator save location', () => {
  it('asks EmulatorJS to keep save states in the browser', () => {
    const dom = boot();
    dom.window.emulatorEjsMount.mount({
      cfg: { ejsCore: 'gba', accentHex: '#7c3aed' },
      romSource: { name: 'game.gba' },
      romName: 'game.gba'
    });
    assert.equal(dom.window.EJS_defaultOptions['save-state-location'], 'browser');
  });

  it('restarts after an imported battery save so the game loads it', () => {
    const dom = boot();
    const gm = {
      loaded: 0,
      restarted: 0,
      loadSaveFiles() {
        this.loaded += 1;
      },
      restart() {
        this.restarted += 1;
      }
    };
    const emu = {
      settings: {},
      gameManager: gm,
      menuOptionChanged(id, value) {
        this.settings[id] = value;
      }
    };
    assert.equal(dom.window.emulatorEjsMount.keepSavesInBrowser(emu), true);
    gm.loadSaveFiles();
    gm.loadSaveFiles();
    assert.equal(emu.settings['save-state-location'], 'browser');
    assert.equal(gm.loaded, 2);
    assert.equal(gm.restarted, 2);
  });

  it('reads a legacy core save when EmulatorJSGetState is missing', () => {
    const dom = boot();
    const heap = new Uint8Array(32);
    heap.set([9, 8, 7, 6], 4);
    const emu = {
      settings: {},
      menuOptionChanged(id, value) {
        this.settings[id] = value;
      },
      gameManager: {
        Module: {
          HEAPU8: heap,
          cwrap() {
            return () => '4|4|1';
          }
        },
        getState() {
          throw new Error('EmulatorJSGetState is not a function');
        }
      }
    };
    assert.equal(dom.window.emulatorEjsMount.keepSavesInBrowser(emu), true);
    const data = emu.gameManager.getState();
    assert.deepEqual(Array.from(data), [9, 8, 7, 6]);
  });

  it('keeps a quick save after the in-memory slot is gone', async () => {
    const dom = boot();
    const files = new Map();
    const stored = new Map();
    const loaded = [];
    const emu = {
      started: true,
      config: { system: 'nes', gameName: 'Zelda.nes' },
      settings: {},
      getBaseFileName() {
        return 'Zelda.nes';
      },
      getSettingValue(id) {
        return this.settings[id];
      },
      menuOptionChanged(id, value) {
        this.settings[id] = value;
      },
      storage: {
        states: {
          put(key, data) {
            stored.set(key, data);
          },
          get(key) {
            return Promise.resolve(stored.get(key));
          }
        }
      },
      gameManager: {
        FS: {
          readFile(path) {
            if (!files.has(path)) throw new Error('missing');
            return files.get(path);
          },
          writeFile(path, data) {
            files.set(path, data);
          }
        },
        quickSave(slot) {
          files.set('/' + slot + '-quick.state', new Uint8Array([7, 8, 9]));
          return true;
        },
        quickLoad(slot) {
          loaded.push(slot);
        }
      },
      frontend: {
        messages: [],
        displayMessage(message, _time, suffix, severity) {
          this.messages.push({ message, suffix, severity });
        }
      }
    };

    assert.equal(dom.window.emulatorEjsMount.keepSavesInBrowser(emu), true);
    dom.window.EJS_emulator = emu;
    assert.equal(dom.window.emulatorEjsMount.saveQuickState(), true);
    assert.equal(stored.has('nes/Zelda.nes/1-quick.state'), true);
    assert.equal(emu.frontend.messages[0].message, 'SAVED STATE TO SLOT');

    files.clear();
    loaded.length = 0;
    const ok = await emu.gameManager.quickLoad(1);
    assert.equal(ok, true);
    assert.deepEqual(Array.from(files.get('/1-quick.state')), [7, 8, 9]);
    assert.deepEqual(loaded, [1]);
  });

  it('saves on F5 and does not steal F5 before the game has started', () => {
    const dom = boot();
    const emu = {
      started: false,
      config: { system: 'gba', gameName: 'Metroid.gba' },
      settings: {},
      getBaseFileName() {
        return 'Metroid.gba';
      },
      menuOptionChanged(id, value) {
        this.settings[id] = value;
      },
      storage: {
        states: {
          put() {},
          get() {
            return Promise.resolve();
          }
        }
      },
      gameManager: {
        saves: 0,
        FS: {
          readFile() {
            return new Uint8Array([1]);
          }
        },
        quickSave() {
          this.saves += 1;
          return true;
        },
        quickLoad() {
          return Promise.resolve(true);
        }
      },
      frontend: { displayMessage() {} }
    };
    dom.window.EJS_emulator = emu;
    dom.window.emulatorEjsMount.keepSavesInBrowser(emu);

    const early = new dom.window.KeyboardEvent('keydown', {
      key: 'F5',
      code: 'F5',
      bubbles: true,
      cancelable: true
    });
    dom.window.dispatchEvent(early);
    assert.equal(early.defaultPrevented, false);
    assert.equal(emu.gameManager.saves, 0);

    dom.window.document.body.innerHTML = '<div id="game-container" class="visible"></div>';
    const loading = new dom.window.KeyboardEvent('keydown', {
      key: 'F5',
      code: 'F5',
      bubbles: true,
      cancelable: true
    });
    dom.window.dispatchEvent(loading);
    assert.equal(loading.defaultPrevented, true);
    assert.equal(emu.gameManager.saves, 0);

    emu.started = true;
    const playing = new dom.window.KeyboardEvent('keydown', {
      key: 'F5',
      code: 'F5',
      bubbles: true,
      cancelable: true
    });
    dom.window.dispatchEvent(playing);
    assert.equal(playing.defaultPrevented, true);
    assert.equal(emu.gameManager.saves, 1);
  });

  it('toggles fast forward on Space and gives the game its keys back', () => {
    const dom = boot();
    const api = dom.window.emulatorEjsMount;
    const { window } = dom;
    const calls = [];
    window.EJS_emulator = {
      started: true,
      isFastForward: false,
      gameManager: {
        toggleFastForward(value) {
          calls.push(value);
        }
      }
    };
    window.document.body.innerHTML =
      '<div id="game" tabindex="-1"><button type="button" class="ejs_menu_button">Load</button><input id="chat"></div>';
    const game = window.document.getElementById('game');
    const button = game.querySelector('button');
    const input = window.document.getElementById('chat');
    api.installGameKeys();

    button.focus();
    button.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
    assert.equal(window.document.activeElement, game);

    const down = new window.KeyboardEvent('keydown', {
      key: ' ',
      code: 'Space',
      bubbles: true,
      cancelable: true
    });
    game.dispatchEvent(down);
    assert.equal(down.defaultPrevented, true);
    assert.equal(window.EJS_emulator.isFastForward, true);
    assert.deepEqual(calls, [1]);

    game.dispatchEvent(
      new window.KeyboardEvent('keydown', {
        key: ' ',
        code: 'Space',
        bubbles: true,
        cancelable: true
      })
    );
    assert.equal(window.EJS_emulator.isFastForward, false);
    assert.deepEqual(calls, [1, 0]);

    window.EJS_emulator.controls = { 0: { 0: { value: 32 } } };
    const bound = new window.KeyboardEvent('keydown', {
      key: ' ',
      code: 'Space',
      bubbles: true,
      cancelable: true
    });
    game.dispatchEvent(bound);
    assert.equal(bound.defaultPrevented, false);
    assert.equal(window.EJS_emulator.isFastForward, false);

    input.focus();
    const typed = new window.KeyboardEvent('keydown', {
      key: ' ',
      code: 'Space',
      bubbles: true,
      cancelable: true
    });
    input.dispatchEvent(typed);
    assert.equal(typed.defaultPrevented, false);
    assert.equal(window.EJS_emulator.isFastForward, false);
  });

  it('fast-forwards on a key chosen in the Keys sheet, even when that key belongs to the game', () => {
    const dom = boot();
    const api = dom.window.emulatorEjsMount;
    const { window } = dom;
    const calls = [];
    window.EJS_emulator = {
      started: true,
      isFastForward: false,
      controls: { 0: { 19: { value: 84 } }, 1: {}, 2: {}, 3: {} },
      gameManager: {
        toggleFastForward(value) {
          calls.push(value);
        }
      }
    };
    window.document.body.innerHTML =
      '<div id="game-container" class="visible"><div id="game" tabindex="-1"></div></div>' +
      '<div id="emu-key-help-panel"><p class="emu-keys__hint"></p>' +
      '<button type="button" class="emu-keys__key">T</button></div>';
    api.installGameKeys();
    api.setSiteKey('fastForward', 84);
    assert.equal(api.emulatorTakesKey(84), true, 'the analog stick still claims T');

    const press = new window.KeyboardEvent('keydown', {
      key: 't',
      code: 'KeyT',
      bubbles: true,
      cancelable: true
    });
    Object.defineProperty(press, 'keyCode', { value: 84 });
    window.document.querySelector('.emu-keys__key').dispatchEvent(press);
    assert.equal(press.defaultPrevented, true);
    assert.equal(window.EJS_emulator.isFastForward, true);
    assert.deepEqual(calls, [1]);
    assert.equal(
      window.document.querySelector('.emu-keys__hint').textContent,
      'Fast forward is on.'
    );
  });

  it('lets the player move save, load, and fast forward to other keys', () => {
    const dom = boot();
    const api = dom.window.emulatorEjsMount;
    const { window } = dom;
    assert.equal(api.siteKeys().save, 116);
    assert.equal(api.siteKeys().fastForward, 32);
    assert.equal(api.keyCodeOf(new window.KeyboardEvent('keydown', { code: 'KeyB' })), 66);
    assert.equal(api.keyCodeOf(new window.KeyboardEvent('keydown', { code: 'F9' })), 120);

    api.setSiteKey('save', 66);
    api.setSiteKey('fastForward', null);
    assert.equal(api.siteKeys().save, 66);
    assert.equal(api.siteKeys().fastForward, null);
    assert.equal(api.siteKeys().load, 120);

    const emu = {
      started: true,
      isFastForward: false,
      gameManager: {
        saves: 0,
        toggleFastForward() {},
        saveState() {
          this.saves += 1;
          return new Uint8Array([1]);
        }
      }
    };
    window.EJS_emulator = emu;
    window.document.body.innerHTML = '<div id="game-container" class="visible"></div>';
    const press = (code) => {
      const event = new window.KeyboardEvent('keydown', { code, bubbles: true, cancelable: true });
      api.onSaveHotkey(event);
      return event;
    };
    assert.equal(press('KeyB').defaultPrevented, true);
    assert.equal(press('F5').defaultPrevented, true, 'F5 still never reloads the game away');

    api.resetSiteKeys();
    assert.equal(api.siteKeys().save, 116);
    assert.equal(api.siteKeys().fastForward, 32);
  });

  it('does not throw when EmulatorJS settings are not initialized yet', () => {
    const dom = boot();
    const api = dom.window.emulatorEjsMount;
    const { window } = dom;
    const uninitialized = {
      settings: undefined,
      frontend: {
        showVirtualGamepad() {}
      },
      getSettingValue(key) {
        return this.settings[key];
      }
    };
    window.EJS_emulator = uninitialized;
    assert.equal(api.emulatorTakesKey(65), false);
    assert.equal(api.keepTouchPadVisible(uninitialized), false);
    assert.equal(api.readSetting(uninitialized, 'save-state-slot'), undefined);
  });

  it('shows a crash recovery overlay on fatal WASM errors and wires reload/exit', () => {
    const dom = boot();
    const api = dom.window.emulatorEjsMount;
    const { window } = dom;
    window.document.body.innerHTML = '<div id="game-container"><div id="game"></div></div>';

    assert.equal(api.isFatalWasmError('Uncaught RuntimeError: memory access out of bounds'), true);
    assert.equal(api.isFatalWasmError('Uncaught RuntimeError: null function'), true);
    assert.equal(api.isFatalWasmError('uncaught exception: out of memory'), true);
    assert.equal(api.isFatalWasmError('TypeError: something else'), false);

    let exited = 0;
    let reloaded = 0;
    const overlay = api.showCrashOverlay({
      onExit: () => {
        exited += 1;
      },
      onReload: () => {
        reloaded += 1;
      }
    });
    assert.ok(overlay);
    assert.equal(window.document.querySelectorAll('#emu-crash-overlay').length, 1);
    overlay.querySelector('[data-action="reload"]').click();
    overlay.querySelector('[data-action="exit"]').click();
    assert.equal(reloaded, 1);
    assert.equal(exited, 1);
  });
});
