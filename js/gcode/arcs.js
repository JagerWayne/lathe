// Arc geometry in the plane (z, r). r is a radius. G03 is counter-clockwise, G02 clockwise.
import { Alarm } from './alarms.js';

export const CHORD_ERROR = 0.005;

/**
 * from/to: {x (diameter), z}. opt: {cw, r} or {cw, i, k}. Returns points after `from`, ending exactly at `to`.
 * maxPoints bounds the expansion.
 */
// An R arc never sweeps more than this (a full circle needs I and K, and its end must differ from its start).
const MAX_R_SWEEP = 359.999 * Math.PI / 180;

export function arcPoints(from, to, opt, { tolerance = 0.002, maxPoints = 100000, col = 0 } = {}) {
  const s = { z: from.z, r: from.x / 2 };
  const e = { z: to.z, r: to.x / 2 };
  const dz = e.z - s.z;
  const dr = e.r - s.r;
  const chord = Math.hypot(dz, dr);
  let cz;
  let cr;
  if (opt.r !== undefined) {
    const R = Math.abs(opt.r);
    if (chord < 1e-9) throw new Alarm('020', 'An arc with R cannot end where it starts.', col);
    if (!R || chord / 2 > R + tolerance) throw new Alarm('020', 'The radius is too small to reach the end point.', col);
    const h = Math.sqrt(Math.max(0, R * R - (chord / 2) ** 2));
    const side = (opt.cw ? -1 : 1) * (opt.r < 0 ? -1 : 1);     // +1: centre left of the chord
    cz = (s.z + e.z) / 2 - side * h * dr / chord;
    cr = (s.r + e.r) / 2 + side * h * dz / chord;
  } else {
    cz = s.z + (opt.k ?? 0);
    cr = s.r + (opt.i ?? 0);
  }
  const r0 = Math.hypot(s.z - cz, s.r - cr);
  const r1 = Math.hypot(e.z - cz, e.r - cr);
  if (r0 < 1e-6 || Math.abs(r0 - r1) > tolerance) {
    throw new Alarm('020', `The arc radius is ${r0.toFixed(3)} at the start and ${r1.toFixed(3)} at the end.`, col);
  }
  const a0 = Math.atan2(s.r - cr, s.z - cz);
  let sweep = Math.atan2(e.r - cr, e.z - cz) - a0;
  const full = Math.PI * 2;
  if (opt.cw) while (sweep >= -1e-9) sweep -= full;
  else while (sweep <= 1e-9) sweep += full;
  if (opt.r < 0 && Math.abs(sweep) > MAX_R_SWEEP) {
    throw new Alarm('020', 'The arc sweeps more than 359.999 degrees. Check R or split the arc.', col);
  }
  const step = 2 * Math.acos(Math.max(-1, 1 - CHORD_ERROR / Math.max(r0, r1, CHORD_ERROR)));
  const n = Math.max(1, Math.ceil(Math.abs(sweep) / step));
  if (!(n <= maxPoints)) throw new Alarm('903', 'The arc expands into too many moves.', col);
  const points = [];
  for (let i = 1; i < n; i++) {
    const a = a0 + sweep * i / n;
    const rad = r0 + (r1 - r0) * i / n;
    points.push({ x: 2 * (cr + rad * Math.sin(a)), z: cz + rad * Math.cos(a) });
  }
  points.push({ x: to.x, z: to.z });
  return points;
}
