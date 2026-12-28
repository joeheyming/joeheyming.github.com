// Play mode: turn the cube yourself, scramble it, solve it against the clock.
// Drag a face or a middle row, or use the keys U D L R F B M E S (Shift for counter-clockwise).

import {
  applyMove,
  applyMoves,
  invertMove,
  isSolved,
  makeMove,
  randomScramble,
  solvedState,
  standardHold
} from './cube-core.js';
import { esc } from './lesson-panel.js';

const BEST_KEY = 'rubiks-cube:best';

// The game survives a trip to the coach or a lesson: the cube, the move list
// and the running clock are kept here until the page closes.
let session = null;
const KEYS = 'udlrfbmes';

export function formatTime(ms) {
  const total = Math.max(0, Math.floor(ms / 100));
  const tenths = total % 10;
  const seconds = Math.floor(total / 10) % 60;
  const minutes = Math.floor(total / 600);
  return `${minutes}:${String(seconds).padStart(2, '0')}.${tenths}`;
}

function readBest() {
  try {
    const best = JSON.parse(localStorage.getItem(BEST_KEY) || 'null');
    return best && Number.isFinite(best.ms) ? best : null;
  } catch {
    return null;
  }
}

function writeBest(best) {
  try {
    localStorage.setItem(BEST_KEY, JSON.stringify(best));
  } catch {
    // Private mode or a full disk: the best time just is not remembered.
  }
}

/**
 * @param {object} app see index.js
 * @param {HTMLElement} container
 * @param {{ start?: string[] }} [params]
 */
export function mountPlay(app, container, params = {}) {
  const view = app.view;
  container.innerHTML = `
    <div class="play">
      <h2>Play</h2>
      <p class="summary">The cube is scrambled. Solve it against the clock. Stuck? Ask for a hint, or let the coach take over.</p>
      <div class="hud">
        <div class="stat"><span class="stat-label">Time</span><span class="stat-value" data-time>0:00.0</span></div>
        <div class="stat"><span class="stat-label">Moves</span><span class="stat-value" data-moves>0</span></div>
        <div class="stat"><span class="stat-label">Best</span><span class="stat-value" data-best>none yet</span></div>
      </div>
      <p class="play-status" role="status" aria-live="polite" data-status></p>
      <div class="turn-pad" role="group" aria-label="Turn faces">
        <button type="button" class="btn turn-btn" data-move="U" aria-label="Turn top clockwise">U</button>
        <button type="button" class="btn turn-btn" data-move="U'" aria-label="Turn top counter-clockwise">U&rsquo;</button>
        <button type="button" class="btn turn-btn" data-move="R" aria-label="Turn right clockwise">R</button>
        <button type="button" class="btn turn-btn" data-move="R'" aria-label="Turn right counter-clockwise">R&rsquo;</button>
        <button type="button" class="btn turn-btn" data-move="F" aria-label="Turn front clockwise">F</button>
        <button type="button" class="btn turn-btn" data-move="F'" aria-label="Turn front counter-clockwise">F&rsquo;</button>
        <button type="button" class="btn turn-btn" data-move="L" aria-label="Turn left clockwise">L</button>
        <button type="button" class="btn turn-btn" data-move="L'" aria-label="Turn left counter-clockwise">L&rsquo;</button>
        <button type="button" class="btn turn-btn" data-move="D" aria-label="Turn bottom clockwise">D</button>
        <button type="button" class="btn turn-btn" data-move="D'" aria-label="Turn bottom counter-clockwise">D&rsquo;</button>
        <button type="button" class="btn turn-btn" data-move="B" aria-label="Turn back clockwise">B</button>
        <button type="button" class="btn turn-btn" data-move="B'" aria-label="Turn back counter-clockwise">B&rsquo;</button>
      </div>
      <div class="view-pad" role="group" aria-label="Rotate cube view">
        <button type="button" class="btn view-btn" data-view="left" aria-label="Rotate view left">&larr; View</button>
        <button type="button" class="btn view-btn" data-view="right" aria-label="Rotate view right">View &rarr;</button>
        <button type="button" class="btn view-btn" data-view="up" aria-label="Tilt view up">&uarr; Tilt</button>
        <button type="button" class="btn view-btn" data-view="down" aria-label="Tilt view down">&darr; Tilt</button>
        <button type="button" class="btn view-btn" data-view="reset" aria-label="Reset cube view">Reset view</button>
      </div>
      <div class="row">
        <button type="button" class="btn primary" data-act="scramble">New scramble</button>
        <button type="button" class="btn" data-act="undo">Undo</button>
        <button type="button" class="btn" data-act="reset">Solved cube</button>
        <button type="button" class="btn" data-act="hint">Hint</button>
        <button type="button" class="btn" data-act="coach">Solve for me</button>
      </div>
      <div class="callout hint" data-hint hidden></div>
      <div class="callout">
        <h3>Controls</h3>
        <ul class="controls-list">
          <li><strong>Drag a face or a middle row</strong> to turn that layer the way you drag it.</li>
          <li><strong>Drag the background</strong> to look around the cube.</li>
          <li><strong>Keys</strong> U D L R F B turn a face clockwise, M E S turn the middle rows. Hold Shift for counter-clockwise.</li>
        </ul>
      </div>
    </div>`;

  const $ = (sel) => container.querySelector(sel);
  const timeEl = $('[data-time]');
  const movesEl = $('[data-moves]');
  const bestEl = $('[data-best]');
  const statusEl = $('[data-status]');
  const hintEl = $('[data-hint]');

  let state;
  let moves = [];
  let scrambled = false;
  let busy = false;
  let hinted = false;
  let startedAt = null;
  let timer = 0;
  let elapsed = 0;

  if (params.start) {
    state = params.start.slice();
  } else if (session) {
    ({ state, moves, scrambled, hinted, elapsed } = session);
    state = state.slice();
    moves = moves.slice();
  } else {
    // A fresh visit opens on a random cube, ready to turn.
    state = applyMoves(solvedState(), randomScramble(25));
    scrambled = true;
  }

  const showBest = () => {
    const best = readBest();
    bestEl.textContent = best ? `${formatTime(best.ms)} \u00b7 ${best.moves} moves` : 'none yet';
  };

  const say = (text) => {
    statusEl.textContent = text;
  };

  const tick = () => {
    if (startedAt !== null) timeEl.textContent = formatTime(performance.now() - startedAt);
  };

  const stopTimer = () => {
    clearInterval(timer);
    timer = 0;
  };

  const clearHint = () => {
    hintEl.hidden = true;
    app.showArrow(null);
  };

  const update = () => {
    movesEl.textContent = String(moves.length);
  };

  const finish = () => {
    const ms = performance.now() - startedAt;
    stopTimer();
    startedAt = null;
    scrambled = false;
    timeEl.textContent = formatTime(ms);
    const best = readBest();
    const record = !hinted && (!best || ms < best.ms);
    if (record) writeBest({ ms: Math.round(ms), moves: moves.length });
    showBest();
    say(
      `Solved in ${formatTime(ms)} with ${moves.length} moves.${
        record
          ? ' That is a new best!'
          : hinted
          ? ' Hints used, so it does not count as a best.'
          : ''
      }`
    );
    app.celebrate();
  };

  const userMove = (move) => {
    if (busy || !move) return;
    clearHint();
    state = applyMove(state, move);
    moves.push(move);
    update();
    view.turn(move, { duration: 220 });
    if (scrambled && startedAt === null) {
      startedAt = performance.now();
      timer = setInterval(tick, 100);
      say('Go!');
    }
    if (scrambled && isSolved(state)) finish();
    else if (!scrambled && isSolved(state) && moves.length) say('Solved.');
  };

  const scramble = async () => {
    if (busy) return;
    busy = true;
    clearHint();
    stopTimer();
    startedAt = null;
    hinted = false;
    moves = [];
    update();
    timeEl.textContent = formatTime(0);
    say('Scrambling\u2026');
    const sequence = randomScramble(25);
    let last;
    for (const move of sequence) {
      state = applyMove(state, move);
      last = view.turn(move, { duration: 70 });
    }
    await last;
    busy = false;
    scrambled = true;
    say('Scrambled. The timer starts on your first turn.');
  };

  const undo = () => {
    if (busy || !moves.length) return;
    clearHint();
    const move = invertMove(moves.pop());
    state = applyMove(state, move);
    update();
    view.turn(move, { duration: 220 });
  };

  const reset = () => {
    if (busy) return;
    clearHint();
    stopTimer();
    startedAt = null;
    scrambled = false;
    hinted = false;
    moves = [];
    state = solvedState();
    view.setState(state);
    update();
    timeEl.textContent = formatTime(0);
    say('Back to a solved cube. Turn it freely, or press Scramble.');
  };

  const hint = async () => {
    if (busy) return;
    if (isSolved(state)) {
      say('The cube is already solved.');
      return;
    }
    try {
      const { solve } = await import('./solver.js');
      // Middle-row turns carry the centres, so ask the solver about the cube held the usual way
      // and translate its moves back onto the faces as they sit now.
      const hold = standardHold(state);
      const part = solve(hold.state).parts[0];
      const shown = part.moves.map(hold.toActual);
      hinted = true;
      hintEl.hidden = false;
      hintEl.innerHTML = `<h3>${esc(part.title)}</h3><p>${esc(part.text)}</p><p class="mono">${esc(
        shown.join(' ')
      )}</p>`;
      app.showArrow(shown[0]);
    } catch {
      say('The hint did not load. Try again.');
    }
  };

  const onClick = (e) => {
    const moveBtn = e.target.closest('[data-move]');
    if (moveBtn) {
      userMove(moveBtn.dataset.move);
      return;
    }
    const viewBtn = e.target.closest('[data-view]');
    if (viewBtn) {
      const dir = viewBtn.dataset.view;
      if (dir === 'left') view.nudgeView(0, -35);
      else if (dir === 'right') view.nudgeView(0, 35);
      else if (dir === 'up') view.nudgeView(25, 0);
      else if (dir === 'down') view.nudgeView(-25, 0);
      else if (dir === 'reset') view.resetView();
      return;
    }
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (act === 'scramble') scramble();
    else if (act === 'undo') undo();
    else if (act === 'reset') reset();
    else if (act === 'hint') hint();
    else if (act === 'coach') app.go('solve', { start: standardHold(state).state });
  };
  container.addEventListener('click', onClick);

  const onKey = (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const tag = e.target && e.target.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    const key = e.key.toLowerCase();
    if (key.length !== 1 || !KEYS.includes(key)) return;
    e.preventDefault();
    userMove(makeMove(key.toUpperCase(), e.shiftKey ? 3 : 1));
  };
  document.addEventListener('keydown', onKey);

  view.interactive = true;
  view.onUserMove = userMove;
  view.speed = 1;
  app.loadFree(state);
  showBest();
  update();
  if (elapsed > 0 && scrambled && !isSolved(state)) {
    startedAt = performance.now() - elapsed;
    timer = setInterval(tick, 100);
    tick();
    say('Welcome back. The clock kept running.');
  } else if (isSolved(state)) {
    say('Turn the cube, or press New scramble for a timed solve.');
  } else if (scrambled) {
    say('Scrambled. The timer starts on your first turn.');
  } else {
    say('Turn the cube to solve it. Press New scramble for a fresh timed one.');
  }

  return {
    destroy() {
      session = {
        state: state.slice(),
        moves: moves.slice(),
        scrambled,
        hinted,
        elapsed: startedAt === null ? 0 : performance.now() - startedAt
      };
      stopTimer();
      clearHint();
      document.removeEventListener('keydown', onKey);
      container.removeEventListener('click', onClick);
      view.interactive = false;
      view.onUserMove = null;
    }
  };
}
