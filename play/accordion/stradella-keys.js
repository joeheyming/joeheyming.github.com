/**
 * QWERTY → Stradella grid mapping for the horizontal bass view.
 *
 * The four letter rows of a keyboard are already staggered diagonally,
 * just like the Stradella rows, so each keyboard row drives one bass row.
 * Columns are anchored on the C column, not the left edge: the `5` key
 * (and `T`, `G`, `B` under it) plays C, and the keys to either side walk
 * the circle of fifths. On a 120-bass that reaches E through D♭. A smaller
 * instrument keeps C under `5`; keys past its ends do nothing.
 *
 *   1 2 3 4 5 6 7 8 9 0   → first row   (counter-bass on a standard layout)
 *   Q W E R T Y U I O P   → second row  (bass)
 *   A S D F G H J K L ;   → third row   (major)
 *   Z X C V B N M , . /   → fourth row  (minor)
 *
 * Shift is a live chord swap: while it is held, the major row plays
 * dominant 7ths and the minor row plays diminished 7ths. The note rows
 * are unchanged. Releasing Shift puts a still-held chord back.
 *
 * Flip mirrors around that C column, so `5` still plays C and the keys
 * on either side follow the buttons as drawn.
 *
 * Uses `KeyboardEvent.code` (physical position), so Shift and non-US
 * layouts don't change which button a key lands on.
 */

const KEY_ROWS = [
  [
    'Digit1',
    'Digit2',
    'Digit3',
    'Digit4',
    'Digit5',
    'Digit6',
    'Digit7',
    'Digit8',
    'Digit9',
    'Digit0'
  ],
  ['KeyQ', 'KeyW', 'KeyE', 'KeyR', 'KeyT', 'KeyY', 'KeyU', 'KeyI', 'KeyO', 'KeyP'],
  ['KeyA', 'KeyS', 'KeyD', 'KeyF', 'KeyG', 'KeyH', 'KeyJ', 'KeyK', 'KeyL', 'Semicolon'],
  ['KeyZ', 'KeyX', 'KeyC', 'KeyV', 'KeyB', 'KeyN', 'KeyM', 'Comma', 'Period', 'Slash']
];

const KEY_POSITIONS = new Map();
KEY_ROWS.forEach((codes, keyRow) => {
  codes.forEach((code, col) => KEY_POSITIONS.set(code, { keyRow, col }));
});

/** Key-row index of 5 / T / G / B, the keys that play the C column. */
const HOME_KEY_COL = 4;

/** True when the key is one of the four grid rows, whether or not this layout has a button there. */
export function isStradellaKey(code) {
  return KEY_POSITIONS.has(code);
}

/**
 * Resolve a physical key to a grid cell.
 *
 * @param {string} code      `KeyboardEvent.code`
 * @param {boolean} shiftKey whether Shift is held
 * @param {{ rowCount: number, colCount: number, anchorCol?: number, flip?: string }} grid
 *   `anchorCol` is the rendered index of the C column. It defaults to the
 *   home key itself, which left-aligns the rows.
 * @returns {{ row: number, col: number } | null} indices into the rendered
 *   rows / buttons, or null when the key has no button on this grid
 */
export function stradellaCellForKey(code, shiftKey, grid) {
  const pos = KEY_POSITIONS.get(code);
  if (!pos) return null;
  let row = pos.keyRow;
  // Shift only swaps the two chord rows (major → dom 7, minor → dim 7).
  if (shiftKey && row >= 2) row += 2;
  if (row < 0 || row >= grid.rowCount) return null;

  const flip = grid.flip || 'normal';
  const anchor = Number.isInteger(grid.anchorCol) ? grid.anchorCol : HOME_KEY_COL;
  const mirrorCol = flip === 'horizontal' || flip === 'both';
  const visual = (index) => (mirrorCol ? grid.colCount - 1 - index : index);
  const visualCol = visual(anchor) + (pos.col - HOME_KEY_COL);
  if (visualCol < 0 || visualCol >= grid.colCount) return null;

  if (flip === 'vertical' || flip === 'both') row = grid.rowCount - 1 - row;
  return { row, col: visual(visualCol) };
}
