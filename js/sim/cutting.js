// Swept-path material removal from the previous to the current tool position.
import { CONFIG } from '../config.js';
import { SLICES, SEGMENTS, MIN_CORE_RADIUS, MIN_CUT_RPM, CHUCK_FACE_X, SPINDLE_Y, JAW_DEPTH } from '../constants.js';
import { state, getToolWorldX } from '../state.js';
import { profileRadii, getSliceSpacing } from '../workpiece/profile.js';
import { markWorkpieceDirty } from '../workpiece/mesh.js';
import { spawnParticles } from '../particles.js';
import { getMountedToolSpec, getChiselShape, getCutHalfWidth, toolProfileRadius } from './tools.js';

const rates = CONFIG.physics.cutting;

// ---- Swept-path cutting ---------------------------------------------------
const sweepTarget = new Float32Array(SLICES);   // lowest desired radius this frame
let prevMounted = null;                         // { x, z } tool tip last frame
let prevManual = null;
let manualStrokePending = false;                // flush the last segment after release

export function resetCutSweep() {
  prevMounted = null;
  prevManual = null;
}

/**
 * Cuts along the segment (x0,z0)->(x1,z1) in world coordinates. Each slice's
 * lowest desired radius is found first; the depth limit is applied once.
 */
export function applyCutting(x0, z0, x1, z1, widthCm, shapeType, maxCutStep, dt) {
  state.lastDOC = 0;
  if (Math.abs(state.currentRPM) < MIN_CUT_RPM) return;

  const spacing = getSliceSpacing();
  const halfW = getCutHalfWidth(widthCm);
  const steps = Math.min(2000, Math.max(1, Math.ceil(Math.max(Math.abs(x1 - x0), Math.abs(z1 - z0)) / spacing)));
  // Material under the chuck jaws cannot be reached
  const firstFree = state.chuckType === '3jaw' ? Math.floor(JAW_DEPTH / spacing) + 1 : 0;

  sweepTarget.fill(Infinity);
  let lo = SLICES;
  let hi = -1;
  for (let n = 0; n <= steps; n++) {
    const t = n / steps;
    const localX = x0 + (x1 - x0) * t - CHUCK_FACE_X;
    const tipR = z0 + (z1 - z0) * t;
    const iMin = Math.max(firstFree, Math.floor((localX - halfW) / spacing));
    const iMax = Math.min(SEGMENTS, Math.ceil((localX + halfW) / spacing));
    for (let i = iMin; i <= iMax; i++) {
      const dx = Math.abs(i * spacing - localX);
      const r = shapeType === 'sand' ? tipR : toolProfileRadius(shapeType, tipR, dx, halfW);
      if (r < sweepTarget[i]) sweepTarget[i] = r;
      if (i < lo) lo = i;
      if (i > hi) hi = i;
    }
  }
  if (hi < 0) return;

  let removedMax = 0;
  let removedAt = 0;
  const rpmFactor = Math.min(rates.maxRpmFactor, Math.abs(state.currentRPM) / rates.referenceRpm);
  const material = CONFIG.physics.materials[state.material];
  const stepLimit = maxCutStep * rpmFactor * material.cutRate * Math.min(dt * rates.passesPerSecond, 1.0);
  const remove = (i, newR) => {
    const delta = profileRadii[i] - newR;
    profileRadii[i] = newR;
    markWorkpieceDirty();
    if (Math.abs(delta) > removedMax) {
      removedMax = Math.abs(delta);
      removedAt = i;
    }
  };

  if (shapeType === 'sand') {
    // Sandpaper smooths and gently reduces surface roughness
    for (let i = Math.max(1, lo); i <= Math.min(SLICES - 2, hi); i++) {
      if (sweepTarget[i] <= profileRadii[i] + rates.sandpaperReach) {
        const avg = (profileRadii[i - 1] + profileRadii[i] + profileRadii[i + 1]) / 3;
        const smoothed = Math.max(MIN_CORE_RADIUS, avg - rates.sandpaperRemovalPerPass * rpmFactor);
        if (Math.abs(profileRadii[i] - smoothed) > 0.0005) remove(i, smoothed);
      }
    }
  } else {
    for (let i = lo; i <= hi; i++) {
      const desiredR = sweepTarget[i];
      if (profileRadii[i] > desiredR + 0.002) {
        remove(i, profileRadii[i] - Math.min(profileRadii[i] - desiredR, stepLimit));
      }
    }
  }

  state.lastDOC = removedMax * 10; // mm
  if (removedMax > 0.001) {
    spawnParticles(CHUCK_FACE_X + removedAt * spacing, SPINDLE_Y, Math.max(0.4, profileRadii[removedAt]),
      material.chipsPerFrame, state.material === 'metal');
  }
}

export function updateCutting(dt) {
  if (state.carvingMode === 'mounted') {
    const tool = getMountedToolSpec();
    const now = { x: getToolWorldX(), z: state.carriageZ };
    const from = prevMounted || now;
    applyCutting(from.x, from.z, now.x, now.z, tool.width, tool.shape, tool.maxStep, dt);
    prevMounted = now;
    prevManual = null;
    return;
  }
  prevMounted = null;
  if (state.isManualDragging || manualStrokePending) {
    const now = { x: state.manualWorldX, z: state.manualWorldZ };
    const from = prevManual || now;
    applyCutting(from.x, from.z, now.x, now.z,
      state.chiselWidthMm * 0.1, getChiselShape(), state.chiselDepthMm * 0.1, dt);
    prevManual = state.isManualDragging ? now : null;
    manualStrokePending = false;
  } else {
    prevManual = null;
    state.lastDOC = 0;
  }
}

/** Call when a new manual stroke begins, so it is never joined to the previous one. */
export function beginManualSweep() {
  prevManual = null;
  manualStrokePending = true;
}
/** Cut up to the last pointer position on the next frame, even if already released. */
export function flushManualSweep() {
  manualStrokePending = true;
}
export function cancelManualSweep() {
  manualStrokePending = false;
}
