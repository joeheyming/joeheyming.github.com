// Rubik's cube: play is the main screen and starts on a scrambled cube. A coach
// that solves any cube and a learner mode with picture lessons sit behind tabs.
//
// The first screen needs the cube and play mode. The solver, the coach and the
// lessons load when their tab is first opened.

import { describeMove } from './cube-core.js';
import { CubeView } from './cube-view.js';
import { Player } from './player.js';

// Lesson data (and the Focus mask built from it) loads with the first lesson or coach tab.
let lessons = null;

const $ = (sel) => document.querySelector(sel);
const els = {
  body: document.body,
  cube: $('#cube'),
  panel: $('#panel'),
  badge: $('#badge'),
  capMove: $('#cap-move'),
  capTitle: $('#cap-title'),
  capDesc: $('#cap-desc'),
  strip: $('#strip'),
  controls: $('#controls'),
  speed: $('#speed'),
  speedOut: $('#speed-out'),
  flip: $('#flip'),
  stage: $('.stage')
};

const modeButtons = [...document.querySelectorAll('.tabs:not(.subtabs) [role="tab"]')];
const lessonButtons = [...document.querySelectorAll('.subtabs [role="tab"]')];
const LESSON_IDS = lessonButtons.map((b) => b.dataset.tab);
const TAB_IDS = [...modeButtons.map((b) => b.dataset.tab), ...LESSON_IDS];
const DEFAULT_TAB = 'play';

// Letters start off so the game is clean; the first visit to Learn turns them on.
const ui = { letters: false, focus: true, arrows: true, lettersTouched: false };
let lastLesson = LESSON_IDS[0];
let currentId = null;
const listeners = new Set();
let seq = { desc: '', focus: null };
let mode = 'lesson';
let mounted = null;
let navToken = 0;

const view = new CubeView(els.cube);
const player = new Player(view, (info) => render(info));

// ---- shared display ----

function refreshMask() {
  const spec = seq.focus;
  view.setMaskFn(
    ui.focus && spec && lessons && mode !== 'play'
      ? (state) => lessons.focusMask(state, spec.base, spec.pieces)
      : null
  );
}

function refreshArrow(info) {
  const show = ui.arrows && mode !== 'play' && info.next && !info.busy && !info.playing;
  view.showArrow(show ? info.next : null);
}

function renderStrip(info) {
  const { groups, groupIndex } = info;
  if (!groups.length) {
    els.strip.textContent = '';
    return;
  }
  const first = Math.max(0, groupIndex);
  const last = Math.min(groups.length, first + 2);
  let offset = 0;
  for (let g = 0; g < first; g++) offset += groups[g].moves.length;
  const frag = document.createDocumentFragment();
  for (let g = first; g < last; g++) {
    const group = groups[g];
    const box = document.createElement('div');
    box.className = 'strip-group';
    const label = document.createElement('div');
    label.className = 'strip-label';
    label.textContent = group.label;
    const tiles = document.createElement('div');
    tiles.className = 'strip-tiles';
    group.moves.forEach((move, i) => {
      const tile = document.createElement('span');
      tile.className = 'tile';
      tile.textContent = move;
      const at = offset + i;
      if (at < info.pos) tile.classList.add('done');
      else if (at === info.pos) tile.classList.add('current');
      tiles.append(tile);
    });
    offset += group.moves.length;
    box.append(label, tiles);
    frag.append(box);
  }
  els.strip.replaceChildren(frag);
}

function renderCaption(info) {
  const group = info.groups[info.groupIndex];
  if (!group) {
    els.badge.textContent = '\u2013';
    els.capMove.textContent = '';
    els.capTitle.textContent = seq.title || '';
    els.capDesc.textContent = seq.desc || '';
    return;
  }
  const n = group.moves.length;
  const step = Math.min(info.groupStep + 1, n);
  els.badge.textContent = info.next || '\u2713';
  els.capMove.textContent = info.next ? describeMove(info.next) : 'Finished';
  els.capTitle.textContent = n > 1 && info.next ? `${group.label} (${step} of ${n})` : group.label;
  els.capDesc.textContent = group.desc || seq.desc || '';
}

function render(info) {
  renderCaption(info);
  renderStrip(info);
  const play = els.controls.querySelector('[data-ctl="play"]');
  play.textContent = info.playing ? 'Pause' : info.atEnd && info.total ? 'Replay' : 'Play';
  els.controls.querySelector('[data-ctl="restart"]').disabled = info.pos === 0 && !info.playing;
  els.controls.querySelector('[data-ctl="back"]').disabled = info.pos === 0 || info.busy;
  els.controls.querySelector('[data-ctl="next"]').disabled = info.atEnd || info.busy;
  play.disabled = info.total === 0;
  refreshArrow(info);
  for (const fn of listeners) fn(info);
}

// ---- what panels can ask of the page ----

const app = {
  view,
  player,
  /** Load a lesson case or a solving plan: a start state and groups of moves. */
  loadSequence({ start, groups, desc = '', title = '', focus = null }) {
    seq = { desc, title, focus };
    refreshMask();
    player.load({
      start,
      groups: groups.map((g) => ({ label: g.label, moves: g.moves, desc: g.desc }))
    });
  },
  loadCase(info) {
    app.loadSequence(info);
  },
  /** Free play: a cube with nothing queued. */
  loadFree(state) {
    seq = { desc: '', title: '', focus: null };
    refreshMask();
    player.load({ start: state, groups: [] });
  },
  setFocusSpec(spec) {
    seq = { ...seq, focus: spec };
    refreshMask();
  },
  /** Call fn(info) after every player change. Returns an unsubscribe function. */
  subscribe(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
  showArrow(move) {
    view.showArrow(move);
  },
  celebrate() {
    els.stage.classList.add('celebrate');
    setTimeout(() => els.stage.classList.remove('celebrate'), 1800);
  },
  go(id, params) {
    return showTab(id, params);
  }
};

// ---- tabs ----

function setMode(next) {
  mode = next;
  els.body.dataset.mode = next;
  view.interactive = next === 'play';
  view.speed = next === 'play' ? 1 : Number(els.speed.value);
}

function showError(message, retry) {
  els.panel.innerHTML = `<div class="panel-error" role="alert"><p>${message}</p><button type="button" class="btn primary" data-retry>Try again</button></div>`;
  els.panel.querySelector('[data-retry]').addEventListener('click', retry);
}

async function showTab(requested, params = {}, { push = true } = {}) {
  let id = TAB_IDS.includes(requested) ? requested : DEFAULT_TAB;
  if (id === 'learn') id = lastLesson;
  const isLesson = LESSON_IDS.includes(id);
  const token = ++navToken;
  mounted?.destroy();
  mounted = null;
  listeners.clear();
  player.halt();
  view.cancel();
  view.showArrow(null);
  currentId = id;
  if (isLesson) lastLesson = id;

  const modeId = isLesson ? 'learn' : id;
  for (const b of modeButtons) {
    const on = b.dataset.tab === modeId;
    b.setAttribute('aria-selected', String(on));
    b.tabIndex = 0;
  }
  for (const b of lessonButtons) {
    const on = isLesson && b.dataset.tab === id;
    b.setAttribute('aria-selected', String(on));
    b.tabIndex = 0;
  }
  els.panel.setAttribute('aria-labelledby', `tab-${id}`);
  if (push && location.hash !== `#${id}`) history.replaceState(null, '', `#${id}`);

  setMode(isLesson ? 'lesson' : id);
  if (isLesson && !ui.lettersTouched && !ui.letters) setLetters(true);
  els.panel.textContent = id === 'play' ? '' : 'Loading\u2026';
  try {
    if (isLesson) {
      const [panel, data] = await Promise.all([import('./lesson-panel.js'), loadLessons()]);
      if (token !== navToken) return;
      els.panel.textContent = '';
      mounted = panel.mountLesson(app, els.panel, data.lessonById(id));
      return;
    }
    if (id === 'solve') await loadLessons();
    const mod = id === 'play' ? await import('./play-panel.js') : await import('./solve-panel.js');
    if (token !== navToken) return;
    els.panel.textContent = '';
    mounted =
      id === 'play'
        ? mod.mountPlay(app, els.panel, params)
        : mod.mountSolve(app, els.panel, params);
  } catch {
    if (token !== navToken) return;
    showError('That part did not load. Check your connection and try again.', () =>
      showTab(id, params, { push: false })
    );
  }
}

/** The lesson data also holds the Focus mask, so the coach needs it too. */
async function loadLessons() {
  lessons ??= await import('./lessons.js');
  return lessons;
}

for (const list of [modeButtons, lessonButtons]) {
  list.forEach((button) => {
    button.addEventListener('click', () => showTab(button.dataset.tab));
    button.addEventListener('keydown', (e) => {
      const at = list.indexOf(button);
      let to = -1;
      if (e.key === 'ArrowRight') to = (at + 1) % list.length;
      else if (e.key === 'ArrowLeft') to = (at - 1 + list.length) % list.length;
      else if (e.key === 'Home') to = 0;
      else if (e.key === 'End') to = list.length - 1;
      if (to < 0) return;
      e.preventDefault();
      list[to].focus();
      showTab(list[to].dataset.tab);
    });
  });
}

window.addEventListener('hashchange', () => {
  const id = location.hash.slice(1);
  if (TAB_IDS.includes(id) && id !== currentId) showTab(id, {}, { push: false });
});

// ---- chips, controls, speed ----

const chipFor = (key) => document.querySelector(`[data-chip="${key}"]`);

function setLetters(on) {
  ui.letters = on;
  chipFor('letters').setAttribute('aria-pressed', String(on));
  view.setLetters(on);
}

document.querySelectorAll('[data-chip]').forEach((chip) => {
  chip.addEventListener('click', () => {
    const key = chip.dataset.chip;
    if (key === 'letters') {
      ui.lettersTouched = true;
      setLetters(!ui.letters);
      return;
    }
    ui[key] = !ui[key];
    chip.setAttribute('aria-pressed', String(ui[key]));
    if (key === 'focus') refreshMask();
    if (key === 'arrows') refreshArrow(player.snapshot());
  });
});

els.flip.addEventListener('click', () => {
  const bottom = !view.bottomView;
  view.setBottomView(bottom);
  els.flip.setAttribute('aria-pressed', String(bottom));
  els.flip.textContent = bottom ? 'See top' : 'See bottom';
});

// ---- layout: TV, mobile or desktop, picked from the browser itself ----
//
// TV: the Heyming OS TV shell, or the site-wide ?tv=1 flag. Mobile: a narrow
// window or a touch screen. Everything else is desktop. Resizing re-checks.

function detectLayout() {
  if (
    new URLSearchParams(location.search).get('tv') === '1' ||
    window.__WATCH_TV__ ||
    document.documentElement.dataset.shell === 'android-tv'
  ) {
    return 'tv';
  }
  const touchOnly = window.matchMedia('(pointer: coarse)').matches;
  if (window.innerWidth <= 720 || (touchOnly && window.innerWidth <= 900)) {
    return 'mobile';
  }
  return 'desktop';
}

function applyLayout() {
  els.body.dataset.layout = detectLayout();
}

window.addEventListener('resize', applyLayout);
applyLayout();

els.controls.addEventListener('click', (e) => {
  const ctl = e.target.closest('[data-ctl]')?.dataset.ctl;
  if (ctl === 'restart') player.restart();
  else if (ctl === 'back') player.back();
  else if (ctl === 'next') player.next();
  else if (ctl === 'play') player.toggle();
});

els.speed.addEventListener('input', () => {
  const value = Number(els.speed.value);
  els.speedOut.textContent = `${value}x`;
  if (mode !== 'play') view.speed = value;
});

document.addEventListener('keydown', (e) => {
  if (mode === 'play' || e.target !== document.body || e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.key === ' ') player.toggle();
  else if (e.key === 'ArrowRight') player.next();
  else if (e.key === 'ArrowLeft') player.back();
  else if (e.key.toLowerCase() === 'r') player.restart();
  else return;
  e.preventDefault();
});

setLetters(ui.letters);

const first = location.hash.slice(1);
showTab(TAB_IDS.includes(first) ? first : DEFAULT_TAB, {}, { push: false });
