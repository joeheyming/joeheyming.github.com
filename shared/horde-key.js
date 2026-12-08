/**
 * Optional AI Horde API key, shared by /chat and /imagine (same origin).
 *
 * Without a key, requests go out as the anonymous key `0000000000`: lowest
 * queue priority, and image requests can hit the free kudos cap. A free
 * pseudonymous key from https://aihorde.net/register gets higher priority.
 *
 * The key lives only in this browser's localStorage and is sent only to
 * aihorde.net. There is no server.
 */

export const HORDE_KEY_STORAGE = 'heyming.horde.apiKey.v1';
export const HORDE_ANON_KEY = '0000000000';

/** @returns {string} the saved key, or '' when none is set. */
export function getHordeApiKey() {
  try {
    if (typeof localStorage === 'undefined') return '';
    const raw = localStorage.getItem(HORDE_KEY_STORAGE);
    return typeof raw === 'string' ? raw.trim() : '';
  } catch {
    return '';
  }
}

/** The key to send as `apikey`: the saved key, or the anonymous key. */
export function effectiveHordeApiKey() {
  return getHordeApiKey() || HORDE_ANON_KEY;
}

/**
 * Save a key, or clear it when given an empty string.
 *
 * @param {string} key
 */
export function setHordeApiKey(key) {
  const clean = String(key || '').trim();
  try {
    if (typeof localStorage === 'undefined') return;
    if (clean) {
      localStorage.setItem(HORDE_KEY_STORAGE, clean);
    } else {
      localStorage.removeItem(HORDE_KEY_STORAGE);
    }
  } catch {
    /* storage unavailable: the key simply isn't kept */
  }
}

/** @returns {'registered' | 'anonymous'} */
export function hordeKeyKind() {
  return getHordeApiKey() ? 'registered' : 'anonymous';
}

/**
 * Ask for a key with the browser's prompt dialog. Empty input on a page that
 * already has a key asks to remove it, so an accidental Enter keeps the key.
 *
 * @param {{ prompt?: (message: string, value?: string) => string | null,
 *           confirm?: (message: string) => boolean }} [dialogs]
 * @returns {'set' | 'cleared' | 'kept' | 'cancelled'}
 */
export function promptHordeApiKey(dialogs = {}) {
  const ask = dialogs.prompt ?? ((message) => window.prompt(message, ''));
  const ok = dialogs.confirm ?? ((message) => window.confirm(message));
  const hadKey = Boolean(getHordeApiKey());
  const entered = ask(
    'Optional: paste a free AI Horde API key (get one at aihorde.net/register). ' +
      'A key gets queue priority over the anonymous queue. It is stored only in this browser.' +
      (hadKey ? '\n\nLeave empty and press OK to remove the saved key.' : '')
  );
  if (entered === null) return 'cancelled';
  const clean = entered.trim();
  if (clean) {
    setHordeApiKey(clean);
    return 'set';
  }
  if (!hadKey) return 'cancelled';
  if (ok('Remove the saved AI Horde API key? Requests will use the anonymous queue.')) {
    setHordeApiKey('');
    return 'cleared';
  }
  return 'kept';
}

/**
 * Mask a key for display: keep the first 3 and last 2 characters.
 *
 * @param {string} key
 */
export function maskHordeApiKey(key) {
  if (!key) return '';
  if (key.length <= 6) return '•'.repeat(key.length);
  return `${key.slice(0, 3)}${'•'.repeat(Math.max(4, key.length - 5))}${key.slice(-2)}`;
}
