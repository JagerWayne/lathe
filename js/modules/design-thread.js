// Part designer: threads, one G76 cycle each, on the diameter already there. Pure: no DOM. Format: design-common.js.
// Outside: the turned diameter is the major, the root is 2 x 0.6134 x pitch smaller. Inside: the bore is the
// minor, the major is 2 x 0.5413 x pitch bigger. The cutter runs in at one end and out at the other, and
// needs clear room at both: air at the free end, or a groove or a step down (no metal at the root radius).
import { lengthOf, profilePoints, diaAt } from './design-common.js';
import { toolWord } from '../gcode/mill-program.js';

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

/**
 * The cut for one thread: { side, fwd, startDia, endDia, hUm, startS, endS } in mm, with distances from the
 * free end; fwd = the cutter runs towards the chuck. Or { message } if the thread cannot be cut here.
 */
export function planThread(design, f) {
  const side = sideOf(f);
  const P = f.pitch;
  const T = lengthOf(design.sections);
  const s0 = f.at;
  const s1 = f.at + f.len;
  if (!PITCHES.includes(P)) return { message: `pitch ${P} mm has no cutter. Use ${PITCHES.join(', ')} mm.` };
  if (!(f.len > 0)) return { message: 'the thread length must be above zero.' };
  if (s1 > T + EPS) return { message: 'the thread runs past the end of the part.' };
  if (side === 'in' && !design.bore?.length) return { message: 'an inside thread needs a bore first.' };
  const pts = profilePoints({ sections: side === 'in' ? design.bore : design.sections });
  // The plain diameter is the one at the far end. Up to LEAD_IN pitches at the start may be a chamfer or taper
  // (smaller outside, bigger inside), as a lead-in; the cutter runs through it without metal at the root.
  const D = diaAt(pts, s1);
  const plainFrom = Math.min(s0 + LEAD_IN * P, s1);
  for (let s = plainFrom; s <= s1 + EPS; s += STEP) {
    const d = diaAt(pts, Math.min(s, s1));
    if (D === null || d === null || Math.abs(d - D) > EPS) {
      return { message: `the thread needs a plain cylinder from ${s0} to ${s1} mm; the diameter changes there.` };
    }
  }
  for (let s = s0; s < plainFrom; s += STEP) {
    const d = diaAt(pts, s);
    const lead = d !== null && (side === 'out' ? d <= D + EPS : d >= D - EPS);
    if (!lead) return { message: `the lead-in at the start of the thread may only be a chamfer or taper, up to ${LEAD_IN} pitches.` };
  }
  if (side === 'in' && D < BORE_MIN - EPS) return { message: `an inside thread needs a bore of ${BORE_MIN} mm or more; this bore is ${D} mm.` };
  const hUm = Math.round(HEIGHT[side] * P * 1000);
  const h = hUm / 1000;
  const startDia = side === 'out' ? D + 2 : D - 2;
  const endDia = side === 'out' ? D - 2 * h : D + 2 * h;
  if (endDia <= 0) return { message: 'the thread is deeper than the diameter it is cut on.' };
  if (startDia <= 0) return { message: 'the bore is too small for the threading bar.' };
  if (side === 'in') {
    const outer = diaAt(profilePoints({ sections: design.sections }), s1) ?? 0;
    if (outer - endDia < 2 * WALL_MM) return { message: `the wall around the inside thread is under ${WALL_MM} mm.` };
  }
  const grooves = (design.features ?? []).filter((g) => g.type === 'groove' && sideOf(g) === side);
  const same = (design.features ?? []).filter((g) => g !== f && g.type === 'thread' && sideOf(g) === side);
  if (grooves.some((g) => overlap(span(g), [s0, s1])) || same.some((g) => overlap(span(g), [s0, s1]))) {
    return { message: 'a groove or another thread cuts into this thread.' };
  }
  // Metal (radius, mm) on this side at z, from the turned diameter and any groove that cuts it
  const radius = (z) => {
    let d = diaAt(pts, z) ?? 0;
    for (const g of grooves) {
      if (z >= g.at - EPS && z <= g.at + g.width + EPS) d = side === 'in' ? Math.max(d, g.dia) : Math.min(d, g.dia);
    }
    return d / 2;
  };
  const endR = endDia / 2;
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
  if (side === 'in' && clearAll(s0 - lead, s0 - STEP)) return { side, fwd: true, startDia, endDia, hUm, startS: s0 - lead, endS: s1 };
  if (clearAll(s0 - lead, s0 - STEP) && clearAll(s1 + STEP, s1 + P / 2)) return { side, fwd: true, startDia, endDia, hUm, startS: s0 - lead, endS: s1 };
  if (clearAll(s1 + STEP, s1 + lead) && clearAll(s0 - P / 2, s0 - STEP)) return { side, fwd: false, startDia, endDia, hUm, startS: s1 + lead, endS: s0 };
  return { message: 'the tool needs clear room to run in and out: the free end, or a groove or a step down at each end, with nothing that the cutter would hit.' };
}

/** Problems with the threads, as [{section, feature, message}]. */
export function check(design) {
  return threads(design).flatMap(({ f, i }) => {
    const p = planThread(design, f);
    return p.message ? [{ section: null, feature: i, message: p.message }] : [];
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
    if (p.message) {
      warnings.push(p.message);
      failed = true;
      continue;
    }
    const tool = p.side === 'in' ? 'threadInt' : 'threadExt';
    const station = ctx.station(tool, f.pitch, {
      tool, size: f.pitch, offsetX: 0, offsetZ: 0, noseRadius: cfg.noseRadius, tip: cfg.tip[p.side]
    });
    if (station === null) {
      warnings.push('The tool table is full. Free a station for the threading tool.');
      failed = true;
      continue;
    }
    out.push(
      `(THREAD ${p.side === 'in' ? 'INSIDE' : 'OUTSIDE'}, ${f.pitch} MM PITCH)`,
      toolWord(station),
      `G97 S${cfg.rpm} M03`,
      `G00 X${ctx.x(p.startDia)} Z${n3(ctx.cfg.startZ)}`,
      `G00 Z${ctx.z(p.startS)}`,
      `G76 P${cfg.cycleP} Q${cfg.minDepthUm} R${cfg.finishMm}`,
      `G76 X${ctx.x(p.endDia)} Z${ctx.z(p.endS)} P${p.hUm} Q${cfg.firstPassUm} F${f.pitch}`,
      `G00 X${ctx.x(ctx.cfg.parkX)} Z${n3(ctx.cfg.parkZ)}`
    );
  }
  return { lines: out, warnings, failed };
}

/** Extra bar (mm) these cuts need past the part's back face. */
export function overrunMm() {
  return 0;
}
