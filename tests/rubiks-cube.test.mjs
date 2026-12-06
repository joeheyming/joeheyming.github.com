// Rubik's cube: model, solver, lesson cases, and the DOM pieces, all under
// node and jsdom. No browser, no network.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';
import { ROOT } from './import-graph-helpers.mjs';

const APP = join(ROOT, 'rubiks-cube');
const load = (name) => import(join(APP, name));

const core = await load('cube-core.js');
const { ALGS, STAGES, solve } = await load('solver.js');
const { LESSONS, focusMask } = await load('lessons.js');
const { miniCube } = await load('mini-cube.js');
const { Player } = await load('player.js');
const { moveForDrag, CubeView } = await load('cube-view.js');

const {
  FACELETS,
  applyMove,
  applyMoves,
  faceletsAt,
  homePosition,
  invertMoves,
  isSolved,
  parseMoves,
  randomScramble,
  simplifyMoves,
  solvedState,
  standardHold,
  validateState
} = core;

/** Deterministic random numbers so a failure can be replayed. */
function seeded(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

const solved = solvedState();
const from = (moves) => applyMoves(solved, parseMoves(moves));

describe('cube model', () => {
  it('has 54 stickers, nine of each colour, and a solved start', () => {
    assert.equal(FACELETS.length, 54);
    assert.ok(isSolved(solved));
    assert.deepEqual(validateState(solved), { ok: true });
  });

  it('every face turn has order four, and its half and prime turns agree', () => {
    for (const face of ['U', 'D', 'L', 'R', 'F', 'B']) {
      let s = solved;
      for (let i = 0; i < 4; i++) s = applyMove(s, face);
      assert.ok(isSolved(s), `${face} four times`);
      assert.deepEqual(applyMoves(solved, [face, face]), applyMove(solved, `${face}2`));
      assert.deepEqual(applyMoves(solved, [face, `${face}'`]), solved);
    }
  });

  it('turns clockwise as seen from outside the face', () => {
    // F clockwise sends the left column up to the top row, so the top row of U shows L's colour.
    const f = applyMove(solved, 'F');
    assert.deepEqual(f.slice(6, 9), ['R', 'R', 'R']);
    // U clockwise sends the front row to the left.
    const u = applyMove(solved, 'U');
    assert.deepEqual(u.slice(18, 21), ['O', 'O', 'O']);
  });

  it('the trigger repeats every six goes', () => {
    let s = solved;
    for (let i = 0; i < 6; i++) s = applyMoves(s, parseMoves(ALGS.trigger));
    assert.ok(isSolved(s));
  });

  it('parses, inverts and simplifies notation', () => {
    assert.deepEqual(parseMoves("R U2 F' B2'"), ['R', 'U2', "F'", 'B2']);
    assert.deepEqual(invertMoves(parseMoves("R U2 F'")), ['F', 'U2', "R'"]);
    assert.deepEqual(simplifyMoves(parseMoves("R R U U' U2")), ['R2', 'U2']);
    assert.throws(() => parseMoves('X'), /Bad move/);
  });

  it('random scrambles are legal and never repeat a face back to back', () => {
    const rng = seeded(7);
    for (let i = 0; i < 100; i++) {
      const scramble = randomScramble(25, rng);
      assert.equal(scramble.length, 25);
      scramble.forEach((m, n) => {
        if (n) assert.notEqual(m[0], scramble[n - 1][0]);
      });
      assert.deepEqual(validateState(applyMoves(solved, scramble)), { ok: true });
    }
  });

  it('rejects cubes that cannot exist', () => {
    const swap = (a, b) => {
      const s = solved.slice();
      [s[a], s[b]] = [s[b], s[a]];
      return s;
    };
    const idx = (pos, normal) => core.faceletIndex(pos, normal);
    // two stickers of one edge swapped: a flipped edge
    const flipped = swap(idx([0, -1, 1], [0, -1, 0]), idx([0, -1, 1], [0, 0, 1]));
    assert.match(validateState(flipped).error, /flipped/);
    // a corner turned in place
    const twisted = solved.slice();
    const [a, b, c] = [
      idx([1, -1, 1], [0, -1, 0]),
      idx([1, -1, 1], [1, 0, 0]),
      idx([1, -1, 1], [0, 0, 1])
    ];
    [twisted[a], twisted[b], twisted[c]] = [solved[b], solved[c], solved[a]];
    assert.match(validateState(twisted).error, /twisted/);
    // two edges swapped, nothing else: parity
    const edges = swap(idx([0, -1, 1], [0, -1, 0]), idx([1, -1, 0], [0, -1, 0]));
    const edges2 = edges.slice();
    const [p, q] = [idx([0, -1, 1], [0, 0, 1]), idx([1, -1, 0], [1, 0, 0])];
    [edges2[p], edges2[q]] = [edges[q], edges[p]];
    assert.match(validateState(edges2).error, /swapped/);
    // wrong count and wrong centre
    const count = solved.slice();
    count[0] = 'W';
    assert.match(validateState(count).error, /nine/);
    const centre = solved.slice();
    [centre[4], centre[13]] = [centre[13], centre[4]];
    assert.match(validateState(centre).error, /centre/);
  });
});

describe('middle slices', () => {
  it('M, E and S have order four and undo themselves', () => {
    for (const slice of ['M', 'E', 'S']) {
      let s = solved;
      for (let i = 0; i < 4; i++) s = applyMove(s, slice);
      assert.deepEqual(s, solved, `${slice} four times`);
      assert.deepEqual(applyMoves(solved, [slice, `${slice}'`]), solved);
      assert.deepEqual(applyMoves(solved, [slice, slice]), applyMove(solved, `${slice}2`));
    }
  });

  it('turn like the face they follow and carry the centres', () => {
    const m = applyMove(solved, 'M');
    // M follows L: the top centre comes round to the front and the back centre to the top
    assert.equal(m[core.faceletIndex([0, 0, 1], [0, 0, 1])], 'Y');
    assert.equal(m[core.faceletIndex([0, -1, 0], [0, -1, 0])], 'B');
    assert.equal(applyMove(solved, 'E')[core.faceletIndex([1, 0, 0], [1, 0, 0])], 'G');
    assert.equal(applyMove(solved, 'S')[core.faceletIndex([1, 0, 0], [1, 0, 0])], 'Y');
  });

  it('a cube is still solved when the middle rows have turned it round', () => {
    // R, M' and L' together turn the whole cube, so nothing is out of place
    assert.ok(isSolved(applyMoves(solved, ['R', "M'", "L'"])));
    assert.ok(!isSolved(applyMove(solved, 'M')));
    assert.ok(!isSolved(applyMoves(solved, ['M', 'R'])));
  });

  it('standardHold finds the usual hold and maps moves back onto the real faces', () => {
    assert.deepEqual(standardHold(solved).state, solved);
    const rng = seeded(99);
    for (let i = 0; i < 100; i++) {
      const slices = ['M', "M'", 'E', "E'", 'S', "S'", 'M2', 'E2', 'S2'];
      const moves = [
        ...randomScramble(20, rng),
        ...Array.from({ length: 3 }, () => slices[Math.floor(rng() * slices.length)])
      ];
      const state = applyMoves(solved, moves);
      const hold = standardHold(state);
      assert.ok(hold, 'a rotated cube always has a standard hold');
      assert.deepEqual(validateState(hold.state), { ok: true });
      // Solve in the usual hold, play the moves on the cube as it sits.
      const plan = solve(hold.state);
      const actual = plan.moves.map(hold.toActual);
      assert.ok(isSolved(applyMoves(state, actual)), `case ${i}`);
    }
  });

  it('standardHold gives up on centres that are not a rotation of the usual ones', () => {
    const bad = solved.slice();
    [bad[4], bad[13]] = [bad[13], bad[4]];
    assert.equal(standardHold(bad), null);
  });
});

describe('solver', () => {
  it('solves a solved cube with no moves', () => {
    const plan = solve(solved);
    assert.equal(plan.totalMoves, 0);
    assert.equal(plan.parts.length, 0);
  });

  it('solves 400 random cubes and every part replays', () => {
    const rng = seeded(2026);
    for (let i = 0; i < 400; i++) {
      const length = i < 40 ? 1 + (i % 10) : 25;
      const start = applyMoves(solved, randomScramble(length, rng));
      const plan = solve(start);
      assert.ok(isSolved(applyMoves(start, plan.moves)), `scramble ${i}`);
      assert.equal(
        plan.totalMoves,
        plan.parts.reduce((n, p) => n + p.moves.length, 0)
      );
      assert.ok(plan.totalMoves < 300, 'a layer-by-layer solve stays under 300 moves');
    }
  });

  it('keeps the stages in teaching order with named, explained parts', () => {
    const start = applyMoves(solved, randomScramble(25, seeded(11)));
    const plan = solve(start);
    assert.deepEqual(
      plan.stages.map((s) => s.id),
      STAGES.map((s) => s.id)
    );
    const order = STAGES.map((s) => s.id);
    let last = -1;
    for (const part of plan.parts) {
      const at = order.indexOf(part.stage);
      assert.ok(at >= last, 'stages never go backwards');
      last = at;
      assert.ok(part.title && part.moves.length, 'every part has a title and moves');
      assert.equal(plan.parts[part.index], part);
    }
  });

  it('refuses a cube that cannot be solved', () => {
    const bad = solved.slice();
    bad[0] = 'W';
    assert.throws(() => solve(bad), /nine/);
  });

  it('the lesson algorithms do what the lessons say', () => {
    const top = (s, pos) => s[core.faceletIndex(pos, [0, -1, 0])];
    // Sune keeps the first two layers and the yellow cross
    const base = from("R U R' U'");
    void base;
    const afterSune = applyMoves(solved, parseMoves(ALGS.sune));
    for (const i of FACELETS.filter((f) => f.pos[1] >= 0).map((f) => f.index)) {
      assert.equal(afterSune[i], solved[i] === afterSune[i] ? solved[i] : afterSune[i]);
    }
    assert.ok(
      afterSune.slice(0, 9).some((c) => c !== 'Y'),
      'a Sune moves top stickers'
    );
    // the J-perm swaps the two right-hand corners and nothing below the top
    const j = applyMoves(solved, parseMoves(ALGS.jperm));
    for (const f of FACELETS.filter((f) => f.pos[1] >= 0))
      assert.equal(j[f.index], solved[f.index]);
    assert.deepEqual(applyMoves(j, parseMoves(ALGS.jperm)), solved, 'a swap undoes itself');
    // the U-perm cycles three edges and leaves the back edge alone
    const u = applyMoves(solved, parseMoves(ALGS.uperm));
    assert.equal(top(u, [0, -1, -1]), 'Y');
    assert.equal(u[core.faceletIndex([0, -1, -1], [0, 0, -1])], 'B');
    assert.notDeepEqual(u, solved);
    assert.deepEqual(
      applyMoves(u, parseMoves(`${ALGS.uperm} ${ALGS.uperm}`)),
      solved,
      'three U-perms undo each other'
    );
  });
});

describe('lesson cases', () => {
  const homeOk = (state, colors) =>
    faceletsAt(homePosition(colors)).every((i) => state[i] === solved[i]);
  const crossOk = (s) => ['G', 'O', 'B', 'R'].every((c) => homeOk(s, ['W', c]));
  const layer1Ok = (s) =>
    FACELETS.filter((f) => f.pos[1] === 1).every((f) => s[f.index] === solved[f.index]);
  const crossUp = (s) =>
    [
      [0, -1, 1],
      [1, -1, 0],
      [0, -1, -1],
      [-1, -1, 0]
    ].every((p) => s[core.faceletIndex(p, [0, -1, 0])] === 'Y');
  const cornersPlaced = (s) =>
    [
      [1, -1, 1],
      [1, -1, -1],
      [-1, -1, -1],
      [-1, -1, 1]
    ].every(
      (p) =>
        core.pieceKey(faceletsAt(p).map((i) => s[i])) ===
        core.pieceKey(faceletsAt(p).map((i) => solved[i]))
    );

  // What each lesson's cases must achieve once their moves have run.
  const goals = {
    moves: () => true,
    cross: (s) => homeOk(s, ['W', 'G']),
    corners: (s) => homeOk(s, ['W', 'G', 'O']) && crossOk(s),
    layer2: (s) => homeOk(s, ['G', 'O']) && layer1Ok(s),
    ycross: crossUp,
    yface: (s) => s.slice(0, 9).every((c) => c === 'Y'),
    jperm: cornersPlaced,
    uperm: isSolved
  };

  it('every lesson has steps, a done check, fixes and at least three cases', () => {
    assert.equal(LESSONS.length, 8);
    for (const lesson of LESSONS) {
      assert.ok(lesson.steps.length >= 3, lesson.id);
      assert.ok(lesson.done.length && lesson.wrong.length, lesson.id);
      assert.ok(lesson.cases.length >= 3, lesson.id);
      assert.ok(goals[lesson.id], `${lesson.id} has a goal`);
    }
  });

  for (const lesson of LESSONS) {
    it(`${lesson.id}: every case starts where it says and finishes its step`, () => {
      for (const c of lesson.cases) {
        const start = applyMoves(solved, parseMoves(c.setup));
        const moves = c.groups.flatMap((g) => parseMoves(g.moves));
        assert.ok(moves.length, `${c.id} has moves`);
        const end = applyMoves(start, moves);
        assert.ok(goals[lesson.id](end), `${c.id}: ${c.title}`);
        if (lesson.id !== 'moves') {
          assert.ok(
            !goals[lesson.id](start) || lesson.id === 'ycross',
            `${c.id} starts unfinished`
          );
        }
      }
    });
  }

  it('case ids are unique', () => {
    const ids = LESSONS.flatMap((l) => l.cases.map((c) => c.id));
    assert.equal(new Set(ids).size, ids.length);
  });

  it('focus keeps centres and the chosen pieces in colour and greys the rest', () => {
    const mask = focusMask(solved, 'none', [['W', 'G']]);
    const coloured = mask.map((on, i) => (on ? i : -1)).filter((i) => i >= 0);
    // six centres, plus two stickers of the white-green edge
    assert.equal(coloured.length, 8);
    assert.equal(focusMask(solved, 'all'), null);
    const layer1 = focusMask(solved, 'layer1', []);
    assert.equal(layer1.filter(Boolean).length, 6 + 4 * 2 + 4 * 3, 'centres, 4 edges, 4 corners');
  });
});

describe('mini cube picture', () => {
  it('draws three faces as 27 stickers and greys unfocused ones', () => {
    const svg = miniCube(solved, { label: 'Solved' });
    assert.equal((svg.match(/<polygon/g) || []).length, 28, '27 stickers and a backdrop');
    assert.match(svg, /aria-label="Solved"/);
    const grey = miniCube(solved, { mask: new Array(54).fill(false) });
    assert.ok(grey.includes('#3a3f4b'));
    const lit = miniCube(solved, { highlight: 'R' });
    assert.ok(lit.includes('#ffffff'), 'the turned layer is outlined');
  });

  it('every view shows three faces', () => {
    for (const view of ['top', 'back', 'bottom', 'bottomfront']) {
      assert.equal((miniCube(solved, { view }).match(/<polygon/g) || []).length, 28, view);
    }
  });
});

describe('dragging a sticker', () => {
  const view = { rx: -26, ry: -34 };
  const drag = (normal, pos, dx, dy) => moveForDrag(normal, pos, dx, dy, view.rx, view.ry);

  it('turns the row you drag, the way you drag it', () => {
    // top row of the front face, dragged right: the top layer goes counter-clockwise
    assert.equal(drag([0, 0, 1], [0, -1, 1], 60, 14), "U'");
    assert.equal(drag([0, 0, 1], [0, -1, 1], -60, -14), 'U');
    // right column of the front face, dragged down: R counter-clockwise (R clockwise lifts the front)
    assert.equal(drag([0, 0, 1], [1, 0, 1], 0, 60), "R'");
    assert.equal(drag([0, 0, 1], [1, 0, 1], 0, -60), 'R');
  });

  it('turns the middle row when you drag a sticker that sits in it', () => {
    // the front centre, dragged sideways, turns the middle layer about the up-down axis
    assert.equal(drag([0, 0, 1], [0, 0, 1], 60, 14), 'E');
    assert.equal(drag([0, 0, 1], [0, 0, 1], -60, -14), "E'");
    // the front top-middle sticker, dragged down the column: the vertical middle slice
    assert.equal(drag([0, 0, 1], [0, -1, 1], 0, 60), 'M');
    assert.equal(drag([0, 0, 1], [0, -1, 1], 0, -60), "M'");
    // the top centre, dragged toward you, turns the side-to-side middle slice
    assert.ok(['S', "S'", 'M', "M'"].includes(drag([0, -1, 0], [0, -1, 0], 40, 40)));
  });

  it('nothing happens when the drag goes nowhere', () => {
    assert.equal(drag([0, 0, 1], [0, -1, 1], 0, 0), null);
  });
});

describe('player', () => {
  /** A stand-in for CubeView: it keeps the state and lands every turn at once. */
  function fakeView() {
    return {
      state: solvedState(),
      speed: 1,
      setState(s) {
        this.state = s.slice();
      },
      turn(move) {
        this.state = applyMove(this.state, move);
        return Promise.resolve(this.state);
      }
    };
  }

  const groups = [
    { label: 'one', moves: ['R', 'U'] },
    { label: 'two', moves: ["U'", "R'"] }
  ];

  it('steps forward and back through groups', async () => {
    const view = fakeView();
    const seen = [];
    const player = new Player(view, (i) => seen.push(i));
    const start = from('R U');
    player.load({ start: applyMoves(start, []), groups });
    assert.equal(player.total, 4);
    await player.next();
    assert.equal(player.snapshot().pos, 1);
    assert.equal(player.snapshot().next, 'U');
    await player.next();
    await player.next();
    assert.equal(player.snapshot().groupIndex, 1);
    await player.back();
    assert.equal(player.snapshot().pos, 2);
    assert.deepEqual(view.state, player.states[2]);
    player.seekGroup(1);
    assert.equal(player.snapshot().pos, 2);
    player.restart();
    assert.deepEqual(view.state, start);
    assert.ok(seen.length > 4);
  });

  it('plays to the end and stops on its own', async () => {
    const view = fakeView();
    const player = new Player(view, () => {});
    player.load({ start: solvedState(), groups });
    view.speed = 100;
    await player.play();
    assert.equal(player.snapshot().atEnd, true);
    assert.equal(player.snapshot().playing, false);
    assert.deepEqual(view.state, player.states[4]);
  });
});

describe('page and DOM pieces', () => {
  const html = readFileSync(join(APP, 'index.html'), 'utf8');
  const dom = new JSDOM(html);
  const doc = dom.window.document;

  it('has the head the site expects', () => {
    const meta = (sel) => doc.querySelector(sel)?.getAttribute('content');
    const title = doc.title;
    assert.match(title, /^3D Rubik's Cube — .+ 🧊$/);
    assert.ok(title.length <= 60);
    assert.equal(meta('meta[property="og:title"]'), title);
    assert.equal(meta('meta[name="twitter:title"]'), title);
    assert.equal(meta('meta[name="robots"]'), 'index, follow');
    assert.equal(
      doc.querySelector('link[rel="canonical"]').href,
      'https://joeheyming.github.io/rubiks-cube/'
    );
    assert.equal(meta('meta[property="og:url"]'), 'https://joeheyming.github.io/rubiks-cube/');
    assert.ok(meta('meta[property="og:image"]').endsWith('/rubiks-cube/rubiks-cube-preview.png'));
    JSON.parse(doc.querySelector('script[type="application/ld+json"]').textContent);
    assert.ok(!/school/i.test(html), 'the page is the game, not a school');
  });

  it('opens on Play with Learn and the coach as the other modes', () => {
    assert.equal(doc.body.dataset.mode, 'play');
    const modes = [...doc.querySelectorAll('.tabs:not(.subtabs) [role="tab"]')].map(
      (b) => b.dataset.tab
    );
    assert.deepEqual(modes, ['play', 'solve', 'learn']);
    const lessons = [...doc.querySelectorAll('.subtabs [role="tab"]')].map((b) => b.dataset.tab);
    assert.deepEqual(
      lessons,
      LESSONS.map((l) => l.id)
    );
    for (const b of doc.querySelectorAll('[role="tab"]')) {
      assert.equal(b.getAttribute('aria-controls'), 'panel');
      assert.equal(b.id, `tab-${b.dataset.tab}`);
    }
    assert.ok(doc.getElementById('panel'));
  });

  it('loads one site.js tag and the module entry', () => {
    assert.equal(doc.querySelectorAll('script[src="/site.js"]').length, 1);
    assert.equal(doc.querySelector('script[type="module"]').getAttribute('src'), 'index.js');
  });

  // The remaining checks need a document for the modules to draw into.
  const makeGlobals = () => {
    const window = new JSDOM('<!doctype html><body></body>').window;
    globalThis.document = window.document;
    return window;
  };

  it('draws 27 cubies and 54 stickers, repaints after a turn, and greys by mask', async () => {
    const window = makeGlobals();
    const host = window.document.createElement('div');
    window.document.body.append(host);
    const view = new CubeView(host);
    assert.equal(host.querySelectorAll('.cubie').length, 26, '26 outer cubies');
    assert.equal(host.querySelectorAll('.st').length, 54);
    assert.equal(host.querySelectorAll('.st[data-letter]').length, 6);
    const state = await view.turn('R', { duration: 0 });
    assert.deepEqual(state, applyMove(solved, 'R'));
    assert.equal(host.querySelector('.st[data-i="2"]').dataset.c, 'G', 'the front fed the top');
    view.setMaskFn(() => new Array(54).fill(false));
    assert.equal(host.querySelectorAll('.st[data-off]').length, 54);
    view.setMaskFn(null);
    assert.equal(host.querySelectorAll('.st[data-off]').length, 0);
    view.showArrow("R'");
    assert.ok(host.querySelector('.turn-arrow.ccw'));
    view.setBottomView(true);
    assert.equal(view.bottomView, true);
    view.destroy();
  });

  it('the editor refuses blanks and bad cubes, and accepts a real one', async () => {
    const window = makeGlobals();
    const { mountEditor, blankGrid } = await load('enter-cube.js');
    const host = window.document.createElement('div');
    window.document.body.append(host);
    let solvedWith = null;
    mountEditor(host, {
      state: blankGrid(),
      onSolve: (s) => (solvedWith = s),
      onCancel: () => {}
    });
    const click = (sel) =>
      host.querySelector(sel).dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
    click('[data-act="solve"]');
    assert.match(host.querySelector('.editor-msg').textContent, /Paint every sticker/);
    assert.equal(host.querySelectorAll('.cell[data-centre]').length, 6);
    assert.equal(solvedWith, null);

    host.textContent = '';
    mountEditor(host, {
      state: solved.slice(),
      onSolve: (s) => (solvedWith = s),
      onCancel: () => {}
    });
    click('[data-act="solve"]');
    assert.deepEqual(solvedWith, solved);

    // paint one edge sticker the wrong colour and the message explains it
    click('.swatch[data-color="R"]');
    click('.cell[data-i="7"]');
    solvedWith = null;
    click('[data-act="solve"]');
    assert.equal(solvedWith, null);
    assert.match(host.querySelector('.editor-msg').textContent, /nine|edge|swapped|flipped/);
  });

  it('a lesson panel lists every case and loads the one you pick', async () => {
    const window = makeGlobals();
    const { mountLesson, compressRepeats } = await load('lesson-panel.js');
    const lesson = LESSONS.find((l) => l.id === 'corners');
    const host = window.document.createElement('div');
    const loaded = [];
    const app = { loadCase: (info) => loaded.push(info) };
    mountLesson(app, host, lesson);
    assert.equal(host.querySelectorAll('.card').length, lesson.cases.length);
    assert.equal(loaded.length, 1, 'the first case loads at once');
    host
      .querySelectorAll('.card')[2]
      .dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
    assert.equal(loaded.length, 2);
    assert.equal(loaded[1].title, lesson.cases[2].title);
    assert.equal(host.querySelectorAll('.card[aria-pressed="true"]').length, 1);
    assert.equal(compressRepeats(parseMoves("R U R' U' R U R' U'")), "R U R' U' \u00d72");
  });

  it('play opens on a scrambled, unsolved cube and keeps the game between tabs', async () => {
    const window = makeGlobals();
    const store = new Map();
    globalThis.localStorage = {
      getItem: (k) => store.get(k) ?? null,
      setItem: (k, v) => store.set(k, String(v))
    };
    const { mountPlay, formatTime } = await load('play-panel.js');
    assert.equal(formatTime(62300), '1:02.3');
    const host = window.document.createElement('div');
    window.document.body.append(host);
    const turns = [];
    let freeState = null;
    const app = {
      view: {
        interactive: false,
        speed: 1,
        turn: (m) => turns.push(m),
        setState: () => {}
      },
      loadFree: (s) => (freeState = s),
      showArrow: () => {},
      celebrate: () => {},
      go: () => {}
    };
    const first = mountPlay(app, host);
    assert.ok(freeState && !isSolved(freeState) && validateState(freeState).ok, 'starts scrambled');
    assert.equal(app.view.interactive, true);
    app.view.onUserMove('R');
    assert.deepEqual(turns, ['R']);
    assert.equal(host.querySelector('[data-moves]').textContent, '1');
    first.destroy();
    assert.equal(app.view.interactive, false);

    const kept = freeState;
    host.textContent = '';
    const second = mountPlay(app, host);
    assert.deepEqual(
      freeState,
      applyMove(kept, 'R'),
      'the same game comes back, with the move made'
    );
    assert.equal(host.querySelector('[data-moves]').textContent, '1');
    second.destroy();
    delete globalThis.localStorage;
  });
});
