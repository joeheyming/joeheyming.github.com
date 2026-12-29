// AudioWorklet for the PSP core. The worker posts interleaved stereo float
// chunks at 44100 Hz through a MessagePort; this plays them at the context's
// rate. Underruns play silence, and a queue past MAX_QUEUED drops its oldest
// chunks so the sound never drifts far behind the picture.
/* global sampleRate */
'use strict';

const SOURCE_RATE = 44100;
const MAX_QUEUED = SOURCE_RATE / 5;

class PpssppAudio extends AudioWorkletProcessor {
  constructor() {
    super();
    /** @type {Float32Array[]} */
    this.queue = [];
    this.queuedFrames = 0;
    this.pos = 0;
    this.step = SOURCE_RATE / sampleRate;
    this.port.onmessage = (event) => {
      const port = event.data && event.data.port;
      if (port) port.onmessage = (msg) => this.push(msg.data);
    };
  }

  /** @param {Float32Array} chunk */
  push(chunk) {
    if (!(chunk instanceof Float32Array) || chunk.length < 2) return;
    this.queue.push(chunk);
    this.queuedFrames += chunk.length / 2;
    while (this.queuedFrames > MAX_QUEUED && this.queue.length > 1) {
      const dropped = this.queue.shift();
      this.queuedFrames -= dropped.length / 2;
      this.pos = 0;
    }
  }

  process(_inputs, outputs) {
    const out = outputs[0];
    const left = out[0];
    const right = out[1] || out[0];
    for (let i = 0; i < left.length; i++) {
      const chunk = this.queue[0];
      if (!chunk) {
        left[i] = 0;
        right[i] = 0;
        continue;
      }
      const frame = Math.floor(this.pos);
      left[i] = chunk[frame * 2];
      right[i] = chunk[frame * 2 + 1];
      this.pos += this.step;
      const frames = chunk.length / 2;
      if (this.pos >= frames) {
        this.queue.shift();
        this.queuedFrames -= frames;
        this.pos -= frames;
      }
    }
    return true;
  }
}

registerProcessor('ppsspp-audio', PpssppAudio);
