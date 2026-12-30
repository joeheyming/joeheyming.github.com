// Touch for the PSP player (ppsspp-player.js). Two parts:
//
// - An on-screen pad (D-pad, analog stick, face buttons, L/R, Select/Start)
//   on touch devices. A thumb can slide from one button to the next.
// - Drag-aim on the game screen: a drag pushes the analog stick from where the
//   finger landed, and a quick tap presses Cross. Games built around dragging
//   (Angry Birds' slingshot) read the stick.
//
// Public surface: window.ppssppTouch.install({ host, canvas, showPad, onChange })
(function () {
  'use strict';

  const shared = window.ppssppShared;
  const B = shared.BUTTONS;
  // Full stick push after this many pixels of drag on the game screen.
  const AIM_RADIUS = 90;
  // Less movement than this on release, sooner than TAP_MS, is a tap.
  const TAP_SLOP = 12;
  const TAP_MS = 500;
  const TAP_HOLD_MS = 80;

  const PAD = [
    ['l', 'L', 'psp-touch-l'],
    ['r', 'R', 'psp-touch-r'],
    ['up', '▲', 'psp-touch-up'],
    ['down', '▼', 'psp-touch-down'],
    ['left', '◀', 'psp-touch-left'],
    ['right', '▶', 'psp-touch-right'],
    ['triangle', '△', 'psp-touch-triangle'],
    ['circle', '○', 'psp-touch-circle'],
    ['cross', '✕', 'psp-touch-cross'],
    ['square', '□', 'psp-touch-square'],
    ['select', 'Select', 'psp-touch-select'],
    ['start', 'Start', 'psp-touch-start']
  ];

  /** On a touch device, not the TV shell (its remote and pad drive the game). */
  function wantsPad() {
    if (window.__WATCH_TV__ === true) return false;
    // A VR headset's laser is a mouse with no keyboard behind it.
    if (window.deviceProfile && window.deviceProfile.kind === 'xr') return true;
    return Number(navigator.maxTouchPoints) > 0;
  }

  /**
   * @param {{ host: HTMLElement, canvas: HTMLElement, showPad?: boolean,
   *   onChange: (input: { mask: number, x: number, y: number }) => void }} opts
   */
  function install(opts) {
    const host = opts.host;
    const canvas = opts.canvas;
    const doc = host.ownerDocument;
    const view = doc.defaultView || window;
    /** @type {Map<number, { kind: 'button', name: string | null } | { kind: 'stick' } | { kind: 'aim', x: number, y: number, at: number, travelled: number }>} */
    const pointers = new Map();
    let stick = { x: 0, y: 0 };
    let aim = { x: 0, y: 0 };
    let tapMask = 0;
    let last = '0,0,0';

    function state() {
      let mask = tapMask;
      for (const p of pointers.values()) {
        if (p.kind === 'button' && p.name) mask |= B[p.name];
      }
      const push = stick.x || stick.y ? stick : aim;
      return { mask, x: push.x, y: push.y };
    }

    function changed() {
      const s = state();
      const key = s.mask + ',' + s.x + ',' + s.y;
      if (key === last) return;
      last = key;
      opts.onChange(s);
      for (const el of buttons) {
        el.classList.toggle('is-pressed', (s.mask & B[el.dataset.btn]) !== 0);
      }
    }

    /** @param {PointerEvent} ev */
    function capture(ev) {
      const target = /** @type {Element} */ (ev.target);
      if (target && typeof target.setPointerCapture === 'function') {
        try {
          target.setPointerCapture(ev.pointerId);
        } catch (err) {
          // Moves still reach the host without capture.
        }
      }
    }

    /** @param {number} x @param {number} y @returns {string | null} */
    function buttonAt(x, y) {
      const el = typeof doc.elementFromPoint === 'function' ? doc.elementFromPoint(x, y) : null;
      const btn = el && el.closest ? el.closest('[data-btn]') : null;
      return btn && pad && pad.contains(btn) ? btn.dataset.btn : null;
    }

    /** @param {PointerEvent} ev */
    function aimStick(ev) {
      const box = stickEl ? stickEl.getBoundingClientRect() : null;
      const radius = box && box.width ? box.width / 2 : 50;
      const cx = box && box.width ? box.left + box.width / 2 : ev.clientX;
      const cy = box && box.height ? box.top + box.height / 2 : ev.clientY;
      stick = shared.stickFromDrag(ev.clientX - cx, ev.clientY - cy, radius);
      if (nub) {
        nub.style.transform =
          'translate(' +
          (stick.x / shared.AXIS_MAX) * radius * 0.6 +
          'px, ' +
          (stick.y / shared.AXIS_MAX) * radius * 0.6 +
          'px)';
      }
    }

    /** @param {PointerEvent} ev */
    function down(ev) {
      if (pointers.has(ev.pointerId)) return;
      if (ev.pointerType === 'mouse' && ev.button !== 0) return;
      const target = /** @type {Element} */ (ev.target);
      const btn = target && target.closest ? target.closest('[data-btn]') : null;
      if (btn && pad && pad.contains(btn)) {
        pointers.set(ev.pointerId, { kind: 'button', name: btn.dataset.btn });
      } else if (stickEl && target && stickEl.contains(target)) {
        pointers.set(ev.pointerId, { kind: 'stick' });
        aimStick(ev);
      } else if (target === canvas) {
        if ([...pointers.values()].some((p) => p.kind === 'aim')) return;
        pointers.set(ev.pointerId, {
          kind: 'aim',
          x: ev.clientX,
          y: ev.clientY,
          at: Date.now(),
          travelled: 0
        });
      } else {
        return;
      }
      if (ev.cancelable) ev.preventDefault();
      capture(ev);
      changed();
    }

    /** @param {PointerEvent} ev */
    function move(ev) {
      const p = pointers.get(ev.pointerId);
      if (!p) return;
      if (ev.cancelable) ev.preventDefault();
      if (p.kind === 'button') {
        const name = buttonAt(ev.clientX, ev.clientY);
        if (name) p.name = name;
      } else if (p.kind === 'stick') {
        aimStick(ev);
      } else {
        const dx = ev.clientX - p.x;
        const dy = ev.clientY - p.y;
        p.travelled = Math.max(p.travelled, Math.hypot(dx, dy));
        aim = shared.stickFromDrag(dx, dy, AIM_RADIUS);
      }
      changed();
    }

    /** @param {PointerEvent} ev */
    function up(ev) {
      const p = pointers.get(ev.pointerId);
      if (!p) return;
      pointers.delete(ev.pointerId);
      if (ev.cancelable) ev.preventDefault();
      if (p.kind === 'stick') {
        stick = { x: 0, y: 0 };
        if (nub) nub.style.transform = '';
      } else if (p.kind === 'aim') {
        aim = { x: 0, y: 0 };
        const quick = Date.now() - p.at <= TAP_MS;
        if (ev.type === 'pointerup' && quick && p.travelled < TAP_SLOP) {
          tapMask = B.cross;
          view.setTimeout(() => {
            tapMask = 0;
            changed();
          }, TAP_HOLD_MS);
        }
      }
      changed();
    }

    function releaseAll() {
      pointers.clear();
      stick = { x: 0, y: 0 };
      aim = { x: 0, y: 0 };
      tapMask = 0;
      if (nub) nub.style.transform = '';
      changed();
    }

    /** @type {HTMLElement | null} */
    let pad = null;
    /** @type {HTMLElement | null} */
    let stickEl = null;
    /** @type {HTMLElement | null} */
    let nub = null;
    /** @type {HTMLElement[]} */
    const buttons = [];
    const showPad = opts.showPad === undefined ? wantsPad() : opts.showPad;
    if (showPad) {
      pad = doc.createElement('div');
      pad.className = 'psp-touch';
      pad.setAttribute('aria-hidden', 'true');
      for (const [name, label, cls] of PAD) {
        const el = doc.createElement('div');
        el.className = 'psp-touch-btn ' + cls;
        el.dataset.btn = name;
        el.textContent = label;
        pad.appendChild(el);
        buttons.push(el);
      }
      stickEl = doc.createElement('div');
      stickEl.className = 'psp-touch-stick';
      nub = doc.createElement('div');
      nub.className = 'psp-touch-nub';
      stickEl.appendChild(nub);
      pad.appendChild(stickEl);
      host.appendChild(pad);
    }

    /** @param {Event} ev */
    function noMenu(ev) {
      if (pad && pad.contains(/** @type {Node} */ (ev.target))) ev.preventDefault();
    }

    const active = { capture: true, passive: false };
    host.style.touchAction = 'none';
    canvas.style.touchAction = 'none';
    host.addEventListener('pointerdown', down, active);
    host.addEventListener('pointermove', move, active);
    host.addEventListener('pointerup', up, active);
    host.addEventListener('pointercancel', up, active);
    host.addEventListener('contextmenu', noMenu);
    view.addEventListener('blur', releaseAll);

    function destroy() {
      host.removeEventListener('pointerdown', down, active);
      host.removeEventListener('pointermove', move, active);
      host.removeEventListener('pointerup', up, active);
      host.removeEventListener('pointercancel', up, active);
      host.removeEventListener('contextmenu', noMenu);
      view.removeEventListener('blur', releaseAll);
      if (pad) pad.remove();
    }

    return { state, releaseAll, destroy, pad };
  }

  window.ppssppTouch = { install, wantsPad };
})();
