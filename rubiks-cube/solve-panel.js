// "Solve any cube": a coach that works from any position and shows the moves
// one small part at a time. The parts come from solver.js, so the same
// layer-by-layer method the lessons teach is the one the coach follows.

import { applyMoves, formatMoves, isSolved, randomScramble, solvedState } from './cube-core.js';
import { STAGE_FOCUS } from './lessons.js';
import { compressRepeats, esc } from './lesson-panel.js';
import { blankGrid, mountEditor } from './enter-cube.js';
import { HOLD_TEXT, solve } from './solver.js';

/**
 * @param {object} app see index.js
 * @param {HTMLElement} container
 * @param {{ start?: string[] }} [params] a cube to solve instead of a new scramble
 */
export function mountSolve(app, container, params = {}) {
  container.innerHTML = `
    <div class="solve">
      <h2>Solve any cube</h2>
      <p class="summary">The coach finds the next piece, says which case it is, and shows the moves. It works from any position, so every situation is covered.</p>
      <div class="callout hold"><h3>Hold like this</h3><p>${esc(HOLD_TEXT)}</p></div>
      <div class="row">
        <button type="button" class="btn primary" data-act="scramble">New scramble</button>
        <button type="button" class="btn" data-act="enter">Enter my cube</button>
      </div>
      <div class="solve-body" aria-live="polite"></div>
    </div>`;

  const body = container.querySelector('.solve-body');
  let plan = null;
  let partButtons = [];
  let editor = null;
  let lastStage = null;

  const closeEditor = () => {
    editor?.destroy();
    editor = null;
  };

  const renderPlan = (scramble) => {
    const parts = plan.parts;
    const scrambleHtml = scramble
      ? `<details class="scramble"><summary>Scramble to copy onto your own cube</summary><p class="mono">${esc(
          formatMoves(scramble)
        )}</p></details>`
      : '';
    const summary = parts.length
      ? `<p class="plan-summary"><strong>${scramble ? 'Scrambled cube' : 'Your cube'}:</strong> ${
          plan.totalMoves
        } moves in ${parts.length} parts. Tap any part to jump to it.</p>`
      : '<p class="plan-summary">This cube is already solved. Press New scramble, or enter your own cube.</p>';

    const stages = plan.stages
      .filter((s) => s.parts.length)
      .map((s) => {
        const count = s.parts.reduce((n, p) => n + p.moves.length, 0);
        const items = s.parts
          .map(
            (p) => `<li><button type="button" class="part" data-part="${
              p.index
            }" aria-current="false">
              <span class="part-n">${p.index + 1}</span>
              <span class="part-body">
                <span class="part-title">${esc(p.title)}</span>
                <span class="part-text">${esc(p.text)}</span>
                <span class="part-moves">${esc(compressRepeats(p.moves))}</span>
              </span>
            </button></li>`
          )
          .join('');
        return `<section class="stage-group">
          <h3>${esc(s.title)} <span class="count">${count} moves</span></h3>
          <ol class="parts">${items}</ol>
        </section>`;
      })
      .join('');

    body.innerHTML = `${summary}${scrambleHtml}<p class="done-msg" hidden>Solved! Press New scramble to go again.</p>${stages}`;
    partButtons = [...body.querySelectorAll('.part')];
  };

  const load = (state, scramble) => {
    closeEditor();
    try {
      plan = solve(state);
    } catch (error) {
      plan = null;
      body.innerHTML = `<p class="error" role="alert">${esc(error.message)}</p>`;
      return;
    }
    renderPlan(scramble);
    lastStage = null;
    app.loadSequence({
      start: state,
      groups: plan.parts.map((p) => ({ label: p.title, moves: p.moves, desc: p.text })),
      desc: '',
      focus: { base: 'all', pieces: [] }
    });
  };

  const scramble = () => {
    const moves = randomScramble(25);
    load(applyMoves(solvedState(), moves), moves);
  };

  const enter = () => {
    const start = app.player.states[0] || solvedState();
    body.textContent = '';
    const host = document.createElement('div');
    body.append(host);
    editor = mountEditor(host, {
      state: isSolved(start) ? blankGrid() : start,
      onSolve: (state) => load(state, null),
      onCancel: () => {
        closeEditor();
        if (plan) renderPlan(null);
        else scramble();
      }
    });
  };

  const onClick = (e) => {
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (act === 'scramble') scramble();
    else if (act === 'enter') enter();
    const part = e.target.closest('.part');
    if (part) app.player.seekGroup(Number(part.dataset.part));
  };
  container.addEventListener('click', onClick);

  const unsubscribe = app.subscribe((info) => {
    if (!plan) return;
    const done = info.atEnd && info.total > 0;
    const msg = body.querySelector('.done-msg');
    if (msg) msg.hidden = !done;
    partButtons.forEach((b, i) => {
      const current = !done && i === info.groupIndex;
      const finished = done || i < info.groupIndex;
      b.setAttribute('aria-current', String(current));
      b.classList.toggle('finished', finished);
      if (current && info.playing) b.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    });
    const part = plan.parts[info.groupIndex];
    const stage = done || !part ? 'uperm' : part.stage;
    if (stage !== lastStage) {
      lastStage = stage;
      app.setFocusSpec({ base: STAGE_FOCUS[stage] || 'all', pieces: [] });
    }
  });

  if (params.start) load(params.start, null);
  else scramble();

  return {
    destroy() {
      unsubscribe();
      closeEditor();
      container.removeEventListener('click', onClick);
    }
  };
}
