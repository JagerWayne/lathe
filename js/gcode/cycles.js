// Canned cycles. Pure geometry: each function returns moves [{type, x, z}] (program mm, x = diameter)
// that start from point A. The interpreter turns them into steps.
import { Alarm } from './alarms.js';

const EPS = 1e-6;
const MAX_PASSES = 2000;
const rapid = (x, z) => ({ type: 'rapid', x, z });
const feed = (x, z) => ({ type: 'feed', x, z });
const bad = (message, col = 0, code = '062') => new Alarm(code, message, col);

/** G90: rapid in X, feed Z, feed out X, rapid back. r = taper (radius). */
export function turningCycle(a, x, z, r = 0) {
  return [rapid(x + 2 * r, a.z), feed(x, z), feed(a.x, z), rapid(a.x, a.z)];
}

/** G94: rapid in Z, feed X, feed out Z, rapid back. r = face taper (Z). */
export function facingCycle(a, x, z, r = 0) {
  return [rapid(a.x, z + r), feed(x, z), feed(x, a.z), rapid(a.x, a.z)];
}

/** One threading pass from start point s to the thread end (x, z), with a 45 degree pull-out of length `out` (mm). */
function threadPass(a, s, x, z, out) {
  const side = Math.sign(a.x - x) || 1;
  const zdir = Math.sign(z - s.z);
  const L = Math.max(0, Math.min(out, Math.abs(a.x - x) / 2, Math.abs(z - s.z) / 2));
  const moves = [rapid(a.x, s.z), rapid(s.x, s.z)];
  if (L > EPS) {
    const zo = z - zdir * L;
    const xo = s.x + (x - s.x) * (zo - s.z) / (z - s.z);
    moves.push({ type: 'thread', x: xo, z: zo }, { type: 'thread', x: x + side * 2 * L, z });
  } else moves.push({ type: 'thread', x, z });
  const end = moves[moves.length - 1];
  moves.push(rapid(a.x, end.z), rapid(a.x, a.z));
  return moves;
}

/** G92 */
export function threadCycle(a, x, z, r = 0, out = 0) {
  return threadPass(a, { x: x + 2 * r, z: a.z }, x, z, out);
}

/**
 * G76. p: {x, z, taper, height, first, min, finish (all radius mm), finishPasses, angle (deg), pullout (mm)}.
 */
export function multiThreadCycle(a, p, col = 0) {
  const zdir = Math.sign(p.z - a.z);
  const side = Math.sign(a.x - p.x);                 // +1 outside thread, -1 inside
  if (!zdir || !side) throw bad('G76: the start point must differ from the thread end in X and Z.', col);
  if (!(p.height > 0 && p.first > 0 && p.min >= 0 && p.finish >= 0 && p.finish < p.height)) {
    throw bad('G76: thread height and first depth must be above zero, and the finish stock below the height.', col);
  }
  const rough = p.height - p.finish;
  const depths = [];
  let d = 0;
  for (let n = 1; d < rough - EPS; n++) {
    d = Math.min(rough, Math.max(p.first * Math.sqrt(n), d + p.min));
    depths.push(d);
    if (depths.length > 500) throw bad('G76: more than 500 passes; use a larger first or minimum depth.', col, '903');
  }
  for (let i = 0; i < Math.max(1, p.finishPasses); i++) depths.push(p.height);
  const tan = Math.tan(p.angle * Math.PI / 360);
  return depths.flatMap((depth) => {
    const left = p.height - depth;
    const x = p.x + side * 2 * left;
    const s = { x: x + 2 * p.taper, z: a.z - zdir * left * tan };
    return threadPass(a, s, x, p.z, p.pullout);
  });
}

/** G75. p: {x, z, peck (radius mm), shift (Z mm), retract (mm), relief (mm)}. */
export function grooveCycle(a, p, col = 0) {
  const dir = Math.sign(p.x - a.x);
  const zdir = Math.sign(p.z - a.z);
  if (!dir) throw bad('G75: X must differ from the start diameter.', col);
  if (!(p.peck > 0)) throw bad('G75: P (peck depth) must be above zero.', col);
  if (zdir && !(p.shift > 0)) throw bad('G75: Q (Z shift) must be above zero when Z changes.', col);
  if (!(p.retract >= 0 && p.relief >= 0)) throw bad('G75: R must not be negative.', col);
  const plunges = zdir ? Math.ceil(Math.abs(p.z - a.z) / p.shift - EPS) + 1 : 1;
  const pecks = Math.ceil(Math.abs(p.x - a.x) / (2 * p.peck) - EPS);
  if (plunges > MAX_PASSES || plunges * pecks > 20000) throw bad('G75: too many pecks.', col, '903');
  const moves = [];
  for (let j = 0; j < plunges; j++) {
    const z = j === plunges - 1 ? p.z : a.z + zdir * p.shift * j;
    if (j) moves.push(rapid(a.x, z));
    for (let i = 1; i <= pecks; i++) {
      const x = i === pecks ? p.x : a.x + dir * 2 * p.peck * i;
      moves.push(feed(x, z));
      if (i < pecks && p.retract) moves.push(rapid(x - dir * 2 * Math.min(p.retract, p.peck), z));
    }
    const out = j && p.relief ? z - zdir * p.relief : z;    // step off the wall, never on the first plunge
    if (out !== z) moves.push(rapid(p.x, out));
    moves.push(rapid(a.x, out));
  }
  moves.push(rapid(a.x, a.z));
  return moves;
}

/**
 * G71 (axis 'z') and G72 (axis 'x').
 * Type I (p.type2 false): each axis only goes one way along the profile.
 * Type II (p.type2 true: the first profile block also moves the other axis): the level axis may turn back (a pocket).
 * The cut axis must still go one way. Every pass is cut in one layer, entered from air.
 * contour: points from the end of the first profile block to the end of the profile.
 * p: {depth, retract, u (diameter), w, entry ('rapid'|'feed'), type2, notes (array: warnings are pushed here)}.
 */
export function roughCycle(axis, a, contour, p, col = 0) {
  const name = axis === 'z' ? 'G71' : 'G72';
  if (!(p.depth >= 0.01)) throw bad(`${name}: the depth of cut must be at least 0.01 mm.`, col);
  if (!(p.retract >= 0)) throw bad(`${name}: the retract R must not be negative.`, col);
  if (contour.length < 2) throw bad(`${name}: the profile is too short.`, col);
  const first = contour[0];
  const last = contour[contour.length - 1];
  // Directions: `level` is the stepped axis, `cut` the feed axis.
  const level = axis === 'z' ? 'x' : 'z';
  const cut = axis === 'z' ? 'z' : 'x';
  const stepDir = Math.sign(first[level] - a[level]);       // from A into the material
  const cutDir = Math.sign((axis === 'z' ? last.z - a.z : first.x - a.x) || last[cut] - first[cut]);
  if (!stepDir || !cutDir) throw bad(`${name}: the start point A must be outside the profile.`, col);
  const levelWay = -stepDir;                                 // the profile climbs back towards A's level
  const cutWay = cutDir;
  let levelTurns = false;
  for (let i = 1; i < contour.length; i++) {
    if ((contour[i][cut] - contour[i - 1][cut]) * cutWay < -1e-4) {
      throw bad(`${name}: the profile turns back along ${cut.toUpperCase()}. Only ${level.toUpperCase()} may turn back.`, col, '064');
    }
    if ((contour[i][level] - contour[i - 1][level]) * levelWay < -1e-4) {
      if (!p.type2) {
        throw bad(`${name}: the profile changes direction along ${level.toUpperCase()}. A pocket needs type II: the first block must move ${cut.toUpperCase()} too.`, col, '064');
      }
      levelTurns = true;
    }
  }
  const xAllow = axis === 'z' ? -stepDir : -cutDir;          // sign that leaves stock
  const zAllow = axis === 'z' ? -cutDir : -stepDir;
  if (p.u * xAllow < 0 || p.w * zAllow < 0) {
    throw bad(`${name}: the sign of U or W would cut into the finished shape (U is negative for boring).`, col);
  }
  // The level allowance is a pure offset outwards, so it is always safe. The cut-axis allowance (W for G71, U for
  // G72) would cut into the falling walls of a pocket, so it is dropped there.
  let du = p.u;
  let dw = p.w;
  if (p.type2 && levelTurns) {
    const letter = axis === 'z' ? 'W' : 'U';
    if (axis === 'z' ? dw : du) p.notes?.push(`${name}: ${letter} is not used for a profile with a pocket, so the finish leaves no allowance along ${cut.toUpperCase()}.`);
    if (axis === 'z') dw = 0;
    else du = 0;
  }
  const offset = contour.map((q) => ({ x: q.x + du, z: q.z + dw }));
  for (const q of contour) {
    if ((q[level] - a[level]) * stepDir < -EPS) throw bad(`${name}: the start point A is inside the profile in ${level.toUpperCase()}.`, col);
  }
  const unit = level === 'x' ? 2 : 1;                        // depth is a radius value
  const point = (lv, c) => (level === 'x' ? { x: lv, z: c } : { x: c, z: lv });
  const moves = [];
  if (!p.type2) {
    const start = offset[0][level];
    const passes = Math.ceil((start - a[level]) * stepDir / (p.depth * unit) - EPS) - 1;
    if (passes > MAX_PASSES) throw bad(`${name}: more than ${MAX_PASSES} passes.`, col, '903');
    // Each level is deeper than the last, so the crossing only moves back towards the profile's first point.
    let k = offset.length - 1;
    for (let n = 1; n <= passes; n++) {
      const lv = a[level] + stepDir * p.depth * unit * n;
      // First point along the profile (from its first point) that reaches this level.
      while (k > 0 && (offset[k - 1][level] - lv) * levelWay >= -EPS) k--;
      let stop;
      if ((offset[k][level] - lv) * levelWay < -EPS) stop = offset[k][cut];
      else if (k === 0) break;
      else {
        const u = offset[k - 1];
        const v = offset[k];
        stop = u[cut] + (v[cut] - u[cut]) * (lv - u[level]) / (v[level] - u[level]);
      }
      if ((stop - a[cut]) * cutDir <= EPS) continue;           // nothing to cut at this level
      const back = stop - cutDir * p.retract * (cut === 'x' ? 2 : 1);
      const c = (back - a[cut]) * cutDir < 0 ? a[cut] : back;
      const lift = lv - stepDir * p.retract * unit;
      const s = point(lv, a[cut]);
      moves.push({ type: p.entry, ...s }, { type: 'feed', ...point(lv, stop) },
        { type: 'feed', ...point(lift, c) }, { type: 'rapid', ...point(lift, a[cut]) });
    }
  } else {
    // Type II. The profile from A: the cut starts at A's cut position, at the first point's level.
    const depthOf = (lv) => (lv - a[level]) * stepDir;
    const poly = [{ l: offset[0][level], c: a[cut] }, ...offset.map((q) => ({ l: q[level], c: q[cut] }))];
    if ((offset[0][cut] - a[cut]) * cutWay < -EPS) {
      throw bad(`${name}: the profile starts beyond the start point A in ${cut.toUpperCase()}.`, col, '064');
    }
    const step = p.depth * unit;
    const deepest = poly.reduce((m, q) => Math.max(m, depthOf(q.l)), 0);
    const passes = Math.floor(deepest / step + EPS);      // the last pass is within one depth of the deepest point
    if (passes > MAX_PASSES) throw bad(`${name}: more than ${MAX_PASSES} passes.`, col, '903');
    // Cut runs at depth d: the stretches of the profile that lie deeper than d, as [from, to] along the cut axis.
    const runs = (d) => {
      const out = [];
      let from = null;
      for (let i = 0; i < poly.length; i++) {
        const deep = depthOf(poly[i].l) > d;
        if (i && deep !== depthOf(poly[i - 1].l) > d) {
          const h0 = depthOf(poly[i - 1].l);
          const c = poly[i - 1].c + (poly[i].c - poly[i - 1].c) * (d - h0) / (depthOf(poly[i].l) - h0);
          if (deep) from = c;
          else {
            out.push([from, c]);
            from = null;
          }
        } else if (!i && deep) from = poly[0].c;
      }
      if (from !== null) out.push([from, poly[poly.length - 1].c]);
      return out;
    };
    for (let n = 1; n <= passes; n++) {
      const d = n * step;
      const lv = a[level] + stepDir * d;
      // The level of the last pass, lifted by the retract, never past A. Stock there is already cut back to it.
      let near = a[level] + stepDir * (d - step) - stepDir * p.retract * unit;
      if ((near - a[level]) * stepDir < 0) near = a[level];
      for (const [c1, c2] of runs(d)) {
        if ((c2 - c1) * cutWay <= EPS) continue;
        // Air at A's level, then air down to the last pass, then one layer fed in, cut, and out to A's level.
        moves.push({ type: 'rapid', ...point(a[level], c1) }, { type: 'rapid', ...point(near, c1) },
          { type: 'feed', ...point(lv, c1) }, { type: 'feed', ...point(lv, c2) }, { type: 'rapid', ...point(a[level], c2) });
      }
    }
    moves.push({ type: 'rapid', ...point(a[level], a[cut]) });
  }
  // One pass along the profile, leaving the finish stock, then back to A.
  if (axis === 'z') moves.push(rapid(offset[0].x, a.z), feed(offset[0].x, offset[0].z));
  else moves.push(rapid(a.x, offset[0].z), feed(offset[0].x, offset[0].z));
  for (let i = 1; i < offset.length; i++) moves.push(feed(offset[i].x, offset[i].z));
  return [...moves, ...returnMoves(a, offset, p.u < 0)];
}

/** True when the points turn back along one axis (k = 'x' or 'z'). */
function turnsBack(points, k) {
  let sign = 0;
  for (let i = 1; i < points.length; i++) {
    const d = points[i][k] - points[i - 1][k];
    if (Math.abs(d) < 1e-4) continue;
    if (sign && Math.sign(d) !== sign) return true;
    sign = Math.sign(d);
  }
  return false;
}

/**
 * Back to A from the end of a profile. When the profile turns back, the level axis goes first, so the rapid
 * never crosses a ridge of the part. nose: the first move is across the last block, so the nose (G41 / G42) is not
 * turned back on itself at the end of the profile (a bore's floor).
 */
export function returnMoves(a, points, boring = false, nose = false) {
  if (!points.length) return [rapid(a.x, a.z)];
  const end = points[points.length - 1];
  if (!turnsBack(points, 'x') && !turnsBack(points, 'z')) {
    if (!nose) return [rapid(a.x, a.z)];
    // nose: the first move is across the last block, so the nose turns 90 degrees, never back along it
    const prev = points.length > 1 ? points[points.length - 2] : a;
    const alongZ = Math.abs(end.z - prev.z) >= Math.abs(end.x - prev.x);
    return alongZ ? [rapid(a.x, end.z), rapid(a.x, a.z)] : [rapid(end.x, a.z), rapid(a.x, a.z)];
  }
  // shortcut: a 2 mm step back towards A clears the tool holder's front, which can sit over stock left beyond the end
  // of the profile. Then across to A's X (the air side of the pocket or bore) and back to A. Upgrade: use the tool's real outline.
  const z2 = end.z + Math.sign(a.z - end.z) * Math.min(2, Math.abs(a.z - end.z));
  if (turnsBack(points, 'x')) {
    const side = boring ? Math.min(...points.map((p) => p.x)) - 2 : Math.max(...points.map((p) => p.x)) + 2;
    return [rapid(end.x, z2), rapid(side, z2), rapid(side, a.z), rapid(a.x, a.z)];
  }
  return [rapid(end.x, a.z), rapid(a.x, a.z)];
}
