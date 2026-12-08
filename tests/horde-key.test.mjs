import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** Minimal in-memory localStorage so the shared module runs under node:test. */
function installFakeStorage() {
  const map = new Map();
  const storage = {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
    clear: () => map.clear()
  };
  Object.defineProperty(globalThis, 'localStorage', {
    value: storage,
    configurable: true,
    writable: true
  });
  return storage;
}

describe('shared horde key', () => {
  beforeEach(() => {
    installFakeStorage();
  });

  it('falls back to the anonymous key when none is saved', async () => {
    const mod = await import('../shared/horde-key.js');
    assert.equal(mod.getHordeApiKey(), '');
    assert.equal(mod.effectiveHordeApiKey(), mod.HORDE_ANON_KEY);
    assert.equal(mod.hordeKeyKind(), 'anonymous');
  });

  it('saves a trimmed key and clears it on empty input', async () => {
    const mod = await import('../shared/horde-key.js');
    mod.setHordeApiKey('  abc123XYZ  ');
    assert.equal(mod.getHordeApiKey(), 'abc123XYZ');
    assert.equal(mod.effectiveHordeApiKey(), 'abc123XYZ');
    assert.equal(mod.hordeKeyKind(), 'registered');
    mod.setHordeApiKey('   ');
    assert.equal(mod.getHordeApiKey(), '');
    assert.equal(mod.hordeKeyKind(), 'anonymous');
  });

  it('promptHordeApiKey saves, keeps on cancel, and asks before removing', async () => {
    const mod = await import('../shared/horde-key.js');

    assert.equal(mod.promptHordeApiKey({ prompt: () => null }), 'cancelled');
    assert.equal(mod.getHordeApiKey(), '');

    assert.equal(mod.promptHordeApiKey({ prompt: () => ' key-1 ' }), 'set');
    assert.equal(mod.getHordeApiKey(), 'key-1');

    // Empty input with a saved key: confirm first; "no" keeps the key.
    assert.equal(mod.promptHordeApiKey({ prompt: () => '', confirm: () => false }), 'kept');
    assert.equal(mod.getHordeApiKey(), 'key-1');

    assert.equal(mod.promptHordeApiKey({ prompt: () => '', confirm: () => true }), 'cleared');
    assert.equal(mod.getHordeApiKey(), '');
  });

  it('empty input with no saved key is a no-op', async () => {
    const mod = await import('../shared/horde-key.js');
    assert.equal(mod.promptHordeApiKey({ prompt: () => '' }), 'cancelled');
  });

  it('masks keys for display without leaking the middle', async () => {
    const mod = await import('../shared/horde-key.js');
    const masked = mod.maskHordeApiKey('abcdefghijkl');
    assert.ok(masked.startsWith('abc'));
    assert.ok(masked.endsWith('kl'));
    assert.ok(!masked.includes('defghi'));
  });

  it('chat and imagine adapters send the saved key as apikey', async () => {
    const mod = await import('../shared/horde-key.js');
    mod.setHordeApiKey('registered-key-42');

    const chat = await import('../chat/horde-adapter.js');
    const image = await import('../imagine/horde-adapter.js');

    const seen = [];
    /** @type {typeof fetch} */
    const fakeFetch = async (url, init = {}) => {
      seen.push({ url: String(url), headers: init.headers });
      if (String(url).endsWith('/generate/text/async')) {
        return /** @type {Response} */ ({
          ok: true,
          status: 202,
          json: async () => ({ id: 'j1' })
        });
      }
      return /** @type {Response} */ ({
        ok: true,
        status: 200,
        json: async () => ({ done: true, generations: [{ text: 'ok', model: 'm' }] })
      });
    };

    await chat.hordeChat({
      messages: [{ role: 'user', content: 'hi' }],
      fetchImpl: fakeFetch,
      pollIntervalMs: 1
    });
    const submit = seen.find((c) => c.url.endsWith('/generate/text/async'));
    assert.equal(/** @type {any} */ (submit?.headers)?.apikey, 'registered-key-42');

    assert.equal(typeof image.hordeGenerateImage, 'function');
  });

  it('module is used by both adapters and both pages', () => {
    for (const file of ['chat/horde-adapter.js', 'imagine/horde-adapter.js']) {
      const src = readFileSync(path.join(ROOT, file), 'utf8');
      assert.match(src, /from '\.\.\/shared\/horde-key\.js'/);
      assert.doesNotMatch(src, /apikey: HORDE_ANON_KEY/);
    }
    assert.match(readFileSync(path.join(ROOT, 'chat/index.html'), 'utf8'), /id="chat-horde-key"/);
    assert.match(
      readFileSync(path.join(ROOT, 'imagine/index.html'), 'utf8'),
      /id="imagine-horde-key"/
    );
  });
});
