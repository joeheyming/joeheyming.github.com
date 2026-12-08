/**
 * AI Horde (Haidra) image generation adapter — sends prompts to volunteer
 * community GPUs via https://aihorde.net/api/v2/ using the anonymous API key
 * (no sign-up, no local model download).
 *
 * Prompts leave the user's device and are processed by third-party volunteer
 * workers.
 */

import { effectiveHordeApiKey, HORDE_ANON_KEY } from '../shared/horde-key.js';

export { HORDE_ANON_KEY };
export const HORDE_API_BASE = 'https://aihorde.net/api/v2';
export const HORDE_CLIENT_AGENT = 'joeheyming.github.io:1.0:imagine';

const POLL_INTERVAL_MS = 2000;
const MAX_WAIT_MS = 300000;

/**
 * Known SD 1.5 general-purpose models whose 512×512 k_euler cost stays within
 * AI Horde's free anonymous kudos budget. Passing unknown models risks picking
 * an SDXL/Flux/custom architecture whose multiplier triggers a 403 kudos error.
 */
const SAFE_SD15_MODELS = new Set([
  'Deliberate',
  'Deliberate 3.0',
  'PerfectDeliberate',
  'Dreamshaper',
  'DreamShaper',
  'Rev Animated',
  'AbsoluteReality',
  'Realistic Vision',
  'ICBINP',
  'EpicRealism',
  'Counterfeit',
  'Lyriel',
  'Ghibli Diffusion',
  'Midjourney PaintArt',
  'AIO Pixel Art',
  'iCoMix',
  'Anything v3',
  'Inkpunk Diffusion'
]);

export const DEFAULT_NEGATIVE_PROMPT =
  'lowres, blurry, bad anatomy, deformed, mutated, ugly, watermark, text, signature, cropped, out of frame, nsfw, nude';

/**
 * Append a negative prompt (using AI Horde's `###` separator) unless the user
 * already supplied one inline or explicitly cleared it.
 *
 * @param {string} prompt
 * @param {string} [negativePrompt]
 * @returns {string}
 */
export function formatHordeImagePrompt(prompt, negativePrompt = DEFAULT_NEGATIVE_PROMPT) {
  const trimmed = String(prompt || '').trim();
  if (!trimmed || trimmed.includes('###')) return trimmed;
  const neg = String(negativePrompt ?? '').trim();
  if (!neg) return trimmed;
  return `${trimmed} ### ${neg}`;
}

function createAbortError() {
  const err = new Error('Aborted');
  err.name = 'AbortError';
  return err;
}

/**
 * @param {number} ms
 * @param {AbortSignal} [signal]
 */
function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(createAbortError());
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve(undefined);
    }, ms);
    function onAbort() {
      clearTimeout(timer);
      reject(createAbortError());
    }
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * Convert a base64 string (with or without data URL prefix) to a Blob.
 *
 * @param {string} base64
 * @param {string} [mimeType]
 * @returns {Blob}
 */
export function base64ToBlob(base64, mimeType = 'image/webp') {
  const cleaned = base64.replace(/^data:[^;]+;base64,/, '');
  const binary = atob(cleaned);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mimeType });
}

/**
 * Pick a few fast, low-queue online image models from AI Horde so anonymous
 * requests don't get stuck behind the default `stable_diffusion` backlog.
 *
 * @param {typeof fetch} fetchImpl
 * @param {AbortSignal} [signal]
 * @returns {Promise<string[]>}
 */
export async function pickFastHordeImageModels(fetchImpl = globalThis.fetch, signal) {
  try {
    const res = await fetchImpl(`${HORDE_API_BASE}/status/models?type=image`, {
      headers: { 'Client-Agent': HORDE_CLIENT_AGENT },
      signal
    });
    if (!res.ok) return [];
    const list = await res.json();
    if (!Array.isArray(list)) return [];
    return list
      .filter(
        (m) =>
          m && typeof m.name === 'string' && Number(m.count) > 0 && SAFE_SD15_MODELS.has(m.name)
      )
      .sort((a, b) => {
        const etaDiff = (Number(a.eta) || 0) - (Number(b.eta) || 0);
        if (etaDiff !== 0) return etaDiff;
        const qDiff = (Number(a.queued) || 0) - (Number(b.queued) || 0);
        if (qDiff !== 0) return qDiff;
        return (Number(b.performance) || 0) - (Number(a.performance) || 0);
      })
      .slice(0, 10)
      .map((m) => m.name);
  } catch {
    return [];
  }
}

/**
 * Poll an existing AI Horde image generation job until completion and
 * download the resulting image.
 *
 * @param {{
 *   jobId: string,
 *   prompt: string,
 *   startedAt?: number,
 *   signal?: AbortSignal,
 *   onProgress?: (info: { progress: number, text: string }) => void,
 *   fetchImpl?: typeof fetch,
 *   pollIntervalMs?: number
 * }} opts
 * @returns {Promise<{
 *   blob: Blob,
 *   url: string,
 *   prompt: string,
 *   seed: number,
 *   modelId: string,
 *   timeMs: number
 * }>}
 */
export async function pollHordeImageJob({
  jobId,
  prompt,
  startedAt = Date.now(),
  signal,
  onProgress,
  fetchImpl = globalThis.fetch,
  pollIntervalMs = POLL_INTERVAL_MS
}) {
  const cancelJob = () => {
    void fetchImpl(`${HORDE_API_BASE}/generate/status/${encodeURIComponent(jobId)}`, {
      method: 'DELETE',
      headers: { apikey: effectiveHordeApiKey(), 'Client-Agent': HORDE_CLIENT_AGENT }
    }).catch(() => {});
  };

  const deadline = Date.now() + MAX_WAIT_MS;
  let initialWait = 0;

  try {
    while (Date.now() < deadline) {
      await sleep(pollIntervalMs, signal);

      const checkRes = await fetchImpl(
        `${HORDE_API_BASE}/generate/check/${encodeURIComponent(jobId)}`,
        {
          headers: { 'Client-Agent': HORDE_CLIENT_AGENT },
          signal
        }
      );

      if (!checkRes.ok) {
        throw new Error(`AI Horde status check failed (HTTP ${checkRes.status}).`);
      }

      const check = await checkRes.json();

      if (check.faulted) {
        throw new Error('AI Horde worker faulted while generating. Try again.');
      }
      if (check.is_possible === false) {
        throw new Error('No AI Horde image workers are currently available. Try again later.');
      }

      if (check.done) break;

      const waitTime = Number(check.wait_time) || 0;
      const queuePos = Number(check.queue_position) || 0;
      const processing = Number(check.processing) || 0;
      if (waitTime > initialWait) initialWait = waitTime;

      const progress = processing
        ? 0.75
        : initialWait > 0
        ? Math.max(0.1, Math.min(0.7, 1 - waitTime / initialWait))
        : 0.25;

      const text = processing
        ? 'Generating on a volunteer GPU…'
        : queuePos > 0
        ? `Queued on AI Horde (#${queuePos}${waitTime > 0 ? `, ~${waitTime}s` : ''})…`
        : `Waiting for an AI Horde worker${waitTime > 0 ? ` (~${waitTime}s)` : ''}…`;

      onProgress?.({ progress, text });
    }

    if (Date.now() >= deadline) {
      cancelJob();
      throw new Error('AI Horde timed out waiting for a volunteer worker.');
    }

    onProgress?.({ progress: 0.9, text: 'Downloading image…' });

    const statusRes = await fetchImpl(
      `${HORDE_API_BASE}/generate/status/${encodeURIComponent(jobId)}`,
      {
        headers: { 'Client-Agent': HORDE_CLIENT_AGENT },
        signal
      }
    );

    if (!statusRes.ok) {
      throw new Error(`AI Horde result fetch failed (HTTP ${statusRes.status}).`);
    }

    const status = await statusRes.json();
    const gen = Array.isArray(status.generations) ? status.generations[0] : null;
    if (!gen || !gen.img) {
      throw new Error('AI Horde returned an empty image.');
    }

    let blob;
    if (/^https?:\/\//i.test(gen.img)) {
      const imgRes = await fetchImpl(gen.img, { signal });
      if (!imgRes.ok) {
        throw new Error(`Failed to download generated image (HTTP ${imgRes.status}).`);
      }
      blob = await imgRes.blob();
    } else {
      blob = base64ToBlob(gen.img, 'image/webp');
    }

    const parsedSeed = Number.parseInt(String(gen.seed || ''), 10);
    return {
      blob,
      url: URL.createObjectURL(blob),
      prompt,
      seed: Number.isFinite(parsedSeed) ? parsedSeed : 0,
      modelId: typeof gen.model === 'string' && gen.model ? `horde:${gen.model}` : 'ai-horde',
      timeMs: Date.now() - startedAt
    };
  } catch (err) {
    if (err && /** @type {Error} */ (err).name === 'AbortError') {
      cancelJob();
    }
    throw err;
  }
}

/**
 * Submit an image generation job to AI Horde, poll until complete, and
 * return the generated image as a Blob + object URL.
 *
 * @param {{
 *   prompt: string,
 *   seed?: number,
 *   signal?: AbortSignal,
 *   onJobId?: (jobId: string) => void,
 *   onProgress?: (info: { progress: number, text: string }) => void,
 *   fetchImpl?: typeof fetch,
 *   pollIntervalMs?: number
 * }} opts
 * @returns {Promise<{
 *   blob: Blob,
 *   url: string,
 *   prompt: string,
 *   seed: number,
 *   modelId: string,
 *   timeMs: number
 * }>}
 */
export async function hordeGenerateImage({
  prompt,
  negativePrompt,
  seed,
  signal,
  onJobId,
  onProgress,
  fetchImpl = globalThis.fetch,
  pollIntervalMs = POLL_INTERVAL_MS
}) {
  if (signal?.aborted) throw createAbortError();
  const startedAt = Date.now();

  onProgress?.({ progress: 0.05, text: 'Submitting to AI Horde…' });

  /** @type {Record<string, any>} */
  const params = {
    width: 512,
    height: 512,
    steps: 20,
    cfg_scale: 7,
    karras: true,
    sampler_name: 'k_euler_a',
    n: 1
  };
  if (typeof seed === 'number' && Number.isFinite(seed)) {
    params.seed = String(Math.floor(seed));
  }

  const models = await pickFastHordeImageModels(fetchImpl, signal);
  const wirePrompt = formatHordeImagePrompt(prompt, negativePrompt);

  const submitRes = await fetchImpl(`${HORDE_API_BASE}/generate/async`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      apikey: effectiveHordeApiKey(),
      'Client-Agent': HORDE_CLIENT_AGENT
    },
    signal,
    body: JSON.stringify({
      prompt: wirePrompt,
      ...(models.length ? { models } : {}),
      nsfw: false,
      censor_nsfw: true,
      r2: false,
      params
    })
  });

  if (!submitRes.ok) {
    let detail = `HTTP ${submitRes.status}`;
    try {
      const errBody = await submitRes.json();
      if (errBody?.message) detail = errBody.message;
    } catch {
      /* ignore non-JSON body */
    }
    throw new Error(`AI Horde rejected request: ${detail}`);
  }

  const submitted = await submitRes.json();
  const jobId = submitted?.id;
  if (!jobId) {
    throw new Error('AI Horde did not return a job ID.');
  }
  onJobId?.(jobId);

  return pollHordeImageJob({
    jobId,
    prompt,
    startedAt,
    signal,
    onProgress,
    fetchImpl,
    pollIntervalMs
  });
}
