import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { stradellaCellForKey, isStradellaKey } from '../play/accordion/stradella-keys.js';
import { renderStradella } from '../play/accordion/stradella.js';

const STANDARD_120 = { rowCount: 6, colCount: 20, anchorCol: 10 };

describe('stradellaCellForKey', () => {
  it('puts 5, T, G, and B on the C column and walks out to either side', () => {
    assert.deepEqual(stradellaCellForKey('Digit5', false, STANDARD_120), { row: 0, col: 10 });
    assert.deepEqual(stradellaCellForKey('KeyT', false, STANDARD_120), { row: 1, col: 10 });
    assert.deepEqual(stradellaCellForKey('KeyG', false, STANDARD_120), { row: 2, col: 10 });
    assert.deepEqual(stradellaCellForKey('KeyB', false, STANDARD_120), { row: 3, col: 10 });
    assert.deepEqual(stradellaCellForKey('Digit4', false, STANDARD_120), { row: 0, col: 9 });
    assert.deepEqual(stradellaCellForKey('Digit6', false, STANDARD_120), { row: 0, col: 11 });
    assert.deepEqual(stradellaCellForKey('Digit1', false, STANDARD_120), { row: 0, col: 6 });
    assert.deepEqual(stradellaCellForKey('KeyQ', false, STANDARD_120), { row: 1, col: 6 });
    assert.deepEqual(stradellaCellForKey('Slash', false, STANDARD_120), { row: 3, col: 15 });
  });

  it('keeps 5 on C when a smaller instrument has fewer columns', () => {
    const eight = { rowCount: 2, colCount: 4, anchorCol: 2 };
    assert.deepEqual(stradellaCellForKey('Digit5', false, eight), { row: 0, col: 2 });
    assert.deepEqual(stradellaCellForKey('Digit3', false, eight), { row: 0, col: 0 });
    assert.equal(stradellaCellForKey('Digit2', false, eight), null);
    assert.equal(stradellaCellForKey('Digit7', false, eight), null);
  });

  it('Shift swaps major for dom 7 and minor for dim 7, leaving the note rows', () => {
    assert.deepEqual(stradellaCellForKey('KeyA', true, STANDARD_120), { row: 4, col: 6 });
    assert.deepEqual(stradellaCellForKey('KeyX', true, STANDARD_120), { row: 5, col: 7 });
    assert.deepEqual(stradellaCellForKey('Digit1', true, STANDARD_120), { row: 0, col: 6 });
    assert.deepEqual(stradellaCellForKey('KeyQ', true, STANDARD_120), { row: 1, col: 6 });
  });

  it('returns null for keys outside the rendered grid', () => {
    const tiny = { rowCount: 2, colCount: 4 };
    assert.equal(stradellaCellForKey('KeyA', false, tiny), null);
    assert.equal(stradellaCellForKey('Digit5', false, tiny), null);
    assert.equal(stradellaCellForKey('KeyZ', true, { rowCount: 5, colCount: 20 }), null);
    assert.equal(stradellaCellForKey('Space', false, STANDARD_120), null);
  });

  it('keeps 5 on C when the grid is flipped, and mirrors the other keys', () => {
    const grid = { rowCount: 6, colCount: 20, anchorCol: 10 };
    assert.deepEqual(stradellaCellForKey('Digit5', false, { ...grid, flip: 'horizontal' }), {
      row: 0,
      col: 10
    });
    assert.deepEqual(stradellaCellForKey('Digit6', false, { ...grid, flip: 'horizontal' }), {
      row: 0,
      col: 9
    });
    assert.deepEqual(stradellaCellForKey('Digit1', false, { ...grid, flip: 'vertical' }), {
      row: 5,
      col: 6
    });
    assert.deepEqual(stradellaCellForKey('Digit1', false, { ...grid, flip: 'both' }), {
      row: 5,
      col: 14
    });
  });
});

describe('Shift chord swap', () => {
  it('turns a held major into a 7th and a held minor into a diminished, then back', () => {
    const dom = new JSDOM('<!doctype html><html><body></body></html>');
    globalThis.window = dom.window;
    globalThis.document = dom.window.document;
    globalThis.HTMLElement = dom.window.HTMLElement;

    const root = document.createElement('div');
    document.body.appendChild(root);
    const stradella = renderStradella(root, {
      initialLayout: 'standard',
      size: '120',
      onPress() {},
      onRelease() {}
    });

    const sounding = () =>
      [...root.querySelectorAll('.stradella-button.active')].map((btn) =>
        btn.getAttribute('aria-label')
      );

    stradella.keyDown('KeyA', false);
    stradella.keyDown('KeyZ', false);
    stradella.keyDown('Digit1', false);
    assert.deepEqual(sounding(), ['Counter-bass E', 'Major E', 'Minor E']);

    stradella.setShift(true);
    assert.deepEqual(sounding(), ['Counter-bass E', 'Dom 7 E', 'Dim 7 E']);

    stradella.setShift(false);
    assert.deepEqual(sounding(), ['Counter-bass E', 'Major E', 'Minor E']);

    stradella.keyUp('KeyA');
    stradella.keyUp('KeyZ');
    stradella.keyUp('Digit1');
    assert.deepEqual(sounding(), []);
  });

  it('restores a minor that had no diminished button while Shift was held', () => {
    const dom = new JSDOM('<!doctype html><html><body></body></html>');
    globalThis.document = dom.window.document;
    globalThis.window = dom.window;
    globalThis.HTMLElement = dom.window.HTMLElement;

    const root = document.createElement('div');
    document.body.appendChild(root);
    const stradella = renderStradella(root, {
      initialLayout: 'eastern',
      size: '120',
      onPress() {},
      onRelease() {}
    });
    const sounding = () =>
      [...root.querySelectorAll('.stradella-button.active')].map((btn) => btn.dataset.row);

    stradella.keyDown('KeyZ', false);
    assert.deepEqual(sounding(), ['minor']);
    stradella.setShift(true);
    assert.deepEqual(sounding(), []);
    stradella.setShift(false);
    assert.deepEqual(sounding(), ['minor']);
    stradella.keyUp('KeyZ');
    assert.deepEqual(sounding(), []);
  });
});

describe('C column anchor', () => {
  function mount(size) {
    const dom = new JSDOM('<!doctype html><html><body></body></html>');
    globalThis.window = dom.window;
    globalThis.document = dom.window.document;
    globalThis.HTMLElement = dom.window.HTMLElement;
    const root = document.createElement('div');
    document.body.appendChild(root);
    const stradella = renderStradella(root, {
      initialLayout: 'standard',
      size,
      onPress() {},
      onRelease() {}
    });
    const columnFor = (code) => {
      stradella.keyDown(code, false);
      const col = root.querySelector('.stradella-button.active')?.dataset.col ?? null;
      stradella.keyUp(code);
      return col;
    };
    return columnFor;
  }

  it('plays the C column from 5 on both a 120-bass and an 8-bass', () => {
    const full = mount('120');
    assert.equal(full('Digit5'), 'C');
    assert.equal(full('KeyT'), 'C');
    assert.equal(full('KeyG'), 'C');
    assert.equal(full('KeyB'), 'C');
    assert.equal(full('Digit4'), 'G');
    assert.equal(full('Digit6'), 'F');

    const tiny = mount('8');
    assert.equal(tiny('Digit5'), 'C');
    assert.equal(tiny('Digit1'), null);
  });
});

describe('isStradellaKey', () => {
  it('claims the four grid rows only', () => {
    assert.equal(isStradellaKey('KeyM'), true);
    assert.equal(isStradellaKey('Digit0'), true);
    assert.equal(isStradellaKey('BracketLeft'), false);
    assert.equal(isStradellaKey('ArrowLeft'), false);
  });
});
