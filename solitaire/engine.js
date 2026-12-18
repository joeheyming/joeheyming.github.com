// Pure Klondike Solitaire game engine — no DOM dependencies.

export const SUITS = ['spades', 'hearts', 'clubs', 'diamonds'];
export const SUIT_SYMBOLS = {
  spades: '♠',
  hearts: '♥',
  clubs: '♣',
  diamonds: '♦'
};
export const RANK_LABELS = ['', 'A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];

export function isRedSuit(suit) {
  return suit === 'hearts' || suit === 'diamonds';
}

export function createDeck() {
  const deck = [];
  for (const suit of SUITS) {
    for (let rank = 1; rank <= 13; rank++) {
      deck.push({
        id: `${suit}-${rank}`,
        suit,
        rank,
        faceUp: false
      });
    }
  }
  return deck;
}

export function shuffleDeck(deck, rng = Math.random) {
  const copy = deck.map((card) => ({ ...card }));
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

export function dealGame({ drawCount = 1, rng = Math.random } = {}) {
  const deck = shuffleDeck(createDeck(), rng);
  const tableau = Array.from({ length: 7 }, () => []);

  let cursor = 0;
  for (let col = 0; col < 7; col++) {
    for (let row = 0; row <= col; row++) {
      const card = { ...deck[cursor++], faceUp: row === col };
      tableau[col].push(card);
    }
  }

  const stock = deck.slice(cursor).map((card) => ({ ...card, faceUp: false }));

  return {
    stock,
    waste: [],
    foundations: [[], [], [], []],
    tableau,
    drawCount: drawCount === 3 ? 3 : 1,
    score: 0,
    moves: 0,
    wastePasses: 0,
    history: [],
    won: false
  };
}

function clonePile(pile) {
  return pile.map((card) => ({ ...card }));
}

function snapshotState(state) {
  return {
    stock: clonePile(state.stock),
    waste: clonePile(state.waste),
    foundations: state.foundations.map(clonePile),
    tableau: state.tableau.map(clonePile),
    score: state.score,
    moves: state.moves,
    wastePasses: state.wastePasses,
    won: state.won
  };
}

export function canMoveToFoundation(card, foundationPile) {
  if (!card) return false;
  if (foundationPile.length === 0) {
    return card.rank === 1;
  }
  const top = foundationPile[foundationPile.length - 1];
  return top.suit === card.suit && card.rank === top.rank + 1;
}

export function canMoveToTableau(card, tableauPile) {
  if (!card) return false;
  if (tableauPile.length === 0) {
    return card.rank === 13;
  }
  const top = tableauPile[tableauPile.length - 1];
  if (!top.faceUp) return false;
  return isRedSuit(card.suit) !== isRedSuit(top.suit) && card.rank === top.rank - 1;
}

export function isWon(state) {
  return state.foundations.every((pile) => pile.length === 13);
}

export function drawFromStock(state) {
  if (state.won) return { state, changed: false };
  if (state.stock.length === 0 && state.waste.length === 0) {
    return { state, changed: false };
  }

  const next = {
    ...snapshotState(state),
    drawCount: state.drawCount,
    history: [...state.history, snapshotState(state)]
  };

  if (next.stock.length > 0) {
    const count = Math.min(next.drawCount, next.stock.length);
    for (let i = 0; i < count; i++) {
      const card = next.stock.pop();
      card.faceUp = true;
      next.waste.push(card);
    }
    next.moves += 1;
  } else {
    // Recycle waste back into stock in reverse order
    while (next.waste.length > 0) {
      const card = next.waste.pop();
      card.faceUp = false;
      next.stock.push(card);
    }
    next.wastePasses += 1;
    if (next.drawCount === 1) {
      next.score = Math.max(0, next.score - 100);
    } else if (next.wastePasses >= 3) {
      next.score = Math.max(0, next.score - 20);
    }
    next.moves += 1;
  }

  return { state: next, changed: true };
}

/**
 * Move card(s) between piles.
 * `from`: { zone: 'waste' } | { zone: 'foundation', index: 0..3 } | { zone: 'tableau', index: 0..6, cardIndex?: number }
 * `to`:   { zone: 'foundation', index: 0..3 } | { zone: 'tableau', index: 0..6 }
 */
export function moveCards(state, from, to) {
  if (state.won || !from || !to) return { state, moved: false };
  if (from.zone === to.zone && from.index === to.index) {
    return { state, moved: false };
  }

  // Extract candidate cards from source without mutating state
  let moving = [];
  if (from.zone === 'waste') {
    if (state.waste.length === 0) return { state, moved: false };
    moving = [state.waste[state.waste.length - 1]];
  } else if (from.zone === 'foundation') {
    const pile = state.foundations[from.index];
    if (!pile || pile.length === 0) return { state, moved: false };
    moving = [pile[pile.length - 1]];
  } else if (from.zone === 'tableau') {
    const pile = state.tableau[from.index];
    if (!pile || pile.length === 0) return { state, moved: false };
    const startIdx = from.cardIndex ?? pile.length - 1;
    if (startIdx < 0 || startIdx >= pile.length) return { state, moved: false };
    if (!pile[startIdx].faceUp) return { state, moved: false };
    moving = pile.slice(startIdx);
  } else {
    return { state, moved: false };
  }

  const lead = moving[0];

  // Validate destination
  if (to.zone === 'foundation') {
    if (moving.length !== 1) return { state, moved: false };
    const dest = state.foundations[to.index];
    if (!dest || !canMoveToFoundation(lead, dest)) return { state, moved: false };
  } else if (to.zone === 'tableau') {
    const dest = state.tableau[to.index];
    if (!dest || !canMoveToTableau(lead, dest)) return { state, moved: false };
  } else {
    return { state, moved: false };
  }

  // Apply move on cloned state
  const next = {
    ...snapshotState(state),
    drawCount: state.drawCount,
    history: [...state.history, snapshotState(state)]
  };

  let popped = [];
  if (from.zone === 'waste') {
    popped = [next.waste.pop()];
  } else if (from.zone === 'foundation') {
    popped = [next.foundations[from.index].pop()];
  } else if (from.zone === 'tableau') {
    const pile = next.tableau[from.index];
    const startIdx = from.cardIndex ?? pile.length - 1;
    popped = pile.splice(startIdx);
    if (pile.length > 0 && !pile[pile.length - 1].faceUp) {
      pile[pile.length - 1].faceUp = true;
      next.score += 5;
    }
  }

  if (to.zone === 'foundation') {
    next.foundations[to.index].push(...popped);
    if (from.zone === 'waste' || from.zone === 'tableau') {
      next.score += 10;
    }
  } else if (to.zone === 'tableau') {
    next.tableau[to.index].push(...popped);
    if (from.zone === 'waste') {
      next.score += 5;
    } else if (from.zone === 'foundation') {
      next.score = Math.max(0, next.score - 15);
    }
  }

  next.moves += 1;
  next.won = isWon(next);

  return { state: next, moved: true };
}

export function findFoundationDestination(state, card) {
  for (let i = 0; i < 4; i++) {
    if (canMoveToFoundation(card, state.foundations[i])) {
      return { zone: 'foundation', index: i };
    }
  }
  return null;
}

export function findBestDestination(state, from) {
  let card = null;
  let isSingle = true;

  if (from.zone === 'waste') {
    card = state.waste[state.waste.length - 1];
  } else if (from.zone === 'tableau') {
    const pile = state.tableau[from.index];
    if (!pile || pile.length === 0) return null;
    const idx = from.cardIndex ?? pile.length - 1;
    card = pile[idx];
    isSingle = idx === pile.length - 1;
  } else if (from.zone === 'foundation') {
    const pile = state.foundations[from.index];
    card = pile?.[pile.length - 1];
  }

  if (!card || !card.faceUp) return null;

  if (isSingle && from.zone !== 'foundation') {
    const fDest = findFoundationDestination(state, card);
    if (fDest) return fDest;
  }

  for (let col = 0; col < 7; col++) {
    if (from.zone === 'tableau' && from.index === col) continue;
    if (canMoveToTableau(card, state.tableau[col])) {
      return { zone: 'tableau', index: col };
    }
  }

  return null;
}

export function canAutoComplete(state) {
  if (state.won) return false;
  if (state.stock.length > 0 || state.waste.length > 0) return false;
  return state.tableau.every((pile) => pile.every((card) => card.faceUp));
}

export function stepAutoComplete(state) {
  if (!canAutoComplete(state)) return { state, moved: false };

  let best = null;
  for (let col = 0; col < 7; col++) {
    const pile = state.tableau[col];
    if (pile.length === 0) continue;
    const card = pile[pile.length - 1];
    const dest = findFoundationDestination(state, card);
    if (dest && (!best || card.rank < best.rank)) {
      best = { col, dest, rank: card.rank };
    }
  }

  if (!best) return { state, moved: false };
  return moveCards(state, { zone: 'tableau', index: best.col }, best.dest);
}

export function findHint(state) {
  if (state.won) return null;

  // 1. Any tableau top card to foundation
  for (let col = 0; col < 7; col++) {
    const pile = state.tableau[col];
    if (pile.length === 0) continue;
    const card = pile[pile.length - 1];
    const dest = findFoundationDestination(state, card);
    if (dest) {
      return { from: { zone: 'tableau', index: col, cardIndex: pile.length - 1 }, to: dest };
    }
  }

  // 2. Waste top card to foundation
  if (state.waste.length > 0) {
    const card = state.waste[state.waste.length - 1];
    const dest = findFoundationDestination(state, card);
    if (dest) {
      return { from: { zone: 'waste' }, to: dest };
    }
  }

  // 3. Tableau stack move that reveals a face-down card or vacates a column for a waiting King
  const hasWaitingKing =
    (state.waste.length > 0 && state.waste[state.waste.length - 1].rank === 13) ||
    state.tableau.some((p) => {
      const idx = p.findIndex((c) => c.faceUp);
      return idx > 0 && p[idx].rank === 13;
    });

  for (let col = 0; col < 7; col++) {
    const pile = state.tableau[col];
    const firstFaceUp = pile.findIndex((c) => c.faceUp);
    if (firstFaceUp === -1) continue;

    const lead = pile[firstFaceUp];
    for (let destCol = 0; destCol < 7; destCol++) {
      if (destCol === col) continue;
      const destPile = state.tableau[destCol];
      if (!canMoveToTableau(lead, destPile)) continue;
      // Avoid pointless King shuffle from empty-base column to another empty column
      if (lead.rank === 13 && firstFaceUp === 0 && destPile.length === 0) continue;
      // Suggest moves that uncover a face-down card, or vacate a column when a King can use it
      if (firstFaceUp > 0 || (destPile.length > 0 && hasWaitingKing)) {
        return {
          from: { zone: 'tableau', index: col, cardIndex: firstFaceUp },
          to: { zone: 'tableau', index: destCol }
        };
      }
    }
  }

  // 4. Waste top card to tableau
  if (state.waste.length > 0) {
    const card = state.waste[state.waste.length - 1];
    for (let col = 0; col < 7; col++) {
      if (canMoveToTableau(card, state.tableau[col])) {
        return { from: { zone: 'waste' }, to: { zone: 'tableau', index: col } };
      }
    }
  }

  // 5. Draw from stock or recycle waste
  if (state.stock.length > 0 || state.waste.length > 0) {
    return { action: 'draw' };
  }

  return null;
}

export function undo(state) {
  if (state.history.length === 0) return { state, undone: false };
  const prev = state.history[state.history.length - 1];
  return {
    state: {
      ...prev,
      drawCount: state.drawCount,
      history: state.history.slice(0, -1)
    },
    undone: true
  };
}
