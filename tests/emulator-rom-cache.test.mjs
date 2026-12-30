import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { JSDOM } from 'jsdom';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');

function load(rel) {
  return readFileSync(join(repoRoot, rel), 'utf8');
}

describe('ROM byte cache', () => {
  /** @type {Window & typeof globalThis} */
  let window;
  /** @type {ReturnType<typeof cache>} */
  let api;

  before(() => {
    const dom = new JSDOM('<!doctype html><html><body></body></html>', {
      runScripts: 'outside-only',
      url: 'https://joeheyming.github.io/emulator/nes/'
    });
    dom.window.eval(load('emulator/rom-cache.js'));
    dom.window.eval(load('emulator/internet-archive.js'));
    window = dom.window;
    api = window.emulatorRomCache;
  });

  function cache() {
    return api;
  }

  it('drops the oldest files until the new one fits, and refuses a file bigger than the cap', () => {
    const plan = cache().planEviction(
      [
        { key: 'old', size: 60, savedAt: 1 },
        { key: 'mid', size: 50, savedAt: 2 }
      ],
      40,
      100
    );
    assert.equal(plan.store, true);
    assert.deepEqual([...plan.drop], ['old']);
    const tooBig = cache().planEviction([{ key: 'a', size: 10, savedAt: 1 }], 1000, 100);
    assert.equal(tooBig.store, false);
    assert.deepEqual([...tooBig.drop], []);
  });

  it('returns cached bytes without calling the proxy', async () => {
    const bytes = new Uint8Array(64);
    bytes[0] = 1;
    let proxyCalls = 0;
    let directCalls = 0;
    window.emulatorRomCache = {
      ...cache(),
      read: async () => bytes,
      fetchDirect: async () => {
        directCalls += 1;
        return null;
      },
      write: async () => true
    };
    window.proxyService = {
      fetchBinaryWithProxy: async () => {
        proxyCalls += 1;
        return bytes;
      }
    };
    const ia = new window.InternetArchiveRoms({ baseUrl: 'https://example.com/roms' });
    const got = await ia.loadRom({ downloadUrl: 'https://example.com/game.nes' });
    assert.equal(got, bytes);
    assert.equal(proxyCalls, 0);
    assert.equal(directCalls, 0);
  });

  it('uses the proxy when the direct fetch fails', async () => {
    const bytes = new Uint8Array(64);
    bytes[0] = 2;
    let proxyCalls = 0;
    const real = cache();
    window.emulatorRomCache = {
      ...real,
      read: async () => null,
      fetchDirect: async () => null,
      write: async () => true
    };
    window.proxyService = {
      fetchBinaryWithProxy: async () => {
        proxyCalls += 1;
        return bytes;
      }
    };
    const ia = new window.InternetArchiveRoms({ baseUrl: 'https://example.com/roms' });
    const got = await ia.loadRom({ downloadUrl: 'https://example.com/game.nes' });
    assert.equal(got, bytes);
    assert.equal(proxyCalls, 1);
  });

  it('reports byte progress from a direct response and returns null on a CORS refusal', async () => {
    const chunk = new Uint8Array([9, 9, 9, 9]);
    window.fetch = async () => ({
      ok: true,
      headers: { get: (name) => (name === 'content-length' ? '4' : null) },
      body: {
        getReader() {
          let sent = false;
          return {
            read: async () => {
              if (sent) return { done: true, value: undefined };
              sent = true;
              return { done: false, value: chunk };
            },
            cancel: async () => {}
          };
        }
      }
    });
    /** @type {number[]} */
    const seen = [];
    const bytes = await cache().fetchDirect('https://example.com/a.nes', {
      onProgress: (progress) => seen.push(progress.received)
    });
    assert.equal(bytes && bytes.length, 4);
    assert.deepEqual(seen, [4]);

    window.fetch = async () => {
      throw new TypeError('Failed to fetch');
    };
    assert.equal(await cache().fetchDirect('https://example.com/a.nes', {}), null);
  });

  it('lists a console’s saved games, including ones saved before titles were recorded', () => {
    const gb = 'https://archive.org/download/theentiregameboycollection';
    const rows = [
      // Saved by this build: carries its console and title.
      {
        url: `${gb}/Tetris%20(W)%20(V1.1).zip`,
        size: 2097152,
        title: 'Tetris (W) (V1.1)',
        consoleId: 'gb'
      },
      // Saved by the previous build: URL and size only.
      { url: `${gb}/Pokemon%20Red.zip`, size: 307200 },
      // Another console's game, with and without a recorded console.
      {
        url: 'https://archive.org/download/nes-collection/Zelda.zip',
        size: 1024,
        consoleId: 'nes'
      },
      { url: 'https://archive.org/download/nes-collection/Metroid.zip', size: 1024 }
    ];
    const saved = cache().savedForConsole(rows, { consoleId: 'gb', baseUrls: [gb] });
    assert.deepEqual(
      [...saved].map((rom) => rom.title),
      ['Pokemon Red', 'Tetris (W) (V1.1)']
    );
    const red = saved.find((rom) => rom.title === 'Pokemon Red');
    assert.equal(red.name, 'Pokemon Red');
    assert.equal(red.fileExtension, '.zip');
    assert.equal(red.size, '300 KB');
    assert.equal(red.downloadUrl, `${gb}/Pokemon%20Red.zip`);
    assert.equal(saved.find((rom) => rom.title.startsWith('Tetris')).size, '2.0 MB');
  });

  it('names a raw ROM from its file name and keeps its extension', () => {
    const rom = cache().savedRomFromRow({
      url: 'https://archive.org/download/GameBoyColor/Link%27s%20Awakening%20DX.gbc',
      size: 1048576
    });
    assert.equal(rom.title, "Link's Awakening DX");
    assert.equal(rom.fileExtension, '.gbc');
  });

  it('ignores malformed rows with no url', () => {
    assert.equal(cache().savedRomFromRow(null), null);
    assert.equal(cache().savedRomFromRow({}), null);
  });
});

describe('weaker hardware and earlier core load', () => {
  it('turns video smoothing off at 4 GB or 4 cores', () => {
    const dom = new JSDOM('<!doctype html><html><body></body></html>', {
      runScripts: 'outside-only',
      url: 'https://joeheyming.github.io/emulator/nes/'
    });
    dom.window.eval(load('emulator/ejs-mount.js'));
    const api = dom.window.emulatorEjsMount;
    assert.equal(api.prefersLightVideo({ deviceMemory: 4, hardwareConcurrency: 8 }), true);
    assert.equal(api.prefersLightVideo({ hardwareConcurrency: 4 }), true);
    assert.equal(api.prefersLightVideo({ deviceMemory: 8, hardwareConcurrency: 8 }), false);
    assert.equal(api.prefersLightVideo({}), false);
    const options = api.applyVideoDefaults(
      { 'save-state-location': 'browser' },
      { deviceMemory: 2 }
    );
    assert.equal(options['video-smoothing'], 'disabled');
    assert.equal(options['save-state-location'], 'browser');
    const heavy = api.applyVideoDefaults(
      { 'save-state-location': 'browser' },
      { hardwareConcurrency: 8 }
    );
    assert.equal(heavy['video-smoothing'], undefined);
  });

  it('gives phones the light core, and drops audio_sync only on a ~60 Hz screen', () => {
    const dom = new JSDOM('<!doctype html><html><body></body></html>', {
      runScripts: 'outside-only',
      url: 'https://joeheyming.github.io/emulator/n64/'
    });
    dom.window.eval(load('emulator/ejs-mount.js'));
    const api = dom.window.emulatorEjsMount;

    assert.equal(api.wantsLightCore({ touch: true }), true);
    assert.equal(api.wantsLightCore({ tv: true }), true);
    assert.equal(api.wantsLightCore({}), false);

    assert.equal(api.canDropAudioSync({ tv: true }), true);
    assert.equal(api.canDropAudioSync({ touch: true, frameMs: 16.7 }), true);
    assert.equal(api.canDropAudioSync({ touch: true, frameMs: 8.3 }), false, '120 Hz');
    assert.equal(api.canDropAudioSync({ touch: true, frameMs: 11.1 }), false, '90 Hz');
    assert.equal(api.canDropAudioSync({ touch: true, frameMs: 0 }), false, 'no sample yet');
    assert.equal(api.canDropAudioSync({ frameMs: 16.7 }), false, 'desktop');

    const set = (device) => {
      const vars = {};
      const emu = {
        coreName: 'mupen64plus_next',
        gameManager: { setVariable: (name, value) => (vars[name] = value) }
      };
      return { applied: api.applyLightCoreDefaults(emu, device), vars };
    };
    const phone = set({ touch: true });
    assert.equal(phone.applied, true);
    assert.equal(phone.vars['mupen64plus-43screensize'], '320x240');
    assert.equal(phone.vars['mupen64plus-ThreadedRenderer'], undefined);
    assert.equal(set({ tv: true }).vars['mupen64plus-ThreadedRenderer'], 'True');
    assert.equal(set({}).applied, false);
  });

  it('preloads the EmulatorJS loader with the play scripts', () => {
    const launch = load('emulator/launch.js');
    assert.match(
      launch,
      /preloadOnIntent\(\s*bootCard,\s*playScripts\(cfg\)\.concat\(playPreloads\(cfg\)\)/
    );
    assert.match(
      launch,
      /function playPreloads[\s\S]*?cdn\.emulatorjs\.org\/latest\/data\/loader\.js/
    );
  });
});
