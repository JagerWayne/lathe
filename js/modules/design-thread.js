// Part designer: threads, one G76 cycle each, on the diameter already there. Pure: no DOM. Format: design-common.js.
// Outside: the turned diameter is the major, the root is 2 x 0.6134 x pitch smaller. Inside: the bore is the
// minor, the major is 2 x 0.5413 x pitch bigger. The cutter runs in at one end and out at the other, and
// needs clear room at both: air at the free end, or a groove or a step down (no metal at the root radius).
import { lengthOf, profilePoints, radiusAt, envelopeOf } from './design-common.js';
import { toolWord } from '../gcode/mill-program.js';
import { problem, say } from './design-text.js';

// The 60 degree cutters in config/tools.json (threadExt and threadInt). A pitch not in here has no cutter.
export const PITCHES = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4, 6];
const HEIGHT = { out: 0.6134, in: 0.5413 };     // thread depth per mm of pitch
const WALL_MM = 1;                              // least metal (diameter) left outside an inside thread
const BORE_MIN = 9;                             // the internal bar does not fit a smaller bore
const LEAD_IN = 2;                              // pitches of chamfer or taper allowed at the thread start
const STEP = 0.05;
const EPS = 1e-6;
const n3 = (v) => v.toFixed(3);

const threads = (design) => (design.features ?? []).flatMap((f, i) => (f.type === 'thread' ? [{ f, i }] : []));
const sideOf = (f) => (f.side === 'in' ? 'in' : 'out');
const span = (f) => [f.at, f.at + (f.len ?? f.width)];
const overlap = (a, b) => Math.min(a[1], b[1]) - Math.max(a[0], b[0]) > EPS;

const TOUCH = 0.01;                             // mm: a relief groove this near a thread's end belongs to it
const floor2 = (v) => Math.floor(v * 100 + 1e-6) / 100;

/** Index of the thread a relief groove belongs to (they touch at either end), or -1. */
export function reliefThread(features, g) {
  if (g?.type !== 'groove' || !g.relief) return -1;
  return features.findIndex((t) => t.type === 'thread' && sideOf(t) === sideOf(g)
    && (Math.abs(t.at + t.len - g.at) < TOUCH || Math.abs(g.at + g.width - t.at) < TOUCH));
}

/** Core diameter of an outside thread of this pitch cut on diameter dia, rounded down to 0.01 mm. */
export const coreDia = (dia, pitch) => floor2(dia - 2 * Math.round(HEIGHT.out * pitch * 1000) / 1000);

/**
 * The thinnest groove or neck that is thinner than the core of the (smallest) outside thread, or null:
 * { section, feature, dia, core, design (the spot widened to the core) }. A neck has metal on both sides.
 */
export function weakSpot(design) {
  const feats = design.features ?? [];
  const pts = profilePoints(design);
  const cores = threads(design).filter(({ f }) => sideOf(f) === 'out').flatMap(({ f }) => {
    const r = radiusAt(pts, f.at + f.len / 2);
    return r === null ? [] : [coreDia(2 * r, f.pitch)];
  });
  if (!cores.length) return null;
  const core = Math.min(...cores);
  const T = lengthOf(design.sections);
  const spots = [
    ...feats.flatMap((f, i) => (f.type === 'groove' && sideOf(f) === 'out' ? [{ section: null, feature: i, dia: 2 * f.floorR }] : [])),
    ...envelopeOf(design.sections).dips.filter((d) => d.b < T - EPS).map((d) => ({ section: d.section, feature: null, dia: 2 * d.lowR }))
  ].filter((s) => s.dia < core - EPS);
  if (!spots.length) return null;
  const spot = spots.reduce((a, b) => (b.dia < a.dia ? b : a));
  const R = core / 2;
  const wide = (r) => Math.max(r, R);
  const widened = spot.feature !== null
    ? { ...design, features: feats.map((f, i) => (i === spot.feature ? { ...f, floorR: R } : f)) }
    : { ...design, sections: design.sections.map((s, i) => (i === spot.section ? { ...s, r1: wide(s.r1), r2: wide(s.r2), ...(s.midR && { midR: s.midR.map(wide) }) } : s)) };
  return { ...spot, core, design: widened };
}

/**
 * The cut for one thread: { side, fwd, startR, endR, hUm, startS, endS } in mm (radii), with distances from the
 * free end; fwd = the cutter runs towards the chuck. Or a problem (design-text.js) if the thread cannot be cut here.
 */
export function planThread(design, f) {
  const side = sideOf(f);
  const P = f.pitch;
  const T = lengthOf(design.sections);
  const s0 = f.at;
  const s1 = f.at + f.len;
  const n = (design.features ?? []).indexOf(f) + 1;
  const no = (code, vars, field, use) => problem(code, { n, ...vars }, { field, use });
  if (!PITCHES.includes(P)) return no('threadPitch', { pitch: P, sizes: PITCHES.join(', ') }, 'pitch', PITCHES.reduce((a, b) => (Math.abs(b - P) < Math.abs(a - P) ? b : a)));
  if (!(f.len > 0)) return no('threadLength', {}, 'len');
  if (s1 > T + EPS) return no('threadPastEnd', {}, 'len', T - s0 > 0 ? T - s0 : undefined);
  if (side === 'in' && !design.bore?.length) return no('threadNoHole', {}, 'side', 'out');
  const pts = profilePoints({ sections: side === 'in' ? design.bore : design.sections });
  // The plain diameter is the one at the far end. Up to LEAD_IN pitches at the start may be a chamfer or taper
  // (smaller outside, bigger inside), as a lead-in; the cutter runs through it without metal at the root.
  const R = radiusAt(pts, s1);
  const plainFrom = Math.min(s0 + LEAD_IN * P, s1);
  for (let s = plainFrom; s <= s1 + EPS; s += STEP) {
    const r = radiusAt(pts, Math.min(s, s1));
    if (R === null || r === null || Math.abs(r - R) > EPS / 2) {
      return no('threadNotPlain', { from: s0, to: s1 }, 'len');
    }
  }
  for (let s = s0; s < plainFrom; s += STEP) {
    const r = radiusAt(pts, s);
    const lead = r !== null && (side === 'out' ? r <= R + EPS / 2 : r >= R - EPS / 2);
    if (!lead) return no('threadLeadIn', { max: LEAD_IN * P }, 'at');
  }
  if (side === 'in' && 2 * R < BORE_MIN - EPS) return no('threadHoleSmall', { dia: 2 * R, min: BORE_MIN }, 'side');
  const hUm = Math.round(HEIGHT[side] * P * 1000);
  const h = hUm / 1000;
  const startR = side === 'out' ? R + 1 : R - 1;
  const endR = side === 'out' ? R - h : R + h;
  if (endR <= 0) return no('threadTooDeep', {}, 'pitch');
  if (startR <= 0) return no('threadHoleSmall', { dia: 2 * R, min: BORE_MIN }, 'side');
  if (side === 'in') {
    const outer = radiusAt(profilePoints({ sections: design.sections }), s1) ?? 0;
    if (outer - endR < WALL_MM) return no('threadThinWall', { min: WALL_MM }, 'pitch');
  }
  const grooves = (design.features ?? []).filter((g) => g.type === 'groove' && sideOf(g) === side);
  const same = (design.features ?? []).filter((g) => g !== f && g.type === 'thread' && sideOf(g) === side);
  if (grooves.some((g) => overlap(span(g), [s0, s1])) || same.some((g) => overlap(span(g), [s0, s1]))) {
    return no('threadOverlap', {}, 'len');
  }
  // Metal (radius, mm) on this side at z, from the turned diameter and any groove that cuts it
  const radius = (z) => {
    let r = radiusAt(pts, z) ?? 0;
    for (const g of grooves) {
      if (z >= g.at - EPS && z <= g.at + g.width + EPS) r = side === 'in' ? Math.max(r, g.floorR) : Math.min(r, g.floorR);
    }
    return r;
  };
  // Clear for the tool at z: air at the free end, else no metal at the root (outside) or the major (inside)
  const clear = (z) => z < -EPS || (z <= T + EPS && (side === 'out' ? radius(z) <= endR + EPS : radius(z) >= endR - EPS));
  // Air from a to b, not counting the thread's own end (metal there is the thread)
  const clearAll = (a, b) => {
    const n = Math.round((b - a) / STEP);
    for (let k = 0; k <= n; k++) if (!clear(a + k * STEP)) return false;
    return true;
  };
  const lead = 2 * P;
  // An inside thread may end against the bore wall, as the nut sample does: G76 pulls straight out
  if (side === 'in' && clearAll(s0 - lead, s0 - STEP)) return { side, fwd: true, startR, endR, hUm, startS: s0 - lead, endS: s1 };
  if (clearAll(s0 - lead, s0 - STEP) && clearAll(s1 + STEP, s1 + P / 2)) return { side, fwd: true, startR, endR, hUm, startS: s0 - lead, endS: s1 };
  if (clearAll(s1 + STEP, s1 + lead) && clearAll(s0 - P / 2, s0 - STEP)) return { side, fwd: false, startR, endR, hUm, startS: s1 + lead, endS: s0 };
  return no('threadNoRoom', {}, 'len');
}

/** Problems with the threads (design-text.js problem()). */
export function check(design) {
  return threads(design).flatMap(({ f, i }) => {
    const p = planThread(design, f);
    return p.code ? [{ ...p, feature: i }] : [];
  });
}

/** G-code blocks for design-program.js. ctx: see designProgram. failed: write no program at all. */
export function lines(design, ctx) {
  const cfg = ctx.cfg.thread;
  const out = [];
  const warnings = [];
  let failed = false;
  for (const { f } of threads(design)) {
    const p = planThread(design, f);
    if (p.code) {
      warnings.push(p.message);
      failed = true;
      continue;
    }
    const tool = p.side === 'in' ? 'threadInt' : 'threadExt';
    const station = ctx.station(tool, f.pitch, {
      tool, size: f.pitch, offsetX: 0, offsetZ: 0, noseRadius: cfg.noseRadius, tip: cfg.tip[p.side]
    });
    if (station === null) {
      warnings.push(say('fullThread'));
      failed = true;
      continue;
    }
    // A head in front of the thread: go in and come out radially past it, never across it
    const head = p.side === 'out' && profilePoints({ sections: design.sections }).some((q) => q.z < p.startS && q.r >= p.startR);
    const over = ctx.x(ctx.barDia + 4);
    const park = `G00 X${ctx.x(ctx.cfg.parkX)} Z${n3(ctx.cfg.parkZ)}`;
    out.push(
      `(THREAD ${p.side === 'in' ? 'INSIDE' : 'OUTSIDE'}, ${f.pitch} MM PITCH)`,
      toolWord(station),
      `G97 S${cfg.rpm} M03`,
      ...(head
        ? [`G00 X${over} Z${n3(ctx.cfg.startZ)}`, `G00 Z${ctx.z(p.startS)}`, `G00 X${ctx.xr(p.startR)}`]
        : [`G00 X${ctx.xr(p.startR)} Z${n3(ctx.cfg.startZ)}`, `G00 Z${ctx.z(p.startS)}`]),
      `G76 P${cfg.cycleP} Q${cfg.minDepthUm} R${cfg.finishMm}`,
      `G76 X${ctx.xr(p.endR)} Z${ctx.z(p.endS)} P${p.hUm} Q${cfg.firstPassUm} F${f.pitch}`,
      ...(head ? [`G00 X${over}`] : []),
      park
    );
  }
  return { lines: out, warnings, failed };
}

/** Extra bar (mm) these cuts need past the part's back face. */
export function overrunMm() {
  return 0;
}
