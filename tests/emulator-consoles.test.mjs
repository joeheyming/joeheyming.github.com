// Registry integrity for the unified /emulator/ shell.
//
// Workflow: edit consoles.js → npm run sync:emulator (picker + missing
// landers) → apps-registry.json → npm run sync:catalog (sitemap / PAGES).
// These checks catch a missing lander, registry row, sitemap URL, preview
// page, or hub picker link — silent omissions that still boot locally.
//
// Whether the Internet Archive item behind `iaBaseUrl` is still live is a
// separate, network-dependent question: see scripts/check-ia-collections.sh.

import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(join(repoRoot, rel), 'utf8');

let consoles;

before(() => {
  // consoles.js is a classic IIFE that hangs its exports off `window`.
  // Passing a stub as a parameter shadows the global inside the function.
  const stubWindow = { location: { pathname: '/emulator/', search: '', hash: '' } };
  new Function('window', read('emulator/consoles.js'))(stubWindow);
  new Function('window', read('emulator/consoles-copy.js'))(stubWindow);
  consoles = stubWindow.EMULATOR_CONSOLES;
});

describe('emulator console registry', () => {
  it('exposes a non-empty registry keyed by id', () => {
    assert.ok(consoles && Object.keys(consoles).length > 0);
    for (const [key, cfg] of Object.entries(consoles)) {
      assert.equal(cfg.id, key, `${key}: id must match its registry key`);
    }
  });

  it('points hardware logos at Wikimedia Commons photos', () => {
    for (const cfg of Object.values(consoles)) {
      if (cfg.id === 'flash') {
        assert.equal(cfg.logo, undefined, 'flash keeps its emoji');
        continue;
      }
      assert.match(
        cfg.logo,
        /^https:\/\/commons\.wikimedia\.org\/wiki\/Special:FilePath\/[^?]+?\?width=320$/,
        `${cfg.id}: logo must be a Commons file URL`
      );
    }
    assert.match(consoles.n64.logo, /Nintendo-64-Console-FL\.png/);
  });

  it('gives every console the fields the shell reads', () => {
    for (const cfg of Object.values(consoles)) {
      // Ruffle (Flash) and PPSSPP (PSP) consoles mount their own player; there
      // is no EmulatorJS core. A desktop-only tile (3DS) has no core and no ROM picker.
      const ruffle = cfg.player === 'ruffle' || cfg.player === 'ppsspp';
      const desktop = cfg.desktopOnly === true;
      const fields = ['title', 'subtitle', 'emoji', 'accentHex'];
      if (!desktop) fields.push('fileAccept');
      if (!ruffle && !desktop) fields.push('ejsCore');
      for (const field of fields) {
        assert.ok(cfg[field], `${cfg.id}: missing ${field}`);
      }
      assert.match(cfg.accentHex, /^#[0-9a-f]{6}$/i, `${cfg.id}: accentHex must be a hex color`);
      if (ruffle)
        assert.equal(cfg.ejsCore, undefined, `${cfg.id}: Ruffle consoles have no ejsCore`);
      if (desktop) {
        assert.equal(cfg.ejsCore, undefined, `${cfg.id}: desktop consoles have no ejsCore`);
        assert.equal(
          cfg.iaBaseUrl,
          undefined,
          `${cfg.id}: desktop consoles have no ROM collection`
        );
        assert.match(cfg.desktopUrl, /^https:\/\//, `${cfg.id}: desktopUrl must be https`);
        assert.ok(cfg.desktopName, `${cfg.id}: missing desktopName`);
        continue;
      }
      assert.ok(Array.isArray(cfg.controls) && cfg.controls.length > 0, `${cfg.id}: no controls`);
      assert.match(cfg.fileAccept, /^\./, `${cfg.id}: fileAccept must be a dotted extension list`);
    }
  });

  it('lists only keys EmulatorJS binds by default (EJS_defaultControls)', () => {
    // EmulatorJS's single default keyboard map, plus the shell's F5/F9 hotkeys.
    const bound = new Set([
      ...'X S V Z A Q E R H F G T L J K I'.split(' '),
      'Enter',
      'Tab',
      'F5',
      'F9',
      'Arrow keys'
    ]);
    const keyName = /^([A-Z]|Enter|Tab|F\d|Arrow keys)$/;
    for (const cfg of Object.values(consoles)) {
      if (cfg.player === 'ruffle' || cfg.desktopOnly) continue;
      for (const row of cfg.controls) {
        const keys = row.key.split(/\s*\/\s*/);
        // Prose such as "Gamepad" or "Mouse or touch" is not a key binding.
        if (!keys.every((key) => keyName.test(key))) continue;
        for (const key of keys) {
          assert.ok(bound.has(key), `${cfg.id}: "${row.label}" lists unbound key ${key}`);
        }
      }
    }
    const dc = Object.fromEntries(consoles.dreamcast.controls.map((r) => [r.label, r.key]));
    assert.equal(dc['Analog stick'], 'Arrow keys / Trackpad');
    const n64 = Object.fromEntries(consoles.n64.controls.map((r) => [r.label, r.key]));
    assert.equal(n64['Analog stick'], 'Arrow keys / Click and drag');
    const ps1 = Object.fromEntries(consoles.ps1.controls.map((r) => [r.label, r.key]));
    assert.equal(ps1['Analog stick'], 'Arrow keys');
    const psp = Object.fromEntries(consoles.psp.controls.map((r) => [r.label, r.key]));
    assert.equal(psp['Analog'], 'Arrow keys / T F G H / Drag');
    assert.equal(psp['Tap screen'], 'Presses ×');
    assert.equal(dc['A button'], 'X');
    assert.equal(dc['L / R triggers'], 'Tab / R');
    assert.equal(ps1['△ Triangle'], 'A');
    assert.equal(ps1['L2 / R2'], 'Tab / R');
  });

  it('pairs biosRequired with a filename and storage key', () => {
    for (const cfg of Object.values(consoles)) {
      if (!cfg.biosRequired) continue;
      assert.ok(cfg.biosFileName, `${cfg.id}: biosRequired without biosFileName`);
      assert.ok(cfg.biosStorageKey, `${cfg.id}: biosRequired without biosStorageKey`);
    }
  });

  it('registers every console across discovery surfaces + hub picker', () => {
    const sitemap = read('sitemap.xml');
    const previews = read('generate-previews.js');
    const picker = read('emulator/index.html');
    const registry = JSON.parse(read('apps-registry.json'));
    const registryPaths = new Set(registry.map((app) => app.path));

    const hasPickerMarkers =
      picker.includes('<!-- sync:emulator-picker:start -->') &&
      picker.includes('<!-- sync:emulator-picker:end -->');
    assert.ok(
      hasPickerMarkers,
      'hub must keep sync:emulator-picker markers for npm run sync:emulator'
    );

    for (const id of Object.keys(consoles)) {
      assert.ok(existsSync(join(repoRoot, `emulator/${id}/index.html`)), `${id}: no lander`);
      assert.ok(
        sitemap.includes(`https://joeheyming.github.io/emulator/${id}/`),
        `${id}: missing from sitemap.xml`
      );
      assert.ok(previews.includes(`emulator/${id}/`), `${id}: missing from generate-previews.js`);
      assert.ok(registryPaths.has(`./emulator/${id}/`), `${id}: missing from apps-registry.json`);
      assert.ok(picker.includes(`/emulator/${id}/`), `${id}: no picker tile on the hub`);
    }
  });

  it('points each lander at its own canonical URL and preview image', () => {
    for (const id of Object.keys(consoles)) {
      const html = read(`emulator/${id}/index.html`);
      assert.ok(
        html.includes(`<link rel="canonical" href="https://joeheyming.github.io/emulator/${id}/"`),
        `${id}: canonical does not point at its own lander`
      );
      assert.ok(
        html.includes('<meta name="robots" content="index, follow" />'),
        `${id}: missing the explicit robots allow`
      );
      // Copying a lander from a sibling console and forgetting to rename
      // the OG image ships another console's screenshot to every unfurl.
      const ogImages = [...html.matchAll(/emulator\/[a-z0-9]+\/([a-z0-9-]+-preview\.png)/g)];
      assert.ok(ogImages.length > 0, `${id}: no preview image referenced`);
      for (const [full] of ogImages) {
        assert.equal(full, `emulator/${id}/${id}-preview.png`, `${id}: borrowed preview image`);
      }
    }
  });

  it('names a libretro thumbnail playlist for every browsable collection', () => {
    for (const cfg of Object.values(consoles)) {
      // Flash thumbnails are captured by hand (`preserveCatalog`), not libretro art.
      if (!cfg.iaBaseUrl || cfg.preserveCatalog) continue;
      assert.ok(
        Array.isArray(cfg.iaThumbnailSystems) && cfg.iaThumbnailSystems.length > 0,
        `${cfg.id}: iaThumbnailSystems must list at least one playlist`
      );
      for (const system of cfg.iaThumbnailSystems) {
        assert.match(system, /\S/, `${cfg.id}: blank thumbnail playlist`);
      }
    }
  });

  it('plays cartridge collections in the page and keeps oversized discs on download', () => {
    for (const cfg of Object.values(consoles)) {
      if (!cfg.iaBaseUrl) continue;
      const streams = !(cfg.iaExternalDownload && !cfg.iaAllowInBrowser);
      const copy = `${cfg.romHelp || ''} ${(cfg.howto || []).join(' ')}`;
      if (streams) {
        assert.ok(/play in browser/i.test(copy), `${cfg.id}: copy must offer Play in browser`);
      } else {
        assert.equal(
          cfg.iaAllowInBrowser,
          undefined,
          `${cfg.id}: disc-only consoles do not stream`
        );
        assert.ok(/download/i.test(copy), `${cfg.id}: disc copy must say to download`);
        assert.ok(
          !/play in browser/i.test(copy),
          `${cfg.id}: disc-only copy must not promise in-browser play`
        );
      }
    }
  });

  it('points 3DS at the desktop emulator instead of a browser core', () => {
    const ds = consoles['3ds'];
    assert.ok(ds, 'expected a 3ds tile');
    assert.equal(ds.desktopOnly, true);
    assert.equal(ds.desktopName, 'Azahar');
    assert.equal(ds.desktopUrl, 'https://azahar-emu.org/pages/download/');
    assert.equal(ds.ejsCore, undefined);
    assert.equal(ds.iaBaseUrl, undefined);
    const html = read('emulator/3ds/index.html');
    assert.match(html, /Not in this browser/);
    assert.match(html, /https:\/\/azahar-emu\.org\/pages\/download\//);
    assert.doesNotMatch(html, /Play in browser|Powered by EmulatorJS/i);
  });

  it('runs PSP on its own single-thread player, disc-sized with in-page play, and BIOS-free', () => {
    const psp = consoles.psp;
    assert.ok(psp, 'expected a psp console');
    // PlayAgain's PPSSPP build in a worker, not EmulatorJS's threaded core.
    assert.equal(psp.player, 'ppsspp');
    assert.equal(psp.ejsCore, undefined);
    assert.ok(!psp.requiresThreads, 'the PSP build has no threads');
    // Disc-sized like PS1: Play in browser is attempted, Download instead stays.
    assert.equal(psp.iaExternalDownload, true);
    assert.equal(psp.iaAllowInBrowser, true);
    // The free CORS proxies cannot carry big discs, so those skip the loader.
    assert.equal(psp.iaInBrowserMaxMB, 64);
    assert.equal(psp.biosRequired, undefined);
    assert.deepEqual(psp.iaFileExtensions, ['.cso']);
    // Every core has a single-thread build now.
    for (const cfg of Object.values(consoles)) {
      assert.ok(!cfg.requiresThreads, `${cfg.id}: unexpected requiresThreads`);
    }
  });

  it('tells GBA and Game Boy apart, since players conflate them', () => {
    const gba = consoles.gba;
    const gb = consoles.gb;
    assert.ok(gba && gb, 'expected both gb and gba consoles');
    assert.notEqual(gba.ejsCore, gb.ejsCore);
    assert.match(`${gba.romHelp} ${(gba.howto || []).join(' ')}`, /not Game Boy/i);
    assert.ok(gba.fileAccept.includes('.gba'));
    assert.ok(!gb.fileAccept.includes('.gba'));
  });

  it('registers Dreamcast as a vendored Flycast core, not a CDN core', () => {
    const dc = consoles.dreamcast;
    assert.ok(dc, 'expected a dreamcast console');
    assert.equal(dc.ejsCore, 'flycast');
    assert.equal(dc.requiresWebGL2, true);
    assert.equal(dc.requiresThreads, undefined);
    assert.deepEqual(dc.iaBaseUrl, [
      'https://archive.org/download/DreamcastCHD2020_0-O',
      'https://archive.org/download/DreamcastCHD2020_P-Z'
    ]);
    assert.equal(dc.iaExternalDownload, true);
    assert.equal(dc.iaAllowInBrowser, true);
    assert.equal(dc.iaInBrowserMaxMB, 64);
    assert.deepEqual(dc.biosIaFiles, [
      { remote: 'dc_boot.bin', path: 'dc/dc_boot.bin', size: 2097152 },
      { remote: 'dc_flash.bin', path: 'dc/dc_flash.bin', size: 131072 }
    ]);
    assert.deepEqual(dc.biosEntries, ['dc/dc_boot.bin', 'dc/dc_flash.bin']);
    assert.equal(dc.biosEntrySizes['dc/dc_boot.bin'], 2097152);
    assert.equal(dc.biosEntrySizes['dc/dc_flash.bin'], 131072);
    assert.deepEqual(dc.biosEntryAliases, { 'dc/dc_boot.bin': ['dc_bios.bin'] });
    const copy = `${dc.romHelp} ${(dc.howto || []).join(' ')} ${dc.biosHelp}`;
    assert.match(copy, /dc_boot\.bin/);
    assert.match(copy, /WebGL2/);
    assert.ok(/play in browser/i.test(copy));
    assert.ok(existsSync(join(repoRoot, 'emulator/dreamcast/flycast-wasm.data')));
    assert.ok(existsSync(join(repoRoot, 'emulator/dreamcast/flycast-report.json')));
    const report = JSON.parse(read('emulator/dreamcast/flycast-report.json'));
    assert.equal(report.options.defaultWebGL2, true);
    const listing = execFileSync(
      'unzip',
      ['-l', join(repoRoot, 'emulator/dreamcast/flycast-wasm.data')],
      { encoding: 'utf8' }
    );
    for (const name of [
      'flycast_libretro.js',
      'flycast_libretro.wasm',
      'core.json',
      'build.json'
    ]) {
      assert.match(listing, new RegExp(name));
    }
  });

  it('tells Neo Geo Pocket apart from arcade Neo Geo', () => {
    const ngp = consoles.ngp;
    const neogeo = consoles.neogeo;
    assert.ok(ngp && neogeo, 'expected both ngp and neogeo consoles');
    assert.equal(ngp.ejsCore, 'ngp');
    assert.equal(neogeo.ejsCore, 'arcade');
    assert.notEqual(Boolean(ngp.biosRequired), Boolean(neogeo.biosRequired));
    assert.match(`${ngp.romHelp} ${(ngp.howto || []).join(' ')}`, /not.*arcade|handheld/i);
    assert.ok(ngp.fileAccept.includes('.ngp'));
    assert.ok(!neogeo.fileAccept.includes('.ngp'));
  });
});
