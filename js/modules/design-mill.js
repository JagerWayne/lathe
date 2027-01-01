// Part designer: milled features (flats, slots, cross holes, gears) with the live cutters on the post.
// Pure: no DOM. Format: design-common.js. Cutters, sizes and flute rules: config/tools.json (liveTools),
// passed in as limits.live / ctx.live; feeds and the gear clearance: config "designProgram.mill".
// A cutter comes in radially from outside the bar, runs along Z and goes out again. Its centre may run
// past the feature only where that space is air, the cut itself or the bar past the back face; otherwise
// the feature is refused (a shoulder crash).
import { toolWord } from '../gcode/mill-program.js';
import { radiusAt, lengthOf, profilePoints } from './design-common.js';
import { gearData } from '../sim/gearmath.js';

const TYPES = ['flats', 'slot', 'crossHole', 'gear'];
const EPS = 1e-6;
const STEP = 0.1;            // mm between sampled cutter and bar positions
const TOLERANCE = 0.001;     // mm of overlap a clash ignores
const n3 = (v) => v.toFixed(3);

const flute = (live, size) => Math.min(live.fluteMaxMm, Math.max(live.fluteMinMm, size * live.fluteDias));
const sized = (sizes, need) => sizes.find((d) => d >= need - EPS) ?? null;
const motorHalf = (live) => live.motor.radius * 10;   // mm, the holder's half width

function samples(lo, hi) {
  if (hi < lo - EPS) return [];
  const out = [];
  for (let s = lo; s < hi - EPS; s += STEP) out.push(s);
  out.push(hi);
  return out;
}

/** The bar as the planner sees it: r(s) = radius s mm from the free end, T = part length. */
function partFrom(r, T) {
  return {
    T,
    r,
    rMax: (z0, z1) => Math.max(0, ...samples(z0, z1).map(r)),
    rMin: (z0, z1) => Math.min(...samples(z0, z1).map(r))
  };
}

/**
 * First distance s (mm from the free end) where the cutter would meet the bar outside the cut, or null.
 * env(d): the smallest radius the cutter occupies at d mm from its centre, Infinity where it does not reach.
 */
function clash(part, zone, centres, env, reach) {
  if (!centres.length) return null;
  for (const s of samples(Math.min(...centres) - reach, Math.max(...centres) + reach)) {
    if (s > zone[0] - EPS && s < zone[1] + EPS) continue;   // the cut itself
    const R = part.r(s);
    if (!(R > 0)) continue;
    let e = Infinity;
    for (const c of centres) e = Math.min(e, env(Math.abs(s - c)));
    if (R > e + TOLERANCE) return s;
  }
  return null;
}

/**
 * A radial cut (flats, slots): n cuts at `across` (diameter reading) with end mill D. `margin` is how far
 * the cutter centre stops short of each end: the part of the cutter that still reaches the full width there.
 * A flat runs out past the back face by the same margin (flush ends); a slot keeps its rounded ends inside.
 */
function radialCut(part, live, mh, { type, at, len, n, across, D, L, margin, flush }) {
  const back = Math.abs(at + len - part.T) < EPS;
  const c0 = at + margin;
  const c1 = flush && back ? part.T + margin : at + len - margin;
  if (c1 < c0 - EPS) return { error: `${len} mm is too short for the Ø${D} end mill: make it ${D} mm or more.` };
  const a = across / 2;
  const env = (d) => (d <= D / 2 + EPS ? a : d <= mh ? a + L : Infinity);
  const s = clash(part, [at, at + len], samples(c0, c1), env, Math.max(D / 2, mh));
  if (s !== null) return { error: `the cutter head would hit the part at ${s.toFixed(1)} mm from the free end.` };
  return {
    plan: {
      kind: 'radial', type, at, len, n, across, D, L, c0, c1, back,
      angles: Array.from({ length: n }, (_, k) => (360 * k) / n),
      overrun: Math.max(0, c1 + D / 2 - part.T)   // the cutter's far edge, past the back face, is spare bar
    }
  };
}

function planFlats(part, live, mh, f) {
  const { at, len, sides, across } = f;
  if (!(len > 0)) return { error: 'length must be above zero.' };
  if (!(Number.isInteger(sides) && sides >= 1 && sides <= 8)) return { error: 'sides: 1 to 8.' };
  if (!(across > 0)) return { error: 'across must be above zero.' };
  if (at + len > part.T + EPS) return { error: 'runs past the back face.' };
  const Rz = part.rMax(at, at + len);
  if (!(across < 2 * Rz - EPS)) return { error: `across is more than the turned diameter here (Ø${(2 * Rz).toFixed(1)} mm).` };
  // One pass removes only what lies within half a cutter of the flat's centre line, so the cutter must span
  // the whole chord of the bar at this flat (not just the side of a polygon), or the corners stay round.
  const chord = 2 * Math.sqrt(Rz * Rz - (across / 2) ** 2);
  const sizes = live.endRadial.sizes;
  const D = sized(sizes, chord);
  if (D === null) return { error: `the flat is ${chord.toFixed(1)} mm across the bar; the widest end mill is Ø${Math.max(...sizes)} mm.` };
  const L = flute(live, D);
  if (Rz - across / 2 > L) return { error: `too deep for the Ø${D} end mill (${L} mm of flute).` };
  const margin = Math.sqrt(Math.max(0, (D / 2) ** 2 - (chord / 2) ** 2));   // the cutter's round edge is narrower this far from its centre
  return radialCut(part, live, mh, { type: 'flats', at, len, n: sides, across, D, L, margin, flush: true });
}

function planSlot(part, live, mh, f) {
  const { at, len, count, width, depth } = f;
  if (!(len > 0)) return { error: 'length must be above zero.' };
  if (!(Number.isInteger(count) && count >= 1)) return { error: 'count: 1 or more.' };
  if (!live.endRadial.sizes.includes(width)) return { error: `width must be an end mill size: ${live.endRadial.sizes.join(', ')} mm.` };
  if (!(depth > 0)) return { error: 'depth must be above zero.' };
  if (at + len > part.T + EPS) return { error: 'runs past the back face.' };
  const floor = part.rMax(at, at + len) - depth;        // the slot's bottom: a fixed radius over its length
  if (!(floor > 0)) return { error: 'the slot is deeper than the part here.' };
  const L = flute(live, width);
  if (depth > L) return { error: `too deep for the Ø${width} end mill (${L} mm of flute).` };
  return radialCut(part, live, mh, { type: 'slot', at, len, n: count, across: 2 * floor, D: width, L, margin: width / 2, flush: false });
}

function planHole(part, live, mh, f) {
  const { at, holeR, depth, count } = f;
  const dia = 2 * holeR;                                          // the drill's size
  if (!live.drillRadial.sizes.includes(dia)) return { error: `the hole is Ø${dia} mm; drill sizes: ${live.drillRadial.sizes.join(', ')} mm.` };
  if (!(depth > 0)) return { error: 'depth must be above zero.' };
  if (!(Number.isInteger(count) && count >= 1)) return { error: 'count: 1 or more.' };
  if (at > part.T + EPS) return { error: 'runs past the back face.' };
  const Rz = part.r(at);
  if (!(Rz > 0)) return { error: 'there is no part at this z.' };
  const H = 1 / Math.tan((live.drillPointDeg * Math.PI) / 360);   // mm of cone per mm of radius
  const apex = Rz - depth - (dia / 2) * H;                        // the drill point ends this far from the axis
  if (!(apex > 0)) return { error: `too deep for the Ø${dia} drill: the point would pass the axis.` };
  const L = flute(live, dia);
  if (Rz - apex > L) return { error: `too deep for the Ø${dia} drill (${L} mm of flute).` };
  const env = (d) => (d <= dia / 2 + EPS ? apex + d * H : d <= mh ? apex + L : Infinity);
  const s = clash(part, [at - dia / 2, at + dia / 2], [at], env, Math.max(dia / 2, mh));
  if (s !== null) return { error: `the drill head would hit the part at ${s.toFixed(1)} mm from the free end.` };
  return {
    plan: {
      kind: 'drill', type: 'crossHole', at, D: dia, L, apex, n: count,
      angles: Array.from({ length: count }, (_, k) => (360 * k) / count), overrun: 0
    }
  };
}

function planGear(part, live, mill, f) {
  const { at, width, module, teeth } = f;
  if (!live.gear.modules.includes(module)) return { error: `module: ${live.gear.modules.join(', ')}.` };
  if (!(Number.isInteger(teeth) && teeth >= 12 && teeth <= 120)) return { error: 'teeth: 12 to 120.' };
  if (!(width > 0)) return { error: 'width must be above zero.' };
  if (at + width > part.T + EPS) return { error: 'runs past the back face.' };
  const g = gearData(module, teeth);
  // The blank has to be the gear's outside diameter over the width, or the teeth come out the wrong height
  for (const s of samples(at, at + width)) {
    if (Math.abs(2 * part.r(s) - g.outsideDia) > 0.1) return { error: `turn the blank to Ø${g.outsideDia.toFixed(1)} mm over the gear width.` };
  }
  const retract = g.outsideDia + mill.gear.retractMm;
  if (retract > mill.xMaxMm) return { error: `Ø${g.outsideDia.toFixed(1)} mm is too big for the lathe's X travel.` };
  const out = g.overtravel + mill.gear.clearanceMm;   // the disc runs past each face by this much
  const top = at - out;
  const bottom = at + width + out;
  const h = g.rootDia / 2;                             // the disc's tip, at the root
  const Rc = g.cutterDia / 2;
  const env = (d) => Math.min(
    d <= Rc + EPS ? h + Rc - Math.sqrt(Math.max(0, Rc * Rc - d * d)) : Infinity,
    d <= motorHalf(live) ? h + Rc - motorHalf(live) : Infinity
  );
  const s = clash(part, [at, at + width], samples(top, bottom), env, Math.max(Rc, motorHalf(live)));
  if (s !== null) return { error: `the gear cutter would hit the part at ${s.toFixed(1)} mm from the free end.` };
  return {
    plan: {
      kind: 'gear', type: 'gear', at, width, module, teeth, number: g.cutterNumber, indexDeg: g.indexDeg,
      top, bottom, rootDia: g.rootDia, retract, outside: g.outsideDia,
      overrun: Math.max(0, bottom + Rc - part.T)   // the disc's edge, past the back face, is spare bar too
    }
  };
}

/**
 * Plans every milled feature. limits: { live (liveTools), mill (designProgram.mill) }. part: see partFrom
 * (defaults to the design's own outside profile). Returns { plans, errors: [{section, feature, message}] }.
 */
export function planAll(design, limits = {}, partIn) {
  const T = lengthOf(design.sections ?? []);
  const part = partIn ?? partFrom((s) => radiusAt(profilePoints(design), s) ?? 0, T);
  const plans = [];
  const errors = [];
  (design.features ?? []).forEach((f, i) => {
    if (!TYPES.includes(f.type)) return;
    const fail = (message) => errors.push({ section: null, feature: i, message: `Feature ${i + 1} (${f.type}): ${message}` });
    if (!limits.live || !limits.mill) return fail('the cutter list is missing.');
    const live = limits.live;
    const mh = motorHalf(live);
    const r = f.type === 'flats' ? planFlats(part, live, mh, f)
      : f.type === 'slot' ? planSlot(part, live, mh, f)
        : f.type === 'crossHole' ? planHole(part, live, mh, f)
          : planGear(part, live, limits.mill, f);
    if (r.error) fail(r.error);
    else plans.push(r.plan);
  });
  return { plans, errors };
}

/** Problems with the milled features, for the design checks. */
export function check(design, limits) {
  return planAll(design, limits).errors;
}

const cutterOf = (p) => (p.kind === 'gear'
  ? { name: 'gear', size: { module: p.module, number: p.number } }
  : { name: p.kind === 'drill' ? 'drillRadial' : 'endRadial', size: p.D });

/** G-code blocks for design-program.js. ctx: see designProgram. failed: write no program at all. */
export function lines(design, ctx) {
  const m = ctx.cfg.mill;
  const { plans, errors } = planAll(design, { live: ctx.live, mill: m }, partFrom(ctx.radiusAt, ctx.length));
  if (errors.length) return { lines: [], warnings: errors.map((e) => e.message), failed: true };
  const { x, xr, z } = ctx;
  const approach = ctx.barDia + m.cutter.approachMm;   // X outside the bar, where the cutter moves between cuts
  const out = [];
  for (const p of plans) {
    const cutter = cutterOf(p);
    const station = ctx.station(cutter.name, cutter.size, { tool: cutter.name, size: cutter.size, offsetX: 0, offsetZ: 0, noseRadius: 0, tip: 0 });
    if (station === null) return { lines: [], warnings: ['The tool table is full. Free a station for the milling cutter.'], failed: true };
    const rpm = p.kind === 'gear' ? m.gear.rpm : p.kind === 'drill' ? m.drill.rpm : m.cutter.rpm;
    out.push(
      'M09', 'M05', 'G97', toolWord(station), 'M154', 'G28 H0', `M133 P${rpm}`, 'G98', 'G28 U0', 'G28 W0'
    );
    if (p.kind === 'radial') {
      for (const angle of p.angles) {
        out.push(
          `G00 X${x(approach)} Z${z(p.c0)} C${n3(angle)}`,
          `G01 X${x(p.across)} F${m.cutter.approachFeed}`,
          `G01 Z${z(p.c1)} F${m.cutter.cutFeed}`,
          `G00 X${x(approach)}`
        );
      }
    } else if (p.kind === 'drill') {
      for (const angle of p.angles) {
        out.push(
          `G00 X${x(approach)} Z${z(p.at)} C${n3(angle)}`,
          `G01 X${xr(p.apex)} F${m.drill.feed}`,
          `G00 X${x(approach)}`
        );
      }
    } else {
      for (let k = 0; k < p.teeth; k++) {
        out.push(
          `G00 X${x(p.retract)} Z${z(p.top)} C${n3(k * p.indexDeg)}`,
          `G00 X${x(p.rootDia)}`,
          `G01 Z${z(p.bottom)} F${m.gear.feed}`,
          `G00 X${x(p.retract)}`
        );
      }
    }
    out.push('M135', 'M155', 'G99', 'G28 U0 W0');
  }
  return { lines: out, warnings: [], failed: false };
}

/** Extra bar (mm) these cuts need past the part's back face: the cutter's centre runs past it. */
export function overrunMm(design, limits) {
  if (!limits?.live || !limits?.mill) return 0;
  return Math.max(0, ...planAll(design, limits).plans.map((p) => p.overrun ?? 0));
}
