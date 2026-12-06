// The lessons: the beginner's method, one layer at a time. Each lesson has
// plain-language steps, a "you are done when" check, fixes for common
// mistakes, and picture cases (start position + moves, from lesson-cases.js).

import { faceletsAt, homePosition, pieceKey } from './cube-core.js';
import {
  CORNERS_CASES,
  CROSS_CASES,
  LAYER2_CASES,
  UPERM_CASES,
  JPERM_CASES,
  YCROSS_CASES,
  YFACE_CASES
} from './lesson-cases.js';

export const HOLD_LIKE_THIS =
  'Yellow centre on top, green centre facing you. White is on the bottom, and stays there the whole way.';

const move = (id, title, desc, moves, view = 'top', highlight = null) => ({
  id: `move-${id}`,
  title,
  desc,
  view,
  setup: '',
  highlight,
  groups: [{ label: title, moves }]
});

const MOVES_CASES = [
  move('U', 'U', 'Top face, a quarter turn clockwise as you look down at it.', 'U', 'top', 'U'),
  move('D', 'D', 'Bottom face, clockwise as you look up at it from below.', 'D', 'bottom', 'D'),
  move('L', 'L', 'Left face, clockwise as you look straight at it.', 'L', 'back', 'L'),
  move('R', 'R', 'Right face, clockwise as you look straight at it.', 'R', 'top', 'R'),
  move('F', 'F', 'Front face, the one facing you, clockwise.', 'F', 'top', 'F'),
  move('B', 'B', 'Back face, clockwise as you look at it from behind.', 'B', 'back', 'B'),
  move(
    'Rp',
    "R'",
    "A tick means counter-clockwise: the same turn backwards. Say it 'R prime'.",
    "R'",
    'top',
    'R'
  ),
  move(
    'R2',
    'R2',
    'A 2 means a half-turn. Clockwise or not, it ends in the same place.',
    'R2',
    'top',
    'R'
  ),
  move(
    'trigger',
    "R U R' U'",
    'Moves run left to right. This four-move set is the trigger you will use again and again.',
    "R U R' U'",
    'top',
    'R'
  )
];

/**
 * focus: which pieces stay in colour, besides the case piece.
 * 'none' | 'cross' | 'layer1' | 'layer2' | 'ycross' | 'all'
 */
export const LESSONS = [
  {
    id: 'moves',
    tab: 'Moves',
    num: 0,
    title: 'Reading the moves',
    summary:
      'Every move is one letter naming the face you turn. Learn to read them and the rest is following pictures.',
    hold: HOLD_LIKE_THIS,
    steps: [
      'The six faces are U (up, the top), D (down), L (left), R (right), F (front, facing you) and B (back).',
      'A letter on its own is a quarter turn clockwise, as if you were looking straight at that face.',
      "A tick, as in R', is the same turn counter-clockwise. A 2, as in R2, is a half turn.",
      'Moves run left to right. Press Play on a card to watch it, then try it on your own cube.'
    ],
    done: ['You can name a face from its letter and turn it the right way.'],
    wrong: [
      {
        title: 'The turn went the wrong way',
        text: 'Look straight at the face you are turning. Clockwise is the way a clock hand goes. For D, look at the cube from below.'
      },
      {
        title: 'The face moved but the cube turned too',
        text: 'Hold the cube still with one hand and turn only the face with the other. Keep yellow on top and green in front.'
      }
    ],
    focus: 'all',
    pieces: null,
    caseHeading: 'Try a move',
    cases: MOVES_CASES
  },
  {
    id: 'cross',
    tab: 'Cross',
    num: 1,
    title: 'Step 1: White cross',
    summary:
      'Put the four white edges on the bottom, each one matching the centre of the side above it.',
    hold: HOLD_LIKE_THIS,
    steps: [
      'Work on one white edge at a time. Find it, then pick the picture that matches where it is.',
      'The pictures show the white-green edge. For another edge, turn the whole cube so its other colour faces you and use the same moves.',
      'An edge on top may need turning into place first. Line its side colour up with the centre below it.',
      'Once an edge is home leave it be. The moves here only disturb edges that are not yet done.'
    ],
    done: [
      'A white cross on the bottom, and on every side the middle sticker of the bottom row matches the centre above it.'
    ],
    wrong: [
      {
        title: 'The edge is in the bottom layer but wrong',
        text: 'Half-turn the face it is on to lift it up to the top, then use the top-layer picture that matches.'
      },
      {
        title: 'White ends up on the side, not the bottom',
        text: 'The edge dropped in flipped. Lift it out and bring it in again from the other picture, with white facing up.'
      }
    ],
    focus: 'none',
    pieces: CROSS_CASES.map(() => ['W', 'G']),
    caseHeading: 'Which one matches your cube?',
    cases: CROSS_CASES
  },
  {
    id: 'corners',
    tab: 'Corners',
    num: 2,
    title: 'Step 2: White corners',
    summary: 'Fill in the four white corners to finish the bottom layer.',
    hold: HOLD_LIKE_THIS,
    steps: [
      'Find a white corner in the top layer. Read its other two colours.',
      'Turn the whole cube until those two centres are in front and to the right. The home slot is the one directly below the front-right corner.',
      'Turn the top until the corner sits directly above its home.',
      "Do the trigger R U R' U' again and again until the white sticker faces down. It takes 1, 3 or 5 goes."
    ],
    done: ['The white face is complete, and the bottom row on all four sides matches the centres.'],
    wrong: [
      {
        title: 'The corner is stuck on the bottom, twisted',
        text: 'Do the trigger once to knock it out to the top, then line it up again.'
      },
      {
        title: 'The corner is in the wrong bottom slot',
        text: 'Do the trigger once on that slot to lift it, then carry on with the top-layer picture.'
      }
    ],
    focus: 'cross',
    pieces: CORNERS_CASES.map(() => ['W', 'G', 'O']),
    caseHeading: 'Which one matches your cube?',
    cases: CORNERS_CASES
  },
  {
    id: 'layer2',
    tab: 'Layer 2',
    num: 3,
    title: 'Step 3: Middle layer',
    summary: 'Slide the four edges that have no yellow into the middle layer.',
    hold: HOLD_LIKE_THIS,
    steps: [
      'Look for an edge on the top layer with no yellow on it.',
      'Turn the top until its side colour matches the centre below it.',
      'Look at its top colour. If it belongs on the right, use the right-hand move. If it belongs on the left, use the left-hand move.',
      'An edge stuck in the middle layer in the wrong place: run either move once to push it out, then start again.'
    ],
    done: [
      'Two full layers: no yellow in the middle layer or the bottom, and every side is two matching rows.'
    ],
    wrong: [
      {
        title: 'There is no edge without yellow on top',
        text: 'Every remaining edge is in the middle layer but wrong. Run one of the moves on one of them to push it up.'
      },
      {
        title: 'The edge went in flipped',
        text: 'Push it back out with the same move, then match the other colour to its centre.'
      }
    ],
    focus: 'layer1',
    pieces: LAYER2_CASES.map(() => ['G', 'O']),
    caseHeading: 'Which one matches your cube?',
    cases: LAYER2_CASES
  },
  {
    id: 'ycross',
    tab: 'Y cross',
    num: 4,
    title: 'Step 4: Yellow cross',
    summary: 'Make a yellow cross on the top face. Only the edges matter for now.',
    hold: HOLD_LIKE_THIS,
    steps: [
      'Look at the yellow stickers on the top face. You will see a dot, an L, or a line.',
      'Always do the same move: F R U R\u2019 U\u2019 F\u2019. A dot becomes an L, an L becomes a line, and a line becomes a cross.',
      'Before each go, turn the top. A line should run left to right. An L should point to the back-left, covering the back and left edges.',
      'Look again after every go and stop when all four edges are yellow on top.'
    ],
    done: ['A plus sign of four yellow edges on top. The corners can be any way round.'],
    wrong: [
      {
        title: 'It is a dot and nothing changes',
        text: 'Do the move once and look again. It always gives an L or a line.'
      },
      {
        title: 'The bottom two layers got messy',
        text: 'Hold the cube with yellow on top, green in front. The move is only right from that angle.'
      }
    ],
    focus: 'layer2',
    pieces: null,
    caseHeading: 'Which one matches your cube?',
    cases: YCROSS_CASES
  },
  {
    id: 'yface',
    tab: 'Y face',
    num: 5,
    title: 'Step 5: Yellow face',
    summary: 'Turn the yellow corners up so the whole top is yellow.',
    hold: HOLD_LIKE_THIS,
    steps: [
      'Look at the four top corners. Count how many have yellow on top.',
      'Always do the Sune: R U R\u2019 U R U2 R\u2019. Turn the top first, so the picture below matches.',
      'No corners up: turn the top until a yellow sticker faces left on the front-left corner. One go gives you one corner.',
      'One corner up: turn the top until it sits at the front-left. Two corners up: turn the top until yellow faces front on the front-left corner.',
      'Look again after every go. It can take up to three, and that is normal.'
    ],
    done: ['The whole top face is yellow. The side colours on top do not have to match yet.'],
    wrong: [
      {
        title: 'The lower layers look broken in the middle of the move',
        text: 'That is fine. The Sune puts them back at its end. Carry on to the last move.'
      },
      {
        title: 'The corners keep going round without finishing',
        text: 'Recount the corners and turn the top to match the case you see now. Each case has its own turn before the Sune.'
      }
    ],
    focus: 'all',
    pieces: null,
    caseHeading: 'Which one matches your cube?',
    cases: YFACE_CASES
  },
  {
    id: 'jperm',
    tab: 'J-perm',
    num: 6,
    title: 'Step 6: Place the corners',
    summary: 'Move the yellow corners into their own spots. The J-perm swaps two of them.',
    hold: HOLD_LIKE_THIS,
    steps: [
      'Turn the top and look at how many corners already match their side centres.',
      'If all four match after a turn, turn the top until they do and move on.',
      'Otherwise put the two corners to swap on the right (front-right and back-right) and do the J-perm.',
      'The J-perm also swaps two top edges. That is fine; the next step fixes the edges.'
    ],
    done: [
      'Every top corner sits between its own two centres, even if the edges are out of place.'
    ],
    wrong: [
      {
        title: 'Nothing matches at all',
        text: 'Do the J-perm once anywhere, turn the top, and look for a pair that matches.'
      },
      {
        title: 'The yellow face broke',
        text: 'The move got a twist wrong. Turn the cube to the right way up and repeat it slowly.'
      }
    ],
    focus: 'all',
    pieces: null,
    caseHeading: 'Which one matches your cube?',
    cases: JPERM_CASES
  },
  {
    id: 'uperm',
    tab: 'U-perm',
    num: 7,
    title: 'Step 7: Place the edges',
    summary: 'Cycle the last three top edges into place with the U-perm. Then the cube is solved.',
    hold: HOLD_LIKE_THIS,
    steps: [
      'Turn the top and look for an edge that already matches its centre. Put it at the back.',
      'Do the U-perm. Three edges rotate. Look again.',
      'If it rotated the wrong way, do the U-perm again; two goes undo one backward turn.',
      'When every edge matches, a last turn of the top finishes the cube.'
    ],
    done: ['Every side is one colour. Congratulations!'],
    wrong: [
      {
        title: 'No edge matches at all',
        text: 'Do the U-perm once with any side facing you, then look again.'
      },
      {
        title: 'Two edges are swapped',
        text: 'Do the U-perm, then do it again with a different side to the back. Two cycles fix a swap.'
      }
    ],
    focus: 'all',
    pieces: null,
    caseHeading: 'Which one matches your cube?',
    cases: UPERM_CASES
  }
];

export const lessonById = (id) => LESSONS.find((l) => l.id === id);

// ---- which stickers stay in colour (Focus) ----

const isEdge = (home) => home.filter((n) => n !== 0).length === 2;

function keepPiece(base, home) {
  switch (base) {
    case 'cross':
      return home[1] === 1 && isEdge(home);
    case 'layer1':
      return home[1] === 1;
    case 'layer2':
      return home[1] >= 0;
    case 'ycross':
      return home[1] >= 0 || (home[1] === -1 && isEdge(home));
    case 'none':
      return false;
    default:
      return true;
  }
}

/**
 * Which stickers should stay in colour for a stage, plus the case pieces.
 * Returns null when everything is in colour, else an array of 54 booleans.
 * A piece counts by where it lives on a solved cube, so it keeps its colour
 * as it travels round the cube. Centres always stay in colour.
 */
export function focusMask(state, base = 'all', pieces = []) {
  if (base === 'all') return null;
  const keep = new Array(54).fill(false);
  const wanted = new Set(pieces.map(pieceKey));
  for (const x of [-1, 0, 1]) {
    for (const y of [-1, 0, 1]) {
      for (const z of [-1, 0, 1]) {
        const idx = faceletsAt([x, y, z]);
        if (!idx.length) continue;
        let show = idx.length === 1;
        if (!show) {
          const colors = idx.map((i) => state[i]);
          show = wanted.has(pieceKey(colors)) || keepPiece(base, homePosition(colors));
        }
        if (show) for (const i of idx) keep[i] = true;
      }
    }
  }
  return keep;
}

/** Focus used while the coach solves: the pieces the current stage is about. */
export const STAGE_FOCUS = {
  cross: 'cross',
  corners: 'layer1',
  layer2: 'layer2',
  ycross: 'ycross',
  yface: 'all',
  jperm: 'all',
  uperm: 'all'
};
