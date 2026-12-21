// ROM discovery stays searchable; playing does not. Every Internet Archive
// result must be downloaded from Archive and re-entered through the local
// file picker, so nothing in the shell may pull ROM bytes into the page.
//
// These tests drive the real <rom-browser> element and the real deep-link
// path in launch.js against a stub IA client whose loadRom() records any
// call. BIOS auto-fetch (emulator/bios.js) is a separate path and untouched.

import { describe, it, before, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { JSDOM } from 'jsdom';
import { appWindow, loadClassic } from './load-app-script.mjs';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(join(repoRoot, rel), 'utf8');

const siteSrc = read('site.js');
const analyticsSrc = read('analytics.js');

// rom-browser waits for a paint gap (afterNextPaint) before slow work. jsdom
// has no frames, so that gap is a couple of timer hops, and a single
// setTimeout(0) is no longer enough to see its effect.
const nextFrame = () => new Promise((resolve) => setTimeout(resolve, 20));
const romAcquireSrc = read('emulator/rom-acquire.js');
const romBrowserSrc = read('emulator/rom-browser.js');
const launchSrc = read('emulator/launch.js');
const NES_CFG = {
  id: 'nes',
  title: 'NES',
  subtitle: 'Nintendo Entertainment System',
  emoji: '🕹️',
  ejsCore: 'nes',
  fileAccept: '.nes,.zip',
  fileExtsLabel: '.nes',
  accentHex: '#dc2626',
  iaBaseUrl: 'https://archive.org/download/NintendoEntertainmentSystem',
  controls: [{ label: 'Start', key: 'Enter' }]
};

const SEGACD_CFG = {
  ...NES_CFG,
  id: 'segacd',
  title: 'Sega CD',
  fileExtsLabel: '.chd',
  iaBaseUrl: 'https://archive.org/download/sega_mega-cd_sega-cd',
  iaExternalDownload: true
};

const ROMS = [
  {
    name: 'Metroid',
    title: 'Metroid',
    downloadUrl: 'https://archive.org/download/NintendoEntertainmentSystem/Metroid.zip',
    fileExtension: '.zip',
    description: 'Classic NES game: Metroid',
    size: '128.0 KB'
  },
  {
    name: 'Zelda',
    title: 'Zelda',
    downloadUrl: 'https://archive.org/download/NintendoEntertainmentSystem/Zelda.zip',
    fileExtension: '.zip',
    description: 'Classic NES game: Zelda',
    size: '96.0 KB'
  },
  {
    name: 'Legend of Zelda, The - Ocarina of Time (USA) (Rev 1)',
    title: 'Legend of Zelda, The - Ocarina of Time (USA) (Rev 1)',
    downloadUrl:
      'https://archive.org/download/NintendoEntertainmentSystem/LegendOfZeldaTheOcarinaOfTime.zip',
    fileExtension: '.zip',
    description: 'Classic NES game: Legend of Zelda, The - Ocarina of Time (USA) (Rev 1)',
    size: '32.0 MB'
  }
];

/**
 * Install a stub InternetArchiveRoms whose metadata calls succeed and whose
 * binary fetch is a tripwire.
 * @param {import('jsdom').DOMWindow} window
 * @returns {{ loadRomCalls: number, listCalls: number }}
 */
function stubIaClient(window) {
  const spy = {
    loadRomCalls: 0,
    listCalls: 0,
    cached: new Set(),
    /** @type {object[]} */
    saved: [],
    listFails: false
  };
  window.InternetArchiveRoms = function StubIa() {
    this.fetchRomList = async () => {
      spy.listCalls += 1;
      if (spy.listFails) throw new Error('unreachable');
      return ROMS.map((rom) => ({ ...rom }));
    };
    this.listSaved = async () => spy.saved.map((rom) => ({ ...rom }));
    this.loadRom = async () => {
      spy.loadRomCalls += 1;
      return new Uint8Array([1, 2, 3, 4]);
    };
    this.hasCached = async (url) => spy.cached.has(String(url));
    this.clearListCache = () => {};
  };
  return spy;
}

const PAGE = `<!doctype html><html><body>
  <input type="file" id="romFileInput" />
  <input type="file" id="biosFileInput" />
  <div id="boot">
    <div class="brand" id="brand"></div>
    <div class="boot-card" id="boot-card"></div>
  </div>
  <div id="game-container"><div id="game"></div></div>
  <header id="emu-header"><nav id="emu-breadcrumbs"></nav></header>
</body></html>`;

describe('rom-browser hands off downloads instead of loading ROMs', () => {
  /** @type {import('jsdom').DOMWindow} */
  let window;
  /** @type {{ loadRomCalls: number, listCalls: number }} */
  let ia;
  /** @type {string[]} */
  let launched;
  /** @type {string[]} */
  let pushed;
  let filePickerClicks;

  /** @param {object} cfg */
  async function mountBrowser(cfg) {
    window.EMULATOR_CONSOLES = { [cfg.id]: cfg };
    const el = window.document.createElement('rom-browser');
    el.setAttribute('console', cfg.id);
    window.document.body.appendChild(el);
    await el.openBrowser();
    return el;
  }

  before(() => {
    const dom = new JSDOM(PAGE, { runScripts: 'outside-only', url: 'https://x/emulator/nes/' });
    window = dom.window;
    // Every real page loads site.js and analytics.js; rom-browser uses site.js helpers.
    window.eval(siteSrc);
    window.eval(analyticsSrc);
    window.eval(romAcquireSrc);
    window.eval(romBrowserSrc);
    window.document.getElementById('romFileInput').addEventListener('click', () => {
      filePickerClicks += 1;
    });
  });

  beforeEach(() => {
    ia = stubIaClient(window);
    launched = [];
    pushed = [];
    filePickerClicks = 0;
    window.emulatorRomCache = undefined;
    window.document.documentElement.dataset.mode = 'web';
    window.launchEmulator = (source, name) => launched.push(name);
    window.emulatorPushRomQuery = (rom) => pushed.push(rom.name);
    window.document.querySelectorAll('rom-browser').forEach((el) => el.remove());
  });

  it('requests libretro box art for the ROM filename and drops a miss', async () => {
    const el = await mountBrowser({
      ...NES_CFG,
      iaThumbnailSystems: ['Nintendo - Game Boy', 'Nintendo - Game Boy Color']
    });
    const card = el.shadowRoot.querySelector('.rom-card');
    const img = card.querySelector('.rom-art');
    assert.ok(img);
    assert.equal(img.hidden, true);
    assert.equal(img.getAttribute('alt'), '');
    assert.equal(
      img.getAttribute('src'),
      'https://thumbnails.libretro.com/Nintendo%20-%20Game%20Boy/Named_Boxarts/Metroid.png'
    );

    // Each thumbnail-host miss retries the same file in the playlist's Git repo.
    img.dispatchEvent(new window.Event('error'));
    assert.equal(
      img.getAttribute('src'),
      'https://raw.githubusercontent.com/libretro-thumbnails/Nintendo_-_Game_Boy/master/Named_Boxarts/Metroid.png'
    );

    img.dispatchEvent(new window.Event('error'));
    assert.match(img.getAttribute('src'), /Game%20Boy%20Color\/Named_Boxarts\/Metroid\.png$/);

    img.dispatchEvent(new window.Event('load'));
    assert.equal(img.hidden, false);

    img.dispatchEvent(new window.Event('error'));
    assert.match(img.getAttribute('src'), /Nintendo_-_Game_Boy_Color\/master\/Named_Boxarts/);

    img.dispatchEvent(new window.Event('error'));
    assert.equal(card.querySelector('.rom-art'), null);
  });

  it('draws a titled placeholder for missing art when the console asks for one', async () => {
    const el = await mountBrowser({
      ...NES_CFG,
      title: 'PSP',
      artPlaceholder: true,
      iaThumbnailSystems: ['Sony - PlayStation Portable']
    });
    const card = el.shadowRoot.querySelector('.rom-card');
    const placeholder = card.querySelector('.rom-art-placeholder');
    assert.ok(placeholder);
    assert.equal(placeholder.hidden, false);
    assert.equal(placeholder.querySelector('.rom-art-placeholder-badge').textContent, 'PSP');
    assert.match(placeholder.querySelector('.rom-art-placeholder-title').textContent, /Metroid/);

    // Real art replaces the stand-in once it loads.
    card.querySelector('.rom-art').dispatchEvent(new window.Event('load'));
    assert.equal(placeholder.hidden, true);
  });

  it('draws a titled placeholder on every console when box art is missing', async () => {
    const el = await mountBrowser(NES_CFG);
    const placeholder = el.shadowRoot.querySelector('.rom-art-placeholder');
    assert.ok(placeholder);
    assert.equal(placeholder.hidden, false);
    assert.equal(placeholder.querySelector('.rom-art-placeholder-badge').textContent, 'NES');
  });

  it('paints the collection inline and leaves Backspace to the search field', async () => {
    const el = await mountBrowser(NES_CFG);
    assert.equal(el.hidden, false);
    assert.equal(el.shadowRoot.getElementById('openBrowserBtn'), null);
    assert.equal(el.shadowRoot.getElementById('browserModal'), null);
    assert.equal(el.shadowRoot.querySelectorAll('.rom-card').length, ROMS.length);

    const search = el.shadowRoot.getElementById('searchInput');
    search.focus();
    const inField = new window.KeyboardEvent('keydown', {
      key: 'Backspace',
      bubbles: true,
      composed: true,
      cancelable: true
    });
    search.dispatchEvent(inField);
    assert.equal(inField.defaultPrevented, false);
    assert.equal(el.shadowRoot.querySelectorAll('.rom-card').length, ROMS.length);
  });

  it('keeps the region visible and pops the full title as soon as the name is cut off', async () => {
    const el = await mountBrowser(NES_CFG);
    const cards = [...el.shadowRoot.querySelectorAll('.rom-card')];
    const card = cards.find((item) => (item.dataset.fullTitle || '').includes('Ocarina'));
    assert.ok(card);
    assert.equal(
      card.querySelector('.rom-title').textContent,
      'Legend of Zelda, The - Ocarina of Time'
    );
    assert.equal(card.querySelector('.rom-variant').textContent, '(USA) (Rev 1)');

    const pop = el.shadowRoot.querySelector('.rom-title-pop');
    cards[0].dispatchEvent(new window.Event('pointerover', { bubbles: true }));
    assert.equal(pop.hidden, true);

    card.dispatchEvent(new window.Event('pointerover', { bubbles: true }));
    assert.equal(pop.hidden, false);
    assert.equal(pop.textContent, card.dataset.fullTitle);

    const plain = cards[1];
    const plainTitle = plain.querySelector('.rom-title');
    Object.defineProperty(plainTitle, 'scrollHeight', { configurable: true, get: () => 48 });
    Object.defineProperty(plainTitle, 'clientHeight', { configurable: true, get: () => 24 });
    plain.dispatchEvent(new window.Event('pointerover', { bubbles: true }));
    assert.equal(pop.hidden, false);
    assert.equal(pop.textContent, 'Zelda');
    card.dispatchEvent(new window.Event('pointerover', { bubbles: true }));

    card.dispatchEvent(new window.Event('pointerout', { bubbles: true }));
    assert.equal(pop.hidden, true);

    card.dispatchEvent(new window.FocusEvent('focusin', { bubbles: true }));
    assert.equal(pop.hidden, false);
    assert.equal(pop.textContent, 'Legend of Zelda, The - Ocarina of Time (USA) (Rev 1)');

    card.dispatchEvent(new window.FocusEvent('focusout', { bubbles: true }));
    assert.equal(pop.hidden, true);
  });

  it('lists results from collection metadata only', async () => {
    const el = await mountBrowser(NES_CFG);
    const cards = el.shadowRoot.querySelectorAll('.rom-card');
    assert.equal(cards.length, ROMS.length);
    assert.equal(ia.listCalls, 1);
    assert.equal(ia.loadRomCalls, 0);
  });

  it('plays a cartridge in the page from the card', async () => {
    const el = await mountBrowser(NES_CFG);
    const card = el.shadowRoot.querySelector('.rom-card');
    assert.equal(card.tagName, 'BUTTON');
    assert.equal(card.querySelector('a, [data-action="play-rom"]'), null);

    card.click();
    await nextFrame();

    assert.deepEqual(pushed, ['Metroid']);
    assert.equal(ia.loadRomCalls, 1);
    assert.deepEqual(launched, ['Metroid.zip']);
    assert.equal(el.shadowRoot.querySelector('.external-download'), null);
  });

  it('puts a download button beside each game and saves a cartridge without launching it', async () => {
    const el = await mountBrowser(NES_CFG);
    const tiles = el.shadowRoot.querySelectorAll('.rom-tile');
    assert.equal(tiles.length, ROMS.length);
    const tile = tiles[0];
    const button = tile.querySelector('.rom-download');
    assert.equal(button.tagName, 'BUTTON');
    assert.equal(button.textContent, 'Download');
    assert.equal(button.getAttribute('aria-label'), 'Download Metroid');
    assert.equal(tile.querySelector('.rom-card').contains(button), false);

    const downloads = [];
    window.emulatorRomCache = {
      write: async () => true
    };
    window.URL.createObjectURL = () => 'blob:metroid';
    window.URL.revokeObjectURL = () => {};
    const proto = window.HTMLAnchorElement.prototype;
    const origClick = proto.click;
    proto.click = function () {
      if (this.download) downloads.push(this.download);
    };

    try {
      button.click();
      for (let i = 0; i < 10 && button.textContent !== 'Saved'; i += 1) {
        await nextFrame();
      }
    } finally {
      proto.click = origClick;
    }

    assert.equal(ia.loadRomCalls, 1);
    assert.deepEqual(launched, []);
    assert.deepEqual(pushed, []);
    assert.deepEqual(downloads, ['Metroid.zip']);
    assert.equal(button.dataset.state, 'saved');
    assert.equal(button.getAttribute('aria-label'), 'Saved on this device, Metroid');
  });

  it('marks a game the browser already kept', async () => {
    ia.cached.add(ROMS[1].downloadUrl);
    const el = await mountBrowser(NES_CFG);
    for (let i = 0; i < 10; i += 1) {
      const saved = el.shadowRoot.querySelector('.rom-download[data-state="saved"]');
      if (saved) {
        assert.match(saved.getAttribute('aria-label'), /Zelda/);
        assert.equal(el.shadowRoot.querySelectorAll('.rom-download[data-state="saved"]').length, 1);
        return;
      }
      await nextFrame();
    }
    assert.fail('saved badge did not appear');
  });

  it('links each disc at its Archive file instead of fetching it', async () => {
    const el = await mountBrowser(SEGACD_CFG);
    const links = el.shadowRoot.querySelectorAll('.rom-download');
    assert.equal(links.length, ROMS.length);
    assert.equal(links[0].tagName, 'A');
    assert.equal(links[0].getAttribute('target'), '_blank');
    assert.match(links[0].getAttribute('href'), /Metroid\.zip$/);
    assert.equal(ia.loadRomCalls, 0);
    assert.equal(el.shadowRoot.querySelector('.rom-download[data-rom-url]'), null);
  });

  it('tells a phone that download keeps the game on the device', async () => {
    const orig = window.RomBrowserElement.prototype._phoneLike;
    window.RomBrowserElement.prototype._phoneLike = () => true;
    try {
      const el = await mountBrowser(NES_CFG);
      assert.match(el.shadowRoot.querySelector('.library-sub').textContent, /this phone/);
    } finally {
      window.RomBrowserElement.prototype._phoneLike = orig;
    }
  });

  describe('with no connection', () => {
    const SAVED = {
      name: 'Metroid',
      title: 'Metroid',
      description: 'Metroid',
      downloadUrl: 'https://archive.org/download/NintendoEntertainmentSystem/Metroid.zip',
      fileExtension: '.zip',
      size: '128 KB',
      saved: true
    };

    /** @param {boolean} offline */
    function setOffline(offline) {
      if (offline) {
        Object.defineProperty(window.navigator, 'onLine', { configurable: true, get: () => false });
      } else {
        delete window.navigator.onLine;
      }
    }

    async function until(ready, label) {
      for (let i = 0; i < 20; i += 1) {
        if (ready()) return;
        await nextFrame();
      }
      assert.fail(label);
    }

    afterEach(() => setOffline(false));

    it('lists the games saved on this device instead of asking the network', async () => {
      ia.saved = [SAVED];
      setOffline(true);
      const el = await mountBrowser(NES_CFG);

      assert.equal(ia.listCalls, 0, 'offline must not wait on the live list');
      const cards = el.shadowRoot.querySelectorAll('.rom-card');
      assert.equal(cards.length, 1);
      assert.match(el.shadowRoot.querySelector('.library-sub').textContent, /offline/i);
      assert.equal(el.shadowRoot.querySelector('.rom-art'), null, 'no remote box art offline');
      assert.ok(el.shadowRoot.querySelector('.rom-art-placeholder'));

      cards[0].click();
      await nextFrame();
      assert.deepEqual(launched, ['Metroid.zip']);
    });

    it('says so when nothing is saved yet, and offers a file instead', async () => {
      setOffline(true);
      const el = await mountBrowser(NES_CFG);
      assert.equal(ia.listCalls, 0);
      assert.equal(el.shadowRoot.querySelectorAll('.rom-card').length, 0);
      const message = el.shadowRoot.querySelector('.error');
      assert.match(message.textContent, /offline/i);
      assert.ok(message.querySelector('[data-action="load-local"]'));
    });

    it('falls back to saved games when the library cannot be reached', async () => {
      ia.saved = [SAVED];
      ia.listFails = true;
      const el = await mountBrowser(NES_CFG);
      assert.equal(el.shadowRoot.querySelectorAll('.rom-card').length, 1);
      assert.match(el.shadowRoot.querySelector('.library-sub').textContent, /saved on this device/);
    });

    it('loads the full list again once the connection returns', async () => {
      ia.saved = [SAVED];
      setOffline(true);
      const el = await mountBrowser(NES_CFG);
      const subtitle = el.shadowRoot.querySelector('.library-sub');
      assert.equal(el.shadowRoot.querySelectorAll('.rom-card').length, 1);

      setOffline(false);
      window.dispatchEvent(new window.Event('online'));
      await until(
        () => el.shadowRoot.querySelectorAll('.rom-card').length === ROMS.length,
        'full list after reconnecting'
      );
      assert.equal(ia.listCalls, 1);
      assert.doesNotMatch(subtitle.textContent, /offline/i);
    });
  });

  it('leaves the download control off the TV grid', async () => {
    window.document.documentElement.dataset.mode = 'tv';
    const el = await mountBrowser(NES_CFG);
    assert.equal(el.shadowRoot.querySelector('.rom-download'), null);
    assert.equal(el.shadowRoot.querySelectorAll('.rom-card').length, ROMS.length);
  });

  it('keeps the download handoff for disc-sized collections', async () => {
    const el = await mountBrowser(SEGACD_CFG);
    const card = el.shadowRoot.querySelector('.rom-card');
    assert.equal(card.tagName, 'BUTTON');

    card.click();
    await nextFrame();
    assert.deepEqual(pushed, ['Metroid']);
    assert.equal(ia.loadRomCalls, 0);
    assert.deepEqual(launched, []);
    const panel = el.shadowRoot.querySelector('.external-download');
    assert.ok(panel);
    assert.match(panel.textContent, /too large to load in the page/i);
  });
});

describe('?rom= deep links launch cartridges and hand off discs', () => {
  /** @type {import('jsdom').DOMWindow} */
  let window;
  /** @type {{ loadRomCalls: number, listCalls: number }} */
  let ia;
  /** @type {string[]} */
  let launched;

  /**
   * Boot launch.js against a lander URL and let its COI/WASM settle chain run.
   * @param {string} url
   * @param {{ offline?: boolean, saved?: object[] }} [opts]
   */
  async function bootShell(url, opts) {
    window = appWindow(PAGE, { url });
    if (opts && opts.offline) {
      Object.defineProperty(window.navigator, 'onLine', { configurable: true, get: () => false });
    }
    loadClassic(
      window,
      'site.js',
      'analytics.js',
      'emulator/consoles.js',
      'emulator/consoles-copy.js',
      'emulator/rom-acquire.js'
    );
    ia = stubIaClient(window);
    if (opts && opts.saved) ia.saved = opts.saved;
    loadClassic(window, 'emulator/launch.js');

    launched = [];
    const shellLaunch = window.launchEmulator;
    assert.equal(typeof shellLaunch, 'function');
    window.launchEmulator = (source, name) => launched.push(name);

    // Boot waits on the COI settle promise, then the IA metadata lookup.
    for (let i = 0; i < 5; i += 1) {
      await nextFrame();
    }
  }

  it('fetches a known cartridge and starts it', async () => {
    await bootShell('https://x/emulator/nes/?rom=Zelda');

    assert.equal(ia.listCalls, 1, 'deep link should search collection metadata');
    assert.equal(ia.loadRomCalls, 1, 'deep link should fetch the ROM bytes');
    assert.deepEqual(launched, ['Zelda.zip']);
    assert.equal(window.document.querySelector('.deeplink-handoff'), null);
  });

  it('starts a saved game from the device when there is no connection', async () => {
    await bootShell('https://x/emulator/nes/?rom=Zelda', {
      offline: true,
      saved: [{ ...ROMS[1], saved: true }]
    });

    assert.equal(ia.listCalls, 0, 'offline must not wait on the live list');
    assert.equal(ia.loadRomCalls, 1);
    assert.deepEqual(launched, ['Zelda.zip']);
    window.close();
  });

  it('turns a console photo that fails to load into the console emoji', async () => {
    await bootShell('https://x/emulator/nes/');
    const photo = window.document.querySelector('#brand img.brand-logo');
    assert.ok(photo, 'the boot card shows the console photo when online');
    photo.dispatchEvent(new window.Event('error'));
    assert.equal(window.document.querySelector('#brand img.brand-logo'), null);
    const stand = window.document.querySelector('#brand span.brand-logo');
    assert.ok(stand);
    assert.equal(stand.textContent, window.EMULATOR_CONSOLES.nes.emoji);
    window.close();
  });

  it('does not ask for console photos while offline', async () => {
    await bootShell('https://x/emulator/nes/', { offline: true });
    assert.equal(window.document.querySelector('#brand img.brand-logo'), null);
    assert.ok(window.document.querySelector('#brand span.brand-logo'));
    window.close();
  });

  it('shows a cartridge screen while a deep-linked ROM is still downloading', async () => {
    window = appWindow(PAGE, { url: 'https://x/emulator/nes/?rom=Zelda' });
    loadClassic(
      window,
      'site.js',
      'analytics.js',
      'emulator/consoles.js',
      'emulator/consoles-copy.js',
      'emulator/rom-acquire.js'
    );
    /** @type {() => void} */
    let release = () => {};
    const gate = new Promise((resolve) => {
      release = resolve;
    });
    window.InternetArchiveRoms = function StubIa() {
      this.fetchRomList = async () => ROMS.map((rom) => ({ ...rom }));
      this.loadRom = () => gate.then(() => new Uint8Array([1, 2, 3, 4]));
      this.clearListCache = () => {};
    };
    loadClassic(window, 'emulator/launch.js');
    window.launchEmulator = () => {};

    for (let i = 0; i < 8; i += 1) {
      await nextFrame();
    }

    const crt = window.document.querySelector('#boot-card .rom-crt');
    assert.ok(crt);
    assert.equal(crt.querySelector('.rom-crt-title').textContent, 'Zelda');
    assert.equal(crt.querySelector('.rom-crt-status').textContent, 'Reading cartridge');
    assert.ok(crt.querySelector('.rom-crt-meter'));
    release();
    for (let i = 0; i < 5; i += 1) {
      await nextFrame();
    }
    window.close();
  });

  it('writes the game id into ?rom= and leaves history.back alone', async () => {
    await bootShell('https://x/emulator/nes/?tv=1');
    let backs = 0;
    window.history.back = () => {
      backs += 1;
    };

    window.emulatorPushRomQuery({ name: 'Super Mario', title: 'Super Mario' });
    const playing = new URL(window.location.href);
    assert.equal(playing.searchParams.get('rom'), 'Super Mario');
    assert.equal(playing.searchParams.get('tv'), '1');
    assert.equal(window.history.state.emulatorRom, 'Super Mario');

    window.emulatorClearRomQuery();
    const cleared = new URL(window.location.href);
    assert.equal(cleared.searchParams.get('rom'), null);
    assert.equal(cleared.searchParams.get('tv'), '1');
    assert.equal(backs, 0);
    assert.doesNotMatch(launchSrc, /history\.back\s*\(/);
  });

  it('starts a recent on this console without reloading the list away', async () => {
    await bootShell('https://x/emulator/nes/');
    const link = window.document.createElement('a');
    link.className = 'play-top-link';
    link.href = '/emulator/nes/?rom=Zelda';
    link.textContent = 'Zelda';
    window.document.body.appendChild(link);

    link.click();
    for (let i = 0; i < 5; i += 1) {
      await nextFrame();
    }

    assert.equal(new URL(window.location.href).searchParams.get('rom'), 'Zelda');
    assert.equal(ia.loadRomCalls, 1);
    assert.deepEqual(launched, ['Zelda.zip']);
  });

  it('preloads the play scripts and the EmulatorJS loader once the visitor points at the game list', async () => {
    await bootShell('https://x/emulator/nes/');
    assert.deepEqual(window.__preloaded, []);
    const card = window.document.getElementById('boot-card');
    card.dispatchEvent(new window.Event('pointerover', { bubbles: true }));
    assert.deepEqual(window.__preloaded, [
      '/emulator/resumes.js',
      '/emulator/socd.js',
      '/emulator/ejs-mount.js',
      '/emulator/key-sheet.js',
      '/emulator/play.js',
      'https://cdn.emulatorjs.org/latest/data/loader.js'
    ]);
  });

  it('falls back to the boot card when the title is not in the collection', async () => {
    await bootShell('https://x/emulator/nes/?rom=NotARealGame');

    assert.equal(ia.loadRomCalls, 0);
    assert.deepEqual(launched, []);
    assert.equal(window.document.querySelector('.deeplink-handoff'), null);
    const note = window.document.querySelector('#boot-card .deeplink-error');
    assert.ok(note, 'expected an explanatory note');
    assert.match(note.textContent, /Pick a ROM from the collection/i);
  });

  it('shows a desktop download link for 3DS and does not fetch a ROM', async () => {
    await bootShell('https://x/emulator/3ds/?rom=Mario');

    assert.equal(ia.listCalls, 0);
    assert.equal(ia.loadRomCalls, 0);
    assert.deepEqual(launched, []);
    const link = window.document.querySelector('#boot-card a.btn-primary');
    assert.ok(link, 'expected a download button');
    assert.equal(link.getAttribute('href'), 'https://azahar-emu.org/pages/download/');
    assert.match(link.textContent, /Download Azahar/);
    assert.match(
      window.document.querySelector('#boot-card').textContent,
      /do not run on this page/
    );
    assert.equal(window.document.querySelector('rom-browser'), null);
    window.close();
  });
});

describe('emulator shell launches streamed ROMs and still fetches BIOS', () => {
  it('calls loadRom from the browser and from deep links', () => {
    assert.match(romBrowserSrc, /\.loadRom\s*\(/);
    assert.match(launchSrc, /\.loadRom\s*\(/);
    assert.match(romAcquireSrc, /fileFromRomBytes/);
  });

  it('keeps disc consoles on the download handoff', () => {
    assert.match(romBrowserSrc, /iaExternalDownload && !cfg\.iaAllowInBrowser/);
    assert.match(launchSrc, /iaExternalDownload && !cfg\.iaAllowInBrowser/);
  });

  it('keeps the game list in a fixed-height scrolling card', () => {
    assert.match(launchSrc, /class="boot-card-header"/);
    assert.match(launchSrc, /class="boot-card-scroll"/);
    const css = read('emulator/emulator.css');
    assert.match(css, /#boot:has\(\.boot-card-scroll\)/);
    const scrollRule = css.slice(css.indexOf('.boot-card-scroll {'));
    assert.match(scrollRule.slice(0, 180), /overflow-y:\s*auto/);
    assert.match(romBrowserSrc, /@media \(max-width: 480px\)/);
    assert.match(romBrowserSrc, /minmax\(96px, 1fr\)/);
  });

  it('keeps BIOS auto-fetch untouched', () => {
    const biosSrc = read('emulator/bios.js');
    assert.match(biosSrc, /fetchBiosFromIa/);
    assert.match(biosSrc, /fetchBinary(Stream|WithProxy)/);
  });
});
