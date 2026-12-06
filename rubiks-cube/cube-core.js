// Rubik's cube model: a 54-facelet state, face turns, notation helpers, and a
// reachability check for hand-entered cubes. Pure logic: no DOM, so node can
// test it.
//
// Coordinates follow CSS so the 3D view can use them directly:
// x points right, y points DOWN, z points toward the viewer.
// A clockwise face turn is a +90 degree rotation about that face's outward
// normal (checked for F and U against what CSS rotate3d draws).

/** Face order of the state array, nine facelets each in reading order. */
export const FACES = ['U', 'R', 'F', 'D', 'L', 'B'];

/** Outward normal of every face, in CSS coordinates. */
export const NORMALS = {
  U: [0, -1, 0],
  D: [0, 1, 0],
  R: [1, 0, 0],
  L: [-1, 0, 0],
  F: [0, 0, 1],
  B: [0, 0, -1]
};

/**
 * Colour of every face on a solved cube. The cube is held with the yellow
 * centre on top and the green centre facing you, so white is on the bottom.
 */
export const FACE_COLOR = { U: 'Y', R: 'O', F: 'G', D: 'W', L: 'R', B: 'B' };

export const COLOR_NAME = {
  Y: 'yellow',
  W: 'white',
  G: 'green',
  B: 'blue',
  O: 'orange',
  R: 'red'
};

export const COLOR_HEX = {
  Y: '#ffd500',
  W: '#f4f4f4',
  G: '#00a550',
  B: '#1f5fd6',
  O: '#ff7a00',
  R: '#d6202a'
};

export const FACE_NAME = {
  U: 'top',
  D: 'bottom',
  L: 'left',
  R: 'right',
  F: 'front',
  B: 'back'
};

/** The face whose centre is the given colour. */
export const FACE_OF_COLOR = Object.fromEntries(
  Object.entries(FACE_COLOR).map(([face, color]) => [color, face])
);

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0]
];
// A tiny `+ 0` keeps -0 out of the integer vectors.
const clean = (v) => v.map((n) => n + 0);

/** Rotate v a quarter turn about unit axis a (right-handed, in CSS coordinates). */
export function rotateQuarter(v, a) {
  const c = cross(a, v);
  const d = dot(a, v);
  return clean([c[0] + a[0] * d, c[1] + a[1] * d, c[2] + a[2] * d]);
}

function faceletPosition(face, r, c) {
  switch (face) {
    case 'U':
      return [c - 1, -1, r - 1];
    case 'R':
      return [1, r - 1, 1 - c];
    case 'F':
      return [c - 1, r - 1, 1];
    case 'D':
      return [c - 1, 1, 1 - r];
    case 'L':
      return [-1, r - 1, c - 1];
    default:
      return [1 - c, r - 1, -1];
  }
}

/** One record per state index: its face, cubie position and outward normal. */
export const FACELETS = [];
for (const face of FACES) {
  for (let i = 0; i < 9; i++) {
    const r = Math.floor(i / 3);
    const c = i % 3;
    FACELETS.push({
      index: FACELETS.length,
      face,
      row: r,
      col: c,
      pos: faceletPosition(face, r, c),
      normal: NORMALS[face]
    });
  }
}

const key = (pos, normal) => `${pos.join(',')}|${normal.join(',')}`;
const INDEX_AT = new Map(FACELETS.map((f) => [key(f.pos, f.normal), f.index]));

/** State index of the sticker at a cubie position facing a normal. */
export function faceletIndex(pos, normal) {
  const found = INDEX_AT.get(key(pos, normal));
  if (found === undefined) throw new Error(`No sticker at ${pos} facing ${normal}`);
  return found;
}

/** State indices of every sticker on the cubie at pos. */
const BY_POS = new Map();
for (const f of FACELETS) {
  const k = f.pos.join(',');
  if (!BY_POS.has(k)) BY_POS.set(k, []);
  BY_POS.get(k).push(f.index);
}
export function faceletsAt(pos) {
  return BY_POS.get(pos.join(',')) || [];
}

export const solvedState = () => FACELETS.map((f) => FACE_COLOR[f.face]);
export const SOLVED = Object.freeze(solvedState());

/** Solved means every face is one colour, however the centres are turned. */
export function isSolved(state) {
  for (let face = 0; face < 6; face++) {
    const first = state[face * 9];
    for (let i = 1; i < 9; i++) if (state[face * 9 + i] !== first) return false;
  }
  return true;
}

/** Every cubie position, centres and the hidden core excluded from the core only. */
export const ALL_POSITIONS = [];
for (const x of [-1, 0, 1]) {
  for (const y of [-1, 0, 1]) {
    for (const z of [-1, 0, 1]) {
      if (x || y || z) ALL_POSITIONS.push([x, y, z]);
    }
  }
}

/** Colours as a sorted string, the same for a piece wherever it sits. */
export const pieceKey = (colors) => colors.slice().sort().join('');

const HOME = new Map(
  ALL_POSITIONS.map((pos) => [pieceKey(faceletsAt(pos).map((i) => SOLVED[i])), pos])
);

/** Where the piece with these colours lives on a solved cube. */
export function homePosition(colors) {
  return HOME.get(pieceKey(colors));
}

// ---- turns ----

/**
 * Middle slices. Each follows the face named in the comment, so M turns like L:
 * M (between L and R), E (between U and D, like D) and S (between F and B, like F).
 */
export const SLICE_AXIS = { M: 'L', E: 'D', S: 'F' };
export const isSlice = (move) => move[0] in SLICE_AXIS;

/** The axis a move turns about, and which layer along it moves (1 = outer, 0 = middle). */
export function moveLayer(move) {
  const face = move[0];
  return face in SLICE_AXIS
    ? { normal: NORMALS[SLICE_AXIS[face]], layer: 0 }
    : { normal: NORMALS[face], layer: 1 };
}

/** perm[i] = index the sticker at i comes from, for a clockwise quarter turn. */
function quarterPerm(face) {
  const { normal: n, layer } = moveLayer(face);
  const perm = Array.from({ length: 54 }, (_, i) => i);
  for (const f of FACELETS) {
    if (dot(f.pos, n) !== layer) continue;
    perm[faceletIndex(rotateQuarter(f.pos, n), rotateQuarter(f.normal, n))] = f.index;
  }
  return perm;
}

const invertPerm = (p) => {
  const out = new Array(p.length);
  p.forEach((from, to) => {
    out[from] = to;
  });
  return out;
};
const composePerm = (p, q) => p.map((_, i) => p[q[i]]);

/** perm for every move name: U U' U2 D D' D2 ... */
export const MOVE_PERM = {};
export const ALL_MOVES = [];
for (const face of [...FACES, ...Object.keys(SLICE_AXIS)]) {
  const one = quarterPerm(face);
  MOVE_PERM[face] = one;
  MOVE_PERM[`${face}'`] = invertPerm(one);
  MOVE_PERM[`${face}2`] = composePerm(one, one);
}
for (const face of ['U', 'D', 'L', 'R', 'F', 'B']) {
  ALL_MOVES.push(face, `${face}'`, `${face}2`);
}

export function applyMove(state, move) {
  const perm = MOVE_PERM[move];
  if (!perm) throw new Error(`Unknown move: ${move}`);
  const out = new Array(54);
  for (let i = 0; i < 54; i++) out[i] = state[perm[i]];
  return out;
}

export function applyMoves(state, moves) {
  let s = state;
  for (const m of moves) s = applyMove(s, m);
  return s;
}

// ---- notation ----

/** Face letter of a move: "R'" -> "R". */
export const moveFace = (move) => move[0];

/** Clockwise quarter turns: R=1, R2=2, R'=3. */
export const moveTurns = (move) => (move.length === 1 ? 1 : move[1] === '2' ? 2 : 3);

export function makeMove(face, turns) {
  const t = ((turns % 4) + 4) % 4;
  if (t === 0) return null;
  return t === 1 ? face : t === 2 ? `${face}2` : `${face}'`;
}

export function invertMove(move) {
  return makeMove(moveFace(move), 4 - moveTurns(move));
}

export function invertMoves(moves) {
  return moves.map(invertMove).reverse();
}

/** "R U R' U'" -> ["R", "U", "R'", "U'"]. Throws on anything else. */
export function parseMoves(text) {
  if (Array.isArray(text)) return text.slice();
  const out = [];
  const cleaned = String(text).replace(/[’‘`]/g, "'").trim();
  if (!cleaned) return out;
  for (const token of cleaned.split(/\s+/)) {
    const m = /^([UDLRFBMES])(2'?|')?$/.exec(token);
    if (!m) throw new Error(`Bad move: ${token}`);
    out.push(m[2] === "'" ? `${m[1]}'` : m[2] ? `${m[1]}2` : m[1]);
  }
  return out;
}

export const formatMoves = (moves) => moves.join(' ');

/** Merge neighbouring turns of the same face: R R -> R2, R R' -> nothing. */
export function simplifyMoves(moves) {
  const out = [];
  for (const move of moves) {
    const last = out[out.length - 1];
    if (last && moveFace(last) === moveFace(move)) {
      out.pop();
      const merged = makeMove(moveFace(move), moveTurns(last) + moveTurns(move));
      if (merged) out.push(merged);
    } else {
      out.push(move);
    }
  }
  return out;
}

/** "R'" -> "right face counter-clockwise". */
export function describeMove(move) {
  const face = FACE_NAME[moveFace(move)];
  const t = moveTurns(move);
  const how = t === 1 ? 'clockwise' : t === 3 ? 'counter-clockwise' : 'half-turn';
  return `${face} ${how}`;
}

// ---- whole-cube orientation ----
// A middle slice carries the centres with it, so after one the cube is the same cube
// held differently. These helpers find that hold so the solver can still work.

const matMul = (a, b) =>
  a.map((row) => [0, 1, 2].map((j) => row[0] * b[0][j] + row[1] * b[1][j] + row[2] * b[2][j]));
const matVec = (m, v) => clean(m.map((row) => dot(row, v)));
const axisMatrix = (axis) => {
  const cols = [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1]
  ].map((e) => rotateQuarter(e, axis));
  return [0, 1, 2].map((r) => cols.map((c) => c[r]));
};
const ROTATIONS = (() => {
  const identity = [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1]
  ];
  const turns = [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1]
  ].map(axisMatrix);
  const seen = new Map([[JSON.stringify(identity), identity]]);
  const queue = [identity];
  while (queue.length) {
    const m = queue.shift();
    for (const t of turns) {
      const next = matMul(t, m);
      const k = JSON.stringify(next);
      if (!seen.has(k)) {
        seen.set(k, next);
        queue.push(next);
      }
    }
  }
  return [...seen.values()];
})();
const FACE_OF_NORMAL = new Map(Object.entries(NORMALS).map(([f, n]) => [n.join(','), f]));

/**
 * Turn the whole cube so its centres sit in the standard places.
 * Returns the cube in that hold plus `toActual(move)`, which maps a move written for the
 * standard hold onto the face that move turns on the cube as it really sits.
 * Returns null when the centres are not a plain rotation of the standard ones.
 */
export function standardHold(state) {
  for (const m of ROTATIONS) {
    const turned = new Array(54);
    for (const f of FACELETS) {
      turned[faceletIndex(matVec(m, f.pos), matVec(m, f.normal))] = state[f.index];
    }
    if (
      FACES.every(
        (face) => turned[FACELETS.find((f) => f.face === face).index + 4] === FACE_COLOR[face]
      )
    ) {
      const back = [0, 1, 2].map((j) => [0, 1, 2].map((i) => m[i][j]));
      return {
        state: turned,
        toActual(move) {
          const face = FACE_OF_NORMAL.get(matVec(back, NORMALS[moveFace(move)]).join(','));
          return makeMove(face, moveTurns(move));
        }
      };
    }
  }
  return null;
}

const OPPOSITE = { U: 'D', D: 'U', L: 'R', R: 'L', F: 'B', B: 'F' };
export const oppositeFace = (face) => OPPOSITE[face];

/** A random scramble that never turns a face twice in a row. */
export function randomScramble(length = 20, rng = Math.random) {
  const faces = ['U', 'D', 'L', 'R', 'F', 'B'];
  const out = [];
  while (out.length < length) {
    const face = faces[Math.floor(rng() * faces.length)];
    const last = out[out.length - 1];
    const prev = out[out.length - 2];
    if (last && moveFace(last) === face) continue;
    if (last && prev && moveFace(prev) === face && OPPOSITE[face] === moveFace(last)) continue;
    const turns = 1 + Math.floor(rng() * 3);
    out.push(makeMove(face, turns));
  }
  return out;
}

// ---- reachability of a hand-entered cube ----

const CORNER_POS = [];
const EDGE_POS = [];
for (const x of [-1, 1]) {
  for (const y of [-1, 1]) {
    for (const z of [-1, 1]) CORNER_POS.push([x, y, z]);
  }
}
for (const a of [-1, 0, 1]) {
  for (const b of [-1, 0, 1]) {
    for (const c of [-1, 0, 1]) {
      if ([a, b, c].filter((n) => n !== 0).length === 2) EDGE_POS.push([a, b, c]);
    }
  }
}

/** Corner stickers in clockwise order starting with the up/down one. */
function cornerOrder(pos) {
  const [x, y, z] = pos;
  const ny = [0, y, 0];
  const nx = [x, 0, 0];
  const nz = [0, 0, z];
  const ordered = x * y * z > 0 ? [ny, nz, nx] : [ny, nx, nz];
  return ordered.map((n) => faceletIndex(pos, n));
}

/** Edge stickers as [primary, secondary]; primary is up/down, else front/back. */
function edgeOrder(pos) {
  const [x, y, z] = pos;
  if (y !== 0) {
    const other = x !== 0 ? [x, 0, 0] : [0, 0, z];
    return [faceletIndex(pos, [0, y, 0]), faceletIndex(pos, other)];
  }
  return [faceletIndex(pos, [0, 0, z]), faceletIndex(pos, [x, 0, 0])];
}

const CORNER_ORDER = CORNER_POS.map(cornerOrder);
const EDGE_ORDER = EDGE_POS.map(edgeOrder);
/** Colours of a corner read clockwise, starting at its yellow or white sticker. */
function cornerKey(colors) {
  const k = colors.findIndex((c) => c === 'Y' || c === 'W');
  return k < 0 ? null : { k, read: [0, 1, 2].map((n) => colors[(k + n) % 3]).join('') };
}
const HOME_CORNER = CORNER_ORDER.map((idx) => cornerKey(idx.map((i) => SOLVED[i])).read);
const HOME_EDGE = EDGE_ORDER.map((idx) => idx.map((i) => SOLVED[i]));

function parity(perm) {
  const seen = new Array(perm.length).fill(false);
  let swaps = 0;
  for (let i = 0; i < perm.length; i++) {
    if (seen[i]) continue;
    let len = 0;
    for (let j = i; !seen[j]; j = perm[j]) {
      seen[j] = true;
      len++;
    }
    swaps += len - 1;
  }
  return swaps % 2;
}

/**
 * Can this arrangement of stickers come from a real, solvable cube?
 * Returns { ok: true } or { ok: false, error } with a message a person can act on.
 */
export function validateState(state) {
  if (!Array.isArray(state) || state.length !== 54) {
    return { ok: false, error: 'The cube needs 54 stickers.' };
  }
  const counts = {};
  for (const c of state) counts[c] = (counts[c] || 0) + 1;
  for (const color of Object.keys(COLOR_NAME)) {
    if (counts[color] !== 9) {
      return {
        ok: false,
        error: `There should be nine ${COLOR_NAME[color]} stickers, but there are ${
          counts[color] || 0
        }.`
      };
    }
  }
  for (const face of FACES) {
    if (state[FACELETS.findIndex((f) => f.face === face) + 4] !== FACE_COLOR[face]) {
      return {
        ok: false,
        error: `The ${FACE_NAME[face]} centre must be ${
          COLOR_NAME[FACE_COLOR[face]]
        }. Hold the cube with yellow on top and green facing you.`
      };
    }
  }

  const cornerPerm = [];
  let twist = 0;
  const usedCorners = new Set();
  for (let p = 0; p < CORNER_ORDER.length; p++) {
    const key = cornerKey(CORNER_ORDER[p].map((i) => state[i]));
    if (!key) {
      return { ok: false, error: 'A corner has no yellow or white sticker. Check your colours.' };
    }
    const { k, read } = key;
    const home = HOME_CORNER.indexOf(read);
    if (home < 0 || usedCorners.has(home)) {
      return {
        ok: false,
        error: 'Those corner stickers do not make a real corner piece. Check your colours.'
      };
    }
    usedCorners.add(home);
    cornerPerm.push(home);
    twist += k;
  }
  if (twist % 3 !== 0) {
    return { ok: false, error: 'One corner looks twisted in place. Check your colours.' };
  }

  const edgePerm = [];
  let flip = 0;
  const usedEdges = new Set();
  for (let p = 0; p < EDGE_ORDER.length; p++) {
    const [a, b] = EDGE_ORDER[p].map((i) => state[i]);
    let home = -1;
    let flipped = 0;
    HOME_EDGE.forEach(([ha, hb], hp) => {
      if (ha === a && hb === b) home = hp;
      else if (ha === b && hb === a) {
        home = hp;
        flipped = 1;
      }
    });
    if (home < 0 || usedEdges.has(home)) {
      return {
        ok: false,
        error: 'Those edge stickers do not make a real edge piece. Check your colours.'
      };
    }
    usedEdges.add(home);
    edgePerm.push(home);
    flip += flipped;
  }
  if (flip % 2 !== 0) {
    return { ok: false, error: 'One edge looks flipped in place. Check your colours.' };
  }
  if (parity(cornerPerm) !== parity(edgePerm)) {
    return {
      ok: false,
      error: 'Two pieces look swapped. A real cube cannot be in this position.'
    };
  }
  return { ok: true };
}
