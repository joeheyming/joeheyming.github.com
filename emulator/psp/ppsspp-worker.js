// Runs PlayAgain's PPSSPP build (core/) off the page's main thread.
//
// The core has no threads of its own, so the page needs no SharedArrayBuffer.
// It draws with WebGL2 on the OffscreenCanvas the page hands over. Its
// WebAssembly JIT compiles hot code with a synchronous `new WebAssembly.Module`,
// which Chrome allows only off the main thread; that is why this is a worker.
//
// Messages in:  boot, input, pause, resume, save-state, load-state, flush-saves.
// Messages out: started, error, saves, state, state-loaded, stats.
/* global createPpssppModule */
'use strict';

importScripts('/emulator/psp/ppsspp-shared.js', '/emulator/psp/core/ppsspp.js');

const shared = self.ppssppShared;
const AUDIO_FRAMES = 4096;
const MAX_FRAMES_PER_TICK = 4;
const SAVES_CHECK_MS = 2000;
const STATS_MS = 1000;

/** @type {any} */
let M = null;
let running = false;
let paused = false;
let gl = false;
/** @type {OffscreenCanvasRenderingContext2D | null} */
let ctx2d = null;
/** @type {OffscreenCanvas | null} */
let canvas = null;
/** @type {MessagePort | null} */
let audioPort = null;
let audioPtr = 0;
let pacer = shared.createPacer(0);
let lastSavesCheck = 0;
let statsAt = 0;
let statsFrames = 0;
let statsUs = 0;
/** @type {ReturnType<typeof shared.createBlockCache> | null} */
let discCache = null;

function post(msg, transfer) {
  self.postMessage(msg, transfer || []);
}

function fail(message) {
  running = false;
  post({ type: 'error', message });
}

/** @param {string} text @returns {number} malloc'd, NUL-terminated */
function cString(text) {
  const bytes = new TextEncoder().encode(text);
  const ptr = M._malloc(bytes.length + 1);
  M.HEAPU8.set(bytes, ptr);
  M.HEAPU8[ptr + bytes.length] = 0;
  return ptr;
}

/** @param {number} ptr @returns {string} */
function readCString(ptr) {
  if (!ptr) return '';
  const heap = M.HEAPU8;
  let end = ptr;
  while (end < heap.length && heap[end] !== 0) end++;
  return new TextDecoder().decode(heap.subarray(ptr, end));
}

/** @param {ArrayBuffer | Uint8Array} data @param {(ptr: number, len: number) => number} fn */
function withBytes(data, fn) {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  const ptr = M._malloc(bytes.length || 1);
  try {
    M.HEAPU8.set(bytes, ptr);
    return fn(ptr, bytes.length);
  } finally {
    M._free(ptr);
  }
}

/** @param {number} size @param {(ptr: number) => number} fn @returns {Uint8Array | null} */
function readBytes(size, fn) {
  if (size <= 0) return null;
  const ptr = M._malloc(size);
  try {
    const n = fn(ptr);
    return n > 0 ? M.HEAPU8.slice(ptr, ptr + n) : null;
  } finally {
    M._free(ptr);
  }
}

function initCore() {
  if (M._pa_set_renderer(1) === 0 && M._pa_init(shared.AUDIO_RATE) === 0) {
    gl = true;
    return true;
  }
  // A failed GL init leaves nothing inited; the software renderer is the fallback.
  M._pa_set_renderer(0);
  if (M._pa_init(shared.AUDIO_RATE) !== 0) return false;
  gl = false;
  ctx2d = canvas ? canvas.getContext('2d') : null;
  return true;
}

/** @param {Blob} file the disc WORKERFS serves */
function cacheDiscReads(file) {
  const reader = new FileReaderSync();
  discCache = shared.createBlockCache({
    size: file.size,
    readSync: (start, end) => new Uint8Array(reader.readAsArrayBuffer(file.slice(start, end))),
    readAsync: (start, end) =>
      file
        .slice(start, end)
        .arrayBuffer()
        .then((buf) => new Uint8Array(buf))
  });
  const ops = M.FS.filesystems.WORKERFS.stream_ops;
  const plainRead = ops.read;
  ops.read = function (stream, buffer, offset, length, position) {
    if (stream.node.contents !== file)
      return plainRead.call(this, stream, buffer, offset, length, position);
    return discCache.read(buffer, offset, length, position);
  };
}

async function boot(msg) {
  canvas = msg.canvas || null;
  audioPort = msg.audioPort || null;
  try {
    M = await createPpssppModule({
      canvas,
      locateFile: (path) => '/emulator/psp/core/' + path,
      print: () => {},
      printErr: (text) => console.warn('[ppsspp]', text)
    });
  } catch (err) {
    fail('The PSP core did not load. Check your connection and try again.');
    console.error(err);
    return;
  }

  M._pa_set_clock(Date.now() / 1000);
  if (!initCore()) {
    fail('This browser could not start the PSP core.');
    return;
  }
  if (msg.saves && msg.saves.byteLength) {
    if (withBytes(msg.saves, (ptr, len) => M._pa_saves_import(ptr, len)) !== 0) {
      console.warn('[ppsspp] stored saves were unreadable; starting with an empty memory stick');
    }
  }
  M._pa_set_jit(1);

  // WORKERFS reads the File in slices as PPSSPP asks, so a 1.6 GB disc is
  // never copied into the core's memory.
  const name = shared.romFileName(msg.name);
  try {
    M.FS.mkdir('/pa/rom');
    M.FS.mount(M.FS.filesystems.WORKERFS, { blobs: [{ name, data: msg.file }] }, '/pa/rom');
    cacheDiscReads(msg.file);
  } catch (err) {
    fail('Could not open this game file.');
    console.error(err);
    return;
  }
  const pathPtr = cString('/pa/rom/' + name);
  const loaded = M._pa_load(pathPtr);
  M._free(pathPtr);
  if (loaded !== 0) {
    const why = readCString(M._pa_error());
    fail(
      why
        ? 'The PSP core could not start this game: ' + why
        : 'The PSP core could not start this game.'
    );
    return;
  }

  audioPtr = M._malloc(AUDIO_FRAMES * 4);
  if (!gl && canvas) {
    canvas.width = M._pa_fb_width();
    canvas.height = M._pa_fb_height();
  }
  running = true;
  const now = performance.now();
  pacer.reset(now);
  lastSavesCheck = now;
  statsAt = now;
  post({ type: 'started', gl, jit: M._pa_jit_active() === 1 });
  schedule();
}

const nextTick =
  typeof self.requestAnimationFrame === 'function'
    ? (fn) => self.requestAnimationFrame(fn)
    : (fn) => setTimeout(fn, 4);

function schedule() {
  if (running && !paused) nextTick(tick);
}

function tick() {
  if (!running || paused) return;
  const now = performance.now();
  let ran = 0;
  while (ran < MAX_FRAMES_PER_TICK && pacer.behind(now)) {
    const us = M._pa_run_frame();
    if (us < 0) {
      const why = readCString(M._pa_error());
      fail(why ? 'The game stopped: ' + why : 'The game stopped.');
      return;
    }
    pacer.ran(us, now);
    statsFrames++;
    statsUs += us > 0 ? us : shared.FRAME_US;
    ran++;
  }
  if (ran) {
    if (!gl) drawSoftware();
    pumpAudio();
  }
  if (now - lastSavesCheck >= SAVES_CHECK_MS) {
    lastSavesCheck = now;
    flushSavesIfDirty();
  }
  if (now - statsAt >= STATS_MS) {
    post({
      type: 'stats',
      fps: (statsFrames * 1000) / (now - statsAt),
      speed: statsUs / ((now - statsAt) * 1000),
      jit: M._pa_jit_active() === 1,
      cpuMs: M._pa_frame_split(2),
      gpuMs: M._pa_frame_split(3),
      glMs: M._pa_frame_split(1),
      disc: discCache ? { ...discCache.counts } : null
    });
    statsAt = now;
    statsFrames = 0;
    statsUs = 0;
  }
  schedule();
}

function drawSoftware() {
  if (!ctx2d) return;
  const w = M._pa_fb_width();
  const h = M._pa_fb_height();
  const pixels = new Uint8ClampedArray(M.HEAPU8.buffer, M._pa_fb(), w * h * 4);
  ctx2d.putImageData(new ImageData(pixels, w, h), 0, 0);
}

function pumpAudio() {
  let n;
  while ((n = M._pa_read_audio(audioPtr, AUDIO_FRAMES)) > 0) {
    if (!audioPort) continue;
    const pcm = new Int16Array(M.HEAPU8.buffer, audioPtr, n * 2);
    const samples = shared.s16ToFloat(pcm, n);
    audioPort.postMessage(samples, [samples.buffer]);
  }
}

function flushSavesIfDirty() {
  if (!running || M._pa_saves_dirty() !== 1) return;
  const size = M._pa_saves_size();
  const data = readBytes(size, (ptr) => M._pa_saves_export(ptr, size));
  if (data) post({ type: 'saves', data }, [data.buffer]);
}

function saveState(id) {
  if (!running) {
    post({ type: 'state', id, data: null });
    return;
  }
  // A state can grow a little between measuring and writing.
  const room = M._pa_state_size() + (1 << 20);
  const data = readBytes(room, (ptr) => M._pa_save_state(ptr, room));
  post({ type: 'state', id, data }, data ? [data.buffer] : []);
}

function loadState(id, data) {
  if (!running || !data) {
    post({ type: 'state-loaded', id, ok: false });
    return;
  }
  const ok = withBytes(data, (ptr, len) => M._pa_load_state(ptr, len)) === 0;
  pacer.reset(performance.now());
  post({ type: 'state-loaded', id, ok });
}

self.onmessage = (event) => {
  const msg = event.data || {};
  switch (msg.type) {
    case 'boot':
      boot(msg);
      break;
    case 'input':
      if (M && running) {
        M._pa_set_keys(msg.mask | 0);
        M._pa_set_axes(msg.x | 0, msg.y | 0);
      }
      break;
    case 'pause':
      paused = true;
      flushSavesIfDirty();
      break;
    case 'resume':
      if (!paused) break;
      paused = false;
      pacer.reset(performance.now());
      schedule();
      break;
    case 'flush-saves':
      flushSavesIfDirty();
      break;
    case 'save-state':
      saveState(msg.id);
      break;
    case 'load-state':
      loadState(msg.id, msg.data);
      break;
  }
};
