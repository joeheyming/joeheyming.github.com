import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';
import {
  canAutoComplete,
  canMoveToFoundation,
  canMoveToTableau,
  createDeck,
  dealGame,
  drawFromStock,
  findHint,
  isWon,
  moveCards,
  stepAutoComplete,
  undo
} from '../solitaire/engine.js';

function card(suit, rank, faceUp = true) {
  return { id: `${suit}-${rank}`, suit, rank, faceUp };
}

function emptyState(overrides = {}) {
  return {
    stock: [],
    waste: [],
    foundations: [[], [], [], []],
    tableau: [[], [], [], [], [], [], []],
    drawCount: 1,
    score: 0,
    moves: 0,
    wastePasses: 0,
    history: [],
    won: false,
    ...overrides
  };
}

describe('Solitaire engine', () => {
  it('deals a valid 52-card Klondike layout', () => {
    const state = dealGame({ drawCount: 1 });
    assert.equal(state.tableau.length, 7);

    const seen = new Set();
    for (let col = 0; col < 7; col++) {
      assert.equal(state.tableau[col].length, col + 1);
      for (let row = 0; row <= col; row++) {
        const c = state.tableau[col][row];
        assert.equal(c.faceUp, row === col);
        seen.add(c.id);
      }
    }

    assert.equal(state.stock.length, 24);
    for (const c of state.stock) {
      assert.equal(c.faceUp, false);
      seen.add(c.id);
    }
    assert.equal(seen.size, 52);
    assert.equal(createDeck().length, 52);
  });

  it('validates foundation and tableau placement rules', () => {
    assert.equal(canMoveToFoundation(card('spades', 1), []), true);
    assert.equal(canMoveToFoundation(card('spades', 2), []), false);
    assert.equal(canMoveToFoundation(card('spades', 2), [card('spades', 1)]), true);
    assert.equal(canMoveToFoundation(card('hearts', 2), [card('spades', 1)]), false);

    assert.equal(canMoveToTableau(card('hearts', 13), []), true);
    assert.equal(canMoveToTableau(card('hearts', 12), []), false);
    assert.equal(canMoveToTableau(card('hearts', 6), [card('spades', 7)]), true);
    assert.equal(canMoveToTableau(card('clubs', 6), [card('spades', 7)]), false);
    assert.equal(canMoveToTableau(card('hearts', 8), [card('spades', 7)]), false);
  });

  it('draws 1 or 3 cards from stock and recycles waste', () => {
    const s1 = dealGame({ drawCount: 3 });
    const d1 = drawFromStock(s1);
    assert.equal(d1.changed, true);
    assert.equal(d1.state.waste.length, 3);
    assert.equal(d1.state.stock.length, 21);
    assert.equal(d1.state.waste[2].faceUp, true);

    const sEmpty = emptyState({
      waste: [card('spades', 1), card('hearts', 2)],
      drawCount: 1,
      score: 120
    });
    const recycled = drawFromStock(sEmpty);
    assert.equal(recycled.changed, true);
    assert.equal(recycled.state.stock.length, 2);
    assert.equal(recycled.state.waste.length, 0);
    assert.equal(recycled.state.stock[0].faceUp, false);
    assert.equal(recycled.state.score, 20);
  });

  it('moves stacks between tableau columns, flips exposed cards, and supports undo', () => {
    const s0 = emptyState({
      tableau: [
        [card('clubs', 9, false), card('hearts', 7, true), card('spades', 6, true)],
        [card('clubs', 8, true)],
        [],
        [],
        [],
        [],
        []
      ]
    });

    const moved = moveCards(
      s0,
      { zone: 'tableau', index: 0, cardIndex: 1 },
      { zone: 'tableau', index: 1 }
    );
    assert.equal(moved.moved, true);
    assert.equal(moved.state.tableau[0].length, 1);
    assert.equal(moved.state.tableau[0][0].faceUp, true);
    assert.equal(moved.state.tableau[1].length, 3);
    assert.equal(moved.state.score, 5);

    const undone = undo(moved.state);
    assert.equal(undone.undone, true);
    assert.equal(undone.state.tableau[0].length, 3);
    assert.equal(undone.state.tableau[0][0].faceUp, false);
    assert.equal(undone.state.tableau[1].length, 1);
    assert.equal(undone.state.score, 0);
  });

  it('detects auto-complete, steps cards to foundations, and recognizes win', () => {
    const s0 = emptyState({
      foundations: [
        Array.from({ length: 12 }, (_, i) => card('spades', i + 1)),
        Array.from({ length: 13 }, (_, i) => card('hearts', i + 1)),
        Array.from({ length: 13 }, (_, i) => card('clubs', i + 1)),
        Array.from({ length: 13 }, (_, i) => card('diamonds', i + 1))
      ],
      tableau: [[card('spades', 13, true)], [], [], [], [], [], []]
    });

    assert.equal(canAutoComplete(s0), true);
    assert.equal(isWon(s0), false);

    const hint = findHint(s0);
    assert.deepEqual(hint, {
      from: { zone: 'tableau', index: 0, cardIndex: 0 },
      to: { zone: 'foundation', index: 0 }
    });

    const stepped = stepAutoComplete(s0);
    assert.equal(stepped.moved, true);
    assert.equal(stepped.state.won, true);
    assert.equal(isWon(stepped.state), true);
  });
});

describe('Solitaire page HTML invariants', () => {
  it('has required SEO metadata, site.js boot, and game controls', () => {
    const html = readFileSync(join(process.cwd(), 'solitaire/index.html'), 'utf8');
    const dom = new JSDOM(html);
    const { document } = dom.window;

    assert.equal(document.title, 'Solitaire — Classic Klondike Card Game 🃏');
    assert.equal(
      document.querySelector('meta[name="robots"]')?.getAttribute('content'),
      'index, follow'
    );
    assert.equal(
      document.querySelector('link[rel="canonical"]')?.getAttribute('href'),
      'https://joeheyming.github.io/solitaire/'
    );
    assert.ok(document.querySelector('script[src="/site.js"]'));
    assert.equal(document.querySelectorAll('.foundation-slot').length, 4);
    assert.equal(document.querySelectorAll('.tableau-col').length, 7);
    dom.window.close();
  });
});
