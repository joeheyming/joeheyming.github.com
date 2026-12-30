// shared/device-profile.js decides once per page whether this is a VR
// headset (laser pointer only), a touch-first device, or a desktop. The
// emulator's lean-back TV mode and the /diag/ probe read the same answer.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { appWindow, loadClassic, readSource } from './load-app-script.mjs';

const QUEST_UA =
  'Mozilla/5.0 (X11; Linux x86_64; Quest 3) AppleWebKit/537.36 (KHTML, like Gecko) OculusBrowser/35.2.0.4.65 SamsungBrowser/4.0 Chrome/126.0.6478.188 VR Safari/537.36';
const BRAVIA_UA =
  'Mozilla/5.0 (Linux; Andr0id 12; BRAVIA 4K VH2 Build/STT1.211025.001.Z4) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36';
const PS5_UA =
  'Mozilla/5.0 (PlayStation; PlayStation 5/9.00) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/15.4 Safari/605.1.15';
const MAC_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';

const fine = () => ({ matches: false });
const coarse = (q) => ({ matches: q === '(pointer: coarse)' });

function detector() {
  const window = appWindow('<!doctype html><body></body>');
  loadClassic(window, 'shared/device-profile.js');
  return window.detectDeviceProfile;
}

describe('detectDeviceProfile', () => {
  const detect = detector();

  it('treats Meta Quest Browser as a pointer-only headset', () => {
    assert.deepEqual(
      { ...detect({ userAgent: QUEST_UA, matchMedia: fine }) },
      {
        kind: 'xr',
        pointerOnly: true,
        source: 'userAgent'
      }
    );
  });

  it('leaves TVs, consoles and desktops out of xr', () => {
    for (const ua of [BRAVIA_UA, PS5_UA, MAC_UA]) {
      assert.equal(detect({ userAgent: ua, matchMedia: fine }).kind, 'desktop', ua);
    }
  });

  it('calls a coarse primary pointer touch, but not a touch laptop', () => {
    assert.equal(detect({ userAgent: MAC_UA, matchMedia: coarse }).kind, 'touch');
    assert.equal(detect({ userAgent: MAC_UA, matchMedia: fine }).kind, 'desktop');
  });

  it('?xr=1 forces the headset profile and ?xr=0 turns it off', () => {
    assert.equal(detect({ userAgent: MAC_UA, search: '?xr=1', matchMedia: fine }).kind, 'xr');
    assert.equal(
      detect({ userAgent: QUEST_UA, search: '?xr=0', matchMedia: fine }).kind,
      'desktop'
    );
  });

  it('a stored override lasts for the session', () => {
    const forced = detect({ userAgent: MAC_UA, stored: '1', matchMedia: fine });
    assert.deepEqual({ ...forced }, { kind: 'xr', pointerOnly: true, source: 'session' });
  });
});

describe('device profile on a page', () => {
  it('sets window.deviceProfile and html[data-device] from ?xr=1, and remembers it', () => {
    const window = appWindow('<!doctype html><body></body>', {
      url: 'https://joeheyming.github.io/doom/?xr=1'
    });
    loadClassic(window, 'shared/device-profile.js');
    assert.equal(window.deviceProfile.kind, 'xr');
    assert.equal(window.document.documentElement.dataset.device, 'xr');
    assert.equal(window.sessionStorage.getItem('deviceProfile.xr'), '1');
  });
});

describe('emulator lean-back mode', () => {
  function leanback(url, userAgent) {
    const window = appWindow('<!doctype html><body></body>', { url });
    Object.defineProperty(window.navigator, 'userAgent', { value: userAgent });
    loadClassic(window, 'shared/device-profile.js', 'emulator/leanback.js');
    return window;
  }

  it('keeps a Quest in web mode with pointer modality', () => {
    const window = leanback('https://joeheyming.github.io/emulator/', QUEST_UA);
    assert.equal(window.emulatorLeanback.isTv, false);
    assert.equal(window.document.documentElement.dataset.mode, 'web');
    assert.equal(window.document.documentElement.dataset.modality, 'pointer');
  });

  it('still puts a Bravia in TV mode', () => {
    const window = leanback('https://joeheyming.github.io/emulator/', BRAVIA_UA);
    assert.equal(window.emulatorLeanback.isTv, true);
  });

  it('?tv=1 still wins on a headset', () => {
    const window = leanback('https://joeheyming.github.io/emulator/?tv=1', QUEST_UA);
    assert.equal(window.emulatorLeanback.isTv, true);
  });
});

describe('/diag/ probe', () => {
  it('reports pointer media queries, XR support, and has two hold pads', async () => {
    const html = readSource('diag/index.html').replace(/<script[\s\S]*?<\/script>/g, '');
    const window = appWindow(html, { url: 'https://joeheyming.github.io/diag/' });
    window.matchMedia = (q) => ({ matches: q === '(pointer: fine)' || q === '(hover: hover)' });
    Object.defineProperty(window.navigator, 'xr', {
      value: { isSessionSupported: () => Promise.resolve(true) }
    });
    window.requestAnimationFrame = () => 0;
    window.HTMLCanvasElement.prototype.getContext = () => null;
    loadClassic(window, 'diag/index.js');
    // diag waits for the parser's own DOMContentLoaded; then let the XR promise settle.
    await new Promise((resolve) => window.addEventListener('DOMContentLoaded', resolve));
    await new Promise((resolve) => setTimeout(resolve, 0));

    const rows = {};
    for (const k of window.document.querySelectorAll('#engine .k')) {
      rows[k.textContent] = k.nextElementSibling.textContent;
    }
    assert.equal(rows['(pointer)'], 'fine');
    assert.equal(rows['(hover)'], 'hover');
    assert.equal(rows['navigator.xr'], 'true');
    assert.equal(rows['immersive-vr'], 'true');
    assert.equal(window.document.querySelectorAll('.hold-pad').length, 2);
  });
});
