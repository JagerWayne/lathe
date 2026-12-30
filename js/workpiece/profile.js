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

const ARRAYS = {
  outer: profileRadii, inner: innerRadii, rough: roughness, heat, knurl, thread, threadIn
};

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
    const smooth = k === 'outer' || k === 'inner' || k === 'rough' || k === 'heat';
    for (let i = 0; i < SLICES; i++) {
      const f = (i / SEGMENTS) * (n - 1);
      const lo = Math.floor(f);
      const hi = Math.min(n - 1, lo + 1);
      a[i] = smooth ? src[lo] + (src[hi] - src[lo]) * (f - lo) : src[Math.round(f)];
    }
  }
}
