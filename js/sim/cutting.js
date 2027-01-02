// Material removal: swept tool paths (outside and bore), sanding, knurling,
// drilling and cutting off.
import { CONFIG } from '../config.js';
import { stopRadius, keepAbove } from '../modules/finger.js';
import { SLICES, MIN_CUT_RPM, CHUCK_FACE_X, SPINDLE_Y } from '../constants.js';
import { state, stock, getToolWorldX } from '../state.js';
import {
  profileRadii, innerRadii, roughness, heat, knurl, thread, threadIn, sandGrit, sandOff, getSliceSpacing, truncateAt, blankLimit,
  removeRange, normalizeSlice, dropLooseRings, topBelow, isMilled, minOuter, maxWall, commitSlices
} from '../workpiece/profile.js';
import { markWorkpieceDirty } from '../workpiece/mesh.js';
import { dropPiece } from '../workpiece/offcuts.js';
import { chuckEnvelope } from '../machine/spindle.js';
import { getDrill, getTailTipWorldX } from '../machine/tailstock.js';
import { kit, materialDef, isWood } from '../kit.js';
import { chips } from './chips.js';
import { events } from '../events.js';
import { beginEdit, groupEdits } from './history.js';
import { strokeRoom } from './path-geom.js';
import { getMountedToolSpec, getChiselSpec, forEachToolSlice } from './tools.js';
import { millStep, resetMill } from './milling.js';
import { nextGrit, isPrepared, sandSlice, sandRadius, level, progress, advice } from './sanding.js';

const rates = CONFIG.physics.cutting;
const { finish, sanding, heat: heatCfg, chatter: chatterCfg, knurl: knurlCfg, feed: feedCfg } = CONFIG.physics;
const { parting } = CONFIG.machine;
const EPS = 0.0008;

// ---- Swept-path bookkeeping -------------------------------------------------
const sweepTarget = new Float32Array(SLICES);   // lowest radius the edge reached
const sweepUpper = new Float32Array(SLICES);    // highest radius the tool body reached
const pendingUpper = new Float32Array(SLICES);  // the same, while the depth limit still lags behind
let prevMounted = null;                         // tool tip last frame
let prevManual = null;
let manualStrokePending = false;
let strokeStart = null;                         // radii when the hand stroke began; null between strokes
let warnedStopped = false;                      // one message per stroke
let chipTimer = 0;
let lastContact = null;                         // { i, r } of this frame's deepest cut

export function resetCutSweep() {
  prevMounted = null;
  prevManual = null;
  pendingUpper.fill(0);
  resetMill();
}

/** Slices under the workholding cannot be reached. */
const firstFree = () => (chuckEnvelope.reach > 0 ? Math.floor(chuckEnvelope.reach / getSliceSpacing()) + 1 : 0);

const surfaceSpeed = (r) => kit.surfaceSpeed(r * 20, state.currentRPM);

// Set while a program runs: its feed (mm/rev) and thread lead (cm). The programmed
// cut is then removed in full, so a deep cut raises the load instead of leaving stock.
let program = null;
export function setProgramCut(cut) {
  program = cut;
}

/** Feed in mm/rev used for finish and load. */
export function feedPerRev() {
  if (program) return program.feed;
  if (state.threading.engaged) return state.threading.pitch;
  return state.feed.dir ? state.feed.rate : feedCfg.defaultRate;
}

function finishFor(base, radius, depthMm, feed) {
  const def = materialDef(state.material);
  let r = base + Math.max(0, feed - 0.1) * finish.feedPenalty;
  const vc = surfaceSpeed(radius);
  if (vc < def.vc[0]) r += finish.slowSpeedPenalty * (1 - vc / def.vc[0]);   // tear-out
  if (depthMm > def.maxDOC) r += finish.overDocPenalty;
  r += state.chatter > chatterCfg.threshold ? state.chatter * 0.4 : 0;
  return Math.min(1, Math.max(0, r));
}

function addHeat(i, radius, depthMm, dt) {
  const def = materialDef(state.material);
  const over = surfaceSpeed(radius) / def.vc[1] - 1;
  const deep = depthMm / def.maxDOC - 1;
  const excess = Math.max(0, over) + Math.max(0, deep);
  if (excess <= 0 || def.materialClass === 'metal-nonferrous') return;
  const cool = state.coolant ? heatCfg.coolantFactor : 1;
  heat[i] = Math.min(1, heat[i] + excess * heatCfg.gainPerSecond * cool * Math.max(dt, 0.016) * 4);
}

const isCutThrough = (i, slack = 0) => profileRadii[i] <= parting.severRadius + slack ||
  (innerRadii[i] > 0 && maxWall(i) <= parting.severWall + slack);   // thickest wall over all angles

/** Cut off everything right of the first slice with no wall left. */
export function severIfThrough(lo, hi) {
  const spacing = getSliceSpacing();
  for (let i = Math.max(1, firstFree(), lo); i <= Math.min(stock.end, hi); i++) {
    if (!isCutThrough(i)) continue;
    const end = i - 1;
    let start = i;
    // The rest of the slot goes with the waste, also slices a hair short of the limit (the
    // last step was under EPS there); else the piece drags a striped tail of them along
    while (start < stock.end && isCutThrough(start, 2 * EPS)) start++;
    const length = (stock.end - start) * spacing;
    if (length >= parting.minPieceLength) {
      dropPiece(start, stock.end);
      events.notify(`Parted off: ${(length * 10).toFixed(1)} mm piece`);
    }
    truncateAt(Math.max(1, end));
    markWorkpieceDirty();
    events.stockChanged();
    return;
  }
}

/**
 * Call after a batch of removeAt() on slices lo..hi: refreshes them, redraws, lets
 * loose parts fall and parts off where nothing holds.
 */
export function finishRemoval(lo, hi) {
  commitSlices();
  markWorkpieceDirty(lo, hi);
  const fell = dropLooseRings();
  if (fell) markWorkpieceDirty();
  severIfThrough(fell ? 0 : lo, fell ? stock.end : hi);
}

/**
 * Cuts along the segment (x0,z0)->(x1,z1) in world coordinates. Each slice's
 * target radius is found first; the depth limit is applied once.
 * opts: { profile, internal, maxStep, finish, dt, thread, startR, maxDepth } (the last two: hand strokes)
 */
function applyCutting(x0, z0, x1, z1, opts) {
  const { profile, internal, maxStep, dt } = opts;
  const spacing = getSliceSpacing();
  const steps = Math.min(3000, Math.max(1, Math.ceil(Math.max(Math.abs(x1 - x0), Math.abs(z1 - z0)) / spacing)));
  const first = firstFree();
  sweepTarget.fill(internal ? -Infinity : Infinity);
  sweepUpper.fill(-Infinity);
  let lo = SLICES;
  let hi = -1;
  for (let n = 0; n <= steps; n++) {
    const t = n / steps;
    const localX = x0 + (x1 - x0) * t - CHUCK_FACE_X;
    const tipR = z0 + (z1 - z0) * t;
    forEachToolSlice(profile, localX, tipR, spacing, first, stock.end, (i, r, upper) => {
      if (internal ? r > sweepTarget[i] : r < sweepTarget[i]) sweepTarget[i] = r;
      if (upper > sweepUpper[i]) sweepUpper[i] = upper;
      if (i < lo) lo = i;
      if (i > hi) hi = i;
    });
  }
  if (hi < 0) return;

  const material = materialDef(state.material);
  const rpmFactor = Math.min(rates.maxRpmFactor, Math.abs(state.currentRPM) / rates.referenceRpm);
  const stepLimit = program ? Infinity : maxStep * rpmFactor * material.rate * Math.min(dt * rates.passesPerSecond, 1.0);
  const feed = feedPerRev();
  let removedMax = 0;
  for (let i = lo; i <= hi; i++) {
    const target = sweepTarget[i];
    if (!Number.isFinite(target)) continue;
    const arr = internal ? innerRadii : profileRadii;
    // A swivelled tool may only reach part way out: what is above it stays as a lip
    let upper = internal ? Infinity : sweepUpper[i];
    if (pendingUpper[i] > target) upper = Math.max(upper, pendingUpper[i]);
    pendingUpper[i] = 0;
    const from = internal ? arr[i] : topBelow(i, upper);
    const under = !internal && from < profileRadii[i];
    let want = internal ? Math.min(target, profileRadii[i] - parting.minBoreWall) : Math.max(opts.floor ?? 0, target);
    const room = opts.startR ? strokeRoom(from, opts.startR[i], opts.maxDepth) : Infinity;
    if (!internal) want = Math.max(want, from - room);
    // Only the part of a flat/bark blank that reaches this radius is really cut
    // A bar whose tip is outside the work is not in the bore at all
    if (internal && (innerRadii[i] <= 0 || target >= profileRadii[i])) continue;
    if (internal ? want <= from + EPS : want >= from - EPS) continue;
    if (!program && state.chatter > chatterCfg.threshold) {   // a program cuts to size
      const wave = 1 + Math.sin((i * spacing * Math.PI * 2) / chatterCfg.wavelengthCm);
      want += (internal ? -1 : 1) * wave * chatterCfg.rippleCm * state.chatter;
    }
    const depth = Math.abs(from - want);
    if (depth < EPS) continue;
    beginEdit();
    const amount = Math.min(depth, Math.max(stepLimit, EPS), room);   // room: chatter must not go past it
    if (amount < depth && Number.isFinite(upper)) pendingUpper[i] = upper;
    const radius = internal ? from + amount : from - amount;
    const ring = isMilled(i);
    if (ring) {
      // Turning a milled slice: the same radial range goes at every angle
      const through = !internal && want <= parting.severRadius && radius <= parting.severRadius;
      if (internal) removeRange(i, 0, radius);
      else removeRange(i, through ? 0 : radius, under ? upper : Infinity);
    } else if (under) {
      removeRange(i, radius, upper);
      // Nothing left at the centre: the slice is cut through, lip or not
      if (innerRadii[i] <= 0 && want <= parting.severRadius && radius <= parting.severRadius) profileRadii[i] = 0;
    } else {
      arr[i] = radius;
      if (!internal && arr[i] < parting.severRadius && want <= parting.severRadius) arr[i] = 0;
    }
    normalizeSlice(i);
    const depthMm = depth * 10;
    const cutR = under || ring ? radius : arr[i];
    state.engagement = Math.max(state.engagement, depthMm);
    roughness[i] = finishFor(opts.finish, cutR, depthMm, feed);
    addHeat(i, cutR, depthMm, dt);
    if (!under && !ring) {                      // the skin above an undercut keeps its marks
      knurl[i] = 0;
      (internal ? threadIn : thread)[i] = opts.thread || 0;
      if (!internal) sandGrit[i] = sandOff[i] = 0;
    }
    markWorkpieceDirty(i);
    if (amount > removedMax) {
      removedMax = amount;
      lastContact = { i, r: cutR };
    }
  }
  state.lastDOC = Math.max(state.lastDOC, removedMax * 10);

  // A thread tool on the half-nut marks its helix even on a spring pass
  if (opts.thread) {
    for (let i = lo; i <= hi; i++) {
      const r = internal ? innerRadii[i] : profileRadii[i];
      if (!isMilled(i) && Math.abs(sweepTarget[i] - r) < 0.02) (internal ? threadIn : thread)[i] = opts.thread;
    }
    if (hi >= lo) markWorkpieceDirty(lo, hi);
  }
  if (removedMax > 0) {
    const fell = dropLooseRings();
    if (fell) markWorkpieceDirty();
    if (!internal) severIfThrough(fell ? 0 : lo, fell ? stock.end : hi);
  }
}

let warned = -Infinity;

/** "Sanded to 400, 60% of the part" and the grit to use next. */
export function sandingStatus() {
  const text = CONFIG.ui.sanding;
  const levels = [];
  let roughest = 0;
  for (let i = firstFree(); i <= stock.end; i++) {
    if (profileRadii[i] <= 0) continue;
    levels.push(level(sanding, roughness[i], sandGrit[i]));
    roughest = Math.max(roughest, roughness[i]);
  }
  const { top, percent } = progress(sanding, levels);
  if (top < 0) {
    const first = sanding.grits[nextGrit(sanding, roughest)];
    return first ? text.none.replace('{next}', first.label) : '';
  }
  const grit = sanding.grits[top];
  const done = (grit.removal ? text.done.replace('{grit}', grit.label) : text.waxed).replace('{percent}', percent);
  const { keep, next } = advice(sanding, top, percent, roughest);
  if (keep !== undefined) return done + text.keepGoing.replace('{grit}', grit.label);
  return next === null ? done : done + text.next.replace('{next}', sanding.grits[next].label);
}

/** Sandpaper smooths the surface; knurl and spiral wheels press a texture into it. */
function applySurface(from, to, profile, dt, kind, code = 2) {
  const spacing = getSliceSpacing();
  const k = Math.max(0, sanding.grits.findIndex((g) => g.id === state.grit));
  const grit = sanding.grits[k];
  let slices = 0, unready = 0, need = k;
  const rpmFactor = Math.min(rates.maxRpmFactor, Math.abs(state.currentRPM) / rates.referenceRpm);
  // Every slice passed over since the last frame, each treated once
  const swept = new Set();
  const steps = Math.max(1, Math.ceil(Math.max(Math.abs(to.x - from.x), Math.abs(to.z - from.z)) / spacing));
  for (let n = 0; n <= steps; n++) {
    const z = from.z + ((to.z - from.z) * n) / steps;
    forEachToolSlice(profile, from.x + ((to.x - from.x) * n) / steps - CHUCK_FACE_X, z, spacing, firstFree(), stock.end, (i) => {
      const r = profileRadii[i];
      if (kind === 'sand' ? z <= r + rates.sandpaperReach : !isMilled(i) && z <= r + 0.02 && r - z <= knurlCfg.maxPressCm) swept.add(i);
    });
  }
  let touched = false;
  for (const i of [...swept].sort((a, b) => a - b)) {
    const r = profileRadii[i];
    beginEdit();
    if (kind === 'sand') {
      if (i > 0 && i < stock.end && grit.removal > 0 && !isMilled(i)) {   // milled: finish only
        const near = (j) => (isMilled(j) ? r : profileRadii[j]);
        const avg = (near(i - 1) + r + near(i + 1)) / 3;
        profileRadii[i] = keepAbove(
          sandRadius(sanding, r, r + (avg - r) * 0.5 - grit.removal * rpmFactor * dt * 6, sandOff[i]), r, stopRadius(state.stopDiaMm));
        sandOff[i] += r - profileRadii[i];
        normalizeSlice(i);
      }
      // Coarser than the surface scratches it, finer polishes toward the grit
      slices++;
      if (!isPrepared(sanding, k, roughness[i])) {
        unready++;
        need = Math.min(need, nextGrit(sanding, roughness[i]));
      }
      const next = sandSlice(sanding, k, roughness[i], sandGrit[i], Math.min(1, dt * 3 * rpmFactor));
      roughness[i] = next.rough;
      sandGrit[i] = next.mark;
      knurl[i] = 0;
    } else {
      knurl[i] = code;
      sandGrit[i] = 0;
    }
    touched = true;
    markWorkpieceDirty(i);
    lastContact = { i, r: profileRadii[i] };
  }
  // Sanding is not a cut: no engagement, so no load and no cutting sound
  if (touched && kind === 'sand') state.sanding = state.grit;
  else if (touched) state.engagement = Math.max(state.engagement, 0.4);
  if (unready > slices / 2 && performance.now() - warned > 4000) {
    warned = performance.now();
    events.notify(CONFIG.ui.sanding.tooFine
      .replace('{grit}', grit.label).replace('{need}', sanding.grits[need].label));
  }
  return touched;
}

/** Bore radius a drill leaves `d` cm behind its point. */
function drillRadiusAt(profile, d) {
  const R = profile.radiusMm;
  for (let k = 24; k > 0; k--) {
    const r = (R * k) / 24;
    if (profile.edgeOffset(r) <= d * 10) return r / 10;
  }
  return 0;
}

export function drillAllowed() {
  return state.tailTool !== 'forstner' || isWood(state.material);
}

function updateDrilling() {
  const drill = getDrill();
  if (!drill || !drillAllowed()) return;
  const spacing = getSliceSpacing();
  const tip = getTailTipWorldX() - CHUCK_FACE_X;
  const depth = drill.lengthMm / 10;
  let cut = 0;
  for (let i = Math.max(firstFree(), Math.ceil(tip / spacing)); i <= stock.end; i++) {
    const d = i * spacing - tip;
    if (d > depth) break;
    const r = Math.min(drillRadiusAt(drill.profile, d), profileRadii[i] - parting.minBoreWall);
    if (r <= innerRadii[i] + EPS) continue;
    beginEdit();
    cut = Math.max(cut, r - innerRadii[i]);
    if (isMilled(i)) removeRange(i, 0, r);
    else innerRadii[i] = r;
    normalizeSlice(i);
    roughness[i] = Math.max(roughness[i], finish.boreRoughness);
    threadIn[i] = 0;
    lastContact = { i, r };
    markWorkpieceDirty(i);
  }
  if (cut > 0) {
    if (dropLooseRings()) markWorkpieceDirty();
    state.engagement = Math.max(state.engagement, Math.min(cut * 10, drill.diaMm / 2));
    state.lastDOC = Math.max(state.lastDOC, cut * 10);
  }
}

function emitChips(dt, dust) {
  chipTimer -= dt;
  if (!lastContact || chipTimer > 0) return;
  chipTimer = rates.chipInterval;
  const { i, r } = lastContact;
  state.sparking = kit.shouldSpark({
    materialId: state.material, diaMm: r * 20, rpm: state.currentRPM, doc_mm: state.engagement
  }) && !state.coolant;
  chips.spawn(CHUCK_FACE_X + i * getSliceSpacing(), SPINDLE_Y, Math.max(0.2, r), rates.chipsPerFrame,
    state.material, state.spindleMode === 'mill' ? state.live.rpm : state.currentRPM, state.direction,
    { dust, sparks: state.sparking, heat: heat[i] });
}

export function updateCutting(dt) {
  state.lastDOC = 0;
  lastContact = null;
  state.sanding = '';
  const spinning = Math.abs(state.currentRPM) >= MIN_CUT_RPM;
  let dust = false;
  if (state.carvingMode === 'mounted') {
    const tool = getMountedToolSpec();
    const now = { x: getToolWorldX(), z: state.carriageZ, c: state.cAngle };
    const from = prevMounted || now;
    if (tool.live) {
      const at = (p) => ({ x: p.x - CHUCK_FACE_X, h: p.z, c: p.c });
      lastContact = millStep(at(from), at(now), dt);
    } else if (spinning) {
      if (tool.knurl) {
        applySurface(now, now, tool.profile, dt, 'knurl', tool.size ?? 1);
      } else {
        applyCutting(from.x, from.z, now.x, now.z, {
          profile: tool.profile, internal: tool.internal, maxStep: tool.maxStep, finish: tool.finish, dt,
          thread: !tool.threading ? 0 : program ? program.thread : state.threading.engaged ? state.threading.pitch / 10 : 0
        });
      }
    }
    prevMounted = now;
    prevManual = null;
  } else {
    prevMounted = null;
    if (strokeStart && (state.isManualDragging || manualStrokePending)) {
      const tool = getChiselSpec();
      const now = { x: state.manualWorldX, z: state.manualWorldZ };
      const from = prevManual || now;
      if (spinning) {
        if (tool.abrasive) {
          applySurface(from, now, tool.profile, dt, 'sand');
          dust = true;
        } else if (tool.texture) {
          applySurface(from, now, tool.profile, dt, 'spiral');
          dust = true;
        } else {
          applyCutting(from.x, from.z, now.x, now.z, {
            profile: tool.profile, internal: false, maxStep: state.chiselDepthMm * 0.1, finish: tool.finish, dt,
            startR: strokeStart, maxDepth: state.chiselDepthMm * 0.1,
            floor: stopRadius(state.stopDiaMm)
          });
        }
      }
      else if (!warnedStopped && (now.x !== from.x || now.z !== from.z)) {
        warnedStopped = true;
        events.notify(CONFIG.ui.text.handStopped);
      }
      prevManual = state.isManualDragging ? now : null;
      manualStrokePending = false;
    } else {
      prevManual = null;
    }
  }
  if (spinning) updateDrilling();
  if (!state.isManualDragging) closeStroke();   // after the last segment was cut

  // Turning a flat or bark blank: the tool only touches part of each revolution
  if (lastContact && state.spindleMode !== 'mill') {
    const { i, r } = lastContact;
    let min = Infinity;
    for (let k = 0; k < 8; k++) min = Math.min(min, blankLimit((k * Math.PI) / 4 + 0.1, i * getSliceSpacing()));
    // ...and so it does on a milled slice where some angles lie below the cut
    state.interrupted = isMilled(i) ? minOuter(i) < r - 0.005 : r > min + 0.01;
  }
  emitChips(dt, dust);
  return lastContact;
}

/** Call when a new manual stroke begins, so it is never joined to the previous one. */
export function beginManualSweep() {
  prevManual = null;
  manualStrokePending = true;
  warnedStopped = false;
  strokeStart = Float32Array.from(profileRadii);
  groupEdits(true);                            // one stroke, one undo step
}
function closeStroke() {
  if (!strokeStart) return;                    // leaves a program's own group alone
  strokeStart = null;
  groupEdits(false);
}
/** Cut up to the last pointer position on the next frame, even if already released. */
export function flushManualSweep() {
  manualStrokePending = true;
}
export function cancelManualSweep() {
  manualStrokePending = false;
  state.isManualDragging = false;
  closeStroke();
}
