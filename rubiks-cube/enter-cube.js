// "Enter my cube": an unfolded cube you paint with the colours on your own
// cube. Centres are fixed (yellow top, green front), so the grid always means
// the same thing.

import {
  COLOR_HEX,
  COLOR_NAME,
  FACELETS,
  FACE_COLOR,
  FACE_NAME,
  validateState
} from './cube-core.js';

const PALETTE = ['Y', 'W', 'G', 'B', 'O', 'R'];
const BLANK = 'X';

const isCentre = (f) => f.row === 1 && f.col === 1;

/** A starting grid with only the centres filled in. */
export const blankGrid = () => FACELETS.map((f) => (isCentre(f) ? FACE_COLOR[f.face] : BLANK));

/**
 * @param {HTMLElement} container
 * @param {{ state: string[], onSolve: (state: string[]) => void, onCancel: () => void }} opts
 */
export function mountEditor(container, { state, onSolve, onCancel }) {
  let grid = state.slice();
  let paint = 'W';

  const faceHtml = (face) => {
    const cells = FACELETS.filter((f) => f.face === face)
      .map((f) => {
        const label = `${FACE_NAME[face]} face, row ${f.row + 1}, column ${f.col + 1}`;
        return `<button type="button" class="cell" data-i="${f.index}" aria-label="${label}"${
          isCentre(f) ? ' disabled data-centre' : ''
        }></button>`;
      })
      .join('');
    return `<div class="net-face net-${face}" role="group" aria-label="${FACE_NAME[face]} face">${cells}</div>`;
  };

  container.innerHTML = `
    <div class="editor">
      <h3>Enter my cube</h3>
      <p>Hold your cube with yellow on top and green facing you. Pick a colour, then tap the stickers to match your cube. The grid is the cube unfolded: top, then left, front, right and back across, then bottom.</p>
      <div class="palette" role="radiogroup" aria-label="Colour to paint">
        ${PALETTE.map(
          (c) =>
            `<button type="button" class="swatch" role="radio" data-color="${c}" aria-label="${
              COLOR_NAME[c]
            }" aria-checked="${c === paint}" style="--sw:${COLOR_HEX[c]}"></button>`
        ).join('')}
      </div>
      <div class="net">${['U', 'L', 'F', 'R', 'B', 'D'].map(faceHtml).join('')}</div>
      <p class="editor-msg" role="status" aria-live="polite"></p>
      <div class="row">
        <button type="button" class="btn primary" data-act="solve">Solve this cube</button>
        <button type="button" class="btn" data-act="clear">Clear</button>
        <button type="button" class="btn" data-act="cancel">Cancel</button>
      </div>
    </div>`;

  const msg = container.querySelector('.editor-msg');
  const cells = [...container.querySelectorAll('.cell')];
  const swatches = [...container.querySelectorAll('.swatch')];

  const draw = () => {
    cells.forEach((cell) => {
      const color = grid[Number(cell.dataset.i)];
      cell.style.background = color === BLANK ? '' : COLOR_HEX[color];
      if (color === BLANK) cell.dataset.blank = '';
      else delete cell.dataset.blank;
    });
    swatches.forEach((s) => s.setAttribute('aria-checked', String(s.dataset.color === paint)));
  };
  draw();

  const onClick = (e) => {
    const swatch = e.target.closest('.swatch');
    if (swatch) {
      paint = swatch.dataset.color;
      draw();
      return;
    }
    const cell = e.target.closest('.cell');
    if (cell && !cell.disabled) {
      grid[Number(cell.dataset.i)] = paint;
      msg.textContent = '';
      draw();
      return;
    }
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (act === 'clear') {
      grid = blankGrid();
      msg.textContent = '';
      draw();
    } else if (act === 'cancel') {
      onCancel();
    } else if (act === 'solve') {
      const blanks = grid.filter((c) => c === BLANK).length;
      if (blanks) {
        msg.textContent = `Paint every sticker first. ${blanks} left.`;
        return;
      }
      const check = validateState(grid);
      if (!check.ok) {
        msg.textContent = check.error;
        return;
      }
      msg.textContent = '';
      onSolve(grid.slice());
    }
  };
  container.addEventListener('click', onClick);

  return {
    destroy() {
      container.removeEventListener('click', onClick);
      container.textContent = '';
    }
  };
}
