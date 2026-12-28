// The 3D cube, drawn with CSS 3D transforms (no WebGL, no libraries).
//
// The view owns 27 fixed "slots", one per cubie, each with up to three
// stickers. A turn rotates the slots of one layer as a group, and when the
// animation ends every slot snaps back and the stickers are repainted from the
// new state. So the logic lives in cube-core.js and this file only draws it.

import {
  COLOR_HEX,
  FACELETS,
  NORMALS,
  SLICE_AXIS,
  applyMove,
  faceletIndex,
  isSlice,
  makeMove,
  moveFace,
  moveLayer,
  moveTurns,
  solvedState
} from './cube-core.js';

const SIZE = 60; // px per cubie in the unscaled scene
const HALF = SIZE / 2;
const SPAN = SIZE * 3;

const FACE_TRANSFORM = {
  F: (d) => `translateZ(${d}px)`,
  B: (d) => `rotateY(180deg) translateZ(${d}px)`,
  R: (d) => `rotateY(90deg) translateZ(${d}px)`,
  L: (d) => `rotateY(-90deg) translateZ(${d}px)`,
  U: (d) => `rotateX(90deg) translateZ(${d}px)`,
  D: (d) => `rotateX(-90deg) translateZ(${d}px)`
};
const FACE_OF = new Map(Object.entries(NORMALS).map(([f, n]) => [n.join(','), f]));

const DEFAULT_VIEW = { rx: -26, ry: -34 };
const BOTTOM_VIEW = { rx: 26, ry: -34 };

const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const reducedMotion = () =>
  typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

// Rotate a vector as CSS rotateY then rotateX would, and keep x and y for the screen.
function toScreen(v, rx, ry) {
  const a = (ry * Math.PI) / 180;
  const b = (rx * Math.PI) / 180;
  const x1 = v[0] * Math.cos(a) + v[2] * Math.sin(a);
  const z1 = -v[0] * Math.sin(a) + v[2] * Math.cos(a);
  const y2 = v[1] * Math.cos(b) - z1 * Math.sin(b);
  return [x1, y2];
}

const cross = (a, b) => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0]
];

/**
 * Which face turn does dragging a sticker produce?
 * `normal` and `pos` describe the sticker, (dx, dy) is the drag on screen.
 * Returns a move like "R'", or "M" for a middle slice. Null when the drag goes nowhere.
 */
export function moveForDrag(normal, pos, dx, dy, rx, ry) {
  const tangents = [];
  for (let axis = 0; axis < 3; axis++) {
    if (normal[axis] !== 0) continue;
    for (const sign of [1, -1]) {
      const t = [0, 0, 0];
      t[axis] = sign;
      tangents.push(t);
    }
  }
  let best = null;
  let bestScore = 0.25;
  for (const t of tangents) {
    const [sx, sy] = toScreen(t, rx, ry);
    const len = Math.hypot(sx, sy);
    if (len < 0.2) continue;
    const score = (sx * dx + sy * dy) / (len * Math.hypot(dx, dy));
    if (score > bestScore) {
      bestScore = score;
      best = t;
    }
  }
  if (!best) return null;
  const axis = cross(normal, best);
  const layer = pos[0] * axis[0] + pos[1] * axis[1] + pos[2] * axis[2];
  if (layer === 0) {
    // The middle slice: M, E or S, whichever turns about this axis.
    for (const [slice, face] of Object.entries(SLICE_AXIS)) {
      const ref = NORMALS[face];
      const along = ref[0] * axis[0] + ref[1] * axis[1] + ref[2] * axis[2];
      if (along !== 0) return makeMove(slice, along > 0 ? 1 : 3);
    }
    return null;
  }
  const outward = axis.map((n) => n * layer);
  return makeMove(FACE_OF.get(outward.join(',')), layer > 0 ? 1 : 3);
}

export class CubeView {
  /**
   * @param {HTMLElement} root element to draw into
   * @param {{ onUserMove?: (move: string) => void }} [opts]
   */
  constructor(root, opts = {}) {
    this.root = root;
    this.onUserMove = opts.onUserMove || null;
    this.interactive = false;
    this.state = solvedState();
    this.maskFn = null;
    this.speed = 1;
    this.rx = DEFAULT_VIEW.rx;
    this.ry = DEFAULT_VIEW.ry;
    this.animating = null;
    this._chain = Promise.resolve();
    this._token = 0;
    this.slots = new Map();
    this.stickers = [];
    this.build();
    this.applyView();
    this.paint();
    this.bindPointer();
    this.fit();
    if (typeof ResizeObserver === 'function') {
      this.resizeObserver = new ResizeObserver(() => this.fit());
      this.resizeObserver.observe(this.scene);
    }
  }

  build() {
    this.root.textContent = '';
    this.scene = document.createElement('div');
    this.scene.className = 'cube-scene';
    this.scene.setAttribute('role', 'img');
    this.scene.setAttribute('aria-label', 'Rubik\u2019s cube. Drag to turn it.');
    for (const [color, hex] of Object.entries(COLOR_HEX)) {
      this.scene.style.setProperty(`--c-${color}`, hex);
    }
    this.rot = document.createElement('div');
    this.rot.className = 'cube-rot';
    this.scene.append(this.rot);

    for (const x of [-1, 0, 1]) {
      for (const y of [-1, 0, 1]) {
        for (const z of [-1, 0, 1]) {
          if (!x && !y && !z) continue;
          this.rot.append(this.buildSlot([x, y, z]));
        }
      }
    }

    this.arrow = document.createElement('div');
    this.arrow.className = 'turn-arrow';
    this.arrow.hidden = true;
    this.rot.append(this.arrow);
    this.root.append(this.scene);
  }

  buildSlot(pos) {
    const el = document.createElement('div');
    el.className = 'cubie';
    el.style.transform = this.slotTransform(pos);
    for (const face of Object.keys(NORMALS)) {
      const f = document.createElement('div');
      f.className = 'face';
      f.style.transform = FACE_TRANSFORM[face](HALF);
      const n = NORMALS[face];
      if (pos[0] * n[0] + pos[1] * n[1] + pos[2] * n[2] === 1) {
        const index = faceletIndex(pos, n);
        const st = document.createElement('div');
        st.className = 'st';
        st.dataset.i = String(index);
        if (FACELETS[index].row === 1 && FACELETS[index].col === 1) st.dataset.letter = face;
        f.append(st);
        this.stickers[index] = st;
      }
      el.append(f);
    }
    this.slots.set(pos.join(','), { el, pos });
    return el;
  }

  slotTransform([x, y, z]) {
    return `translate3d(${x * SIZE}px, ${y * SIZE}px, ${z * SIZE}px)`;
  }

  fit() {
    const w = this.scene.clientWidth || this.root.clientWidth || 320;
    const h = this.scene.clientHeight || this.root.clientHeight || 320;
    const k = Math.min(w, h) / (SPAN * 1.75);
    this.scene.style.setProperty('--k', k.toFixed(4));
  }

  applyView() {
    this.rot.style.transform = `scale(var(--k, 1)) rotateX(${this.rx}deg) rotateY(${this.ry}deg)`;
  }

  /** Switch between looking at the top of the cube and looking up at the bottom. */
  setBottomView(bottom) {
    const v = bottom ? BOTTOM_VIEW : DEFAULT_VIEW;
    this.rx = v.rx;
    this.ry = v.ry;
    this.applyView();
  }

  /** Rotate the camera view by (drx, dry) degrees, clamped on X. */
  nudgeView(drx, dry) {
    this.rx = Math.max(-85, Math.min(85, this.rx + drx));
    this.ry += dry;
    this.applyView();
  }

  /** Reset the camera to the default isometric view. */
  resetView() {
    this.rx = DEFAULT_VIEW.rx;
    this.ry = DEFAULT_VIEW.ry;
    this.applyView();
  }

  get bottomView() {
    return this.rx > 0;
  }

  setLetters(on) {
    this.scene.classList.toggle('show-letters', on);
  }

  /**
   * fn(state) returns an array of 54 booleans (false = grey), or null for all
   * colour. It runs on every repaint so the colour follows the pieces.
   */
  setMaskFn(fn) {
    this.maskFn = fn;
    this.paint();
  }

  paint() {
    const mask = this.maskFn ? this.maskFn(this.state) : null;
    for (let i = 0; i < 54; i++) {
      const st = this.stickers[i];
      st.dataset.c = this.state[i];
      if (mask && !mask[i]) st.dataset.off = '';
      else delete st.dataset.off;
    }
  }

  /** Jump to a state at once, dropping any turn in progress. */
  setState(state) {
    this.cancel();
    this.state = state.slice();
    this.paint();
  }

  /** Stop the running turn and everything queued behind it. */
  cancel() {
    this._token++;
    if (this.animating) this.animating.finish();
    this._chain = Promise.resolve();
  }

  /** Show a curved arrow on the face a move turns. Pass null to hide it. */
  showArrow(move) {
    if (!move) {
      this.arrow.hidden = true;
      return;
    }
    if (isSlice(move)) {
      this.arrow.hidden = true;
      return;
    }
    const face = moveFace(move);
    const turns = moveTurns(move);
    this.arrow.style.transform = FACE_TRANSFORM[face](HALF * 3 + 3);
    this.arrow.className = `turn-arrow${turns === 3 ? ' ccw' : ''}${turns === 2 ? ' half' : ''}`;
    // A clockwise arc seen from outside the face. A quarter turn ends at the
    // right with the head pointing down; a half turn runs round to the bottom.
    const arc =
      turns === 2
        ? '<path d="M 90 26 A 64 64 0 0 1 90 154" class="arc" /><path d="M 76 154 l 14 -10 l 0 20 z" class="head" />'
        : '<path d="M 90 26 A 64 64 0 0 1 154 90" class="arc" /><path d="M 154 106 l -10 -16 l 20 0 z" class="head" />';
    this.arrow.innerHTML = `<svg viewBox="0 0 180 180" aria-hidden="true"><circle cx="90" cy="90" r="64" class="ring" />${arc}</svg>`;
    this.arrow.hidden = false;
  }

  /**
   * Animate one move and resolve when it has landed. Moves queue up in order.
   * Resolves with the new state.
   */
  turn(move, { duration = 360 } = {}) {
    const token = this._token;
    this._chain = this._chain.then(() => {
      if (token !== this._token) return this.state;
      return this.runTurn(move, duration / this.speed);
    });
    return this._chain;
  }

  runTurn(move, duration) {
    const { normal: n, layer: depth } = moveLayer(move);
    const turns = moveTurns(move);
    const angle = turns === 1 ? 90 : turns === 2 ? 180 : -90;
    const layer = [...this.slots.values()].filter(
      ({ pos }) => pos[0] * n[0] + pos[1] * n[1] + pos[2] * n[2] === depth
    );

    return new Promise((resolve) => {
      const land = () => {
        for (const { el, pos } of layer) el.style.transform = this.slotTransform(pos);
        this.state = applyMove(this.state, move);
        this.paint();
        this.animating = null;
        resolve(this.state);
      };
      if (duration <= 0 || reducedMotion()) {
        land();
        return;
      }
      let frame = 0;
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        cancelAnimationFrame(frame);
        land();
      };
      this.animating = { finish };
      const start = performance.now();
      const step = (now) => {
        if (done) return;
        const t = Math.min(1, (now - start) / duration);
        const a = angle * easeInOut(t);
        for (const { el, pos } of layer) {
          el.style.transform = `rotate3d(${n[0]}, ${n[1]}, ${n[2]}, ${a}deg) ${this.slotTransform(
            pos
          )}`;
        }
        if (t >= 1) finish();
        else frame = requestAnimationFrame(step);
      };
      frame = requestAnimationFrame(step);
    });
  }

  // ---- pointer: drag the background to turn the whole view, drag a sticker to turn a layer ----

  bindPointer() {
    let drag = null;
    const down = (e) => {
      if (e.button !== undefined && e.button !== 0) return;
      const sticker = e.target.closest ? e.target.closest('.st') : null;
      drag = {
        id: e.pointerId,
        x: e.clientX,
        y: e.clientY,
        lastX: e.clientX,
        lastY: e.clientY,
        sticker: this.interactive && sticker ? FACELETS[Number(sticker.dataset.i)] : null,
        mode: null
      };
      this.scene.setPointerCapture?.(e.pointerId);
    };
    const move = (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      const dx = e.clientX - drag.x;
      const dy = e.clientY - drag.y;
      if (!drag.mode && Math.hypot(dx, dy) > 10) {
        drag.mode = 'view';
        if (drag.sticker && !this.animating) {
          const m = moveForDrag(drag.sticker.normal, drag.sticker.pos, dx, dy, this.rx, this.ry);
          if (m) {
            drag.mode = 'turn';
            this.onUserMove?.(m);
          }
        }
        if (drag.mode === 'view') this.rot.classList.add('dragging');
      }
      if (drag.mode === 'view') {
        this.ry += (e.clientX - drag.lastX) * 0.5;
        this.rx = Math.max(-85, Math.min(85, this.rx - (e.clientY - drag.lastY) * 0.5));
        this.applyView();
      }
      drag.lastX = e.clientX;
      drag.lastY = e.clientY;
    };
    const up = (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      this.rot.classList.remove('dragging');
      drag = null;
    };
    this.scene.addEventListener('pointerdown', down);
    this.scene.addEventListener('pointermove', move);
    this.scene.addEventListener('pointerup', up);
    this.scene.addEventListener('pointercancel', up);
    this.scene.addEventListener('keydown', (e) => {
      const step = e.shiftKey ? 20 : 8;
      const keys = {
        ArrowLeft: () => (this.ry -= step),
        ArrowRight: () => (this.ry += step),
        ArrowUp: () => (this.rx = Math.max(-85, this.rx - step)),
        ArrowDown: () => (this.rx = Math.min(85, this.rx + step))
      };
      if (!keys[e.key]) return;
      e.preventDefault();
      keys[e.key]();
      this.applyView();
    });
  }

  destroy() {
    this.cancel();
    this.resizeObserver?.disconnect();
  }
}
