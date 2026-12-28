import {
  RANK_LABELS,
  SUIT_SYMBOLS,
  canAutoComplete,
  dealGame,
  drawFromStock,
  findBestDestination,
  findFoundationDestination,
  findHint,
  isRedSuit,
  moveCards,
  stepAutoComplete,
  undo
} from './engine.js';

const STORAGE_KEY = 'solitaire_stats_v1';

const stockEl = document.getElementById('stock-pile');
const wasteEl = document.getElementById('waste-pile');
const foundationEls = Array.from(document.querySelectorAll('.foundation-slot'));
const tableauEls = Array.from(document.querySelectorAll('.tableau-col'));
const dragLayer = document.getElementById('drag-layer');

const scoreEl = document.getElementById('score-value');
const movesEl = document.getElementById('moves-value');
const timeEl = document.getElementById('time-value');

const draw1Btn = document.getElementById('draw1-btn');
const draw3Btn = document.getElementById('draw3-btn');
const undoBtn = document.getElementById('undo-btn');
const hintBtn = document.getElementById('hint-btn');
const autoBtn = document.getElementById('autocomplete-btn');
const newGameBtn = document.getElementById('new-game-btn');

const winOverlay = document.getElementById('win-overlay');
const winCanvas = document.getElementById('win-canvas');
const winStatsEl = document.getElementById('win-stats');
const winBestEl = document.getElementById('win-best');
const playAgainBtn = document.getElementById('play-again-btn');

let prefs = loadPrefs();
let state = dealGame({ drawCount: prefs.drawCount });
let selected = null;
let hintHighlight = null;
let hintTimer = null;
let elapsedSeconds = 0;
let timerInterval = null;
let autoCompleteTimer = null;
let winAnimFrame = null;
let dragSession = null;
let suppressNextClick = false;

const SUIT_NAMES = {
  spades: 'spades',
  hearts: 'hearts',
  clubs: 'clubs',
  diamonds: 'diamonds'
};

function loadPrefs() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        drawCount: parsed.drawCount === 3 ? 3 : 1,
        bestScore: Number(parsed.bestScore) || 0,
        wins: Number(parsed.wins) || 0
      };
    }
  } catch {
    // ignore storage errors
  }
  return { drawCount: 1, bestScore: 0, wins: 0 };
}

function savePrefs() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // ignore storage errors
  }
}

function formatTime(secs) {
  const m = Math.floor(secs / 60);
  const s = secs % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

function ensureTimerStarted() {
  if (timerInterval || state.won) return;
  timerInterval = setInterval(() => {
    elapsedSeconds += 1;
    timeEl.textContent = formatTime(elapsedSeconds);
  }, 1000);
}

function stopTimer() {
  if (timerInterval) {
    clearInterval(timerInterval);
    timerInterval = null;
  }
}

function stopAutoComplete() {
  if (autoCompleteTimer) {
    clearInterval(autoCompleteTimer);
    autoCompleteTimer = null;
  }
}

function stopWinAnimation() {
  if (winAnimFrame) {
    cancelAnimationFrame(winAnimFrame);
    winAnimFrame = null;
  }
}

function clearHint() {
  hintHighlight = null;
  if (hintTimer) {
    clearTimeout(hintTimer);
    hintTimer = null;
  }
}

function startNewGame(drawCount = prefs.drawCount) {
  stopTimer();
  stopAutoComplete();
  stopWinAnimation();
  clearHint();
  selected = null;
  elapsedSeconds = 0;
  prefs.drawCount = drawCount === 3 ? 3 : 1;
  savePrefs();

  state = dealGame({ drawCount: prefs.drawCount });
  winOverlay.hidden = true;
  updateModeButtons();
  render();
}

function updateModeButtons() {
  const isDraw1 = prefs.drawCount === 1;
  draw1Btn.classList.toggle('is-active', isDraw1);
  draw1Btn.setAttribute('aria-pressed', String(isDraw1));
  draw3Btn.classList.toggle('is-active', !isDraw1);
  draw3Btn.setAttribute('aria-pressed', String(!isDraw1));
}

let cachedStackSteps = null;
window.addEventListener('resize', () => {
  cachedStackSteps = null;
  render();
});

// The CSS custom properties hold clamp() expressions. Reading them as raw
// strings gives NaN, so resolve them through a hidden probe element instead.
function stackSteps() {
  if (!cachedStackSteps) {
    cachedStackSteps = {
      down: probeCssPx('--offset-down', 12),
      up: probeCssPx('--offset-up', 24)
    };
  }
  return cachedStackSteps;
}

function probeCssPx(name, fallback) {
  const probe = document.createElement('div');
  probe.style.cssText = `position:absolute;visibility:hidden;pointer-events:none;height:var(${name});`;
  document.body.appendChild(probe);
  const px = probe.getBoundingClientRect().height;
  probe.remove();
  return px > 0 ? px : fallback;
}

function createCardElement(card, meta) {
  const el = document.createElement('div');
  el.className = 'card';
  el.dataset.cardId = card.id;
  if (meta) {
    el.dataset.zone = meta.zone;
    if (meta.index !== undefined) el.dataset.index = String(meta.index);
    if (meta.cardIndex !== undefined) el.dataset.cardIndex = String(meta.cardIndex);
  }

  if (!card.faceUp) {
    el.classList.add('face-down');
    return el;
  }

  if (isRedSuit(card.suit)) {
    el.classList.add('is-red');
  }

  const rankLabel = RANK_LABELS[card.rank];
  const suitSymbol = SUIT_SYMBOLS[card.suit];
  const suitName = SUIT_NAMES[card.suit] || card.suit;
  el.setAttribute('aria-label', `${rankLabel} of ${suitName}`);

  const topCorner = document.createElement('div');
  topCorner.className = 'card-corner top';
  topCorner.innerHTML = `<span class="card-rank">${rankLabel}</span><span class="card-suit-sm">${suitSymbol}</span>`;

  const center = document.createElement('div');
  center.className = 'card-center';
  center.textContent = suitSymbol;

  const bottomCorner = document.createElement('div');
  bottomCorner.className = 'card-corner bottom';
  bottomCorner.innerHTML = `<span class="card-rank">${rankLabel}</span><span class="card-suit-sm">${suitSymbol}</span>`;

  el.append(topCorner, center, bottomCorner);
  return el;
}

function isSameSelection(a, b) {
  if (!a || !b) return false;
  return a.zone === b.zone && a.index === b.index && a.cardIndex === b.cardIndex;
}

function captureFocusTarget() {
  const active = document.activeElement;
  if (!active || active === document.body || active === document.documentElement) return null;
  if (active.classList.contains('card') && active.dataset.zone) {
    return {
      zone: active.dataset.zone,
      index: active.dataset.index !== undefined ? Number(active.dataset.index) : undefined,
      cardId: active.dataset.cardId
    };
  }
  if (
    (active.classList.contains('foundation-slot') || active.classList.contains('tableau-col')) &&
    active.dataset.zone
  ) {
    return {
      zone: active.dataset.zone,
      index: Number(active.dataset.index)
    };
  }
  return null;
}

function restoreFocusTarget(target) {
  if (!target) return;
  let next = null;
  if (target.zone === 'waste') {
    next = wasteEl.querySelector('.card[tabindex="0"]') || stockEl;
  } else if (target.zone === 'foundation') {
    const slotEl = foundationEls[target.index];
    if (slotEl) {
      next = slotEl.querySelector('.card[tabindex="0"]') || slotEl;
    }
  } else if (target.zone === 'tableau') {
    const colEl = tableauEls[target.index];
    if (colEl) {
      if (target.cardId) {
        next = colEl.querySelector(`.card[data-card-id="${target.cardId}"][tabindex="0"]`);
      }
      if (!next) {
        const cards = colEl.querySelectorAll('.card[tabindex="0"]');
        next = cards.length > 0 ? cards[cards.length - 1] : colEl;
      }
    }
  }
  if (next && typeof next.focus === 'function') {
    next.focus({ preventScroll: true });
  }
}

function render() {
  const focusTarget = captureFocusTarget();
  scoreEl.textContent = String(state.score);
  movesEl.textContent = String(state.moves);
  timeEl.textContent = formatTime(elapsedSeconds);
  undoBtn.disabled = state.history.length === 0;
  autoBtn.hidden = !canAutoComplete(state);

  // Stock
  stockEl.innerHTML = '';
  stockEl.classList.toggle('has-cards', state.stock.length > 0);
  stockEl.classList.toggle('is-hint-source', Boolean(hintHighlight?.action === 'draw'));
  if (state.stock.length > 0) {
    const topStock = state.stock[state.stock.length - 1];
    const cardEl = createCardElement(topStock, { zone: 'stock' });
    stockEl.appendChild(cardEl);
  }

  // Waste (fan up to 3 cards in Draw 3 mode)
  wasteEl.innerHTML = '';
  const visibleWasteCount =
    state.drawCount === 3 ? Math.min(3, state.waste.length) : Math.min(1, state.waste.length);
  const wasteStart = state.waste.length - visibleWasteCount;
  for (let i = 0; i < visibleWasteCount; i++) {
    const card = state.waste[wasteStart + i];
    const isTop = i === visibleWasteCount - 1;
    const cardEl = createCardElement(card, { zone: 'waste' });
    cardEl.style.left = `${i * 18}px`;
    if (!isTop) {
      cardEl.style.pointerEvents = 'none';
    } else {
      if (isSameSelection(selected, { zone: 'waste' })) {
        cardEl.classList.add('is-selected');
      }
      if (hintHighlight?.from?.zone === 'waste') {
        cardEl.classList.add('is-hint-source');
      }
      attachCardInteractions(cardEl, { zone: 'waste' });
    }
    wasteEl.appendChild(cardEl);
  }

  // Foundations
  foundationEls.forEach((slotEl, idx) => {
    slotEl.innerHTML = '';
    slotEl.classList.toggle(
      'is-hint-target',
      Boolean(hintHighlight?.to?.zone === 'foundation' && hintHighlight.to.index === idx)
    );
    const pile = state.foundations[idx];
    if (pile.length > 0) {
      slotEl.removeAttribute('role');
      slotEl.removeAttribute('tabindex');
      const topCard = pile[pile.length - 1];
      const meta = { zone: 'foundation', index: idx };
      const cardEl = createCardElement(topCard, meta);
      if (isSameSelection(selected, meta)) {
        cardEl.classList.add('is-selected');
      }
      attachCardInteractions(cardEl, meta);
      slotEl.appendChild(cardEl);
    } else {
      slotEl.setAttribute('role', 'button');
      slotEl.tabIndex = 0;
    }
  });

  // Tableau
  const { down: downStep, up: upStep } = stackSteps();

  tableauEls.forEach((colEl, colIdx) => {
    colEl.innerHTML = '';
    const pile = state.tableau[colIdx];
    colEl.classList.toggle('has-cards', pile.length > 0);
    if (pile.length > 0) {
      colEl.removeAttribute('role');
      colEl.removeAttribute('tabindex');
    } else {
      colEl.setAttribute('role', 'button');
      colEl.tabIndex = 0;
    }
    colEl.classList.toggle(
      'is-hint-target',
      Boolean(hintHighlight?.to?.zone === 'tableau' && hintHighlight.to.index === colIdx)
    );

    let y = 0;
    pile.forEach((card, cardIdx) => {
      const meta = { zone: 'tableau', index: colIdx, cardIndex: cardIdx };
      const cardEl = createCardElement(card, meta);
      cardEl.style.top = `${y}px`;
      cardEl.style.zIndex = String(cardIdx + 1);

      if (card.faceUp) {
        if (
          selected &&
          selected.zone === 'tableau' &&
          selected.index === colIdx &&
          cardIdx >= selected.cardIndex
        ) {
          cardEl.classList.add('is-selected');
        }
        if (
          hintHighlight?.from?.zone === 'tableau' &&
          hintHighlight.from.index === colIdx &&
          cardIdx === hintHighlight.from.cardIndex
        ) {
          cardEl.classList.add('is-hint-source');
        }
        attachCardInteractions(cardEl, meta);
      }

      colEl.appendChild(cardEl);
      y += card.faceUp ? upStep : downStep;
    });
  });

  if (state.won) {
    handleWin();
  } else {
    restoreFocusTarget(focusTarget);
  }
}

function performMove(from, to) {
  const res = moveCards(state, from, to);
  if (!res.moved) return false;
  ensureTimerStarted();
  clearHint();
  selected = null;
  state = res.state;
  render();
  return true;
}

let lastTap = { meta: null, time: 0 };

function handleCardClick(meta) {
  if (state.won) return;

  const now = Date.now();
  const isDoubleTap = isSameSelection(lastTap.meta, meta) && now - lastTap.time < 340;
  lastTap = { meta, time: now };

  if (isDoubleTap) {
    lastTap = { meta: null, time: 0 };
    selected = null;
    const dest = findBestDestination(state, meta);
    if (dest && performMove(meta, dest)) return;
    render();
    return;
  }

  // If something is already selected, try moving it to this card's pile
  if (selected) {
    if (isSameSelection(selected, meta)) {
      selected = null;
      render();
      return;
    }

    if (meta.zone === 'tableau' || meta.zone === 'foundation') {
      if (performMove(selected, { zone: meta.zone, index: meta.index })) {
        return;
      }
    }
  }

  selected = meta;
  render();
}

function handleCardDoubleClick(meta) {
  if (state.won) return;
  let card = null;
  if (meta.zone === 'waste') {
    card = state.waste[state.waste.length - 1];
  } else if (meta.zone === 'tableau') {
    const pile = state.tableau[meta.index];
    if (meta.cardIndex === pile.length - 1) {
      card = pile[pile.length - 1];
    }
  }
  if (!card) return;
  const dest = findFoundationDestination(state, card);
  if (dest) {
    performMove(meta, dest);
  }
}

function getMovingCards(meta) {
  if (meta.zone === 'waste') {
    return state.waste.length ? [state.waste[state.waste.length - 1]] : [];
  }
  if (meta.zone === 'foundation') {
    const pile = state.foundations[meta.index];
    return pile.length ? [pile[pile.length - 1]] : [];
  }
  if (meta.zone === 'tableau') {
    const pile = state.tableau[meta.index];
    return pile.slice(meta.cardIndex);
  }
  return [];
}

function attachCardInteractions(cardEl, meta) {
  cardEl.setAttribute('role', 'button');
  cardEl.tabIndex = 0;

  cardEl.addEventListener('click', (e) => {
    e.stopPropagation();
    if (suppressNextClick) {
      suppressNextClick = false;
      return;
    }
    handleCardClick(meta);
  });

  cardEl.addEventListener('dblclick', (e) => {
    e.stopPropagation();
    handleCardDoubleClick(meta);
  });

  cardEl.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || state.won) return;
    e.stopPropagation();

    const rect = cardEl.getBoundingClientRect();
    const startX = e.clientX;
    const startY = e.clientY;
    const offsetX = startX - rect.left;
    const offsetY = startY - rect.top;

    dragSession = {
      meta,
      startX,
      startY,
      offsetX,
      offsetY,
      active: false,
      stackEl: null,
      originEls: [],
      hoveredTarget: null
    };

    const onPointerMove = (moveEvt) => {
      if (!dragSession) return;
      const dx = moveEvt.clientX - dragSession.startX;
      const dy = moveEvt.clientY - dragSession.startY;

      if (!dragSession.active && Math.hypot(dx, dy) > 6) {
        dragSession.active = true;
        selected = null;
        startDragVisual(dragSession);
      }

      if (dragSession.active) {
        const x = moveEvt.clientX - dragSession.offsetX;
        const y = moveEvt.clientY - dragSession.offsetY;
        dragSession.stackEl.style.transform = `translate3d(${x}px, ${y}px, 0)`;
        updateDropHighlight(moveEvt.clientX, moveEvt.clientY);
      }
    };

    const onPointerUp = (upEvt) => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);

      if (!dragSession) return;
      const session = dragSession;
      dragSession = null;

      if (!session.active) {
        return;
      }

      suppressNextClick = true;
      setTimeout(() => {
        suppressNextClick = false;
      }, 0);
      cleanupDragVisual(session);
      const target = findDropTarget(upEvt.clientX, upEvt.clientY);
      if (target) {
        performMove(session.meta, target);
      } else {
        render();
      }
    };

    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerUp);
  });
}

function startDragVisual(session) {
  const cards = getMovingCards(session.meta);
  const { up: upStep } = stackSteps();

  const stackEl = document.createElement('div');
  stackEl.className = 'drag-stack';
  cards.forEach((card, i) => {
    const el = createCardElement(card);
    el.style.top = `${i * upStep}px`;
    el.style.zIndex = String(i + 1);
    stackEl.appendChild(el);
  });

  dragLayer.innerHTML = '';
  dragLayer.appendChild(stackEl);
  session.stackEl = stackEl;

  // Hide original card(s) while dragging
  if (session.meta.zone === 'tableau') {
    const colEl = tableauEls[session.meta.index];
    const allCards = Array.from(colEl.querySelectorAll('.card'));
    session.originEls = allCards.slice(session.meta.cardIndex);
  } else if (session.meta.zone === 'waste') {
    const topEl = wasteEl.lastElementChild;
    if (topEl) session.originEls = [topEl];
  } else if (session.meta.zone === 'foundation') {
    const topEl = foundationEls[session.meta.index].lastElementChild;
    if (topEl) session.originEls = [topEl];
  }
  session.originEls.forEach((el) => el.classList.add('is-dragging-origin'));
}

function findDropTarget(clientX, clientY) {
  const candidates = [
    ...foundationEls.map((el, index) => ({ el, zone: 'foundation', index })),
    ...tableauEls.map((el, index) => ({ el, zone: 'tableau', index }))
  ];

  for (const item of candidates) {
    const rect = item.el.getBoundingClientRect();
    const bottom = item.zone === 'tableau' ? Math.max(rect.bottom, rect.top + 380) : rect.bottom;
    if (
      clientX >= rect.left - 8 &&
      clientX <= rect.right + 8 &&
      clientY >= rect.top - 8 &&
      clientY <= bottom + 20
    ) {
      return { zone: item.zone, index: item.index, el: item.el };
    }
  }
  return null;
}

function updateDropHighlight(clientX, clientY) {
  if (!dragSession) return;
  if (dragSession.hoveredTarget) {
    dragSession.hoveredTarget.classList.remove('is-drop-target');
    dragSession.hoveredTarget = null;
  }
  const target = findDropTarget(clientX, clientY);
  if (target) {
    target.el.classList.add('is-drop-target');
    dragSession.hoveredTarget = target.el;
  }
}

function cleanupDragVisual(session) {
  if (session.hoveredTarget) {
    session.hoveredTarget.classList.remove('is-drop-target');
  }
  session.originEls.forEach((el) => el.classList.remove('is-dragging-origin'));
  dragLayer.innerHTML = '';
}

function handleWin() {
  stopTimer();
  stopAutoComplete();
  prefs.wins += 1;
  if (state.score > prefs.bestScore) {
    prefs.bestScore = state.score;
  }
  savePrefs();

  winStatsEl.textContent = `Score: ${state.score} • Moves: ${state.moves} • Time: ${formatTime(
    elapsedSeconds
  )}`;
  winBestEl.textContent = `Best Score: ${prefs.bestScore} • Games Won: ${prefs.wins}`;
  winOverlay.hidden = false;
  playAgainBtn.focus({ preventScroll: true });
  startWinCascade();
}

function startWinCascade() {
  stopWinAnimation();
  const ctx = winCanvas.getContext('2d');
  if (!ctx) return;

  const resize = () => {
    winCanvas.width = window.innerWidth;
    winCanvas.height = window.innerHeight;
  };
  resize();

  const suits = ['♠', '♥', '♣', '♦'];
  const particles = Array.from({ length: 18 }, (_, i) => {
    const suit = suits[i % 4];
    return {
      x: (winCanvas.width / 5) * ((i % 4) + 1),
      y: 80 + (i % 3) * 20,
      vx: (Math.random() > 0.5 ? 1 : -1) * (2.5 + Math.random() * 3.5),
      vy: -(2 + Math.random() * 4),
      rank: RANK_LABELS[(i % 13) + 1],
      suit,
      red: suit === '♥' || suit === '♦'
    };
  });

  const step = () => {
    ctx.fillStyle = 'rgba(8, 28, 16, 0.14)';
    ctx.fillRect(0, 0, winCanvas.width, winCanvas.height);

    for (const p of particles) {
      p.vy += 0.35;
      p.x += p.vx;
      p.y += p.vy;

      if (p.y + 92 > winCanvas.height) {
        p.y = winCanvas.height - 92;
        p.vy = -Math.abs(p.vy) * 0.82;
      }
      if (p.x < 0 || p.x + 66 > winCanvas.width) {
        p.vx *= -1;
      }

      ctx.fillStyle = '#fffdf8';
      ctx.strokeStyle = '#cbd5e1';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.roundRect(p.x, p.y, 66, 92, 6);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = p.red ? '#c81e1e' : '#111827';
      ctx.font = 'bold 16px sans-serif';
      ctx.fillText(p.rank, p.x + 8, p.y + 20);
      ctx.font = '26px sans-serif';
      ctx.fillText(p.suit, p.x + 22, p.y + 56);
    }

    winAnimFrame = requestAnimationFrame(step);
  };

  winAnimFrame = requestAnimationFrame(step);
}

// Stock click
function handleDraw() {
  if (state.won) return;
  const res = drawFromStock(state);
  if (res.changed) {
    ensureTimerStarted();
    clearHint();
    selected = null;
    state = res.state;
    render();
  }
}

stockEl.addEventListener('click', handleDraw);
stockEl.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    handleDraw();
  }
});

// Clicking empty foundation or tableau slots when a card is selected
foundationEls.forEach((slotEl, index) => {
  slotEl.addEventListener('click', () => {
    if (selected) {
      performMove(selected, { zone: 'foundation', index });
    }
  });
});

tableauEls.forEach((colEl, index) => {
  colEl.addEventListener('click', () => {
    if (selected) {
      performMove(selected, { zone: 'tableau', index });
    }
  });
});

// Controls
draw1Btn.addEventListener('click', () => {
  if (prefs.drawCount !== 1) startNewGame(1);
});

draw3Btn.addEventListener('click', () => {
  if (prefs.drawCount !== 3) startNewGame(3);
});

undoBtn.addEventListener('click', () => {
  const res = undo(state);
  if (res.undone) {
    clearHint();
    selected = null;
    state = res.state;
    render();
  }
});

hintBtn.addEventListener('click', () => {
  clearHint();
  const hint = findHint(state);
  if (!hint) return;
  hintHighlight = hint;
  render();
  hintTimer = setTimeout(() => {
    hintHighlight = null;
    render();
  }, 1800);
});

autoBtn.addEventListener('click', () => {
  if (autoCompleteTimer || !canAutoComplete(state)) return;
  autoCompleteTimer = setInterval(() => {
    const res = stepAutoComplete(state);
    if (!res.moved) {
      stopAutoComplete();
      return;
    }
    state = res.state;
    render();
    if (state.won) {
      stopAutoComplete();
    }
  }, 75);
});

newGameBtn.addEventListener('click', () => startNewGame(prefs.drawCount));
playAgainBtn.addEventListener('click', () => startNewGame(prefs.drawCount));

// Keyboard shortcuts
window.addEventListener('keydown', (e) => {
  if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;
  const key = e.key.toLowerCase();
  if ((e.metaKey || e.ctrlKey) && key === 'z') {
    e.preventDefault();
    undoBtn.click();
  } else if (key === 'z' && !e.metaKey && !e.ctrlKey) {
    undoBtn.click();
  } else if (key === 'h') {
    hintBtn.click();
  } else if (key === 'n') {
    startNewGame(prefs.drawCount);
  } else if (e.key === ' ' && e.target === document.body) {
    e.preventDefault();
    handleDraw();
  } else if (e.key === 'Escape' && selected) {
    selected = null;
    render();
  }
});

updateModeButtons();
render();
