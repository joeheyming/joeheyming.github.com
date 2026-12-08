/**
 * AI Horde (Haidra) adapter — sends chat turns to volunteer community GPUs
 * via https://aihorde.net/api/v2/ using the anonymous API key (no sign-up).
 *
 * Prompts leave the user's device and are processed by third-party volunteer
 * workers. Responses are async (submit + poll), not token-streamed.
 */

import { effectiveHordeApiKey, HORDE_ANON_KEY } from '../shared/horde-key.js';

export { HORDE_ANON_KEY };
export const HORDE_API_BASE = 'https://aihorde.net/api/v2';
export const HORDE_CLIENT_AGENT = 'joeheyming.github.io:1.0:chat';

const POLL_INTERVAL_MS = 2000;
const MAX_WAIT_MS = 180000;

export const HORDE_STOP_SEQUENCES = ['\nUser:', '\nSystem:', '</s>', '<|im_end|>', '<|eot_id|>'];

/**
 * Format OpenAI-style chat messages into a single KoboldAI-compatible prompt
 * string for AI Horde's text generation endpoint.
 *
 * @param {Array<{ role: string, content: string }>} messages
 * @returns {string}
 */
export function formatMessagesForHorde(messages) {
  /** @type {string[]} */
  const parts = [];
  for (const msg of messages) {
    if (!msg || typeof msg.content !== 'string') continue;
    const content = msg.content.trim();
    if (!content) continue;
    if (msg.role === 'system') {
      parts.push(`System: ${content}`);
    } else if (msg.role === 'user') {
      parts.push(`User: ${content}`);
    } else if (msg.role === 'assistant') {
      parts.push(`Assistant: ${content}`);
    }
  }
  parts.push('Assistant:');
  return parts.join('\n\n');
}

/**
 * Strip any trailing stop sequence that a worker included in its output.
 *
 * @param {string} text
 * @returns {string}
 */
export function cleanHordeOutput(text) {
  let out = String(text || '');
  for (const stop of HORDE_STOP_SEQUENCES) {
    const idx = out.indexOf(stop);
    if (idx !== -1) {
      out = out.slice(0, idx);
    }
  }
  return out.trim();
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

function createAbortError() {
  const err = new Error('Aborted');
  err.name = 'AbortError';
  return err;
}

/**
 * Poll an existing AI Horde text job until completion.
 *
 * @param {{
 *   jobId: string,
 *   signal?: AbortSignal,
 *   onStatus?: (status: {
 *     queuePosition: number,
 *     waitTime: number,
 *     processing: number,
 *     waiting: number
 *   }) => void,
 *   fetchImpl?: typeof fetch,
 *   pollIntervalMs?: number
 * }} opts
 * @returns {Promise<{ content: string, model: string }>}
 */
export async function pollHordeJob({
  jobId,
  signal,
  onStatus,
  fetchImpl = globalThis.fetch,
  pollIntervalMs = POLL_INTERVAL_MS
}) {
  const cancelJob = () => {
    void fetchImpl(`${HORDE_API_BASE}/generate/text/status/${encodeURIComponent(jobId)}`, {
      method: 'DELETE',
      headers: { apikey: effectiveHordeApiKey(), 'Client-Agent': HORDE_CLIENT_AGENT }
    }).catch(() => {});
  };

  const deadline = Date.now() + MAX_WAIT_MS;

  try {
    while (Date.now() < deadline) {
      await sleep(pollIntervalMs, signal);

      const statusRes = await fetchImpl(
        `${HORDE_API_BASE}/generate/text/status/${encodeURIComponent(jobId)}`,
        {
          headers: { 'Client-Agent': HORDE_CLIENT_AGENT },
          signal
        }
      );

      if (!statusRes.ok) {
        throw new Error(`AI Horde status check failed (HTTP ${statusRes.status}).`);
      }

      const status = await statusRes.json();

      if (status.faulted) {
        throw new Error('AI Horde worker faulted while generating a reply. Try again.');
      }
      if (status.is_possible === false) {
        throw new Error('No AI Horde text workers are currently available. Try again later.');
      }

      if (status.done) {
        const gen = Array.isArray(status.generations) ? status.generations[0] : null;
        const content = cleanHordeOutput(gen?.text || '');
        if (!content) {
          throw new Error('AI Horde returned an empty reply.');
        }
        return {
          content,
          model: typeof gen?.model === 'string' ? gen.model : ''
        };
      }

      onStatus?.({
        queuePosition: Number(status.queue_position) || 0,
        waitTime: Number(status.wait_time) || 0,
        processing: Number(status.processing) || 0,
        waiting: Number(status.waiting) || 0
      });
    }

    cancelJob();
    throw new Error('AI Horde timed out waiting for a volunteer worker.');
  } catch (err) {
    if (err && /** @type {Error} */ (err).name === 'AbortError') {
      cancelJob();
    }
    throw err;
  }
}

/**
 * Submit a chat turn to AI Horde and poll until a volunteer worker completes it.
 *
 * @param {{
 *   messages: Array<{ role: string, content: string }>,
 *   signal?: AbortSignal,
 *   onJobId?: (jobId: string) => void,
 *   onStatus?: (status: {
 *     queuePosition: number,
 *     waitTime: number,
 *     processing: number,
 *     waiting: number
 *   }) => void,
 *   fetchImpl?: typeof fetch,
 *   pollIntervalMs?: number
 * }} opts
 * @returns {Promise<{ content: string, model: string }>}
 */
export async function hordeChat({
  messages,
  signal,
  onJobId,
  onStatus,
  fetchImpl = globalThis.fetch,
  pollIntervalMs = POLL_INTERVAL_MS
}) {
  if (signal?.aborted) throw createAbortError();

  const prompt = formatMessagesForHorde(messages);
  const headers = {
    'Content-Type': 'application/json',
    apikey: effectiveHordeApiKey(),
    'Client-Agent': HORDE_CLIENT_AGENT
  };

  const submitRes = await fetchImpl(`${HORDE_API_BASE}/generate/text/async`, {
    method: 'POST',
    headers,
    signal,
    body: JSON.stringify({
      prompt,
      params: {
        max_context_length: 2048,
        max_length: 300,
        temperature: 0.7,
        top_p: 0.9,
        stop_sequence: HORDE_STOP_SEQUENCES
      }
    })
  });

  if (!submitRes.ok) {
    let detail = `HTTP ${submitRes.status}`;
    try {
      const errBody = await submitRes.json();
      if (errBody?.message) detail = errBody.message;
    } catch {
      /* ignore non-JSON error body */
    }
    throw new Error(`AI Horde rejected request: ${detail}`);
  }

  const submitted = await submitRes.json();
  const jobId = submitted?.id;
  if (!jobId) {
    throw new Error('AI Horde did not return a job ID.');
  }
  onJobId?.(jobId);

  return pollHordeJob({ jobId, signal, onStatus, fetchImpl, pollIntervalMs });
}
