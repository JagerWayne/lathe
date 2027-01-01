// Turning inserts and holders: ISO 1832 insert code, holder angles, and the back-flank check. Pure: no DOM.
//
// An insert is coded as ISO 1832 gives it: a shape letter (its nose angle), a clearance letter and the nose
// radius in mm (the station's noseRadius). The holder's front and back angles (degrees) are the end and side
// relief behind the insert. Station entries without these fields use the defaults below, which are the
// drawn turning tools (a C insert, N clearance, 0.8 mm nose), so old tool tables behave as before.
//
// shortcut: a flat model of the wall angles, not a clash check against the holder outline. A wall at angle a from
// the axis (0 = along it, 90 = a flat shoulder) is reached by the side edge when a <= reachDeg(); a shoulder is
// reached by the end edge when front + clearance > 0. Upgrade to a real clash check if the limits prove wrong on the
// machine.

/** ISO 1832 shape letter -> nose angle in degrees. R (round) has no angle: it is taken as 90. */
export const SHAPES = { R: null, S: 90, C: 80, W: 80, T: 60, D: 55, V: 35 };
/** ISO 1832 clearance letter -> clearance angle in degrees. */
export const CLEARANCES = { A: 3, B: 5, C: 7, D: 15, E: 20, F: 25, G: 30, N: 0, P: 11 };
export const NOSE_RADII = [0.2, 0.4, 0.8, 1.2, 1.6];
const DEFAULT = { shape: 'C', clearance: 'N', nose: 0.8, front: 5, back: 5 };
const EPS = 1e-9;
const FACE = 89.5;   // a wall this close to flat is a shoulder: the end edge cuts it

const known = (table, key) => Object.hasOwn(table, key);
const angleOf = (v, fallback) => (Number.isFinite(v) ? v : fallback);

/** The insert and holder of a turning station entry, with the defaults for any field it lacks. */
export function insertOf(entry = {}) {
  return {
    shape: known(SHAPES, entry.shape) ? entry.shape : DEFAULT.shape,
    clearance: known(CLEARANCES, entry.clearance) ? entry.clearance : DEFAULT.clearance,
    nose: Number.isFinite(entry.noseRadius) ? entry.noseRadius : DEFAULT.nose,
    front: angleOf(entry.holderFront, DEFAULT.front),
    back: angleOf(entry.holderBack, DEFAULT.back)
  };
}

const noseOf = (ins) => SHAPES[ins.shape] ?? 90;

/** The steepest wall, in degrees from the axis, that the insert's side edge reaches. */
export function reachDeg(ins) {
  return 90 - noseOf(ins) / 2 + CLEARANCES[ins.clearance] + ins.back;
}

/** Angle of a straight wall from the axis in degrees (0 along, 90 flat), or null for a point. w = {z0, d0, z1, d1}. */
export function wallDeg(w) {
  const dz = Math.abs(w.z1 - w.z0);
  const dr = Math.abs(w.d1 - w.d0) / 2;
  if (dz < EPS && dr < EPS) return null;
  return Math.atan2(dr, dz) * 180 / Math.PI;
}

/** The walls the insert cannot reach: [{ wall, angle, limit, face }]. limit is null for a shoulder. */
export function flankProblems(walls, ins) {
  const out = [];
  const limit = reachDeg(ins);
  const endOk = ins.front + CLEARANCES[ins.clearance] > 0;
  for (const wall of walls) {
    const angle = wallDeg(wall);
    if (angle === null) continue;
    if (angle >= FACE) {
      if (!endOk) out.push({ wall, angle, limit: null, face: true });
    } else if (angle > limit) out.push({ wall, angle, limit, face: false });
  }
  return out;
}

/** The first narrower insert (D, then V) that reaches every wall, or null. */
export function narrowerInsert(walls, ins) {
  for (const shape of ['D', 'V']) {
    if (SHAPES[shape] >= noseOf(ins)) continue;
    if (flankProblems(walls, { ...ins, shape }).length === 0) return shape;
  }
  return null;
}

/** Warning text for the first unreachable wall, with a narrower insert to try; null when every wall is reachable. */
export function flankMessage(walls, ins, prefix = '') {
  const bad = flankProblems(walls, ins);
  if (!bad.length) return null;
  const p = bad[0];
  const at = (Math.round((p.wall.z0 + p.wall.z1) * 5) / 10 + 0).toFixed(1);   // + 0: no -0.0
  const more = bad.length > 1 ? ` (${bad.length} walls)` : '';
  if (p.face) return `${prefix}the shoulder at ${at} mm has no end clearance: the holder's front angle plus the clearance must be above 0${more}.`;
  const narrow = narrowerInsert(walls, ins);
  const hint = narrow ? `Try a ${narrow} insert (${SHAPES[narrow]} deg nose).` : 'No narrower insert in the table reaches it.';
  return `${prefix}a wall at ${at} mm is ${p.angle.toFixed(0)} deg from the axis; this insert reaches ${p.limit.toFixed(0)} deg.${more} ${hint}`;
}

const G01 = /\bG0?1(?!\d)/i;
const turning = (tool) => tool === 'turnRH' || tool === 'turnLH';

/**
 * G-code: the feed moves made by each turning station, checked with that station's insert.
 * steps: the interpreter's steps; tools: the tool table; lines: the source lines. Only the program's own G01 lines are
 * judged: a cycle's moves (G71, G70) are not a wall of the part. Returns [{ line, message }], at most one per station.
 */
export function stepFlank(steps, tools, lines) {
  const out = [];
  const walls = new Map();   // station -> [walls]
  let station = null;
  for (const s of steps) {
    if (s.type === 'tool') station = s.station;
    // shortcut: arc steps are short chords of a curve and are not judged (a fillet's chords near 90 deg are not a shoulder), upgrade to the arc's tangent
    else if (s.type === 'feed' && !s.arc && turning(tools?.[station]?.tool) && G01.test(lines?.[s.line] ?? '')) {
      if (!walls.has(station)) walls.set(station, []);
      walls.get(station).push({ z0: s.from.z, d0: s.from.x, z1: s.to.z, d1: s.to.x, line: s.line });
    }
  }
  for (const [st, list] of walls) {
    const ins = insertOf(tools[st]);
    const bad = flankProblems(list, ins);
    if (!bad.length) continue;
    out.push({ line: bad[0].wall.line, message: `T${st}: ${flankMessage(list, ins)}` });
  }
  return out;
}
