// The play path (emulator/play.js) loads only once a game is chosen, and
// launchEmulator hands it the ROM. Flash is the case jsdom can run end to
// end: it needs play.js alone, with Ruffle supplied by the page.

import { it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { appWindow, loadClassic } from './load-app-script.mjs';

const PAGE = `<!doctype html>
  <header id="emu-header"><nav id="emu-breadcrumbs"></nav></header>
  <div id="boot"><div id="boot-card"></div></div>
  <div id="game-container"><div id="game"></div></div>`;

/**
 * @param {import('jsdom').DOMWindow} window
 */
function stubRuffle(window) {
  /** @type {string[]} */
  const loadedUrls = [];
  window.RufflePlayer = {
    newest: () => ({
      createPlayer() {
        const el = window.document.createElement('div');
        el.ruffle = () => ({ load: async (url) => loadedUrls.push(url) });
        return el;
      }
    })
  };
  window.URL.createObjectURL = () => 'blob:rom';
  return loadedUrls;
}

it('mounts live chat before the play path binds keys', async () => {
  /** @type {() => void} */
  let releaseChat = () => {};
  const chatReady = new Promise((resolve) => {
    releaseChat = resolve;
  });
  let mounted = false;
  const window = appWindow(PAGE, {
    url: 'https://joeheyming.github.io/emulator/flash/',
    imports: {
      '/emulator/live-chat-mount.js': {
        mountEmulatorChat() {
          mounted = true;
          return chatReady;
        }
      }
    }
  });
  window.crossOriginIsolated = true;
  stubRuffle(window);
  loadClassic(
    window,
    'site.js',
    'analytics.js',
    'emulator/consoles.js',
    'emulator/consoles-copy.js',
    'emulator/rom-acquire.js',
    'shared/breadcrumbs.js',
    'emulator/launch.js'
  );
  if (window.document.readyState === 'loading') {
    window.document.dispatchEvent(new window.Event('DOMContentLoaded'));
  }
  await Promise.resolve();
  assert.equal(mounted, true, 'chat starts with the console page');

  const launching = window.launchEmulator(new window.Blob(['swf']), 'Game.swf', { tracked: true });
  await Promise.resolve();
  assert.deepEqual(window.__loadedScripts, [], 'play scripts wait for the keyboard guard');
  releaseChat();
  await launching;
  assert.deepEqual(window.__loadedScripts, ['/emulator/key-sheet.js', '/emulator/play.js']);
  window.close();
});

it('starts a Flash game through the lazily loaded play path', async () => {
  const window = appWindow(PAGE, { url: 'https://joeheyming.github.io/emulator/flash/' });
  window.crossOriginIsolated = true;
  const loadedUrls = stubRuffle(window);
  loadClassic(
    window,
    'site.js',
    'analytics.js',
    'emulator/consoles.js',
    'emulator/consoles-copy.js',
    'emulator/rom-acquire.js',
    'shared/breadcrumbs.js',
    'emulator/launch.js'
  );
  assert.equal(window.emulatorPlay, undefined, 'play.js is not on the first screen');

  await window.launchEmulator(new window.Blob(['swf']), 'Game.swf', { tracked: true });

  assert.deepEqual(window.__loadedScripts, ['/emulator/key-sheet.js', '/emulator/play.js']);
  assert.equal(typeof window.emulatorPlay.play, 'function');
  assert.ok(window.document.getElementById('boot').classList.contains('hidden'));
  assert.ok(window.document.getElementById('game-container').classList.contains('visible'));
  assert.equal(window.document.getElementById('emu-game-list-btn'), null);
  const nav = window.document.getElementById('emu-breadcrumbs');
  const current = nav.querySelector('.app-crumb--current');
  assert.equal(current.value || current.textContent, 'Game');
  const links = [...nav.querySelectorAll('a.app-crumb')];
  assert.deepEqual(
    links.map((link) => link.textContent),
    ['🎮 Emulator', '⚡ Flash']
  );
  assert.equal(links[1].getAttribute('href'), '/emulator/flash/');
  assert.equal(nav.querySelector('.app-crumb-back').getAttribute('href'), '/emulator/flash/');
  assert.equal(window.document.getElementById('emu-header').hidden, false);
  assert.deepEqual(loadedUrls, ['blob:rom']);
  window.close();
});

it('the playing title opens the rest of that console’s games', async () => {
  const window = appWindow(PAGE, { url: 'https://joeheyming.github.io/emulator/flash/' });
  window.crossOriginIsolated = true;
  stubRuffle(window);
  window.InternetArchiveRoms = function StubIa() {
    this.fetchRomList = async () => [
      { name: 'Game', title: 'Game' },
      {
        name: 'Sonic 3 Complete',
        title: 'Sonic 3 Complete',
        thumbnailUrl: 'https://example.test/sonic.png'
      },
      {
        name: 'Another',
        title: 'Another World',
        thumbnailUrl: 'data:image/png;base64,aaaa'
      }
    ];
  };
  loadClassic(
    window,
    'site.js',
    'analytics.js',
    'emulator/consoles.js',
    'emulator/consoles-copy.js',
    'emulator/rom-acquire.js',
    'shared/breadcrumbs.js',
    'emulator/launch.js'
  );

  await window.launchEmulator(new window.Blob(['swf']), 'Game.swf', { tracked: true });
  for (let i = 0; i < 5; i += 1) {
    await new Promise((resolve) => window.setTimeout(resolve, 0));
  }

  const input = window.document.querySelector('#emu-breadcrumbs .emu-game-switch-input');
  assert.ok(input);
  assert.equal(
    window.document.querySelector('#emu-breadcrumbs .app-crumb--current').tagName,
    'INPUT'
  );
  assert.equal(input.value, 'Game');
  input.focus();
  input.dispatchEvent(new window.Event('click'));
  let options = [...window.document.querySelectorAll('#emu-game-listbox [role="option"]')];
  assert.equal(input.getAttribute('aria-expanded'), 'true');
  assert.deepEqual(
    options.map((option) => option.textContent),
    ['Game', 'Sonic 3 Complete']
  );
  input.value = 'an';
  input.dispatchEvent(new window.Event('input'));
  await new Promise((resolve) => window.setTimeout(resolve, 130));
  options = [...window.document.querySelectorAll('#emu-game-listbox [role="option"]')];
  assert.deepEqual(
    options.map((option) => option.textContent),
    ['Another World']
  );
  assert.equal(options[0].querySelector('img').getAttribute('src'), 'data:image/png;base64,aaaa');
  window.close();
});

it('a keystroke followed by blur does not reopen the game list', async () => {
  const window = appWindow(PAGE, { url: 'https://joeheyming.github.io/emulator/flash/' });
  window.crossOriginIsolated = true;
  stubRuffle(window);
  window.InternetArchiveRoms = function StubIa() {
    this.fetchRomList = async () => [
      { name: 'Game', title: 'Game' },
      { name: 'Another', title: 'Another World' }
    ];
  };
  loadClassic(
    window,
    'site.js',
    'analytics.js',
    'emulator/consoles.js',
    'emulator/consoles-copy.js',
    'emulator/rom-acquire.js',
    'shared/breadcrumbs.js',
    'emulator/launch.js'
  );

  await window.launchEmulator(new window.Blob(['swf']), 'Game.swf', { tracked: true });
  for (let i = 0; i < 5; i += 1) {
    await new Promise((resolve) => window.setTimeout(resolve, 0));
  }

  const input = window.document.querySelector('#emu-breadcrumbs .emu-game-switch-input');
  input.focus();
  input.dispatchEvent(new window.Event('click'));
  input.value = 'an';
  input.dispatchEvent(new window.Event('input'));
  // Leave before the 100ms render timer would fire.
  input.dispatchEvent(new window.Event('blur'));
  input.value = 'Game';
  await new Promise((resolve) => window.setTimeout(resolve, 160));

  assert.equal(input.getAttribute('aria-expanded'), 'false');
  assert.equal(input.value, 'Game');
  window.close();
});

it('loads another page of games when the menu is scrolled to the bottom', async () => {
  const window = appWindow(PAGE, { url: 'https://joeheyming.github.io/emulator/flash/' });
  window.crossOriginIsolated = true;
  stubRuffle(window);
  window.InternetArchiveRoms = function StubIa() {
    this.fetchRomList = async () =>
      Array.from({ length: 15 }, (_, i) => ({
        name: `Game ${String(i + 1).padStart(2, '0')}`,
        title: `Game ${String(i + 1).padStart(2, '0')}`
      }));
  };
  loadClassic(
    window,
    'site.js',
    'analytics.js',
    'emulator/consoles.js',
    'emulator/consoles-copy.js',
    'emulator/rom-acquire.js',
    'shared/breadcrumbs.js',
    'emulator/launch.js'
  );

  await window.launchEmulator(new window.Blob(['swf']), 'Game 01.swf', { tracked: true });
  for (let i = 0; i < 5; i += 1) {
    await new Promise((resolve) => window.setTimeout(resolve, 0));
  }

  const input = window.document.querySelector('.emu-game-switch-input');
  const list = window.document.getElementById('emu-game-listbox');
  input.focus();
  assert.equal(list.querySelectorAll('[role="option"]').length, 12);
  Object.defineProperty(list, 'scrollHeight', { configurable: true, value: 400 });
  Object.defineProperty(list, 'clientHeight', { configurable: true, value: 100 });
  list.scrollTop = 380;
  list.dispatchEvent(new window.Event('scroll'));
  assert.equal(list.querySelectorAll('[role="option"]').length, 15);
  window.close();
});

it('keeps a game-list button on TV, where the breadcrumb bar is hidden', async () => {
  const window = appWindow(PAGE, {
    url: 'https://joeheyming.github.io/emulator/flash/?rom=Game.swf'
  });
  window.crossOriginIsolated = true;
  stubRuffle(window);
  loadClassic(
    window,
    'site.js',
    'analytics.js',
    'emulator/consoles.js',
    'emulator/consoles-copy.js',
    'emulator/rom-acquire.js',
    'shared/breadcrumbs.js',
    'emulator/launch.js'
  );
  window.emulatorLeanback = { isTv: true };

  await window.launchEmulator(new window.Blob(['swf']), 'Game.swf', { tracked: true });

  assert.ok(window.document.getElementById('emu-game-list-btn'));
  assert.equal(window.document.getElementById('emu-header').hidden, true);
  assert.equal(window.document.querySelector('#emu-breadcrumbs .app-crumb'), null);
  assert.ok(
    window.document.getElementById('game-container').classList.contains('has-play-chrome'),
    'the game area stops above the play bar'
  );
  window.close();
});

it('hides an empty play bar and gives the game the full height', async () => {
  const window = appWindow(PAGE, { url: 'https://joeheyming.github.io/emulator/flash/' });
  window.crossOriginIsolated = true;
  stubRuffle(window);
  loadClassic(
    window,
    'site.js',
    'analytics.js',
    'emulator/consoles.js',
    'emulator/consoles-copy.js',
    'emulator/rom-acquire.js',
    'shared/breadcrumbs.js',
    'emulator/launch.js'
  );
  await window.launchEmulator(new window.Blob(['swf']), 'Game.swf', { tracked: true });
  const bar = window.document.getElementById('emu-play-chrome');
  const container = window.document.getElementById('game-container');
  if (bar && bar.children.length === 0) {
    assert.equal(bar.hidden, true);
    assert.equal(container.classList.contains('has-play-chrome'), false);
  } else {
    assert.equal(container.classList.contains('has-play-chrome'), true);
  }
  window.close();
});

it('shows the keyboard card on a desktop and keeps it off a phone', async () => {
  function boot(matches) {
    const window = appWindow(PAGE, { url: 'https://joeheyming.github.io/emulator/dreamcast/' });
    window.matchMedia = (query) => ({ matches: matches(query) });
    window.emulatorEjsMount = { mount() {} };
    loadClassic(
      window,
      'site.js',
      'analytics.js',
      'emulator/consoles.js',
      'emulator/consoles-copy.js',
      'emulator/key-sheet.js',
      'emulator/play.js'
    );
    return window;
  }

  const desktop = boot((query) => query === '(any-pointer: fine)');
  desktop.document.body.insertAdjacentHTML(
    'beforeend',
    '<div class="share-overlay"><div class="live-chat"></div><share-button></share-button></div>'
  );
  const cfg = desktop.EMULATOR_CONSOLES.dreamcast;
  await desktop.emulatorPlay.play(new desktop.Blob(['disc']), cfg, {
    romName: 'game.chd',
    title: 'Game',
    biosFile: null,
    onExit() {}
  });
  const keys = desktop.document.getElementById('emu-key-help');
  const overlay = desktop.document.querySelector('.share-overlay');
  assert.ok(keys);
  assert.equal(keys.parentElement, overlay);
  assert.equal(keys.nextElementSibling.className, 'live-chat');
  const chip = keys.querySelector('.emu-keys__chip');
  const sheet = desktop.document.getElementById('emu-key-help-panel');
  assert.equal(sheet.hidden, true);
  assert.match(sheet.textContent, /A button/);
  assert.match(sheet.textContent, /L triggers/);
  assert.match(sheet.textContent, /Analog stick up/);
  assert.match(sheet.textContent, /Trackpad/);
  assert.match(sheet.textContent, /Fast forward/);
  assert.match(sheet.textContent, /Space/);
  assert.match(sheet.textContent, /Keys list/);
  assert.match(sheet.textContent, /Extra shortcuts/);

  const backtick = () => {
    const event = new desktop.KeyboardEvent('keydown', {
      key: '`',
      code: 'Backquote',
      bubbles: true,
      cancelable: true
    });
    desktop.document.body.dispatchEvent(event);
    return event;
  };
  assert.equal(backtick().defaultPrevented, true);
  assert.equal(sheet.hidden, false);
  assert.equal(chip.getAttribute('aria-expanded'), 'true');
  backtick();
  assert.equal(sheet.hidden, true);

  // Before the core is up, keys are shown but cannot be changed.
  chip.click();
  assert.equal(sheet.hidden, false);
  assert.equal(sheet.querySelector('[data-bind="button:0"]').disabled, true);
  assert.match(sheet.textContent, /once the game is running/);

  // A console button writes into EmulatorJS's own key map and saves it.
  let saves = 0;
  desktop.EJS_emulator = {
    started: true,
    controls: { 0: { 0: { value: 88 }, 8: { value: 90 } }, 1: {}, 2: {}, 3: {} },
    defaultControllers: { 0: { 0: { value: 'x' }, 8: { value: 'z' } }, 1: {}, 2: {}, 3: {} },
    setupKeys() {
      for (const control of Object.values(this.controls[0])) {
        control.value = String(control.value).toUpperCase().charCodeAt(0);
      }
    },
    saveSettings() {
      saves += 1;
    }
  };
  Object.assign(desktop.emulatorEjsMount, {
    siteKeys: () => ({ save: 116, load: 120, fastForward: 32, keysList: 192 }),
    setSiteKey() {},
    resetSiteKeys() {},
    keyCodeOf: (event) => event.keyCode || 0
  });
  chip.click();
  chip.click();
  const aKey = sheet.querySelector('[data-bind="button:0"]');
  assert.equal(aKey.disabled, false);
  assert.equal(aKey.textContent, 'X');
  aKey.click();
  assert.equal(sheet.querySelector('[data-bind="button:0"]').textContent, 'Press a key…');
  const press = new desktop.KeyboardEvent('keydown', { key: 'z', bubbles: true, cancelable: true });
  Object.defineProperty(press, 'keyCode', { value: 90 });
  sheet.querySelector('[data-bind="button:0"]').dispatchEvent(press);
  assert.equal(press.defaultPrevented, true);
  assert.equal(desktop.EJS_emulator.controls[0][0].value, 90);
  assert.equal(desktop.EJS_emulator.controls[0][8].value, undefined);
  assert.equal(saves, 1);
  assert.equal(sheet.querySelector('[data-bind="button:0"]').textContent, 'Z');
  assert.match(sheet.textContent, /Took it from B button/);

  sheet.querySelector('#emu-keys-reset').click();
  assert.equal(desktop.EJS_emulator.controls[0][0].value, 88);
  assert.equal(desktop.EJS_emulator.controls[0][8].value, 90);
  assert.equal(saves, 2);

  sheet.querySelector('#emu-keys-done').click();
  assert.equal(sheet.hidden, true);
  desktop.close();

  const phone = boot((query) => query === '(pointer: coarse)' || query === '(any-pointer: coarse)');
  await phone.emulatorPlay.play(new phone.Blob(['disc']), phone.EMULATOR_CONSOLES.dreamcast, {
    romName: 'game.chd',
    title: 'Game',
    biosFile: null,
    onExit() {}
  });
  assert.equal(phone.document.getElementById('emu-key-help'), null);
  phone.close();
});

it('shows the game list without waiting for the emulator runtime', async () => {
  const window = appWindow('<div id="brand"></div><div id="boot-card"></div>', {
    url: 'https://joeheyming.github.io/emulator/nes/'
  });
  window.crossOriginIsolated = false;
  window.emulatorRomAcquire = {};
  window.emulatorLeanback = {
    whenCoiSettled() {
      return new Promise(() => {});
    }
  };
  loadClassic(
    window,
    'site.js',
    'analytics.js',
    'emulator/consoles.js',
    'emulator/consoles-copy.js',
    'emulator/launch.js'
  );
  await Promise.resolve();

  const card = window.document.getElementById('boot-card');
  assert.match(card.textContent, /Load a ROM/);
  assert.doesNotMatch(card.textContent, /Preparing the emulator runtime/);
  window.close();
});

it('starts PSP without isolation, on PPSSPP instead of EmulatorJS', async () => {
  const window = appWindow('<div id="brand"></div><div id="boot-card"></div>', {
    url: 'https://joeheyming.github.io/emulator/psp/'
  });
  window.crossOriginIsolated = false;
  window.emulatorRomAcquire = {};
  window.emulatorLeanback = { whenCoiSettled: () => Promise.resolve(false) };
  loadClassic(
    window,
    'site.js',
    'analytics.js',
    'emulator/consoles.js',
    'emulator/consoles-copy.js',
    'emulator/launch.js'
  );
  await Promise.resolve();

  const card = window.document.getElementById('boot-card');
  await window.launchEmulator(new window.Blob(['umd']), 'Game.iso', { tracked: true });
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.doesNotMatch(card.textContent, /Preparing the emulator runtime|Threads unavailable/);
  assert.equal(card.querySelector('[data-single-thread]'), null);
  assert.ok(window.__loadedScripts.includes('/emulator/psp/ppsspp-player.js'));
  assert.ok(!window.__loadedScripts.some((src) => /ejs-mount|EmulatorJS|loader\.js/.test(src)));
  window.close();
});

it('waits for isolation only when the core has no single-thread build', async () => {
  const window = appWindow('<div id="brand"></div><div id="boot-card"></div>', {
    url: 'https://joeheyming.github.io/emulator/psp/'
  });
  window.crossOriginIsolated = false;
  window.emulatorRomAcquire = {};
  /** @type {(ok: boolean) => void} */
  let settle = () => {};
  const pending = new Promise((resolve) => {
    settle = resolve;
  });
  window.emulatorLeanback = { whenCoiSettled: () => pending };
  loadClassic(window, 'site.js', 'analytics.js', 'emulator/consoles.js');
  // No console ships a threads-only core today; pretend PSP still does.
  window.EMULATOR_CONSOLES.psp.requiresThreads = true;
  loadClassic(window, 'emulator/consoles-copy.js', 'emulator/launch.js');
  await Promise.resolve();

  const card = window.document.getElementById('boot-card');
  assert.match(card.textContent, /Load a disc/);
  const launching = window.launchEmulator(new window.Blob(['umd']), 'Game.iso', {
    tracked: true
  });
  await Promise.resolve();
  assert.deepEqual(window.__loadedScripts, []);
  assert.match(card.textContent, /Preparing the emulator runtime/);
  assert.doesNotMatch(card.textContent, /Threads unavailable/);

  settle(false);
  await launching;
  assert.match(card.textContent, /Threads unavailable/);
  assert.deepEqual(window.__loadedScripts, []);
  window.close();
});

it('keeps the Keys chip readable on a light header', () => {
  const css = readFileSync(
    join(dirname(fileURLToPath(import.meta.url)), '..', 'emulator/emulator.css'),
    'utf8'
  );
  const chip = css.slice(css.indexOf('.emu-keys__chip {'), css.indexOf('.emu-keys__sheet {'));
  assert.match(chip, /background: var\(--surface-2/);
  assert.match(chip, /color: var\(--success/);
  assert.doesNotMatch(chip, /rgba\(255, 255, 255, 0\.14\)/);
  assert.doesNotMatch(chip, /color: #f4f4f5/);
});
