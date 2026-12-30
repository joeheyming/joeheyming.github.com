// Which kind of device is browsing, decided once per page.
//
//   window.deviceProfile = { kind, pointerOnly, source }
//   <html data-device="xr|touch|desktop">
//
// kind 'xr' is a VR headset browser (Meta Quest). Its controllers drive a
// laser pointer: clicks arrive as pointer events with pointerType 'mouse',
// the thumbstick scrolls with wheel events, and there is no keyboard and no
// Gamepad API. Pages give it on-screen controls instead of treating it as a
// TV (keys only) or a desktop (keyboard assumed).
//
// ?xr=1 forces the profile on a desktop browser for testing, ?xr=0 turns it
// off; either sticks for the tab session. Classic script, safe to load twice.
(function () {
  'use strict';

  var XR_UA_RE = /OculusBrowser|\bQuest\b|Pico Browser/i;
  var STORAGE_KEY = 'deviceProfile.xr';

  /**
   * @param {{ userAgent?: string, search?: string, stored?: string | null,
   *   matchMedia?: ((query: string) => { matches: boolean }) | null }} env
   * @returns {{ kind: 'xr' | 'touch' | 'desktop', pointerOnly: boolean,
   *   source: 'queryParam' | 'session' | 'userAgent' | 'media' | null }}
   */
  function detectDeviceProfile(env) {
    var params = new URLSearchParams(env.search || '');
    var forced = params.get('xr');
    var source = 'queryParam';
    if (forced !== '1' && forced !== '0') {
      forced = env.stored === '1' || env.stored === '0' ? env.stored : null;
      source = 'session';
    }
    if (forced === '1') return { kind: 'xr', pointerOnly: true, source: source };
    var xrOff = forced === '0';

    if (!xrOff && XR_UA_RE.test(env.userAgent || '')) {
      return { kind: 'xr', pointerOnly: true, source: 'userAgent' };
    }
    // A touch laptop has touch points but a fine primary pointer and a
    // keyboard, so only a coarse primary pointer counts as touch-first.
    var mm = env.matchMedia;
    if (mm && mm('(pointer: coarse)').matches) {
      return { kind: 'touch', pointerOnly: true, source: 'media' };
    }
    return { kind: 'desktop', pointerOnly: false, source: null };
  }

  function readStored() {
    try {
      return window.sessionStorage.getItem(STORAGE_KEY);
    } catch (_) {
      return null;
    }
  }

  function remember(search) {
    var value = new URLSearchParams(search || '').get('xr');
    if (value !== '1' && value !== '0') return;
    try {
      window.sessionStorage.setItem(STORAGE_KEY, value);
    } catch (_) {
      /* private mode: the override lasts for this page only */
    }
  }

  window.detectDeviceProfile = detectDeviceProfile;
  if (window.deviceProfile) return;

  var search = window.location.search || '';
  remember(search);
  var profile = detectDeviceProfile({
    userAgent: navigator.userAgent || '',
    search: search,
    stored: readStored(),
    matchMedia: typeof window.matchMedia === 'function' ? window.matchMedia.bind(window) : null
  });
  window.deviceProfile = profile;
  document.documentElement.dataset.device = profile.kind;
})();
