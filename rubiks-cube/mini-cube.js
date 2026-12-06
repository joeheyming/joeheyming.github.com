// A small flat picture of a cube state: three faces in isometric view, as an
// SVG string. Used on the lesson cards, so there are no per-card 3D scenes.

import { COLOR_HEX, FACELETS, NORMALS } from './cube-core.js';

const OFF = '#3a3f4b';
const EDGE = '#0b0d12';

// Turn the cube so a different set of three faces points at the camera.
const VIEWS = {
  // up, front, right
  top: (v) => v,
  // up, back, left
  back: ([x, y, z]) => [-x, y, -z],
  // down, back, right
  bottom: ([x, y, z]) => [x, -y, -z],
  // down, front, left
  bottomfront: ([x, y, z]) => [-x, -y, z]
};

const project = ([x, y, z]) => [(x - z) * 0.866, y + (x + z) * 0.5];
const fmt = (n) => n.toFixed(3);

/**
 * @param {string[]} state 54 colour letters
 * @param {{ view?: keyof typeof VIEWS, mask?: boolean[] | null, highlight?: string | null, label?: string }} [opts]
 * mask: false entries are drawn grey. highlight: a face letter whose layer is outlined.
 */
export function miniCube(state, opts = {}) {
  const turn = VIEWS[opts.view || 'top'] || VIEWS.top;
  const mask = opts.mask || null;
  const hl = opts.highlight ? NORMALS[opts.highlight] : null;
  const polys = [];
  const lit = [];
  for (const f of FACELETS) {
    const n = turn(f.normal);
    if (n[0] - n[1] + n[2] <= 0) continue;
    const c = turn(f.pos);
    const centre = [c[0] + n[0] * 0.5, c[1] + n[1] * 0.5, c[2] + n[2] * 0.5];
    const axes = [0, 1, 2]
      .filter((a) => n[a] === 0)
      .map((a) => [0, 1, 2].map((i) => (i === a ? 1 : 0)));
    const pts = [
      [1, 1],
      [1, -1],
      [-1, -1],
      [-1, 1]
    ].map(([a, b]) => {
      const p = [0, 1, 2].map((i) => centre[i] + (axes[0][i] * a + axes[1][i] * b) * 0.45);
      const [px, py] = project(p);
      return `${fmt(px)},${fmt(py)}`;
    });
    const color = !mask || mask[f.index] ? COLOR_HEX[state[f.index]] : OFF;
    const inLayer = hl && f.pos[0] * hl[0] + f.pos[1] * hl[1] + f.pos[2] * hl[2] === 1;
    const el = `<polygon points="${pts.join(' ')}" fill="${color}" stroke="${
      inLayer ? '#ffffff' : EDGE
    }" stroke-width="${inLayer ? 0.16 : 0.07}" stroke-linejoin="round"/>`;
    (inLayer ? lit : polys).push(el);
  }
  const label = opts.label ? ` role="img" aria-label="${opts.label}"` : ' aria-hidden="true"';
  return `<svg viewBox="-2.8 -3.1 5.6 6.2" xmlns="http://www.w3.org/2000/svg"${label}><polygon points="0,-3 2.6,-1.5 2.6,1.5 0,3 -2.6,1.5 -2.6,-1.5" fill="${EDGE}"/>${polys.join(
    ''
  )}${lit.join('')}</svg>`;
}
