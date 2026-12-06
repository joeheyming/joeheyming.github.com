// Plays a list of labelled move groups on a CubeView: Play, Back, Next,
// Restart, and jump to any group. Knows nothing about the page around it.

import { applyMove, invertMove } from './cube-core.js';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export class Player {
  /**
   * @param {import('./cube-view.js').CubeView} view
   * @param {(info: ReturnType<Player['snapshot']>) => void} onChange
   */
  constructor(view, onChange) {
    this.view = view;
    this.onChange = onChange;
    this.token = 0;
    this.playing = false;
    this.busy = false;
    this.pos = 0;
    this.groups = [];
    this.flat = [];
    this.states = [];
  }

  /** Start over on a new sequence: `start` state, then `groups` of { label, moves }. */
  load({ start, groups }) {
    this.halt();
    this.groups = groups.map((g) => ({ label: g.label, moves: g.moves.slice() }));
    this.flat = [];
    this.groups.forEach((g, group) => {
      g.moves.forEach((move, index) => this.flat.push({ move, group, index }));
    });
    this.states = [start.slice()];
    for (const { move } of this.flat) {
      this.states.push(applyMove(this.states[this.states.length - 1], move));
    }
    this.pos = 0;
    this.view.setState(start);
    this.emit();
  }

  get total() {
    return this.flat.length;
  }

  /** Everything the page needs to draw the controls and captions. */
  snapshot() {
    const next = this.flat[this.pos] || null;
    const last = this.flat[this.pos - 1] || null;
    const current = next || last;
    return {
      pos: this.pos,
      total: this.total,
      playing: this.playing,
      busy: this.busy,
      next: next ? next.move : null,
      groupIndex: current ? current.group : 0,
      groupStep: next ? next.index : last ? last.index + 1 : 0,
      groups: this.groups,
      state: this.states[this.pos] || null,
      atEnd: this.pos >= this.total
    };
  }

  emit() {
    this.onChange(this.snapshot());
  }

  halt() {
    this.token++;
    this.playing = false;
    this.busy = false;
  }

  /** Jump to a position with no animation. */
  seek(pos) {
    this.halt();
    this.pos = Math.max(0, Math.min(this.total, pos));
    this.view.setState(this.states[this.pos]);
    this.emit();
  }

  restart() {
    this.seek(0);
  }

  /** Jump to the start of group i. */
  seekGroup(i) {
    const at = this.flat.findIndex((m) => m.group === i);
    this.seek(at < 0 ? this.total : at);
  }

  async step(direction, duration = 420) {
    if (this.busy) return;
    const token = this.token;
    let move;
    let target;
    if (direction > 0) {
      if (this.pos >= this.total) return;
      move = this.flat[this.pos].move;
      target = this.pos + 1;
    } else {
      if (this.pos <= 0) return;
      move = invertMove(this.flat[this.pos - 1].move);
      target = this.pos - 1;
    }
    this.busy = true;
    this.emit();
    await this.view.turn(move, { duration });
    if (token !== this.token) return;
    this.pos = target;
    this.busy = false;
    this.emit();
  }

  next() {
    this.pause();
    return this.step(1);
  }

  back() {
    this.pause();
    return this.step(-1);
  }

  pause() {
    if (!this.playing) return;
    this.playing = false;
    this.emit();
  }

  async play() {
    if (this.playing) return;
    if (this.pos >= this.total) this.seek(0);
    this.playing = true;
    const token = this.token;
    this.emit();
    while (this.playing && this.pos < this.total && token === this.token) {
      await this.step(1);
      if (token !== this.token) return;
      await sleep(140 / this.view.speed);
    }
    if (token === this.token) {
      this.playing = false;
      this.emit();
    }
  }

  toggle() {
    return this.playing ? this.pause() : this.play();
  }
}
