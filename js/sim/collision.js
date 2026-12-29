// Collision model, path checking and recovery.
// A "pose" is every user-movable position: carriageX, carriageZ, tailstockSlide, quillExt.
import * as THREE from 'three';
import { CONFIG } from '../config.js';
import {
  CHUCK_FACE_X, MIN_CUT_RPM, SADDLE_HALF_W, TOOLPOST_HALF_W, CROSS_SLIDE_HALF_W
} from '../constants.js';
import { state, stock, getTailstockWorldX } from '../state.js';
import { events } from '../events.js';
import { matRed, matYellow, matSteel, matAnodized } from '../scene/surfaces.js';
import { chuckEnvelope } from '../machine/spindle.js';
import { getDrill, getTailTipWorldX } from '../machine/tailstock.js';
import { profileRadii, innerRadii, getSliceSpacing } from '../workpiece/profile.js';
import { getMountedToolSpec, forEachToolSlice } from './tools.js';
import { resetCutSweep, drillAllowed } from './cutting.js';

const { safety, tailstock: tail, travel, boring, steadyRest: rest } = CONFIG.machine;
const setback = CONFIG.machine.carriage.toolpostSetback;
const saddleInner = CONFIG.machine.carriage.saddleInnerRadius;
const flash = CONFIG.appearance.collisionFlash;
const { maxPressCm } = CONFIG.physics.knurl;

export const readPose = () => ({
  carriageX: state.carriageX,
  carriageZ: state.carriageZ,
  tailstockSlide: state.tailstockSlide,
  quillExt: state.quillExt
});
const writePose = (p) => Object.assign(state, p);
let safePose = readPose();                     // last accepted pose

export function getSpindleDemandRPM() {
  const locked = state.interlock && state.guardOpen;
  if (!state.powerOn || state.estop || locked) return 0;
  return Math.min(state.targetRPM, CONFIG.machine.gears[state.gear].maxRpm) * state.direction;
}
export function isSpindleStopped() {
  // Passing through zero while reversing is not "stopped"
  return Math.abs(state.currentRPM) < MIN_CUT_RPM && Math.abs(getSpindleDemandRPM()) < MIN_CUT_RPM;
}

/** Largest radius of the stock between two local X positions (-1 if none). */
function maxRadiusBetween(a, b) {
  const sp = getSliceSpacing();
  let r = -1;
  const hi = Math.min(stock.end, Math.floor(b / sp));
  for (let i = Math.max(0, Math.ceil(a / sp)); i <= hi; i++) r = Math.max(r, profileRadii[i]);
  return r;
}

/** Radius of whatever sticks out of the tailstock at world x; -1 if left of its point. */
function tailstockRadiusAt(x, pose) {
  const tip = getTailTipWorldX(pose.tailstockSlide, pose.quillExt);
  if (x < tip) return -1;
  if (x >= getTailstockWorldX(pose.tailstockSlide) - 0.4) return tail.housingRadius;
  const drill = getDrill();
  if (drill) {
    const chuckAt = tip + (CONFIG.tools.drillChuck.frontX - drill.tipX);
    return x < chuckAt ? drill.diaMm / 20 : CONFIG.tools.drillChuck.keyRingRadius;
  }
  return x < tip + tail.coneLength ? tail.coneRadius * (x - tip) / tail.coneLength : tail.barrelRadius;
}

function hitsChuck(leftX, innerR) {
  const c = chuckEnvelope;
  return (leftX < CHUCK_FACE_X + safety.chuckClearance && innerR < c.bodyRadius) ||
         (c.reach > 0 && leftX < CHUCK_FACE_X + c.reach + 0.05 && innerR < c.radius + 0.05);
}

/** True if the mounted tool's cutting edge is inside the material by more than `tolerance`. */
export function toolOverlapsStock(pose, tolerance) {
  const tool = getMountedToolSpec();
  let hit = false;
  forEachToolSlice(tool.profile, pose.carriageX, pose.carriageZ, getSliceSpacing(), 0, stock.end, (i, r) => {
    const over = tool.internal
      ? Math.min(r, profileRadii[i]) - innerRadii[i]
      : profileRadii[i] - Math.max(r, innerRadii[i]);
    if (over > tolerance) hit = true;
  });
  return hit;
}

/** A boring bar must fit inside an existing hole and take a modest bite. */
function barCollision(pose, tool) {
  const sp = getSliceSpacing();
  const tip = pose.carriageX;
  const lo = Math.max(0, Math.ceil(tip / sp));
  const hi = Math.min(stock.end, Math.floor((tip + tool.profile.xMax / 10) / sp));
  for (let i = lo; i <= hi; i++) {
    const dx = (i * sp - tip) * 10;
    const edge = pose.carriageZ + tool.profile.edgeOffset(dx) / 10;
    if (profileRadii[i] <= pose.carriageZ - tool.bodyLow) continue;   // bar is outside the work
    if (innerRadii[i] < boring.minBoreRadius) return 'The bar hit solid material. Drill the hole (or deeper) first.';
    if (edge > innerRadii[i] + boring.maxRadialBite) return 'Bite too deep for the boring bar (or it hit the end face).';
  }
  return null;
}

/** null when clear, else { kind, part, title, msg, mat } */
export function getCollision(pose) {
  const hit = (kind, part, title, msg, mat) => ({ kind, part, title, msg, mat });
  const mounted = state.carvingMode === 'mounted';
  const tailX = getTailstockWorldX(pose.tailstockSlide);
  const stockEndX = CHUCK_FACE_X + stock.len;
  const tip = getTailTipWorldX(pose.tailstockSlide, pose.quillExt);
  const drill = getDrill();
  const end = stock.end;

  if (!drill) {
    // Live center driven into the stock end (a large enough bore lets it in)
    if (tip < stockEndX - tail.centerSeatDepth && profileRadii[end] > 0.2 && innerRadii[end] < tail.coneRadius) {
      return hit('quill', 'quill', 'TAILSTOCK ↔ WORKPIECE', 'Live center driven into the workpiece.', matYellow);
    }
  } else if (tip < stockEndX - 0.02) {
    if (tip < CHUCK_FACE_X + 0.1) return hit('quill', 'quill', 'DRILL ↔ CHUCK', 'Drill went right through into the chuck.', matSteel);
    if (!drillAllowed()) return hit('quill', 'quill', 'WRONG BIT', 'The Forstner bit is for wood only.', matYellow);
    if (isSpindleStopped()) return hit('quill', 'quill', 'NON-SPINNING CONTACT', 'Start the spindle before drilling.', matAnodized);
    const chuckAt = tip + (CONFIG.tools.drillChuck.frontX - drill.tipX);
    if (chuckAt < stockEndX + 0.05 && innerRadii[end] < CONFIG.tools.drillChuck.bodyRadius) {
      return hit('quill', 'quill', 'DRILL CHUCK ↔ WORKPIECE', 'Bit is at full depth.', matSteel);
    }
  }
  if (state.steadyRest.on) {
    const restX = CHUCK_FACE_X + state.steadyRest.pos;
    if (tailX < restX + rest.halfWidth || tip < restX + rest.halfWidth) {
      return hit('quill', 'quill', 'TAILSTOCK ↔ STEADY REST', 'Tailstock hit the steady rest.', matYellow);
    }
  }
  if (!mounted) return null;   // the carriage is taken off for hand turning

  const tool = getMountedToolSpec();
  const toolX = CHUCK_FACE_X + pose.carriageX;
  const postX = toolX + tool.postOffset;
  const tipR = pose.carriageZ;
  const extra = tool.reach - setback;

  const saddleL = postX - SADDLE_HALF_W;
  if (saddleL < safety.headstockFaceX) {
    return hit('headstock', 'saddle', 'CARRIAGE ↔ HEADSTOCK', 'Carriage saddle hit headstock body.', matRed);
  }
  if (chuckEnvelope.reach > 0 && saddleL < CHUCK_FACE_X + chuckEnvelope.reach && chuckEnvelope.radius > saddleInner) {
    return hit('chuck', 'saddle', 'CARRIAGE ↔ CHUCK JAWS', 'Saddle hit the jaws holding this large blank.', matSteel);
  }
  if (postX + SADDLE_HALF_W > tailX - 0.05) {
    return hit('tailstock', 'saddle', 'CARRIAGE ↔ TAILSTOCK', 'Carriage collided with tailstock base.', matRed);
  }
  if (state.steadyRest.on) {
    const restL = state.steadyRest.pos - rest.halfWidth;
    const restR = state.steadyRest.pos + rest.halfWidth;
    const post = pose.carriageX + tool.postOffset;
    const overlaps = (a, b) => a < restR && b > restL;
    if (overlaps(post - SADDLE_HALF_W, post + SADDLE_HALF_W)) {
      return hit('rest', 'saddle', 'CARRIAGE ↔ STEADY REST', 'The carriage cannot pass the steady rest.', matSteel);
    }
  }

  const toolHalfW = Math.max(0.2, Math.min(1, tool.profile.widthMm / 20));
  if (!tool.internal && hitsChuck(toolX + tool.profile.xMin / 10, tipR)) {
    return hit('chuck', 'tool', 'TOOL ↔ CHUCK CRASH', 'Tool tip entered the chuck envelope.', matSteel);
  }
  if (tool.internal && hitsChuck(toolX, tipR)) {
    return hit('chuck', 'tool', 'BAR ↔ CHUCK CRASH', 'Boring bar reached the chuck.', matSteel);
  }
  if (hitsChuck(postX - TOOLPOST_HALF_W, tipR + tool.reach)) {
    return hit('chuck', 'toolpost', 'TOOLPOST ↔ CHUCK CRASH', 'Toolpost hit the spinning chuck.', matSteel);
  }

  const crossR = Math.hypot(1.25, tipR + 1.4 + extra);
  const parts = [
    ['toolpost', TOOLPOST_HALF_W, tipR + tool.reach, postX],
    ['cross-slide', CROSS_SLIDE_HALF_W, crossR, postX]
  ];
  if (!tool.internal) parts.unshift(['tool', toolHalfW, tipR, toolX]);
  for (const [part, halfW, innerR, cx] of parts) {
    const r = tailstockRadiusAt(cx + halfW, pose);
    if (r >= 0 && innerR < r + safety.tailstockClearance) {
      return hit('tailstock', part, 'TOOL ↔ TAILSTOCK CRASH', `The ${part} hit the tailstock quill.`, matYellow);
    }
  }
  if (tool.internal) {
    const r = tailstockRadiusAt(toolX + tool.profile.xMax / 10, pose);
    if (r >= 0 && tipR - tool.bodyLow < r) {
      return hit('tailstock', 'tool', 'BAR ↔ TAILSTOCK CRASH', 'The boring bar hit the tailstock.', matYellow);
    }
  }

  // Toolpost and cross-slide against shoulders of the workpiece
  for (const [part, halfW, innerR, cx] of parts) {
    if (part === 'tool') continue;
    const local = cx - CHUCK_FACE_X;
    if (maxRadiusBetween(local - halfW, local + halfW) > innerR + 0.03) {
      return hit('shoulder', part, 'TOOLPOST ↔ SHOULDER', `The ${part} ran into the workpiece. Take shallower steps.`, matSteel);
    }
  }

  if (tool.internal) {
    const why = barCollision(pose, tool);
    if (why) return hit('bore', 'tool', 'BORING BAR CRASH', why, matSteel);
  }
  if (tool.knurl) {
    let deep = false;
    forEachToolSlice(tool.profile, pose.carriageX, tipR, getSliceSpacing(), 0, stock.end, (i, r) => {
      if (profileRadii[i] - r > maxPressCm + 0.005) deep = true;
    });
    if (deep) return hit('contact', 'tool', 'KNURL TOO DEEP', 'A knurl is pressed in lightly, not plunged.', matSteel);
  }
  // Feeding into a stopped workpiece
  if (isSpindleStopped() && toolOverlapsStock(pose, safety.stoppedFeedTolerance)) {
    return hit('contact', 'tool', 'NON-SPINNING CONTACT', 'Spindle is stopped! Start spindle before feeding tool.', matAnodized);
  }
  return null;
}

let collisionKind = null;
let flashTimer = 0;
let flashedMat = null;
let savedEmissive = 0;
export function raiseCollision(c) {
  // Latched: the same condition does not re-fire until cleared by Back Off
  const key = `${c.kind}:${c.part}`;
  if (collisionKind === 'stall:motor') return;   // keep the cause on screen
  if (state.collisionActive && collisionKind === key) return;
  state.collisionActive = true;
  collisionKind = key;

  document.getElementById('toast-title').textContent = c.title;
  document.getElementById('toast-msg').textContent = c.msg;
  document.getElementById('collision-toast').classList.add('show');

  if (navigator.vibrate) navigator.vibrate(flash.vibrateMs);
  events.halted();

  if (c.mat && c.mat.emissive) {
    if (flashedMat) flashedMat.emissive.setHex(savedEmissive);
    flashedMat = c.mat;
    savedEmissive = c.mat.emissive.getHex();
    flashedMat.emissive.set(flash.color);
    flashTimer = flash.seconds;
  }
}

export function clearCollisionToast() {
  state.collisionActive = false;
  collisionKind = null;
  document.getElementById('collision-toast').classList.remove('show');
}

/**
 * Runs every frame and after every input. Walks from the last accepted pose to
 * the requested one (so fast drags cannot tunnel) and stops before any hit.
 * Returns true if the request was blocked or the parked machine is in contact.
 */
export function enforceCollisions() {
  const target = readPose();
  if (!state.collisionEnabled) {
    safePose = target;
    return false;
  }

  const parked = getCollision(safePose);
  if (parked) {
    // Something changed around the machine (chuck, stock, spindle). Accept only a clear pose.
    if (!getCollision(target)) {
      safePose = target;
      return false;
    }
    writePose(safePose);
    raiseCollision(parked);
    events.poseChanged();
    return true;
  }

  const span = Math.max(...Object.keys(target).map((k) => Math.abs(target[k] - safePose[k])));
  if (span === 0) return false;
  const steps = Math.max(1, Math.ceil(span / safety.sweepStep));
  const from = safePose;
  for (let n = 1; n <= steps; n++) {
    const p = {};
    for (const k in target) p[k] = n === steps ? target[k] : from[k] + (target[k] - from[k]) * (n / steps);
    const c = getCollision(p);
    if (c) {
      writePose(safePose);
      raiseCollision(c);
      events.poseChanged();
      return true;
    }
    safePose = p;
  }
  return false;
}

// Carriage mid-bed, cross-slide out, tailstock fully back
const home = CONFIG.machine.reset.homePose;
const HOME_POSE = {
  carriageX: home.carriageZ,
  carriageZ: home.crossSlideRadius,
  tailstockSlide: home.tailstockSlide,
  quillExt: home.quill
};

/** Nudges a pose until it is collision free. */
export function resolvePose(start) {
  const p = { ...start };
  const step = (key, delta, lo, hi) => {
    const next = THREE.MathUtils.clamp(p[key] + delta, lo, hi);
    const moved = next !== p[key];
    p[key] = next;
    return moved;
  };
  const xr = travel.crossSlideRadius;
  const xc = travel.carriageZ;
  for (let n = 0; n < 500; n++) {
    const c = getCollision(p);
    if (!c) return p;
    const retract = () => c.part !== 'saddle' && step('carriageZ', 0.25, xr.min, xr.max);
    const right = () => step('carriageX', 0.25, xc.min, xc.max);
    const left = () => step('carriageX', -0.25, xc.min, xc.max);
    const openTailstock = () => step('quillExt', -0.25, travel.quill.min, travel.quill.max) ||
      step('tailstockSlide', 0.25, travel.tailstockSlide.min, travel.tailstockSlide.max);
    let moved;
    if (c.kind === 'quill') moved = openTailstock();
    else if (c.kind === 'contact') moved = retract();
    else if (c.kind === 'bore') moved = right();
    else if (c.kind === 'tailstock') moved = retract() || left() || openTailstock();
    else if (c.kind === 'rest') moved = right();
    else moved = retract() || right();
    if (!moved) break;
  }
  return { ...HOME_POSE };
}

/** Accepts a pose outright (no path check), e.g. after Back Off or a stock reset. */
export function teleportTo(pose) {
  writePose(pose);
  safePose = readPose();
  resetCutSweep();
  clearCollisionToast();
  events.poseChanged();
}

export function backOff() {
  const p = readPose();
  const tool = getMountedToolSpec();
  if (tool.internal) p.carriageX = Math.min(travel.carriageZ.max, Math.max(p.carriageX, stock.len + 0.5));
  else p.carriageZ = Math.min(travel.crossSlideRadius.max, p.carriageZ + safety.backOffRetract);
  if (getDrill()) p.quillExt = travel.quill.min;
  teleportTo(resolvePose(p));
}

/** Moves every tool clear of the stock (after undo, load or a tool change). */
export function retractClear() {
  const p = readPose();
  const tool = getMountedToolSpec();
  if (state.carvingMode === 'mounted' && toolOverlapsStock(p, 0.001)) {
    if (tool.internal) p.carriageX = Math.min(travel.carriageZ.max, stock.len + 0.5);
    else p.carriageZ = Math.min(travel.crossSlideRadius.max, stock.dia * 0.5 + CONFIG.machine.reset.crossSlideClearance);
  }
  if (getDrill() && getTailTipWorldX(p.tailstockSlide, p.quillExt) < CHUCK_FACE_X + stock.len) p.quillExt = travel.quill.min;
  teleportTo(resolvePose(p));
}

/** Fades the red highlight on the part that was hit. */
export function updateCollisionFlash(dt) {
  if (flashTimer > 0 && flashedMat) {
    flashTimer -= dt;
    if (flashTimer <= 0) {
      flashedMat.emissive.setHex(savedEmissive);
      flashedMat = null;
    }
  }
}
