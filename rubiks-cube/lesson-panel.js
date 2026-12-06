// The lesson page: plain-language steps on one side, picture cards on the
// other. Picking a card loads that case onto the 3D cube.

import { applyMoves, parseMoves, solvedState } from './cube-core.js';
import { focusMask } from './lessons.js';
import { miniCube } from './mini-cube.js';

export const esc = (text) => String(text).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** "R U R' U' R U R' U'" -> "R U R' U' ×2". */
export function compressRepeats(moves) {
  for (let k = 1; k <= 6; k++) {
    if (moves.length % k || moves.length / k < 2) continue;
    const chunk = moves.slice(0, k);
    let same = true;
    for (let i = k; i < moves.length && same; i++) same = moves[i] === chunk[i % k];
    if (same) return `${chunk.join(' ')} \u00d7${moves.length / k}`;
  }
  return moves.join(' ');
}

/** The moves a card shows: each group, repeats folded, groups joined by a gap. */
export function cardMoves(groups) {
  return groups.map((g) => compressRepeats(parseMoves(g.moves))).join('  \u00b7  ');
}

export function caseStart(c) {
  return applyMoves(solvedState(), parseMoves(c.setup || ''));
}

/**
 * Build the lesson into container. `app.loadCase(info)` is called when a card
 * is chosen. Returns { select(i), destroy() }.
 */
export function mountLesson(app, container, lesson) {
  const steps = lesson.steps.map((s) => `<li>${esc(s)}</li>`).join('');
  const wrong = lesson.wrong
    .map((w) => `<div class="wrong"><h4>${esc(w.title)}</h4><p>${esc(w.text)}</p></div>`)
    .join('');
  const done = lesson.done.map((d) => `<p>${esc(d)}</p>`).join('');

  const cards = lesson.cases
    .map((c, i) => {
      const start = caseStart(c);
      const piece = lesson.pieces ? lesson.pieces[i] : null;
      const mask = focusMask(start, lesson.focus, piece ? [piece] : []);
      const svg = miniCube(start, {
        view: c.view,
        mask,
        highlight: c.highlight || null,
        label: `${c.title}`
      });
      return `<li><button type="button" class="card" data-case="${i}" aria-pressed="false">
        <span class="pic">${svg}</span>
        <span class="card-title">${esc(c.title)}</span>
        <span class="card-desc">${esc(c.desc)}</span>
        <span class="card-moves">${esc(cardMoves(c.groups))}</span>
      </button></li>`;
    })
    .join('');

  container.innerHTML = `
    <div class="lesson">
      <article class="lesson-text">
        <h2>${esc(lesson.title)}</h2>
        <p class="summary">${esc(lesson.summary)}</p>
        <div class="callout hold"><h3>Hold like this</h3><p>${esc(lesson.hold)}</p></div>
        <ol class="steps">${steps}</ol>
        <div class="callout done"><h3>You are done when</h3>${done}</div>
        <h3 class="wrong-head">If something looks wrong</h3>
        ${wrong}
      </article>
      <section class="lesson-cases" aria-label="${esc(lesson.caseHeading)}">
        <h3>${esc(lesson.caseHeading)}</h3>
        <ul class="cards">${cards}</ul>
      </section>
    </div>`;

  const buttons = [...container.querySelectorAll('.card')];
  let selected = -1;
  const select = (i) => {
    selected = i;
    buttons.forEach((b, n) => b.setAttribute('aria-pressed', String(n === i)));
    const c = lesson.cases[i];
    const piece = lesson.pieces ? lesson.pieces[i] : null;
    app.loadCase({
      title: c.title,
      desc: c.desc,
      start: caseStart(c),
      groups: c.groups.map((g) => ({ label: g.label, moves: parseMoves(g.moves) })),
      focus: { base: lesson.focus, pieces: piece ? [piece] : [] }
    });
  };
  const onClick = (e) => {
    const b = e.target.closest('.card');
    if (b) select(Number(b.dataset.case));
  };
  container.addEventListener('click', onClick);
  select(0);

  return {
    select,
    get selected() {
      return selected;
    },
    destroy() {
      container.removeEventListener('click', onClick);
    }
  };
}
