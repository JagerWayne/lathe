// Material removal and contact tests for the live cutters. Per axial slice and per
// angle the part of the ray inside the cutter is found, then removed.
// Positions: x = cm from the chuck face (carriageX), h = cm from the axis to the tip
// (carriageZ), c = spindle rotation in degrees.
import { CONFIG } from '../config.js';
import { MIN_CUT_RPM, SLICES } from '../constants.js';
import { state, stock } from '../state.js';
import {
  profileRadii, roughness, milled, ANGLES, ANGLE_STEP_DEG, partAngleFacingTool, removeAt, hasMaterial,
  radiusAt, solidIntervals, removeCore, removeCoreRound, isRoundBlank, commitSlices, dropLooseRings, getSliceSpacing
} from '../workpiece/profile.js';
import { markWorkpieceDirty } from '../workpiece/mesh.js';
import { chuckEnvelope } from '../machine/spindle.js';
import { materialDef } from '../kit.js';
import { beginEdit } from './history.js';
import { severIfThrough } from './cutting.js';
import { getMountedToolSpec } from './tools.js';

const cfg = CONFIG.physics.milling;
const RAD = Math.PI / 180;
const SUB = 0.005;                  // cm of cutter or surface travel per sample
const LOOSE_EVERY = 0.2;            // cm of travel between tests for loose parts

/** The live cutter may remove material: C held, motor running. */
export const liveCutting = () => state.spindleMode === 'mill' && state.live.on && state.live.rpm > 0 &&
  !state.estop && Math.abs(state.currentRPM) < MIN_CUT_RPM;

const firstFree = () => (chuckEnvelope.reach > 0 ? Math.floor(chuckEnvelope.reach / getSliceSpacing()) + 1 : 0);

// ---- Cutter volume ---------------------------------------------------------------
/** Slices the cutter covers while its tip goes from x0 to x1 (x0 <= x1). */
function footprint(shape, x0, x1, fn) {
  const sp = getSliceSpacing();
  const lo = shape.kind === 'axial' ? x0 : x0 - shape.rc;
  const hi = shape.kind === 'axial' ? x1 + shape.flute : x1 + shape.rc;
  const end = Math.min(stock.end, Math.floor(hi / sp + 1e-6));
  for (let i = Math.max(firstFree(), Math.ceil(lo / sp - 1e-6)); i <= end; i++) if (fn(i, i * sp)) return true;
  return false;
}

/**
 * What the cutter is at one slice: {e, v} or null if it cannot touch. e = radial
 * position (tip h, or for a disc h + its rise; axial cutters: axis distance), v = half
 * width (radius) of the cut there.
 */
function section(shape, i, xi, x0, x1, h) {
  const R = profileRadii[i];
  if (R <= 0) return null;
  if (shape.kind === 'axial') {
    const d = xi - x0;
    const v = d < -1e-6 ? 0 : shape.drill ? Math.min(shape.rc, Math.max(0, d) * shape.k) : shape.rc;
    return v > 0 && h - v < R ? { e: h, v } : null;
  }
  const dx = Math.max(0, x0 - xi, xi - x1);
  if (dx > shape.rc) return null;
  if (shape.kind === 'gear') {
    const e = h + shape.Rc - Math.sqrt(shape.Rc * shape.Rc - dx * dx);
    if (e >= R) return null;
    return { e, v: shape.halfWidth(Math.min(R - e, shape.depth)) };
  }
  const v = Math.sqrt(shape.rc * shape.rc - dx * dx);
  return h < R && v > 1e-6 ? { e: h, v, dx } : null;
}

/** Calls fn(a, lo, hi) for every ray of slice i inside the section; stops when it returns true. */
function rays(shape, i, s, theta, fn) {
  const { e, v } = s;
  const R = profileRadii[i];
  let max;                                          // largest angle from the tool (deg)
  if (shape.kind === 'axial') max = e <= v ? 180 : Math.asin(v / e) / RAD;
  else {
    max = Math.atan2(v, Math.max(0, e)) / RAD;
    if (e > 0 && e < R) max = Math.min(max, Math.acos(e / R) / RAD);
  }
  let k = Math.ceil((theta - max) / ANGLE_STEP_DEG);
  let last = Math.floor((theta + max) / ANGLE_STEP_DEG);
  if (max >= 180) last = k + ANGLES - 1;
  for (; k <= last; k++) {
    const d = (k * ANGLE_STEP_DEG - theta) * RAD;
    const cos = Math.cos(d);
    const sin = Math.abs(Math.sin(d));
    let lo;
    let hi;
    if (shape.kind === 'axial') {
      const q = v * v - e * e * sin * sin;
      if (q <= 0) continue;
      lo = Math.max(0, e * cos - Math.sqrt(q));
      hi = e * cos + Math.sqrt(q);
    } else {
      if (cos <= 1e-9) continue;
      hi = sin > 1e-9 ? v / sin : Infinity;
      if (shape.kind === 'gear') {
        hi = Math.min(sin > 1e-9 ? shape.maxHalfWidth / sin : Infinity, (e + 2 * shape.Rc) / cos);
        lo = gearFloor(shape, e, sin / cos) / cos;
      } else if (shape.drill) {
        // cone: k * (r cos - h) >= distance from the drill axis
        const k2 = shape.k * shape.k;
        const A = k2 * cos * cos - sin * sin;
        if (A <= 0) continue;
        const B = -2 * k2 * e * cos;
        const C = k2 * e * e - s.dx * s.dx;
        lo = Math.max(e / cos, (-B + Math.sqrt(Math.max(0, B * B - 4 * A * C))) / (2 * A));
        hi = Math.min(hi, (e + shape.flute) / cos);
      } else {
        lo = e / cos;
        hi = Math.min(hi, (e + shape.flute) / cos);
      }
    }
    if (!(hi > lo) || lo >= R) continue;
    if (fn(((k % ANGLES) + ANGLES) % ANGLES, lo, hi)) return true;
  }
  return false;
}

/** Distance along the cutter axis where a ray at slope t = tan(angle) enters the tooth space. */
function gearFloor(shape, e, t) {
  const f = (d) => shape.halfWidth(d) - (e + d) * t;
  if (f(0) >= 0) return e;
  if (f(shape.depth) < 0) return Infinity;
  let lo = 0;
  let hi = shape.depth;
  for (let n = 0; n < 14; n++) {
    const mid = (lo + hi) / 2;
    if (f(mid) >= 0) hi = mid;
    else lo = mid;
  }
  return e + hi;
}

// ---- Contact --------------------------------------------------------------------
/**
 * True if the cutter at (x, h) is in the material by more than `tol`. theta = part
 * angle facing the tool, or null while the spindle turns (any angle counts).
 */
export function cutterTouches(shape, x, h, theta, tol) {
  const small = { ...shape, rc: shape.kind === 'gear' ? shape.rc : Math.max(0, shape.rc - tol) };
  if (shape.kind === 'gear') {
    small.halfWidth = (d) => Math.max(0, shape.halfWidth(d) - tol);
    small.maxHalfWidth = shape.maxHalfWidth - tol;
  }
  const xt = shape.kind === 'axial' ? x + tol : x;
  const ht = shape.kind === 'axial' ? h : h + tol;
  return footprint(small, xt, xt, (i, xi) => {
    const s = section(small, i, xi, xt, xt, ht);
    if (!s) return false;
    // On the axis of a round slice every angle is alike, so the first one answers
    const once = small.kind === 'axial' && s.e < 1e-9 && !milled[i] && isRoundBlank();
    let solid;
    const inside = theta === null
      ? (a, lo, hi) => solid.some(([p, q]) => lo < q - 1e-4 && hi > p + 1e-4)
      : (a, lo, hi) => hasMaterial(i, a, lo, hi);
    if (theta === null) solid = solidIntervals(i);
    let touch = false;
    rays(small, i, s, theta ?? 0, (a, lo, hi) => (touch = inside(a, lo, hi)) || once);
    return touch;
  });
}

// ---- Removal --------------------------------------------------------------------
// What each slice has been cut to already, to skip repeated work. A new epoch
// (undo, new blank, tool change) forgets it all.
let epoch = 1;
const seen = Array.from({ length: SLICES }, () => ({ epoch: 0, shape: null, theta: 0, e: 0, v: 0, table: null, rev: 0 }));

let touched = [Infinity, -Infinity];      // slices changed since the last loose-part test
let travelled = 0;
let edited = false;
/** Power of the cut since load.js last read it (W), and the material removed. */
export const cut = { watts: 0 };
const cored = new Set();            // round slices drilled in this step

export function resetMill() {
  epoch++;
  redraw();
}

// Rebuilding milled slices costs more than cutting them, so it runs less often
const REDRAW_EVERY = 0.08;          // s
let dirty = [Infinity, -Infinity];
let sinceDraw = 0;
function redraw() {
  if (dirty[0] <= dirty[1]) markWorkpieceDirty(...dirty);
  dirty = [Infinity, -Infinity];
  sinceDraw = 0;
}

function done(i, shape, theta, s) {
  const c = seen[i];
  if (c.epoch !== epoch || c.shape !== shape || Math.abs(c.theta - theta) > 1e-6) return false;
  if (c.table !== milled[i] || (milled[i] && c.rev !== milled[i].rev)) return false;
  if (shape.kind === 'axial') return Math.abs(c.e - s.e) < 1e-6 && c.v >= s.v - 1e-6;
  return c.e <= s.e + 1e-6 && c.v >= s.v - 1e-6;
}

/** Cuts with the tip going from x0 to x1 (x0 <= x1) at tip distance h. */
function cutSegment(shape, x0, x1, h, theta, out) {
  footprint(shape, x0, x1, (i, xi) => {
    const s = section(shape, i, xi, x0, x1, h);
    if (!s || done(i, shape, theta, s)) return false;
    const before = radiusAt(i, theta);
    let hit = false;
    // A drill on the axis takes the same at every angle: one pass instead of a ray each
    let core = null;
    if (shape.kind === 'axial' && s.e < 1e-9) {
      const before = edited ? null : () => {
        beginEdit();
        edited = true;
      };
      core = milled[i] ? removeCore(i, s.v, before) : removeCoreRound(i, s.v, before);
      if (core && !milled[i]) cored.add(i);
    }
    if (core !== null) hit = core;
    else rays(shape, i, s, theta, (a, lo, hi) => {
      if (!edited) {
        if (!hasMaterial(i, a, lo, hi)) return false;
        beginEdit();                                // one undo step per continuous cut
        edited = true;
      }
      if (removeAt(i, a, lo, hi)) hit = true;
      return false;
    });
    if (hit) {
      out.lo = Math.min(out.lo, i);
      out.hi = Math.max(out.hi, i);
      // Radial depth being taken in the plane of the tool
      const depth = shape.kind === 'axial' ? 0 : before - Math.max(s.e, radiusAt(i, theta));
      if (depth >= out.depth) {
        out.depth = depth;
        out.i = i;
        out.r = Math.max(0.1, radiusAt(i, theta));
      }
    }
    Object.assign(seen[i], { epoch, shape, theta, e: s.e, v: s.v, table: milled[i], rev: milled[i]?.rev ?? 0 });
    return false;
  });
}

/** Lets loose slivers fall and parts off where nothing holds any more. */
export function settleMill() {
  redraw();
  if (touched[0] > touched[1]) return;
  const [lo, hi] = touched;
  touched = [Infinity, -Infinity];
  travelled = 0;
  const fell = dropLooseRings();
  if (fell) markWorkpieceDirty();
  severIfThrough(fell ? 0 : lo, fell ? stock.end : hi);
}

/**
 * Removes what the cutter sweeps from pose `a` to pose `b` ({x, h, c}) in dt seconds.
 * Returns {i, r} of the deepest cut, or null.
 */
export function millStep(a, b, dt) {
  const spec = getMountedToolSpec();
  const shape = spec.live;
  if (!shape || !liveCutting()) {
    settleMill();
    return null;
  }
  const dx = b.x - a.x;
  const dh = b.h - a.h;
  const dc = b.c - a.c;
  const arc = Math.abs(dc) * RAD * Math.max(0.3, Math.min(stock.dia * 0.5, b.h + shape.rc));
  const path = shape.kind === 'axial' ? Math.max(arc, Math.abs(dh)) : Math.max(arc, Math.min(Math.abs(dx), Math.abs(dh)));
  const n = Math.min(600, Math.max(1, Math.ceil(path / SUB)));
  const out = { lo: Infinity, hi: -Infinity, depth: 0, i: -1, r: 0 };
  edited = false;
  cored.clear();
  for (let k = 0; k < n; k++) {
    const x0 = a.x + (dx * k) / n;
    const x1 = a.x + (dx * (k + 1)) / n;
    const h1 = a.h + (dh * (k + 1)) / n;
    const h = shape.kind === 'axial' ? h1 : Math.min(h1, a.h + (dh * k) / n);
    cutSegment(shape, Math.min(x0, x1), Math.max(x0, x1), h, partAngleFacingTool(a.c + (dc * (k + 1)) / n), out);
  }
  sinceDraw += dt;
  if (sinceDraw >= REDRAW_EVERY) redraw();
  if (out.lo > out.hi) {
    if (Math.hypot(dx, dh, arc) < 1e-6) settleMill();     // came to rest
    return null;
  }

  const travel = Math.hypot(dx, dh, arc);
  const feed = dt > 0 ? (travel * 600) / dt : 0;               // mm/min
  const toothFeed = feed / Math.max(1, state.live.rpm * CONFIG.tools.liveTools.teeth);
  const rough = Math.min(1, 0.2 + toothFeed * 2);
  for (let i = out.lo; i <= out.hi; i++) if (milled[i] || cored.has(i)) roughness[i] = rough;
  dirty = [Math.min(dirty[0], out.lo), Math.max(dirty[1], out.hi)];
  commitSlices();
  touched = [Math.min(touched[0], out.lo), Math.max(touched[1], out.hi)];
  travelled += travel;
  if (travelled >= LOOSE_EVERY) settleMill();

  // Chip cross-section (mm2): how the cutter is being fed decides what it takes
  let area;
  let depth = out.depth * 10;                                   // mm
  if (shape.kind === 'gear') area = depth * shape.module * 1.6;
  else {
    const plunge = Math.abs(shape.kind === 'axial' ? dx : dh) > 0.7 * travel;
    if (shape.kind === 'axial') depth = Math.max(0, Math.min(shape.flute, stock.len - b.x)) * 10;
    area = plunge ? (Math.PI * shape.dia * shape.dia) / 4 : depth * Math.min(shape.dia, b.h * 20 + shape.dia);
  }
  cut.watts = (materialDef(state.material).kc * area * Math.min(feed, cfg.maxLoadFeedMmMin)) / 60000;
  state.engagement = Math.max(state.engagement, depth, 0.05);
  return out.i < 0 ? { i: out.hi, r: Math.max(0.2, profileRadii[out.hi]) } : { i: out.i, r: out.r };
}
