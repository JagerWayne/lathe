// Live-tool geometry: face/side drilling and polar / cylindrical interpolation. Pure functions.
import { Alarm } from './alarms.js';
import { arcPoints } from './arcs.js';

const RAD = Math.PI / 180;
const MAX_PECKS = 2000;

/** Tools driven by the cutter motor. */
export const LIVE_TOOLS = ['endRadial', 'endAxial', 'drillRadial', 'drillAxial', 'gear'];

/**
 * One hole along one axis. Levels are mm along that axis (the caller turns X into a radius).
 * Returns [{type:'rapid'|'feed', level} | {type:'dwell'}], ending back at `initial`.
 */
export function drillMoves(initial, rPoint, bottom, peck, dwell, clearance, col = 0) {
  const dir = Math.sign(bottom - rPoint);
  if (!dir) throw new Alarm('062', 'Drilling: the hole bottom must differ from the R point.', col);
  const pecks = peck > 0 ? Math.ceil(Math.abs(bottom - rPoint) / peck - 1e-6) : 1;
  if (pecks > MAX_PECKS) throw new Alarm('903', 'Drilling: too many pecks; use a larger Q.', col);
  const moves = [{ type: 'rapid', level: rPoint }];
  let depth = rPoint;
  for (let i = 1; i <= pecks; i++) {
    if (i > 1) moves.push({ type: 'rapid', level: depth - dir * Math.min(clearance, peck) });
    depth = i === pecks ? bottom : rPoint + dir * peck * i;
    moves.push({ type: 'feed', level: depth });
    if (i === pecks && dwell) moves.push({ type: 'dwell' });
    moves.push({ type: 'rapid', level: rPoint });
  }
  moves.push({ type: 'rapid', level: initial });
  return moves;
}

/** Points of a G01 / G02 / G03 path in a flat plane (h, v), after `from`, as [{h, v}]. */
function planePath(from, to, arc, step, maxPoints) {
  if (arc) {
    // arcPoints works in (z, x = diameter): h takes the place of z, v of the radius.
    const flat = (p) => ({ z: p.h, x: 2 * p.v });
    const points = arcPoints(flat(from), flat(to), arc, { maxPoints });
    const out = [];
    let at = from;
    for (const q of points) {
      const p = { h: q.z, v: q.x / 2 };
      out.push(...planePath(at, p, null, step, maxPoints));
      if (out.length > maxPoints) throw new Alarm('903', 'The interpolation expands into too many moves.');
      at = p;
    }
    return out;
  }
  const n = Math.max(1, Math.ceil(Math.hypot(to.h - from.h, to.v - from.v) / step - 1e-9));
  if (!(n <= maxPoints)) throw new Alarm('903', 'The interpolation expands into too many moves.');
  return Array.from({ length: n }, (_, i) => ({
    h: from.h + (to.h - from.h) * (i + 1) / n,
    v: from.v + (to.v - from.v) * (i + 1) / n
  }));
}

/**
 * G12.1. from/to: {u, v, z}; u = X/2 and v = C word, both mm from the part axis. c0 = C angle now.
 * Returns [{x (diameter), z, c (degrees, continuous)}].
 */
export function polarPoints(from, to, arc, c0, { step = 0.25, maxPoints = 100000 } = {}) {
  const points = planePath({ h: from.u, v: from.v }, { h: to.u, v: to.v }, arc, step, maxPoints);
  let at = { h: from.u, v: from.v };
  let c = c0;
  return points.map((p, i) => {
    // Distance of the part axis from this piece of the path
    const dh = p.h - at.h;
    const dv = p.v - at.v;
    const t = Math.max(0, Math.min(1, -(at.h * dh + at.v * dv) / (dh * dh + dv * dv || 1)));
    if (Math.hypot(at.h + dh * t, at.v + dv * t) < 0.01) {
      throw new Alarm('926', 'G12.1: the path goes through the centre line, where C cannot follow.');
    }
    at = p;
    const turn = Math.atan2(p.v, p.h) / RAD - c;
    c += turn - 360 * Math.round(turn / 360);
    return { x: 2 * Math.hypot(p.h, p.v), z: from.z + (to.z - from.z) * (i + 1) / points.length, c };
  });
}

/**
 * G07.1 on a cylinder of `radius`. from/to: {x, z, c (degrees)}. Arcs lie on the unrolled surface,
 * h = c as arc length (mm), v = z. Returns [{x, z, c}].
 */
export function cylinderPoints(from, to, arc, radius, { step = 0.25, maxPoints = 100000 } = {}) {
  const k = radius * RAD;
  const points = planePath({ h: from.c * k, v: from.z }, { h: to.c * k, v: to.z }, arc, step, maxPoints);
  return points.map((p, i) => ({ x: from.x + (to.x - from.x) * (i + 1) / points.length, z: p.v, c: p.h / k }));
}
