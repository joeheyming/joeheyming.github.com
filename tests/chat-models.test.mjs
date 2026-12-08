import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const QWEN = 'Qwen3-4B-q4f16_1-MLC';

describe('chat model catalog', () => {
  it('uses Qwen3 4B with thinking disabled and no model picker', async () => {
    const {
      CHAT_MODELS,
      WEBLLM_DEFAULT_MODEL,
      WEBLLM_MODULE_URL,
      getChatModel,
      buildCompletionBody
    } = await import('../chat/webllm-adapter.js');
    assert.equal(WEBLLM_DEFAULT_MODEL, QWEN);
    assert.match(WEBLLM_MODULE_URL, /web-llm@0\.2\.84/);
    assert.deepEqual(Object.keys(CHAT_MODELS), [QWEN]);
    assert.equal(getChatModel(WEBLLM_DEFAULT_MODEL).lowResource, true);
    assert.equal(getChatModel(WEBLLM_DEFAULT_MODEL).disableThinking, true);
    assert.equal(getChatModel('missing-id').id, WEBLLM_DEFAULT_MODEL);
    assert.deepEqual(
      buildCompletionBody(QWEN, { messages: [{ role: 'user', content: 'hi' }] }).extra_body,
      { enable_thinking: false }
    );

    const html = readFileSync(path.join(ROOT, 'chat/index.html'), 'utf8');
    assert.doesNotMatch(html, /id="chat-model"/);
    assert.doesNotMatch(html, /Llama-3\.2-3B/);
    assert.doesNotMatch(html, /Hermes-3-Llama/);
    assert.match(html, /Qwen3 4B/);
    assert.match(html, /name="robots" content="index, follow"/);
    assert.doesNotMatch(html, /can launch apps/);
  });

  it('strips think blocks, including a tag split across chunks', async () => {
    const { createThinkFilter } = await import('../chat/webllm-adapter.js');
    const filter = createThinkFilter();
    assert.equal(filter.push('Hello '), 'Hello ');
    assert.equal(filter.push('<thi'), '');
    assert.equal(filter.push('nk>secret</thi'), '');
    assert.equal(filter.push('nk> there'), ' there');
    assert.equal(filter.flush(), '');

    const whole = createThinkFilter();
    assert.equal(whole.push('<think>\n\n</think>\n\nAnswer.'), 'Answer.');
    assert.equal(whole.flush(), '');
  });
});

describe('chat storage model flags', () => {
  beforeEach(() => {
    const { window } = new JSDOM('', { url: 'https://joeheyming.github.io/chat/' });
    Object.defineProperty(globalThis, 'localStorage', {
      value: window.localStorage,
      configurable: true
    });
    globalThis.localStorage.clear();
  });

  it('does not treat a legacy Hermes install as Qwen3', async () => {
    const { hasInstalledModel, markModelInstalled } = await import('../chat/storage.js');
    globalThis.localStorage.setItem('heyming.chat.modelInstalled.v2.hermes3-8b', '1');
    assert.equal(hasInstalledModel('Hermes-3-Llama-3.1-8B-q4f16_1-MLC'), true);
    assert.equal(hasInstalledModel(QWEN), false);

    markModelInstalled(QWEN);
    assert.equal(hasInstalledModel(QWEN), true);
  });

  it('persists provider selection and defaults to horde', async () => {
    const { loadProvider, saveProvider } = await import('../chat/storage.js');
    assert.equal(loadProvider(), 'horde');
    saveProvider('local');
    assert.equal(loadProvider(), 'local');
    saveProvider('horde');
    assert.equal(loadProvider(), 'horde');
  });

  it('creates, renames, deletes chat sessions and persists pending Horde jobs', async () => {
    const {
      createSession,
      loadSessions,
      renameSession,
      deleteSession,
      saveSessionMessages,
      savePendingHordeJob,
      loadPendingHordeJob,
      clearPendingHordeJob
    } = await import('../chat/storage.js');

    const s1 = createSession();
    saveSessionMessages(s1.id, [{ role: 'user', content: 'Explain quantum computing' }]);
    assert.equal(loadSessions()[0].title, 'Explain quantum computing');

    renameSession(s1.id, 'Quantum notes');
    assert.equal(loadSessions()[0].title, 'Quantum notes');

    savePendingHordeJob({ sessionId: s1.id, jobId: 'job-99', startedAt: Date.now() });
    assert.equal(loadPendingHordeJob()?.jobId, 'job-99');
    clearPendingHordeJob();
    assert.equal(loadPendingHordeJob(), null);

    deleteSession(s1.id);
    assert.equal(loadSessions().length, 0);
  });
});

describe('AI Horde adapter', () => {
  it('renders the provider dropdown in chat/index.html', () => {
    const html = readFileSync(path.join(ROOT, 'chat/index.html'), 'utf8');
    assert.match(html, /id="chat-provider"/);
    assert.match(html, /value="local"/);
    assert.match(html, /value="horde"/);
  });

  it('formats messages into a Kobold-style prompt and strips stop sequences', async () => {
    const { formatMessagesForHorde, cleanHordeOutput } = await import('../chat/horde-adapter.js');
    const prompt = formatMessagesForHorde([
      { role: 'system', content: 'Be brief.' },
      { role: 'user', content: 'Hi' },
      { role: 'assistant', content: 'Hello!' },
      { role: 'user', content: '2+2?' }
    ]);
    assert.equal(
      prompt,
      'System: Be brief.\n\nUser: Hi\n\nAssistant: Hello!\n\nUser: 2+2?\n\nAssistant:'
    );
    assert.equal(cleanHordeOutput(' 4\nUser: next question'), '4');
  });

  it('submits async job, polls status, and returns the generation', async () => {
    const { hordeChat, HORDE_ANON_KEY } = await import('../chat/horde-adapter.js');
    const calls = [];
    let pollCount = 0;

    /** @type {typeof fetch} */
    const fakeFetch = async (url, init = {}) => {
      calls.push({ url: String(url), method: init.method || 'GET', headers: init.headers });
      if (String(url).endsWith('/generate/text/async')) {
        return /** @type {Response} */ ({
          ok: true,
          status: 202,
          json: async () => ({ id: 'job-123' })
        });
      }
      pollCount += 1;
      if (pollCount === 1) {
        return /** @type {Response} */ ({
          ok: true,
          status: 200,
          json: async () => ({
            done: false,
            queue_position: 2,
            wait_time: 8,
            processing: 0,
            waiting: 1,
            is_possible: true
          })
        });
      }
      return /** @type {Response} */ ({
        ok: true,
        status: 200,
        json: async () => ({
          done: true,
          generations: [{ text: 'Hello from Horde!\nUser: trailing', model: 'koboldcpp/Llama-3' }]
        })
      });
    };

    const statuses = [];
    const result = await hordeChat({
      messages: [{ role: 'user', content: 'Say hi' }],
      fetchImpl: fakeFetch,
      pollIntervalMs: 1,
      onStatus: (s) => statuses.push(s)
    });

    assert.equal(result.content, 'Hello from Horde!');
    assert.equal(result.model, 'koboldcpp/Llama-3');
    assert.equal(statuses.length, 1);
    assert.equal(statuses[0].queuePosition, 2);
    assert.equal(/** @type {any} */ (calls[0].headers).apikey, HORDE_ANON_KEY);
  });

  it('cancels the remote job when aborted', async () => {
    const { hordeChat } = await import('../chat/horde-adapter.js');
    const controller = new AbortController();
    const methods = [];

    /** @type {typeof fetch} */
    const fakeFetch = async (url, init = {}) => {
      const method = init.method || 'GET';
      methods.push(method);
      if (String(url).endsWith('/generate/text/async')) {
        setTimeout(() => controller.abort(), 5);
        return /** @type {Response} */ ({
          ok: true,
          status: 202,
          json: async () => ({ id: 'job-abort' })
        });
      }
      return /** @type {Response} */ ({ ok: true, status: 200, json: async () => ({}) });
    };

    await assert.rejects(
      () =>
        hordeChat({
          messages: [{ role: 'user', content: 'Hi' }],
          signal: controller.signal,
          fetchImpl: fakeFetch,
          pollIntervalMs: 50
        }),
      { name: 'AbortError' }
    );
    assert.ok(methods.includes('DELETE'));
  });
});
