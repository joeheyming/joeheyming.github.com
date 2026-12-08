import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { IMAGE_MODELS, IMAGINE_DEFAULT_MODEL } from '../imagine/diffusion-adapter.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

describe('imagine models', () => {
  it('offers Janus-Pro by default and SD-Turbo with a seed', () => {
    assert.equal(IMAGINE_DEFAULT_MODEL, 'janus-pro-1b');
    assert.deepEqual(Object.keys(IMAGE_MODELS), ['janus-pro-1b', 'sd-turbo']);
    assert.equal(IMAGE_MODELS['janus-pro-1b'].supportsSeed, false);
    assert.equal(IMAGE_MODELS['janus-pro-1b'].sizePx, 384);
    assert.equal(IMAGE_MODELS['sd-turbo'].supportsSeed, true);
    assert.equal(IMAGE_MODELS['sd-turbo'].supportsImage, true);
    assert.equal(IMAGE_MODELS['janus-pro-1b'].supportsImage, false);
    assert.equal(IMAGE_MODELS['sd-turbo'].sizePx, 512);
    assert.equal(IMAGE_MODELS['sd-turbo'].runtime, 'web-txt2img');
  });

  it('hides the seed controls until a seed-capable model is selected', () => {
    const html = readFileSync(path.join(ROOT, 'imagine/index.html'), 'utf8');
    assert.match(html, /id="imagine-model"/);
    assert.match(html, /id="imagine-seed-label"[\s\S]*?hidden/);
    assert.match(html, /id="imagine-seed-random"[\s\S]*?hidden/);
    const js = readFileSync(path.join(ROOT, 'imagine/index.js'), 'utf8');
    assert.match(js, /els\.seedLabel\.hidden = !info\.supportsSeed/);
    assert.match(html, /id="imagine-source"[\s\S]*?hidden/);
    assert.match(js, /els\.source\.hidden = !info\.supportsImage/);
    assert.match(html, /id="imagine-use-source-btn"/);
    assert.match(js, /els\.useSourceBtn\.addEventListener\('click', useCurrentAsSource\)/);
  });

  it('renders the AI Horde provider selector defaulting to horde', () => {
    const html = readFileSync(path.join(ROOT, 'imagine/index.html'), 'utf8');
    assert.match(html, /id="imagine-provider"/);
    assert.match(html, /value="horde" selected/);
    assert.match(html, /value="local"/);
  });

  it('submits, polls, and fetches an image from AI Horde', async () => {
    const { hordeGenerateImage, HORDE_ANON_KEY } = await import('../imagine/horde-adapter.js');
    const calls = [];
    let checkCount = 0;

    /** @type {typeof fetch} */
    const fakeFetch = async (url, init = {}) => {
      const s = String(url);
      calls.push({ url: s, method: init.method || 'GET', headers: init.headers });
      if (s.includes('/status/models')) {
        return /** @type {Response} */ ({
          ok: true,
          status: 200,
          json: async () => [{ name: 'Deliberate', count: 2, performance: 500, eta: 0, queued: 0 }]
        });
      }
      if (s.endsWith('/generate/async')) {
        return /** @type {Response} */ ({
          ok: true,
          status: 202,
          json: async () => ({ id: 'img-job-1' })
        });
      }
      if (s.includes('/generate/check/')) {
        checkCount += 1;
        return /** @type {Response} */ ({
          ok: true,
          status: 200,
          json: async () =>
            checkCount === 1
              ? { done: false, queue_position: 3, wait_time: 10, processing: 0, is_possible: true }
              : { done: true, is_possible: true }
        });
      }
      if (s.includes('/generate/status/')) {
        return /** @type {Response} */ ({
          ok: true,
          status: 200,
          json: async () => ({
            done: true,
            generations: [
              {
                img: 'https://r2.example/test.webp',
                seed: '42',
                model: 'Deliberate'
              }
            ]
          })
        });
      }
      return /** @type {Response} */ ({
        ok: true,
        status: 200,
        blob: async () => new Blob([new Uint8Array([1, 2, 3])], { type: 'image/webp' })
      });
    };

    const result = await hordeGenerateImage({
      prompt: 'a cozy cabin',
      seed: 42,
      fetchImpl: fakeFetch,
      pollIntervalMs: 1
    });

    assert.equal(result.prompt, 'a cozy cabin');
    assert.equal(result.seed, 42);
    assert.equal(result.modelId, 'horde:Deliberate');
    assert.equal(result.blob.size, 3);
    const submitCall = calls.find((c) => c.url.endsWith('/generate/async'));
    assert.equal(/** @type {any} */ (submitCall?.headers)?.apikey, HORDE_ANON_KEY);
    URL.revokeObjectURL(result.url);
  });

  it('renders session controls in imagine/index.html', () => {
    const html = readFileSync(path.join(ROOT, 'imagine/index.html'), 'utf8');
    assert.match(html, /id="imagine-session-select"/);
    assert.match(html, /id="imagine-session-new"/);
    assert.match(html, /id="imagine-session-rename"/);
    assert.match(html, /id="imagine-session-delete"/);
  });
});
