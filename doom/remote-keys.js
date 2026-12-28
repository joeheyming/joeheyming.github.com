// UZDoom — TV remote keys → engine keys.
//
// Android WebView delivers a TV remote's OK, Back and D-pad as trusted
// key events with the right `key` and `keyCode` but an empty `code`:
// remotes (and `adb shell input keyevent`) carry no keyboard scancode.
// SDL maps keys by `code`, so the engine dropped every remote press and
// "New Game" never opened. While the engine runs, swallow such an event
// and send one that carries the code. The unhandled original would also
// let the WebView's spatial navigation move focus off the canvas.

import { UZDoomLifecycle } from './lifecycle.js';

export const REMOTE_KEYS = {
  Enter: { code: 'Enter', keyCode: 13 },
  Escape: { code: 'Escape', keyCode: 27 },
  ' ': { code: 'Space', keyCode: 32 },
  ArrowUp: { code: 'ArrowUp', keyCode: 38 },
  ArrowDown: { code: 'ArrowDown', keyCode: 40 },
  ArrowLeft: { code: 'ArrowLeft', keyCode: 37 },
  ArrowRight: { code: 'ArrowRight', keyCode: 39 }
};

const CONTROL_TAGS = new Set(['BUTTON', 'A', 'INPUT', 'SELECT', 'TEXTAREA', 'SUMMARY']);

/**
 * The binding to forward for a code-less key, or null to leave it alone.
 * @param {{ isTrusted: boolean, code: string, key: string, target: EventTarget | null }} event
 * @param {boolean} running
 */
export function remoteBinding(event, running) {
  if (!running || !event.isTrusted || event.code) return null;
  const binding = REMOTE_KEYS[event.key];
  if (!binding) return null;
  const target = /** @type {HTMLElement | null} */ (event.target);
  if (target && (CONTROL_TAGS.has(target.tagName) || target.isContentEditable)) return null;
  return binding;
}

function engineRunning() {
  return !!(UZDoomLifecycle && UZDoomLifecycle.isRunning());
}

function forward(event) {
  const binding = remoteBinding(event, engineRunning());
  if (!binding) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  const synthetic = new KeyboardEvent(event.type, {
    key: event.key,
    code: binding.code,
    bubbles: true,
    cancelable: true,
    composed: true
  });
  try {
    Object.defineProperty(synthetic, 'keyCode', { value: binding.keyCode });
    Object.defineProperty(synthetic, 'which', { value: binding.keyCode });
  } catch (_e) {
    /* `code` is what SDL reads */
  }
  const canvas = document.getElementById('canvas');
  (canvas || window).dispatchEvent(synthetic);
}

window.addEventListener('keydown', forward, true);
window.addEventListener('keyup', forward, true);
