// Shape guide: fits a target outline on the blank and compares the work with it. No DOM, no config.
// Outlines are profilePoints() output: mm, z from the free end. Blank slices are cm, x from the chuck.
import { radiusAt } from './design-common.js';

const sec = (len, d1, d2 = d1, shape = 'line') => ({ len, d1, d2, shape });

// Simple wood shapes in the designer's stored form (diameters, mm). Names: config/ui.json "shapeGuide.wood".
export const WOOD_SHAPES = {
  beadCove: [sec(12, 36), sec(10, 24, 36, 'convex'), sec(10, 36, 24, 'convex'), sec(14, 36, 24, 'concave'),
    sec(14, 24, 36, 'concave'), sec(20, 36)],
  vase: [sec(8, 30), sec(22, 30, 18, 'concave'), sec(25, 18, 44, 'concave'), sec(25, 44, 30, 'convex')],
  handle: [sec(10, 16, 28, 'convex'), sec(35, 28, 34), sec(30, 34, 22, 'concave'), sec(8, 30), sec(12, 20)]
};

export const NONE = 2, PROUD = 1, ON = 0, DEEP = -1;

/**
 * The outline scaled evenly to the blank, its free end at the blank's free end, clear of the chuck.
 * radius: the solid radius all round; reach: how far the chuck covers; bore: radius of a tube's hole.
 * Returns { scale, lengthCm, target } (target radius per slice, NaN outside the shape) or { error }.
 */
export function fitTarget(points, { radius, length, reach, bore = 0, slices }) {
  const len = points[points.length - 1].z / 10;
  const top = Math.max(...points.map((p) => p.r)) / 10;
  const scale = Math.min((length - reach - 0.1) / len, radius / top);
  if (!(len * scale >= 3 && top * scale >= 0.5)) return { error: 'small' };
  const target = new Float32Array(slices + 1).fill(NaN);
  const floor = Math.max(bore, 0) + 0.1;
  for (let i = 0; i <= slices; i++) {
    const z = (length - (i / slices) * length) / scale * 10;
    const r = radiusAt(points, z);
    if (r === null) continue;
    target[i] = (r * scale) / 10;
    // the very ends may run to a point; anywhere else that thin would break off
    if (target[i] < floor && (bore > 0 || Math.min(z, len * 10 - z) * scale > 3)) return { error: bore > 0 ? 'hollow' : 'thin' };
  }
  return { scale, lengthCm: len * scale, target };
}

/**
 * Each slice against the target: PROUD, ON, DEEP or NONE, and whole percentages of the shape's slices.
 * The neighbouring slices widen the band, so a vertical step does not ask for slice accuracy.
 */
export function compare(target, radii, end, tol) {
  const states = new Int8Array(target.length).fill(NONE);
  const count = { [ON]: 0, [PROUD]: 0, [DEEP]: 0 };
  let total = 0;
  for (let i = 0; i < target.length; i++) {
    const t = target[i];
    if (Number.isNaN(t)) continue;
    const near = [target[i - 1], t, target[i + 1]].filter((v) => v >= 0);
    const r = i <= end ? radii[i] : 0;
    states[i] = r > Math.max(...near) + tol ? PROUD : r < Math.min(...near) - tol ? DEEP : ON;
    count[states[i]]++;
    total++;
  }
  const pct = (n) => (total ? Math.floor((100 * n) / total) : 0);
  return { states, match: pct(count[ON]), proud: pct(count[PROUD]), deep: pct(count[DEEP]) };
}
