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
import { profileRadii, innerRadii, getSliceSpacing, solidIntervals } from '../workpiece/profile.js';
import { getMountedToolSpec, forEachToolSlice } from './tools.js';
import { resetCutSweep, drillAllowed } from './cutting.js';
import { cutterTouches, liveCutting } from './milling.js';
import { partAngleFacingTool, anyMilled, ANGLES, ANGLE_STEP_DEG } from '../workpiece/profile.js';
import { workpieceMesh } from '../workpiece/mesh.js';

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
  const locked = (state.interlock && state.guardOpen) || state.spindleMode === 'mill';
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

/** Part angle facing the tool, or null while the spindle turns (then every angle counts). */
function facingAngle() {
  if (state.spindleMode === 'mill') return partAngleFacingTool(state.cAngle);
  return isSpindleStopped() ? partAngleFacingTool(THREE.MathUtils.radToDeg(workpieceMesh.rotation.x)) : null;
}

/**
 * True if the mounted tool's cutting edge is inside the material by more than `tolerance`.
 * `anyAngle`: against the material at every angle, as when the spindle turns.
 */
export function toolOverlapsStock(pose, tolerance, anyAngle = false) {
  const tool = getMountedToolSpec();
  const theta = anyAngle ? null : facingAngle();
  if (tool.live) return cutterTouches(tool.live, pose.carriageX, pose.carriageZ, theta, Math.max(tolerance, 0.002));
  let hit = false;
  forEachToolSlice(tool.profile, pose.carriageX, pose.carriageZ, getSliceSpacing(), 0, stock.end, (i, r, upper) => {
    // Against the solid ranges, so a tool inside an undercut is not "in" the lip above it
    // A held milled part is tested at the angle that faces the tool
    const a0 = theta !== null && anyMilled(i, i) ? Math.round(theta / ANGLE_STEP_DEG) % ANGLES : undefined;
    for (const [a, b] of solidIntervals(i, a0)) {
      const over = tool.internal ? Math.min(r, b) - a : Math.min(upper, b) - Math.max(r, a);
      if (over > tolerance) hit = true;
    }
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

// ---- Swivelled footprints: [x, z] in cm from the tool tip (z = radial) ------
const compoundCfg = CONFIG.tools.compound;

/** Points along the edges of a polygon, close enough together to catch a shoulder. */
function perimeter(corners) {
  const pts = [];
  corners.forEach(([ax, az], i) => {
    const [bx, bz] = corners[(i + 1) % corners.length];
    const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / 0.15));
    for (let k = 0; k < n; k++) pts.push([ax + (bx - ax) * (k / n), az + (bz - az) * (k / n)]);
  });
  return pts;
}

/** Rectangle from u0..u1 (along the slide direction at `deg`) and -v..v across it. */
function swivelRect(centre, deg, u0, u1, v) {
  const a = THREE.MathUtils.degToRad(deg);
  const c = Math.cos(a);
  const s = Math.sin(a);
  return perimeter([[u0, -v], [u1, -v], [u1, v], [u0, v]]
    .map(([p, q]) => [centre.x + p * c + q * s, centre.z - p * s + q * c]));
}

/** Compound feed screw and hand knob, which stick out past the post toward the tailstock. */
const handlePoints = (tool) => swivelRect(tool.postCentre, state.compoundAngle,
  compoundCfg.slide[2] / 2, compoundCfg.slide[2] / 2 + 0.9, 0.65);

/** Outline of the compound's swivel disc, which is wider than the tool post. */
const discPoints = ({ postCentre: c }) => perimeter(Array.from({ length: 16 }, (_, i) =>
  [c.x + compoundCfg.discRadius * Math.cos(i * Math.PI / 8), c.z + compoundCfg.discRadius * Math.sin(i * Math.PI / 8)]));

/** True if a part at local x, radius r is in the plane of the steady rest and outside the work. */
function inSteadyRest(local, r) {
  if (!state.steadyRest.on || Math.abs(local - state.steadyRest.pos) >= rest.halfWidth) return false;
  return r > maxRadiusBetween(state.steadyRest.pos - 0.1, state.steadyRest.pos + 0.1) - 0.03;
}

/**
 * First obstacle any of the points is inside:
 * 'headstock' | 'chuck' | 'tailstock' | 'rest' | 'shoulder' | null.
 * The cutting tool itself passes `tool`, since it is meant to touch the work.
 */
function pointsHit(points, pose, tool = false) {
  for (const [x, z] of points) {
    const wx = CHUCK_FACE_X + pose.carriageX + x;
    const r = pose.carriageZ + z;
    if (wx < safety.headstockFaceX) return 'headstock';
    if (hitsChuck(wx, r)) return 'chuck';
    const tr = tailstockRadiusAt(wx, pose);
    if (tr >= 0 && r < tr + safety.tailstockClearance) return 'tailstock';
    const local = pose.carriageX + x;
    if (inSteadyRest(local, r)) return 'rest';
    if (!tool && maxRadiusBetween(local - 0.08, local + 0.08) > r + 0.03) return 'shoulder';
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

  // A bar lying outside the work cannot reach past the steady rest's rollers
  if (tool.internal && state.steadyRest.on) {
    const local = pose.carriageX;
    const restR = maxRadiusBetween(state.steadyRest.pos - 0.1, state.steadyRest.pos + 0.1);
    if (local < state.steadyRest.pos + rest.halfWidth && local + tool.profile.xMax / 10 > state.steadyRest.pos - rest.halfWidth &&
        tipR > restR - 0.03 && (tipR - tool.bodyLow < restR + 1.2 || tipR > 8.9)) {   // rollers or ring
      return hit('rest', 'tool', 'BAR ↔ STEADY REST', 'The boring bar hit the steady rest.', matSteel);
    }
  }

  // With the post swivelled, the tool and post are tested along their turned outlines
  const turned = tool.angle !== 0;
  if (!tool.internal && !turned && !tool.live && hitsChuck(toolX + tool.profile.xMin / 10, tipR)) {
    return hit('chuck', 'tool', 'TOOL ↔ CHUCK CRASH', 'Tool tip entered the chuck envelope.', matSteel);
  }
  if (tool.internal && hitsChuck(toolX, tipR)) {
    return hit('chuck', 'tool', 'BAR ↔ CHUCK CRASH', 'Boring bar reached the chuck.', matSteel);
  }
  if (!turned && hitsChuck(postX - TOOLPOST_HALF_W, tipR + tool.reach)) {
    return hit('chuck', 'toolpost', 'TOOLPOST ↔ CHUCK CRASH', 'Toolpost hit the spinning chuck.', matSteel);
  }

  const assemblies = [['toolpost', handlePoints(tool)]];
  if (turned) {
    assemblies.unshift(['toolpost',
      swivelRect(tool.postCentre, tool.angle, -TOOLPOST_HALF_W, TOOLPOST_HALF_W, TOOLPOST_HALF_W)
        .concat(discPoints(tool))]);
  }
  // A boring bar works inside the bore and has its own checks below
  if (!tool.internal) {
    assemblies.unshift(['tool', perimeter(tool.outline.map(([x, z]) => [x / 10, z / 10]))
      .concat(...tool.boxes.map(perimeter))]);
  }
  if (tool.live) assemblies.push(['motor', [].concat(...tool.motorBoxes.map(perimeter))]);
  for (const [part, points] of assemblies) {
    const what = pointsHit(points, pose, part === 'tool');
    if (what === 'headstock') return hit('headstock', part, 'TOOL ↔ HEADSTOCK', `The ${part} hit the headstock.`, matRed);
    if (what === 'rest') return hit('rest', part, 'TOOL ↔ STEADY REST', `The ${part} hit the steady rest.`, matSteel);
    if (what === 'chuck') return hit('chuck', part, 'TOOLPOST ↔ CHUCK CRASH', `The ${part} hit the spinning chuck.`, matSteel);
    if (what === 'tailstock') return hit('tailstock', part, 'TOOL ↔ TAILSTOCK CRASH', `The ${part} hit the tailstock.`, matYellow);
    if (what === 'shoulder') {
      return hit('shoulder', part, 'TOOLPOST ↔ SHOULDER', 'The post or compound ran into the workpiece.', matSteel);
    }
  }

  const crossR = Math.hypot(1.25, tipR + 1.4 + extra + tool.shift);
  // The slide spans from its usual place to under the swivelled compound
  const crossX = toolX + (tool.postOffset + tool.postCentre.x) / 2 + CROSS_SLIDE_HALF_W - TOOLPOST_HALF_W;
  const crossHalfW = CROSS_SLIDE_HALF_W + Math.abs(tool.postCentre.x - tool.postOffset) / 2;
  if (crossX - crossHalfW < safety.headstockFaceX) {
    return hit('headstock', 'cross-slide', 'TOOL ↔ HEADSTOCK', 'The cross-slide hit the headstock.', matRed);
  }
  if (hitsChuck(crossX - crossHalfW, crossR)) {
    return hit('chuck', 'cross-slide', 'CROSS-SLIDE ↔ CHUCK CRASH', 'The cross-slide hit the spinning chuck.', matSteel);
  }
  const parts = [
    ['cross-slide', crossHalfW, crossR, crossX]
  ];
  if (!turned) parts.unshift(['toolpost', TOOLPOST_HALF_W, tipR + tool.reach, postX]);
  for (const [part, halfW, innerR, cx] of parts) {
    const r = tailstockRadiusAt(cx + halfW, pose);
    if (r >= 0 && innerR < r + safety.tailstockClearance) {
      return hit('tailstock', part, 'TOOL ↔ TAILSTOCK CRASH', `The ${part} hit the tailstock quill.`, matYellow);
    }
  }
  if (tool.internal) {
    const farX = Math.max(...tool.boxes.flat().map(([x]) => x));   // clamp block
    const r = tailstockRadiusAt(toolX + farX, pose);
    if (r >= 0 && tipR - tool.bodyLow < r) {
      return hit('tailstock', 'tool', 'BAR ↔ TAILSTOCK CRASH', 'The boring bar hit the tailstock.', matYellow);
    }
  }

  // Toolpost and cross-slide against shoulders of the workpiece
  for (const [part, halfW, innerR, cx] of parts) {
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
  // A live cutter may only be in the work while it runs and the C axis holds the part
  if (tool.live) {
    if (!liveCutting() && toolOverlapsStock(pose, safety.stoppedFeedTolerance)) {
      const why = !isSpindleStopped() ? ['SPINDLE TURNING', 'Stop the spindle and lock the C axis before milling.']
        : state.spindleMode !== 'mill' ? ['C AXIS NOT LOCKED', 'Lock the C axis before the cutter touches the work.']
          : ['CUTTER NOT RUNNING', 'Start the cutter motor before feeding into the work.'];
      return hit('contact', 'tool', why[0], why[1], matAnodized);
    }
    return null;
  }
  // Feeding into a stopped workpiece
  if (isSpindleStopped() && toolOverlapsStock(pose, safety.stoppedFeedTolerance)) {
    return hit('contact', 'tool', 'NON-SPINNING CONTACT', 'Spindle is stopped! Start spindle before feeding tool.', matAnodized);
  }
  return null;
}

/**
 * Swivels toward `deg` one degree at a time and stops before the tool, post or
 * compound would end up inside something. Returns the angle reached.
 */
export function setCompoundAngle(deg) {
  const pose = readPose();
  const step = Math.sign(deg - state.compoundAngle);
  // A machine already in contact (stopped mid-cut, say) must not lock the swivel
  const alreadyHit = !!getCollision(pose);
  const alreadyIn = toolOverlapsStock(pose, 0.01);
  while (state.compoundAngle !== deg) {
    const previous = state.compoundAngle;
    state.compoundAngle = Math.abs(deg - previous) <= 1 ? deg : previous + step;
    if (!state.collisionEnabled || state.carvingMode !== 'mounted') continue;
    const clash = (!alreadyHit && getCollision(pose)) ||
      (!alreadyIn && toolOverlapsStock(pose, 0.01) && {
        kind: 'contact', part: 'tool', title: 'SWIVEL BLOCKED',
        msg: 'The tool would swing into the work. Back off first.', mat: matSteel
      });
    if (clash) {
      state.compoundAngle = previous;
      // Nothing moved, so report it without latching a halt on the machine
      events.notify(`Swivel blocked: ${clash.msg}`);
      break;
    }
  }
  resetCutSweep();
  return state.compoundAngle;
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

  if (navigator.vibrate && state.vibrate) navigator.vibrate(flash.vibrateMs);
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
    else if (c.kind === 'rest' || c.kind === 'headstock') moved = right() || retract();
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
  if (tool.internal || tool.live?.kind === 'axial') {
    p.carriageX = Math.min(travel.carriageZ.max, Math.max(p.carriageX, stock.len + 0.5));
  } else p.carriageZ = Math.min(travel.crossSlideRadius.max, p.carriageZ + safety.backOffRetract);
  if (getDrill()) p.quillExt = travel.quill.min;
  teleportTo(resolvePose(p));
}

/** Moves every tool clear of the stock (after undo, load or a tool change). */
export function retractClear() {
  const p = readPose();
  const tool = getMountedToolSpec();
  if (state.carvingMode === 'mounted' && toolOverlapsStock(p, 0.001)) {
    if (tool.internal || tool.live?.kind === 'axial') p.carriageX = Math.min(travel.carriageZ.max, stock.len + 0.5);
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
