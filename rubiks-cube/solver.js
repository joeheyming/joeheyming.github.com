// Layer-by-layer ("beginner") solver. It does not search for a short
// solution; it follows the same steps a person learns, and splits the answer
// into small named parts so the coach can show and explain one at a time.
//
// The cube is held with yellow on top and green in front, white stays on the
// bottom the whole way, and only face turns are used. So the solution reads
// the same way the lessons do.

import {
  ALL_POSITIONS,
  COLOR_NAME,
  FACELETS,
  FACE_COLOR,
  FACE_OF_COLOR,
  NORMALS,
  SOLVED,
  applyMove,
  applyMoves,
  faceletIndex,
  faceletsAt,
  invertMove,
  isSolved,
  homePosition,
  moveFace,
  parseMoves,
  pieceKey,
  simplifyMoves,
  validateState
} from './cube-core.js';

export const STAGES = [
  { id: 'cross', title: 'White cross' },
  { id: 'corners', title: 'White corners' },
  { id: 'layer2', title: 'Middle layer' },
  { id: 'ycross', title: 'Yellow cross' },
  { id: 'yface', title: 'Yellow face' },
  { id: 'jperm', title: 'Place the corners' },
  { id: 'uperm', title: 'Place the edges' }
];

export const HOLD_TEXT =
  'Hold the cube with the yellow centre on top and the green centre facing you. White stays on the bottom the whole way.';

// Algorithms the solver and the lessons share.
export const ALGS = {
  /** Corner trigger on the front-right slot: R U R' U'. */
  trigger: "R U R' U'",
  /** Yellow cross: F R U R' U' F'. */
  ycross: "F R U R' U' F'",
  /** Yellow face: the "Sune", R U R' U R U2 R'. */
  sune: "R U R' U R U2 R'",
  /** Corner swap (a J-perm): swaps the two right-hand top corners and two edges. */
  jperm: "R U R' F' R U R' U' R' F R2 U' R' U'",
  /** Edge cycle (a U-perm): three top edges rotate. */
  uperm: "R U' R U R U R U' R' U' R2",
  /** Middle layer, edge goes right (front slot to the right): */
  edgeRight: "U R U' R' U' F' U F",
  /** Middle layer, edge goes left: */
  edgeLeft: "U' L' U L U F U' F'"
};

const ALL_POS = ALL_POSITIONS;
const sortedKey = pieceKey;
const homeOf = homePosition;

const nameOf = (colors) => colors.map((c) => COLOR_NAME[c]).join('-');

const FACE_OF_NORMAL = new Map(Object.entries(NORMALS).map(([f, n]) => [n.join(','), f]));
const faceOfNormal = (n) => FACE_OF_NORMAL.get(n.join(','));

// Faces in the order they come round the cube, seen from above, turning to the
// right: front -> right -> back -> left.
const RIGHT_OF = { F: 'R', R: 'B', B: 'L', L: 'F' };
const LEFT_OF = { R: 'F', B: 'R', L: 'B', F: 'L' };

/** Where a piece with these colours is, and which sticker indices it owns. */
function locate(state, colors) {
  const want = sortedKey(colors);
  for (const pos of ALL_POS) {
    const idx = faceletsAt(pos);
    if (idx.length === colors.length && sortedKey(idx.map((i) => state[i])) === want) {
      return { pos, idx };
    }
  }
  throw new Error(`Piece ${colors.join('')} not found`);
}

/** Is the piece in its own slot, turned the right way? */
function isHome(state, colors) {
  const home = homeOf(colors);
  return faceletsAt(home).every((i) => state[i] === SOLVED[i]);
}

/** Outward normal of the sticker of a piece that carries this colour. */
function stickerNormal(state, loc, color) {
  const i = loc.idx.find((n) => state[n] === color);
  return FACELETS[i].normal;
}

const samePos = (a, b) => a[0] === b[0] && a[1] === b[1] && a[2] === b[2];

function newContext(state) {
  return { state, parts: [], stage: null };
}

/** Apply moves and record them as one part. Empty parts are dropped. */
function run(ctx, title, text, moves) {
  const list = simplifyMoves(parseMoves(moves));
  if (!list.length) return;
  ctx.state = applyMoves(ctx.state, list);
  ctx.parts.push({ stage: ctx.stage, title, text, moves: list });
}

/** U turns that bring something from one top position to another. */
const U_TURNS = [[], ['U'], ['U2'], ["U'"]];

/** Search small move lists over the given faces until goal(state) holds. */
function searchMoves(state, goal, faces, maxDepth) {
  const moves = [];
  for (const f of faces) moves.push(f, `${f}'`, `${f}2`);
  const path = [];
  const dfs = (s, depth, last) => {
    if (depth === 0) return goal(s);
    for (const m of moves) {
      const face = moveFace(m);
      if (face === last) continue;
      path.push(m);
      if (dfs(applyMove(s, m), depth - 1, face)) return true;
      path.pop();
    }
    return false;
  };
  for (let d = 1; d <= maxDepth; d++) {
    path.length = 0;
    if (dfs(state, d, null)) return path.slice();
  }
  return null;
}

// ---- white cross ----

const CROSS_ORDER = ['G', 'O', 'B', 'R'];

function crossDone(state, upTo) {
  return CROSS_ORDER.slice(0, upTo).every((c) => isHome(state, ['W', c]));
}

function solveCrossEdge(ctx, index) {
  const other = CROSS_ORDER[index];
  const colors = ['W', other];
  const name = `white-${COLOR_NAME[other]}`;
  if (isHome(ctx.state, colors)) return;

  let loc = locate(ctx.state, colors);
  const [x, y, z] = loc.pos;
  if (y === 1) {
    const side = faceOfNormal(x ? [x, 0, 0] : [0, 0, z]);
    run(
      ctx,
      `Lift the ${name} edge`,
      `The ${name} edge is on the bottom layer but not in its place. Half-turn the ${side} face to lift it to the top.`,
      [`${side}2`]
    );
  } else if (y === 0) {
    const faces = [faceOfNormal([x, 0, 0]), faceOfNormal([0, 0, z])];
    let done = false;
    for (const face of faces) {
      for (const first of [face, `${face}'`]) {
        const seq = [first, 'U', invertMove(first)];
        const next = applyMoves(ctx.state, seq);
        const at = locate(next, colors).pos;
        if (at[1] === -1 && crossDone(next, index)) {
          run(
            ctx,
            `Lift the ${name} edge`,
            `The ${name} edge is in the middle layer. Turn the ${face} face to lift it up, turn the top out of the way, then turn the ${face} face back.`,
            seq
          );
          done = true;
          break;
        }
      }
      if (done) break;
    }
  }

  // The edge is on the top layer. Line it up over its own centre.
  const slotFace = FACE_OF_COLOR[other];
  const above = [NORMALS[slotFace][0], -1, NORMALS[slotFace][2]];
  for (const turn of U_TURNS) {
    const next = applyMoves(ctx.state, turn);
    if (samePos(locate(next, colors).pos, above)) {
      run(
        ctx,
        `Line up the ${name} edge`,
        `Turn the top layer until the ${name} edge sits above the ${COLOR_NAME[other]} centre.`,
        turn
      );
      break;
    }
  }

  loc = locate(ctx.state, colors);
  const white = stickerNormal(ctx.state, loc, 'W');
  if (white[1] === -1) {
    run(
      ctx,
      `Drop in the ${name} edge`,
      `White is facing up, so half-turn the ${slotFace} face to drop the edge into the cross.`,
      [`${slotFace}2`]
    );
  } else {
    const faces = ['U', slotFace, RIGHT_OF[slotFace], LEFT_OF[slotFace]];
    const goal = (s) => isHome(s, colors) && crossDone(s, index);
    const found = searchMoves(ctx.state, goal, faces, 6);
    if (!found) throw new Error('Could not place a cross edge');
    run(
      ctx,
      `Drop in the ${name} edge`,
      `White is facing the side. A few turns flip it as it drops into the cross.`,
      found
    );
  }
}

// ---- white corners ----

const CORNER_ORDER = [
  ['W', 'G', 'O'],
  ['W', 'O', 'B'],
  ['W', 'B', 'R'],
  ['W', 'R', 'G']
];
// The face to use for the corner trigger, by slot (x,z). The front-right slot
// uses R; each other slot is the same picture turned a quarter round.
const TRIGGER_FACE = { '1,1': 'R', '1,-1': 'B', '-1,-1': 'L', '-1,1': 'F' };

function firstLayerCornersDone(state, upTo) {
  return CORNER_ORDER.slice(0, upTo).every((c) => isHome(state, c));
}

function solveCorner(ctx, index) {
  const colors = CORNER_ORDER[index];
  const name = `${nameOf(colors)} corner`;
  if (isHome(ctx.state, colors)) return;

  const home = homeOf(colors);
  const key = `${home[0]},${home[2]}`;
  const face = TRIGGER_FACE[key];
  const trigger = [face, 'U', invertMove(face), "U'"];

  let loc = locate(ctx.state, colors);
  if (loc.pos[1] === 1) {
    const [x, , z] = loc.pos;
    const sides = [faceOfNormal([x, 0, 0]), faceOfNormal([0, 0, z])];
    let lifted = false;
    for (const side of sides) {
      for (const first of [side, `${side}'`]) {
        const seq = [first, 'U', invertMove(first)];
        const next = applyMoves(ctx.state, seq);
        if (locate(next, colors).pos[1] === -1 && firstLayerCornersDone(next, index)) {
          run(
            ctx,
            `Lift the ${name}`,
            `The ${name} is on the bottom layer in the wrong place. Turn the ${side} face to lift it up, turn the top out of the way, then turn the ${side} face back.`,
            seq
          );
          lifted = true;
          break;
        }
      }
      if (lifted) break;
    }
    if (!lifted) throw new Error('Could not lift a corner');
  }

  const above = [home[0], -1, home[2]];
  for (const turn of U_TURNS) {
    const next = applyMoves(ctx.state, turn);
    if (samePos(locate(next, colors).pos, above)) {
      run(
        ctx,
        `Line up the ${name}`,
        `Turn the top layer until the ${name} sits directly above its home.`,
        turn
      );
      break;
    }
  }

  const moves = [];
  let s = ctx.state;
  let times = 0;
  while (!isHome(s, colors)) {
    s = applyMoves(s, trigger);
    moves.push(...trigger);
    times++;
    if (times > 6) throw new Error('Corner trigger did not finish');
  }
  loc = locate(ctx.state, colors);
  run(
    ctx,
    `Drop in the ${name}`,
    `Repeat the trigger (${trigger.join(' ')}) ${
      times === 1 ? 'once' : `${times} times`
    } until the white sticker faces down.`,
    moves
  );
  if (!firstLayerCornersDone(ctx.state, index + 1)) throw new Error('Corner broke the layer');
}

// ---- middle layer ----

const EDGE_ORDER = [
  ['G', 'O'],
  ['O', 'B'],
  ['B', 'R'],
  ['R', 'G']
];

function insertAlg(front, direction) {
  const right = RIGHT_OF[front];
  const left = LEFT_OF[front];
  const f = front;
  return direction === 'right'
    ? ['U', right, "U'", `${right}'`, "U'", `${f}'`, 'U', f]
    : ["U'", `${left}'`, 'U', left, 'U', f, "U'", `${f}'`];
}

const layer2Done = (state, upTo) => EDGE_ORDER.slice(0, upTo).every((c) => isHome(state, c));

function solveMiddleEdge(ctx, index) {
  const colors = EDGE_ORDER[index];
  const name = `${nameOf(colors)} edge`;
  if (isHome(ctx.state, colors)) return;

  let loc = locate(ctx.state, colors);
  if (loc.pos[1] === 0) {
    // Stuck in the middle layer in the wrong place: use the insert to push it out.
    const [x, , z] = loc.pos;
    const a = faceOfNormal([x, 0, 0]);
    const b = faceOfNormal([0, 0, z]);
    const front = RIGHT_OF[a] === b ? a : b;
    const seq = insertAlg(front, 'right');
    run(
      ctx,
      `Free the ${name}`,
      `The ${name} is stuck in the middle layer in the wrong place. Run the right-hand move once with the ${front} face toward you to push it up to the top.`,
      seq
    );
  }

  loc = locate(ctx.state, colors);
  // Turn the top until the side sticker sits above the centre of the same colour.
  let placed = false;
  for (const turn of U_TURNS) {
    const next = applyMoves(ctx.state, turn);
    const l = locate(next, colors);
    const idx = l.idx.map((i) => FACELETS[i]);
    const side = idx.find((f) => f.normal[1] === 0);
    const top = idx.find((f) => f.normal[1] === -1);
    if (FACE_COLOR[faceOfNormal(side.normal)] === next[side.index]) {
      run(
        ctx,
        `Line up the ${name}`,
        `Turn the top layer until the side colour of the ${name} matches the centre below it.`,
        turn
      );
      const front = faceOfNormal(side.normal);
      const topColor = next[top.index];
      const direction = FACE_OF_COLOR[topColor] === RIGHT_OF[front] ? 'right' : 'left';
      run(
        ctx,
        `Slide in the ${name}`,
        `The top colour belongs on the ${direction}, so use the ${direction}-hand move with the ${front} face toward you.`,
        insertAlg(front, direction)
      );
      placed = true;
      break;
    }
  }
  if (!placed || !layer2Done(ctx.state, index + 1))
    throw new Error('Could not place a middle edge');
}

// ---- last layer: small macros searched with top-layer turns in between ----

/**
 * Find the shortest list of macro applications, each preceded by a top turn,
 * ending with a top turn, that satisfies goal. Returns steps or null.
 */
function searchMacros(state, macros, goal, maxDepth) {
  const steps = [];
  for (let d = 0; d <= maxDepth; d++) {
    steps.length = 0;
    if (dfsLimited(state, macros, goal, d, steps)) return steps.slice();
  }
  return null;
}

function dfsLimited(state, macros, goal, macroCount, steps) {
  if (macroCount === 0) {
    for (const post of U_TURNS) {
      if (goal(applyMoves(state, post))) {
        steps.push({ pre: post, macro: null });
        return true;
      }
    }
    return false;
  }
  for (const pre of U_TURNS) {
    for (const macro of macros) {
      const next = applyMoves(applyMoves(state, pre), macro);
      steps.push({ pre, macro });
      if (dfsLimited(next, macros, goal, macroCount - 1, steps)) return true;
      steps.pop();
    }
  }
  return false;
}

const TOP_EDGES = [
  [0, -1, 1],
  [1, -1, 0],
  [0, -1, -1],
  [-1, -1, 0]
];
const TOP_CORNERS = [
  [1, -1, 1],
  [1, -1, -1],
  [-1, -1, -1],
  [-1, -1, 1]
];

const yellowCrossGoal = (s) => TOP_EDGES.every((pos) => s[faceletIndex(pos, [0, -1, 0])] === 'Y');
const yellowFaceGoal = (s) => s.slice(0, 9).every((c) => c === 'Y');
const cornersPlacedGoal = (s) =>
  TOP_CORNERS.every((pos) => {
    const here = sortedKey(faceletsAt(pos).map((i) => s[i]));
    return sortedKey(faceletsAt(pos).map((i) => SOLVED[i])) === here;
  });

function runSteps(ctx, steps, label) {
  steps.forEach((step, n) => {
    if (step.macro) {
      const turn = step.pre.length ? 'Turn the top layer, then do' : 'Do';
      run(
        ctx,
        `${label.title}${steps.filter((s) => s.macro).length > 1 ? ` (${n + 1})` : ''}`,
        `${turn} ${label.alg}. ${label.hint}`,
        [...step.pre, ...step.macro]
      );
    } else if (step.pre.length) {
      run(ctx, label.finish, label.finishText, step.pre);
    }
  });
}

function solveYellowCross(ctx) {
  const steps = searchMacros(ctx.state, [parseMoves(ALGS.ycross)], yellowCrossGoal, 4);
  if (!steps) throw new Error('Yellow cross failed');
  runSteps(ctx, steps, {
    title: 'Make the yellow cross',
    alg: 'F R U R\u2019 U\u2019 F\u2019',
    hint: 'Each go adds more yellow edges to the top.',
    finish: 'Straighten the top',
    finishText: ''
  });
}

function solveYellowFace(ctx) {
  const steps = searchMacros(ctx.state, [parseMoves(ALGS.sune)], yellowFaceGoal, 5);
  if (!steps) throw new Error('Yellow face failed');
  runSteps(ctx, steps, {
    title: 'Turn the yellow corners up',
    alg: 'the Sune (R U R\u2019 U R U2 R\u2019)',
    hint: 'Each go turns more yellow corners to face up.',
    finish: 'Straighten the top',
    finishText: ''
  });
}

function solveCornerPlace(ctx) {
  const steps = searchMacros(ctx.state, [parseMoves(ALGS.jperm)], cornersPlacedGoal, 4);
  if (!steps) throw new Error('Corner placement failed');
  runSteps(ctx, steps, {
    title: 'Swap two corners',
    alg: 'the J-perm',
    hint: 'It swaps the two corners on the right and keeps the rest of the cube in order.',
    finish: 'Match the corners to their centres',
    finishText: 'Turn the top layer until each corner matches the colours of the sides below it.'
  });
}

function solveEdgePlace(ctx) {
  const steps = searchMacros(ctx.state, [parseMoves(ALGS.uperm)], isSolved, 4);
  if (!steps) throw new Error('Edge placement failed');
  runSteps(ctx, steps, {
    title: 'Cycle three edges',
    alg: 'the U-perm',
    hint: 'It moves three top edges round and leaves everything else alone.',
    finish: 'Straighten the top',
    finishText: 'One last turn of the top layer finishes the cube.'
  });
}

/**
 * Solve any valid cube. Returns
 * { stages: [{ id, title, parts }], parts, moves, totalMoves }.
 * Each part is { stage, title, text, moves }.
 */
export function solve(state) {
  const check = validateState(state);
  if (!check.ok) throw new Error(check.error);

  const ctx = newContext(state.slice());
  const runStage = (id, fn) => {
    ctx.stage = id;
    fn();
  };
  runStage('cross', () => CROSS_ORDER.forEach((_, i) => solveCrossEdge(ctx, i)));
  runStage('corners', () => CORNER_ORDER.forEach((_, i) => solveCorner(ctx, i)));
  runStage('layer2', () => EDGE_ORDER.forEach((_, i) => solveMiddleEdge(ctx, i)));
  runStage('ycross', () => solveYellowCross(ctx));
  runStage('yface', () => solveYellowFace(ctx));
  runStage('jperm', () => solveCornerPlace(ctx));
  runStage('uperm', () => solveEdgePlace(ctx));
  if (!isSolved(ctx.state)) throw new Error('The solver finished but the cube is not solved.');

  const stages = STAGES.map((s) => ({ ...s, parts: [] }));
  ctx.parts.forEach((part, index) => {
    const entry = { ...part, index };
    stages.find((s) => s.id === part.stage).parts.push(entry);
    ctx.parts[index] = entry;
  });
  const moves = ctx.parts.flatMap((p) => p.moves);
  return { stages, parts: ctx.parts, moves, totalMoves: moves.length };
}
