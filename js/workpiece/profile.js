// The workpiece shape as data: per axial slice the outer and bore radius (cm)
// plus surface finish. Modify in place, then call markWorkpieceDirty() from mesh.js.
//
// A slice is ROUND (the arrays below, the same all around) or MILLED (milled[i] is
// an angular table: per angle up to MILL_SLOTS solid radial ranges).
//
// ANGLE CONVENTION (the only one): part angle t is measured in workpiece mesh local
// coordinates, where local x is the spindle axis: y = cos(t) * r, z = sin(t) * r.
// So t = 0 is local +y and t grows towards local +z (right hand about +x).
// Angle index a (0 .. ANGLES-1) is t = a * 360 / ANGLES degrees.
// The tool sits at world +Z: with workpieceMesh.rotation.x = c (radians) the part
// angle facing it is 90 deg - c. Use partAngleFacingTool(); convert nowhere else.
import { CONFIG } from '../config.js';
import { SLICES, SEGMENTS, CHUCK_FACE_X } from '../constants.js';
import { state, stock } from '../state.js';
import { kit, materialDef } from '../kit.js';

export const profileRadii = new Float32Array(SLICES);
export const innerRadii = new Float32Array(SLICES);
export const roughness = new Float32Array(SLICES);
export const heat = new Float32Array(SLICES);
export const knurl = new Float32Array(SLICES);     // 0 none, else pattern + pitch in cm (see materials.js); 2 = spiral
export const thread = new Float32Array(SLICES);    // external thread pitch (cm)
export const threadIn = new Float32Array(SLICES);  // internal thread pitch (cm)
export const sandGrit = new Float32Array(SLICES);  // finest grit finished (index + 1; sim/sanding.js)
export const sandOff = new Float32Array(SLICES);   // radius sanded away (cm)

// Undercuts: empty ring-shaped gaps hidden under the skin. Per slice up to GAP_SLOTS
// gaps [gapLo, gapHi] (radius, cm), ascending, strictly between bore and outer radius.
// A slot with gapHi = 0 is empty. profileRadii stays the outermost solid radius.
export const GAP_SLOTS = 3;
export const gapLo = Array.from({ length: GAP_SLOTS }, () => new Float32Array(SLICES));
export const gapHi = Array.from({ length: GAP_SLOTS }, () => new Float32Array(SLICES));
const MIN_WALL = 0.04;                              // thinner walls break away (cm)

const ARRAYS = {
  outer: profileRadii, inner: innerRadii, rough: roughness, heat, knurl, thread, threadIn, sandGrit, sandOff,
  ...Object.fromEntries(gapLo.map((a, k) => [`gapLo${k}`, a])),
  ...Object.fromEntries(gapHi.map((a, k) => [`gapHi${k}`, a]))
};

// ---- Milled slices ----------------------------------------------------------------
// Table: { slots, v: Uint16Array(ANGLES * slots * 2), rev, frozen, hash }.
// Range k of angle a is v[(k * ANGLES + a) * 2] .. v[... + 1] in steps of RADIUS_STEP;
// hi = 0 is an empty slot. Ranges ascend and empty slots come last. A table that an
// undo snapshot holds is `frozen` and is copied before the next write.
export const ANGLES = CONFIG.machine.mesh.angles;
export const ANGLE_STEP_DEG = 360 / ANGLES;
export const MILL_SLOTS = 3;
export const RADIUS_STEP = 2e-4;                    // cm per table unit (0.002 mm)
const MIN_RANGE = 5;                                // thinner ranges vanish (table units)
export const milled = new Array(SLICES).fill(null);
const pending = new Set();                          // milled slices changed since commitSlices()

export const angleRad = (a) => (a * Math.PI * 2) / ANGLES;
/** Nearest angle index of a part angle in degrees. */
export const angleIndex = (deg) => ((Math.round(deg / ANGLE_STEP_DEG) % ANGLES) + ANGLES) % ANGLES;
/** Part angle (degrees, 0..360) facing the tool when the spindle is turned by spindleDeg. */
export const partAngleFacingTool = (spindleDeg) => (((90 - spindleDeg) % 360) + 360) % 360;

export const isMilled = (i) => milled[i] !== null;
export const anyMilled = (i0 = 0, i1 = stock.end) => {
  for (let i = i0; i <= i1; i++) if (milled[i]) return true;
  return false;
};

export const isRoundBlank = () => {
  const def = CONFIG.materials.blankShapes[stock.shape];
  return !def?.sides && !def?.harmonics;
};
const toUnits = (cm) => (cm >= 65535 * RADIUS_STEP ? 65535 : cm > 0 ? Math.round(cm / RADIUS_STEP) : 0);

// One ray as [lo, hi, lo, hi ...] table units in `ray`; returns the number of ranges
const ray = new Int32Array(2 * (GAP_SLOTS + 2));
const cutRay = new Int32Array(2 * (GAP_SLOTS + 3));

function readRay(i, a) {
  const t = milled[i];
  let n = 0;
  if (t) {
    for (let k = 0; k < t.slots; k++) {
      const at = (k * ANGLES + a) * 2;
      if (!t.v[at + 1]) break;
      ray[n * 2] = t.v[at];
      ray[n * 2 + 1] = t.v[at + 1];
      n++;
    }
    return n;
  }
  const limit = isRoundBlank() ? Infinity : toUnits(blankLimit(angleRad(a), i * getSliceSpacing()));
  const top = Math.min(toUnits(profileRadii[i]), limit);
  let lo = toUnits(innerRadii[i]);
  const add = (from, to) => {
    if (to - from < 1) return;
    ray[n * 2] = from;
    ray[n * 2 + 1] = to;
    n++;
  };
  for (let k = 0; k < GAP_SLOTS && gapHi[k][i] > 0; k++) {
    add(lo, Math.min(top, toUnits(gapLo[k][i])));
    lo = Math.max(lo, toUnits(gapHi[k][i]));
  }
  add(lo, top);
  return n;
}

/** Breaks the thinnest walls until at most MILL_SLOTS ranges are left (the core stays). */
function limitRanges(r, n) {
  while (n > MILL_SLOTS) {
    let at = 1;
    for (let k = 2; k < n; k++) if (r[k * 2 + 1] - r[k * 2] < r[at * 2 + 1] - r[at * 2]) at = k;
    r.copyWithin(at * 2, at * 2 + 2, n * 2);
    n--;
  }
  return n;
}

function writeRay(t, a, r, n) {
  for (let k = 0; k < t.slots; k++) {
    const at = (k * ANGLES + a) * 2;
    t.v[at] = k < n ? r[k * 2] : 0;
    t.v[at + 1] = k < n ? r[k * 2 + 1] : 0;
  }
}

function makeTable(i) {
  let t = { slots: 1, v: new Uint16Array(ANGLES * 2), rev: 0, frozen: false, hash: 0 };
  for (let a = 0; a < ANGLES; a++) {
    const n = limitRanges(ray, readRay(i, a));
    if (n > t.slots) t = grown(t, n);
    writeRay(t, a, ray, n);
  }
  // Threads stay: the STL shapes a milled bore's thread (milled slices show none on screen)
  knurl[i] = 0;
  for (let k = 0; k < GAP_SLOTS; k++) gapLo[k][i] = gapHi[k][i] = 0;
  return t;
}

function grown(t, slots) {
  const v = new Uint16Array(ANGLES * slots * 2);
  v.set(t.v);                                       // slot after slot, so a prefix copy
  return { slots, v, rev: t.rev, frozen: false, hash: 0 };
}

/** Marks a milled slice as changed (needed only after writing milled[i].v directly). */
export function touchSlice(i) {
  if (!milled[i]) return;
  milled[i].rev++;
  pending.add(i);
}

/**
 * Removes the radial range lo..hi (cm, hi may be Infinity) at angle index a of slice i.
 * The slice becomes milled if it has material there. Returns true if anything was removed.
 * Call beginEdit() before, commitSlices() after a batch.
 */
export function removeAt(i, a, lo, hi) {
  const from = toUnits(lo);
  const to = toUnits(hi);
  if (to <= from) return false;
  let n = readRay(i, a);
  let hit = false;
  for (let k = 0; k < n && !hit; k++) hit = from < ray[k * 2 + 1] && to > ray[k * 2];
  if (!hit) return false;
  if (!milled[i]) {
    milled[i] = makeTable(i);
    n = readRay(i, a);
  }
  let m = 0;
  const keep = (x, y) => {
    if (y - x < MIN_RANGE) return;
    cutRay[m * 2] = x;
    cutRay[m * 2 + 1] = y;
    m++;
  };
  for (let k = 0; k < n; k++) {
    const x = ray[k * 2];
    const y = ray[k * 2 + 1];
    if (to <= x || from >= y) keep(x, y);
    else {
      keep(x, Math.min(y, from));
      keep(Math.max(x, to), y);
    }
  }
  m = limitRanges(cutRay, m);
  let t = milled[i];
  if (m > t.slots) t = milled[i] = grown(t, m);
  else if (t.frozen) t = milled[i] = { slots: t.slots, v: t.v.slice(), rev: t.rev, frozen: false, hash: 0 };
  writeRay(t, a, cutRay, m);
  t.rev++;
  pending.add(i);
  return true;
}

/**
 * removeAt(i, a, 0, hi) for every angle a of the milled slice i, in one pass: a drill
 * on the axis takes the same from all of them. before() is called ahead of the first change.
 */
export function removeCore(i, hi, before) {
  const to = toUnits(hi);
  let t = milled[i];
  let a = 0;
  while (a < ANGLES && !(t.v[a * 2 + 1] && to > t.v[a * 2])) a++;   // the first range is the lowest
  if (a === ANGLES || to <= 0) return false;
  before?.();
  if (t.frozen) t = milled[i] = { slots: t.slots, v: t.v.slice(), rev: t.rev, frozen: false, hash: 0 };
  const { v, slots } = t;
  for (; a < ANGLES; a++) {
    if (!v[a * 2 + 1] || to <= v[a * 2]) continue;
    let m = 0;
    for (let k = 0; k < slots; k++) {
      const at = (k * ANGLES + a) * 2;
      const top = v[at + 1];
      if (!top) break;
      const low = Math.max(v[at], to);
      if (top - low < MIN_RANGE) continue;
      const put = (m++ * ANGLES + a) * 2;
      v[put] = low;
      v[put + 1] = top;
    }
    for (let k = m; k < slots; k++) {
      const at = (k * ANGLES + a) * 2;
      v[at] = v[at + 1] = 0;
    }
  }
  t.rev++;
  pending.add(i);
  return true;
}

/**
 * The same for a round slice of a round blank, which stays round: what makeTable,
 * removeCore and commitSlice would come to, without going through every angle.
 * Returns null when the slice has to be done angle by angle.
 */
export function removeCoreRound(i, hi, before) {
  if (milled[i] || !isRoundBlank()) return null;
  const to = toUnits(hi);
  const n = limitRanges(ray, readRay(i, 0));
  if (!n || to <= ray[0]) return false;
  before?.();
  let m = 0;
  for (let k = 0; k < n; k++) {
    const low = Math.max(ray[k * 2], to);
    const top = ray[k * 2 + 1];
    if (ray[k * 2] < to && top - low < MIN_RANGE) continue;
    cutRay[m * 2] = low;
    cutRay[m * 2 + 1] = top;
    m++;
  }
  knurl[i] = thread[i] = threadIn[i] = 0;
  for (let k = 0; k < GAP_SLOTS; k++) gapLo[k][i] = gapHi[k][i] = 0;
  profileRadii[i] = m ? cutRay[m * 2 - 1] * RADIUS_STEP : 0;
  innerRadii[i] = m ? cutRay[0] * RADIUS_STEP : 0;
  for (let k = 1; k < m; k++) {
    gapLo[k - 1][i] = cutRay[k * 2 - 1] * RADIUS_STEP;
    gapHi[k - 1][i] = cutRay[k * 2] * RADIUS_STEP;
  }
  return true;
}

/** True if removeAt(i, a, lo, hi) would remove something. */
export function hasMaterial(i, a, lo, hi) {
  const from = toUnits(lo);
  const to = toUnits(hi);
  const n = readRay(i, a);
  for (let k = 0; k < n; k++) if (from < ray[k * 2 + 1] && to > ray[k * 2]) return true;
  return false;
}

// Refreshes profileRadii / innerRadii of a milled slice, or turns it round again
function commitSlice(i) {
  const t = milled[i];
  if (!t) return;
  const { v, slots } = t;
  let max = 0;
  let min = Infinity;
  let used = 1;
  let same = true;
  let hash = 0x811c9dc5;
  for (let k = 0; k < slots; k++) {
    const base = k * ANGLES * 2;
    for (let a = 0; a < ANGLES; a++) {
      const lo = v[base + a * 2];
      const hi = v[base + a * 2 + 1];
      hash = Math.imul(hash ^ ((hi << 16) | lo), 0x01000193);
      if (lo !== v[base] || hi !== v[base + 1]) same = false;
      if (!hi) continue;
      if (hi > max) max = hi;
      if (k === 0) { if (lo < min) min = lo; } else used = k + 1;
    }
  }
  t.hash = hash;
  profileRadii[i] = max * RADIUS_STEP;
  innerRadii[i] = max ? min * RADIUS_STEP : 0;
  for (let k = 0; k < GAP_SLOTS; k++) gapLo[k][i] = gapHi[k][i] = 0;
  if (same) {                                       // the same all around: a round slice again
    const n = readRay(i, 0);
    for (let k = 1; k < n; k++) {
      gapLo[k - 1][i] = ray[k * 2 - 1] * RADIUS_STEP;
      gapHi[k - 1][i] = ray[k * 2] * RADIUS_STEP;
    }
    milled[i] = null;
  } else if (used < slots && !t.frozen) {
    t.v = v.slice(0, ANGLES * used * 2);
    t.slots = used;
  }
}

/** Finishes a batch of removeAt calls. Returns [first, last] changed slice, or null. */
export function commitSlices() {
  if (!pending.size) return null;
  let lo = SLICES;
  let hi = -1;
  for (const i of pending) {
    commitSlice(i);
    lo = Math.min(lo, i);
    hi = Math.max(hi, i);
  }
  pending.clear();
  return [lo, hi];
}

/** Floats per ray in readRays(): the range count, then lo, hi pairs (cm). */
export const RAY_STRIDE = 1 + 2 * (GAP_SLOTS + 1);

/** The rays of slice i at angle indices 0, step, 2 * step ... into `out`. */
export function readRays(i, step, out) {
  const uniform = !milled[i] && isRoundBlank();
  let n = 0;
  for (let j = 0, a = 0; a < ANGLES; j++, a += step) {
    const at = j * RAY_STRIDE;
    if (!uniform || !j) n = readRay(i, a);          // round: the same ray everywhere
    out[at] = n;
    for (let k = 0; k < n * 2; k++) out[at + 1 + k] = ray[k] * RADIUS_STEP;
  }
  return out;
}

/** Outer radius at a part angle in degrees (0 where nothing is left). */
export function radiusAt(i, angleDeg) {
  const n = readRay(i, angleIndex(angleDeg));
  return n ? ray[n * 2 - 1] * RADIUS_STEP : 0;
}

/** Outside of the highest material below `upper`, over all angles (-1 if there is none). */
export function topBelow(i, upper) {
  if (upper >= profileRadii[i] - 0.002) return profileRadii[i];
  let top = -1;
  if (!milled[i]) {
    for (const [a, b] of solidIntervals(i)) if (a < upper) top = Math.min(b, upper);
    return top;
  }
  for (let a = 0; a < ANGLES; a++) {
    const n = readRay(i, a);
    for (let k = 0; k < n; k++) {
      if (ray[k * 2] * RADIUS_STEP < upper) top = Math.max(top, Math.min(ray[k * 2 + 1] * RADIUS_STEP, upper));
    }
  }
  return top;
}

/** Smallest outer radius over all angles. */
export function minOuter(i) {
  if (!milled[i] && isRoundBlank()) return profileRadii[i];
  let min = Infinity;
  for (let a = 0; a < ANGLES; a++) {
    const n = readRay(i, a);
    min = Math.min(min, n ? ray[n * 2 - 1] * RADIUS_STEP : 0);
  }
  return min;
}

/** Thickest total wall left over all angles. */
export function maxWall(i) {
  if (!milled[i]) return profileRadii[i] - innerRadii[i];
  let max = 0;
  for (let a = 0; a < ANGLES; a++) {
    const n = readRay(i, a);
    let sum = 0;
    for (let k = 0; k < n; k++) sum += ray[k * 2 + 1] - ray[k * 2];
    if (sum > max) max = sum;
  }
  return max * RADIUS_STEP;
}

/** True if slices i and j are the same all around. */
export function sameSlice(i, j) {
  const t = milled[i];
  const u = milled[j];
  if (t || u) {
    if (!t || !u) return false;
    if (t === u) return true;
    if (t.slots !== u.slots || t.hash !== u.hash) return false;
    for (let k = 0; k < t.v.length; k++) if (t.v[k] !== u.v[k]) return false;
    return true;
  }
  if (profileRadii[i] !== profileRadii[j] || innerRadii[i] !== innerRadii[j]) return false;
  for (let k = 0; k < GAP_SLOTS; k++) if (gapLo[k][i] !== gapLo[k][j] || gapHi[k][i] !== gapHi[k][j]) return false;
  return true;
}

export function hasGaps(i) {
  return gapHi[0][i] > 0;
}

function gapsOf(i) {
  const gaps = [];
  for (let k = 0; k < GAP_SLOTS && gapHi[k][i] > 0; k++) gaps.push([gapLo[k][i], gapHi[k][i]]);
  return gaps;
}

/**
 * Solid radial ranges [[lo, hi], ...] of slice i, from the centre outwards. With an
 * angle index a: at that angle (clipped by the raw blank). Without: of a round slice;
 * for a milled slice the single enclosing range.
 */
export function solidIntervals(i, a) {
  const out = [];
  if (a !== undefined) {
    const n = readRay(i, a);
    for (let k = 0; k < n; k++) out.push([ray[k * 2] * RADIUS_STEP, ray[k * 2 + 1] * RADIUS_STEP]);
    return out;
  }
  let lo = innerRadii[i];
  for (const [a, b] of gapsOf(i)) {
    out.push([lo, a]);
    lo = b;
  }
  if (profileRadii[i] > lo) out.push([lo, profileRadii[i]]);
  return out;
}

/** Stores gaps for slice i, moving the bore and outer radius where a gap reaches them. */
function writeGaps(i, gaps) {
  gaps.sort((a, b) => a[0] - b[0]);
  const merged = [];
  for (const [a, b] of gaps) {
    const last = merged[merged.length - 1];
    if (last && a - last[1] < MIN_WALL) last[1] = Math.max(last[1], b);
    else merged.push([a, b]);
  }
  while (merged.length && innerRadii[i] > 0 && merged[0][0] - innerRadii[i] < MIN_WALL) {
    innerRadii[i] = Math.max(innerRadii[i], merged.shift()[1]);
  }
  while (merged.length && profileRadii[i] - merged[merged.length - 1][1] < MIN_WALL) {
    profileRadii[i] = Math.min(profileRadii[i], merged.pop()[0]);
  }
  while (merged.length > GAP_SLOTS) {               // full: the thinnest wall breaks away
    let at = 1;
    for (let k = 2; k < merged.length; k++) {
      if (merged[k][0] - merged[k - 1][1] < merged[at][0] - merged[at - 1][1]) at = k;
    }
    merged[at - 1][1] = merged[at][1];
    merged.splice(at, 1);
  }
  for (let k = 0; k < GAP_SLOTS; k++) {
    gapLo[k][i] = merged[k]?.[0] ?? 0;
    gapHi[k][i] = merged[k]?.[1] ?? 0;
  }
}

/** Re-fits the gaps of slice i after its bore or outer radius changed. */
export function normalizeSlice(i) {
  if (!hasGaps(i)) return;
  const gaps = gapsOf(i)
    .filter(([a, b]) => b > innerRadii[i] && a < profileRadii[i])
    .map(([a, b]) => [a, b]);
  writeGaps(i, gaps);
}

/** Removes the radial range lo..hi from slice i; material above hi stays as a lip. */
export function removeRange(i, lo, hi) {
  lo = Math.max(0, lo);
  if (hi <= lo) return;
  if (milled[i]) {                                  // the same range at every angle
    for (let a = 0; a < ANGLES; a++) removeAt(i, a, lo, hi);
    commitSlice(i);
    pending.delete(i);
    return;
  }
  writeGaps(i, [...gapsOf(i), [lo, hi]]);
}

// ---- Loose parts ------------------------------------------------------------------
// A node is one solid range of a slice: of all angles for a round slice, of one angle
// for a milled one. Every range that does not start at the bore is a candidate; it is
// searched until it reaches a range at the bore (held) or runs out (it falls off).
const RANGES = GAP_SLOTS + 1;
let marks = null;                                   // 0 unseen, 1 held, 2 in this search

const rangeCount = (i) => {
  if (milled[i]) return milled[i].slots;
  let n = 1;
  while (n <= GAP_SLOTS && gapHi[n - 1][i] > 0) n++;
  return n;
};
const rangeLo = (i, k, a) => (milled[i] ? milled[i].v[(k * ANGLES + a) * 2]
  : toUnits(k ? gapHi[k - 1][i] : innerRadii[i]));
const rangeHi = (i, k, a) => (milled[i] ? milled[i].v[(k * ANGLES + a) * 2 + 1]
  : toUnits(k < GAP_SLOTS && gapHi[k][i] > 0 ? gapLo[k][i] : profileRadii[i]));

/** Removes rings and slivers that no longer hang on to anything. Returns true if one fell off. */
export function dropLooseRings() {
  const risky = [];
  for (let i = 0; i <= stock.end; i++) if (milled[i] ? milled[i].slots > 1 : hasGaps(i)) risky.push(i);
  if (!risky.length) return false;
  marks ??= new Uint8Array(SLICES * RANGES * ANGLES);
  const seen = [];
  const loose = [];
  const stack = [];
  const id = (i, k, a) => (i * RANGES + k) * ANGLES + a;
  const atBore = (i, lo) => lo <= toUnits(innerRadii[i]) + 10;
  let anchored = false;
  let lo0 = 0;
  let hi0 = 0;
  const visit = (i, k, a) => {                      // neighbour range of [lo0, hi0]
    if (anchored) return;
    const lo = rangeLo(i, k, a);
    const hi = rangeHi(i, k, a);
    if (!hi || Math.min(hi, hi0) - Math.max(lo, lo0) < 1) return;
    const n = id(i, k, a);
    if (marks[n] === 1 || atBore(i, lo)) anchored = true;
    else if (!marks[n]) {
      marks[n] = 2;
      seen.push(n);
      stack.push(n);
    }
  };
  const search = (i, k, a) => {
    const start = id(i, k, a);
    if (marks[start]) return;
    anchored = false;
    const first = seen.length;
    marks[start] = 2;
    seen.push(start);
    stack.push(start);
    while (stack.length && !anchored) {
      const n = stack.pop();
      const at = n % ANGLES;
      const s = Math.floor(n / ANGLES / RANGES);
      const r = Math.floor(n / ANGLES) % RANGES;
      lo0 = rangeLo(s, r, at);
      hi0 = rangeHi(s, r, at);
      if (milled[s]) {
        for (let q = 0; q < milled[s].slots; q++) {
          visit(s, q, (at + 1) % ANGLES);
          visit(s, q, (at + ANGLES - 1) % ANGLES);
        }
      }
      for (const j of [s - 1, s + 1]) {
        if (j < 0 || j > stock.end) continue;
        const count = rangeCount(j);
        for (let q = 0; q < count; q++) {
          if (!milled[j]) visit(j, q, 0);
          else if (milled[s]) visit(j, q, at);
          else for (let b = 0; b < ANGLES && !anchored; b++) visit(j, q, b);
        }
      }
    }
    stack.length = 0;
    for (let m = first; m < seen.length; m++) {
      marks[seen[m]] = anchored ? 1 : 3;            // held, or listed to fall
      if (!anchored) loose.push(seen[m]);
    }
  };
  for (const i of risky) {
    const angles = milled[i] ? ANGLES : 1;
    const count = rangeCount(i);
    for (let k = 0; k < count; k++) {
      for (let a = 0; a < angles; a++) {
        const lo = rangeLo(i, k, a);
        if (rangeHi(i, k, a) && !atBore(i, lo)) search(i, k, a);
      }
    }
  }
  // Read all ranges before removing, as removal moves them
  const gone = loose.map((n) => {
    const a = n % ANGLES;
    const i = Math.floor(n / ANGLES / RANGES);
    const k = Math.floor(n / ANGLES) % RANGES;
    return { i, a, lo: rangeLo(i, k, a) * RADIUS_STEP, hi: rangeHi(i, k, a) * RADIUS_STEP };
  });
  for (const n of seen) marks[n] = 0;
  for (const { i, a, lo, hi } of gone) {
    if (milled[i]) removeAt(i, a, lo, hi + RADIUS_STEP);
    else removeRange(i, lo, hi + 1e-4);
  }
  commitSlices();
  return gone.length > 0;
}

export function getSliceSpacing() {
  return stock.blankLen / SEGMENTS;
}

/** Index of the slice nearest to a world X, or -1 when off the workpiece. */
export function sliceIndexAt(worldX) {
  const localX = worldX - CHUCK_FACE_X;
  if (localX < 0 || localX > stock.len + 1e-6) return -1;
  return Math.min(stock.end, Math.round(localX / getSliceSpacing()));
}

export function blankRoughness() {
  return CONFIG.physics.finish.blank[materialDef(state.material).materialClass];
}

/** Largest radius the untouched blank has at (theta, x): flats, bark... */
export function blankLimit(theta, x) {
  return kit.blankRadius(stock.shape, theta, x, stock.dia * 0.5);
}

/** Fills the profile with a fresh blank using the pending size and shape. */
export function newBlank() {
  loadedShort = false;
  baseRough = blankRoughness();
  stock.dia = state.stockDia;
  stock.len = stock.blankLen = state.stockLen;
  stock.shape = state.blankShape;
  stock.end = SEGMENTS;
  for (const a of Object.values(ARRAYS)) a.fill(0);
  milled.fill(null);
  pending.clear();
  profileRadii.fill(stock.dia * 0.5);
  innerRadii.fill(kit.blankInnerRadius(stock.shape, stock.dia * 0.5));
  roughness.fill(blankRoughness());
}

let loadedShort = false;   // a loaded part was shortened: it is not a fresh blank any more
let baseRough = 0;         // roughness of a plain blank of the material it was made for

/** Faced or shortened, now or in a saved file: its length is not the blank's. */
export const isShortened = () => loadedShort || stock.end !== SEGMENTS;

/** True while the blank is the one newBlank() made: nothing cut, faced, polished or parted off. */
export function blankUntouched() {
  if (isShortened() || Math.abs(stock.len - stock.blankLen) > 1e-6) return false;
  const bore = kit.blankInnerRadius(stock.shape, stock.dia * 0.5);
  for (let i = 0; i <= stock.end; i++) {
    if (Math.abs(profileRadii[i] - stock.dia * 0.5) > 1e-5 || Math.abs(innerRadii[i] - bore) > 1e-5 ||
      knurl[i] || thread[i] || threadIn[i] || hasGaps(i) || isMilled(i)) return false;
    if (Math.abs(roughness[i] - baseRough) > 1e-6 || heat[i] > 1e-6) return false;   // sanded or polished, or heated
  }
  return true;
}

/** Drops every slice after `end` (facing, parting off). */
export function truncateAt(end) {
  stock.end = end;
  stock.len = end * getSliceSpacing();
  for (const a of Object.values(ARRAYS)) a.fill(0, end + 1);
  milled.fill(null, end + 1);
  for (const i of pending) if (i > end) pending.delete(i);
}

export function snapshot() {
  commitSlices();
  const s = { length: stock.len, end: stock.end, milled, angles: ANGLES };
  for (const [k, a] of Object.entries(ARRAYS)) s[k] = a;
  return s;   // the undo stack copies on push
}

export function restore(s) {
  for (const [k, a] of Object.entries(ARRAYS)) if (s[k]) a.set(s[k]);
  for (let i = 0; i < SLICES; i++) {
    milled[i] = s.milled?.[i] ?? null;              // shared: copied again on the next write
    if (milled[i]) milled[i].frozen = true;
  }
  pending.clear();
  stock.end = s.end;
  stock.len = s.length;
}

/**
 * Loads saved arrays (any slice count, covering `length` cm) by resampling.
 * The caller has already set state.material.
 */
export function loadProfile(data, { dia, shape }) {
  loadedShort = data.shortened === true || data.outer.length <= SEGMENTS;   // faced: the file keeps fewer slices, or says so
  baseRough = blankRoughness();
  stock.dia = dia;
  stock.shape = shape;
  stock.len = stock.blankLen = data.length;
  stock.end = SEGMENTS;
  const n = data.outer.length;
  for (const [k, a] of Object.entries(ARRAYS)) {
    const src = data[k];
    if (!src) {
      a.fill(k === 'rough' ? blankRoughness() : 0);
      continue;
    }
    const smooth = k === 'outer' || k === 'inner' || k === 'rough' || k === 'heat';   // gaps: nearest
    for (let i = 0; i < SLICES; i++) {
      const f = (i / SEGMENTS) * (n - 1);
      const lo = Math.floor(f);
      const hi = Math.min(n - 1, lo + 1);
      a[i] = smooth ? src[lo] + (src[hi] - src[lo]) * (f - lo) : src[Math.round(f)];
    }
  }
  milled.fill(null);
  pending.clear();
  if (!data.milled) return;
  const tables = new Map();                         // saved table -> table at this angle count
  for (let i = 0; i < SLICES; i++) {
    const src = data.milled[Math.round((i / SEGMENTS) * (n - 1))];
    if (!src) continue;
    if (!tables.has(src)) tables.set(src, resampleTable(src, data.angles));
    milled[i] = tables.get(src);
    pending.add(i);
  }
  commitSlices();
}

/** A table with `angles` samples brought to ANGLES (nearest sample). Shared, so frozen. */
function resampleTable(src, angles) {
  const v = new Uint16Array(ANGLES * src.slots * 2);
  for (let k = 0; k < src.slots; k++) {
    for (let a = 0; a < ANGLES; a++) {
      const b = Math.round((a * angles) / ANGLES) % angles;
      v[(k * ANGLES + a) * 2] = src.v[(k * angles + b) * 2];
      v[(k * ANGLES + a) * 2 + 1] = src.v[(k * angles + b) * 2 + 1];
    }
  }
  return { slots: src.slots, v, rev: 0, frozen: true, hash: 0 };
}
