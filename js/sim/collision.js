// Collision model, path checking and recovery.
// A "pose" is every user-movable position: carriageX, carriageZ, tailstockSlide, quillExt.
import * as THREE from 'three';
import { CONFIG } from '../config.js';
import {
  CHUCK_FACE_X, SEGMENTS, MIN_CUT_RPM, JAW_DEPTH,
  SADDLE_HALF_W, TOOLPOST_HALF_W, CROSS_SLIDE_HALF_W
} from '../constants.js';
import { state, stock, getTailstockWorldX, getLiveCenterTipWorldX } from '../state.js';
import { events } from '../events.js';
import { matRed, matYellow, matSteel, matAnodized } from '../scene/surfaces.js';
import { jawOuterR } from '../machine/spindle.js';
import { profileRadii } from '../workpiece/profile.js';
import { getMountedToolSpec, toolOverlapsStock } from './tools.js';
import { resetCutSweep } from './cutting.js';

const { safety, chuck, tailstock: tail, travel } = CONFIG.machine;
const setback = CONFIG.machine.carriage.toolpostSetback;
const flash = CONFIG.appearance.collisionFlash;

// ---- Collision model ------------------------------------------------------
// A "pose" is every user-movable position. getCollision() is pure: it answers
// whether a pose is legal for the current chuck, stock, tool and spindle.
export const readPose = () => ({
  carriageX: state.carriageX,
  carriageZ: state.carriageZ,
  tailstockSlide: state.tailstockSlide,
  quillExt: state.quillExt
});
const writePose = (p) => Object.assign(state, p);
let safePose = readPose();                     // last accepted pose

export function getSpindleDemandRPM() {
  return (state.powerOn && !state.estop) ? state.targetRPM * state.direction : 0;
}
export function isSpindleStopped() {
  // Passing through zero while reversing is not "stopped"
  return Math.abs(state.currentRPM) < MIN_CUT_RPM && Math.abs(getSpindleDemandRPM()) < MIN_CUT_RPM;
}

/** Tailstock radius at world x (its envelope only grows to the right); -1 if left of the tip. */
function tailstockRadiusAt(x, pose) {
  const tip = getLiveCenterTipWorldX(pose.tailstockSlide, pose.quillExt);
  if (x < tip) return -1;
  if (x >= getTailstockWorldX(pose.tailstockSlide) - 0.4) return tail.housingRadius;
  return x < tip + tail.coneLength ? tail.coneRadius * (x - tip) / tail.coneLength : tail.barrelRadius;
}

function hitsChuck(leftX, innerR) {
  if (state.chuckType === '3jaw') {
    return (leftX < CHUCK_FACE_X + safety.chuckClearance && innerR < chuck.bodyRadius + 0.1) ||
           (leftX < CHUCK_FACE_X + JAW_DEPTH + 0.05 && innerR < jawOuterR + 0.05);
  }
  return leftX < CHUCK_FACE_X + safety.chuckClearance && innerR < chuck.faceplateRadius + 0.2;
}

/** null when clear, else { kind, part, title, msg, mat } */
export function getCollision(pose) {
  const hit = (kind, part, title, msg, mat) => ({ kind, part, title, msg, mat });
  const toolX = CHUCK_FACE_X + pose.carriageX;
  const tipR = pose.carriageZ;
  const mounted = state.carvingMode === 'mounted';
  const tailX = getTailstockWorldX(pose.tailstockSlide);

  // Live center driven into the stock end
  const stockEndX = CHUCK_FACE_X + stock.len;
  if (getLiveCenterTipWorldX(pose.tailstockSlide, pose.quillExt) < stockEndX - tail.centerSeatDepth &&
      profileRadii[SEGMENTS] > 0.2) {
    return hit('centerStock', 'quill', 'TAILSTOCK ↔ WORKPIECE', 'Live center driven into the workpiece.', matYellow);
  }

  // Saddle (full width)
  const saddleL = toolX - SADDLE_HALF_W;
  if (saddleL < safety.headstockFaceX) {
    return hit('headstock', 'saddle', 'CARRIAGE ↔ HEADSTOCK', 'Carriage saddle hit headstock body.', matRed);
  }
  if (state.chuckType === '3jaw' && saddleL < CHUCK_FACE_X + JAW_DEPTH && jawOuterR > CONFIG.machine.carriage.saddleInnerRadius) {
    return hit('chuck', 'saddle', 'CARRIAGE ↔ CHUCK JAWS', 'Saddle hit the jaws holding this large blank.', matSteel);
  }
  if (toolX + SADDLE_HALF_W > tailX - 0.05) {
    return hit('tailstock', 'saddle', 'CARRIAGE ↔ TAILSTOCK', 'Carriage collided with tailstock base.', matRed);
  }

  // Toolpost block, cross-slide and tool tip
  const toolHalfW = mounted ? Math.max(0.2, getMountedToolSpec().width * 0.5) : 0;
  if (mounted && hitsChuck(toolX - toolHalfW, tipR)) {
    return hit('chuck', 'tool', 'TOOL ↔ CHUCK CRASH', 'Tool tip entered the faceplate/chuck envelope.', matSteel);
  }
  if (hitsChuck(toolX - TOOLPOST_HALF_W, tipR + setback)) {
    return hit('chuck', 'toolpost', 'TOOLPOST ↔ CHUCK CRASH', 'Toolpost hit the spinning chuck.', matSteel);
  }
  const parts = [
    ['toolpost', TOOLPOST_HALF_W, tipR + setback],
    ['cross-slide', CROSS_SLIDE_HALF_W, Math.hypot(1.25, tipR + 0.2)]
  ];
  if (mounted) parts.unshift(['tool', toolHalfW, tipR]);
  for (const [part, halfW, innerR] of parts) {
    const r = tailstockRadiusAt(toolX + halfW, pose);
    if (r >= 0 && innerR < r + safety.tailstockClearance) {
      return hit('tailstock', part, 'TOOL ↔ TAILSTOCK CRASH', `The ${part} hit the live center / quill.`, matYellow);
    }
  }

  // Feeding into a stopped workpiece
  if (mounted && isSpindleStopped() && toolOverlapsStock(pose, safety.stoppedFeedTolerance)) {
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
  if (state.collisionActive && collisionKind === key) return;
  state.collisionActive = true;
  collisionKind = key;

  document.getElementById('toast-title').textContent = c.title;
  document.getElementById('toast-msg').textContent = c.msg;
  document.getElementById('collision-toast').classList.add('show');

  if (navigator.vibrate) navigator.vibrate(flash.vibrateMs);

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

// Always legal: carriage mid-bed, cross-slide out, tailstock fully back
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
  for (let n = 0; n < 400; n++) {
    const c = getCollision(p);
    if (!c) return p;
    const retract = () => c.part !== 'saddle' && step('carriageZ', 0.25, travel.crossSlideRadius.min, travel.crossSlideRadius.max);
    const openTailstock = () => step('quillExt', -0.25, travel.quill.min, travel.quill.max) ||
      step('tailstockSlide', 0.25, travel.tailstockSlide.min, travel.tailstockSlide.max);
    let moved;
    if (c.kind === 'centerStock') moved = openTailstock();
    else if (c.kind === 'contact') moved = retract();
    else if (c.kind === 'tailstock') moved = retract() || step('carriageX', -0.25, travel.carriageZ.min, travel.carriageZ.max) || openTailstock();
    else moved = retract() || step('carriageX', 0.25, travel.carriageZ.min, travel.carriageZ.max);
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
  p.carriageZ = Math.min(travel.crossSlideRadius.max, p.carriageZ + safety.backOffRetract);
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
