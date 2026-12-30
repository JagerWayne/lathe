// The workpiece shape as data: per axial slice the outer and bore radius (cm)
// plus surface finish. Modify in place, then call markWorkpieceDirty() from mesh.js.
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

// Undercuts: empty ring-shaped gaps hidden under the skin. Per slice up to GAP_SLOTS
// gaps [gapLo, gapHi] (radius, cm), ascending, strictly between bore and outer radius.
// A slot with gapHi = 0 is empty. profileRadii stays the outermost solid radius.
export const GAP_SLOTS = 3;
export const gapLo = Array.from({ length: GAP_SLOTS }, () => new Float32Array(SLICES));
export const gapHi = Array.from({ length: GAP_SLOTS }, () => new Float32Array(SLICES));
const MIN_WALL = 0.04;                              // thinner walls break away (cm)

const ARRAYS = {
  outer: profileRadii, inner: innerRadii, rough: roughness, heat, knurl, thread, threadIn,
  ...Object.fromEntries(gapLo.map((a, k) => [`gapLo${k}`, a])),
  ...Object.fromEntries(gapHi.map((a, k) => [`gapHi${k}`, a]))
};

export function hasGaps(i) {
  return gapHi[0][i] > 0;
}

function gapsOf(i) {
  const gaps = [];
  for (let k = 0; k < GAP_SLOTS && gapHi[k][i] > 0; k++) gaps.push([gapLo[k][i], gapHi[k][i]]);
  return gaps;
}

/** Solid radial ranges [[lo, hi], ...] of slice i, from the centre outwards. */
export function solidIntervals(i) {
  const out = [];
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
  writeGaps(i, [...gapsOf(i), [lo, hi]]);
}

/** Removes rings that no longer hang on to anything. Returns true if one fell off. */
export function dropLooseRings() {
  let any = false;
  for (let i = 0; i <= stock.end && !any; i++) any = hasGaps(i);
  if (!any) return false;
  const slices = [];
  for (let i = 0; i <= stock.end; i++) slices.push(solidIntervals(i).map(([lo, hi]) => ({ i, lo, hi, held: false })));
  const queue = slices.filter((s) => s.length).map((s) => s[0]);    // the core holds
  for (const n of queue) n.held = true;
  while (queue.length) {
    const n = queue.pop();
    for (const j of [n.i - 1, n.i + 1]) {
      for (const m of slices[j] ?? []) {
        if (m.held || Math.min(n.hi, m.hi) - Math.max(n.lo, m.lo) <= 1e-4) continue;
        m.held = true;
        queue.push(m);
      }
    }
  }
  let dropped = false;
  for (const list of slices) {
    for (const n of list) {
      if (n.held) continue;
      removeRange(n.i, n.lo, n.hi + 1e-4);
      dropped = true;
    }
  }
  return dropped;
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
  stock.dia = state.stockDia;
  stock.len = stock.blankLen = state.stockLen;
  stock.shape = state.blankShape;
  stock.end = SEGMENTS;
  for (const a of Object.values(ARRAYS)) a.fill(0);
  profileRadii.fill(stock.dia * 0.5);
  innerRadii.fill(kit.blankInnerRadius(stock.shape, stock.dia * 0.5));
  roughness.fill(blankRoughness());
}

/** Drops every slice after `end` (facing, parting off). */
export function truncateAt(end) {
  stock.end = end;
  stock.len = end * getSliceSpacing();
  for (const a of Object.values(ARRAYS)) a.fill(0, end + 1);
}

export function snapshot() {
  const s = { length: stock.len, end: stock.end };
  for (const [k, a] of Object.entries(ARRAYS)) s[k] = a;
  return s;   // the undo stack copies on push
}

export function restore(s) {
  for (const [k, a] of Object.entries(ARRAYS)) if (s[k]) a.set(s[k]);
  stock.end = s.end;
  stock.len = s.length;
}

/**
 * Loads saved arrays (any slice count, covering `length` cm) by resampling.
 * The caller has already set state.material.
 */
export function loadProfile(data, { dia, shape }) {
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
}
