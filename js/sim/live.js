/**
 * C axis, indexing and live tools. Public API for the UI:
 *
 * state.spindleMode 'turn'|'mill', state.cAngle (deg, machine angle),
 * state.live {cutter: null|{type, size}, on, rpm, direction}
 * Cutter types and sizes: config/tools.json "liveTools". Sizes are mm, for 'gear'
 * {module, number (1..8)}. The tip is where the position and diameter dials point:
 * the Diameter reading is its distance from the axis x 2.
 *
 *   setCLock(bool)        true = mill mode: the main spindle stops and holds
 *   setCAngle(deg)        turn the held spindle to the displayed angle; false if blocked
 *   indexBy(deg)          relative turn; false if blocked
 *   zeroC()               the present angle reads 0
 *   cDisplayAngle()       0..360, from the last zeroC()
 *   selectLiveCutter(type, size)     put a cutter in the post
 *   removeLiveCutter()               back to the turning tool
 *   setLiveMotor(bool), setLiveRpm(rpm)
 *   setDivide(n)          n = 2..120 divisions, starting at the present angle
 *   indexNext()           next division; false if blocked
 *   millingStatus()       {locked, angle, cutter, on, rpm, divide, from (machine angle of division 0), tooth (1..divide)}
 *   millFeedMmPerMin()    power feed speed in mill mode (from the feed chips)
 *   subscribe(fn) -> unsubscribe     fn(millingStatus()) after each change
 */
import { CONFIG } from '../config.js';
import { state } from '../state.js';
import { events } from '../events.js';
import { setPower, selectTool } from '../ui/panels.js';
import { rebuildMountedToolVisual } from '../machine/carriage.js';
import { applySpindleAngle } from './update.js';
import { readPose, resolvePose, teleportTo, retractClear, toolOverlapsStock, getCollision } from './collision.js';
import { resetCutSweep } from './cutting.js';
import { endStroke } from './history.js';
import { stopFeed, millFeedMmPerMin } from './feed.js';
import { isLiveTool, liveSize } from './tools.js';
import { lock } from './machine-control.js';

export { millFeedMmPerMin };

const listeners = new Set();
let zero = 0;                              // machine angle that reads 0
let divide = 0;
let divideFrom = 0;
let step = 0;

const wrap = (d) => ((d % 360) + 360) % 360;
export const cDisplayAngle = () => Math.round(wrap(state.cAngle - zero) * 1000) % 360000 / 1000;

export function millingStatus() {
  const { cutter, on, rpm } = state.live;
  return {
    locked: state.spindleMode === 'mill', angle: cDisplayAngle(), cutter: cutter && { ...cutter }, on, rpm,
    divide, from: divideFrom, tooth: divide ? (((step % divide) + divide) % divide) + 1 : 0
  };
}
export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
export function emit() {
  if (!listeners.size) return;
  const s = millingStatus();
  for (const fn of listeners) {
    try {
      fn(s);
    } catch (err) {
      console.error(err);
    }
  }
}
function changed() {
  emit();
  events.machineChanged();
}

/** Engages or releases the C axis. Internal: also used by the program runner. */
export function applyCLock(on) {
  const mode = on ? 'mill' : 'turn';
  if (state.spindleMode === mode) return;
  stopFeed();
  if (on) {
    setPower(false);
    state.currentRPM = 0;
    state.spindleMode = mode;
    applySpindleAngle();
    if (toolOverlapsStock(readPose(), 0.01)) retractClear();
  } else {
    // Nothing may be left in a cut when the spindle is free to turn again
    state.spindleMode = mode;
    if (state.live.cutter && toolOverlapsStock(readPose(), 0.01, true)) retractClear();
  }
  resetCutSweep();
  changed();
}
export function setCLock(on) {
  if (lock.blocked()) return false;
  const wasLocked = state.spindleMode === 'mill';
  applyCLock(!!on);
  // The divisions start where C is locked, as the card asks for (Set divide, then Lock C)
  if (on && !wasLocked && divide) { divideFrom = state.cAngle; step = 0; emit(); }
  return true;
}

/** Turns to a machine angle, checking the way there half a degree at a time. */
function turnTo(target) {
  if (lock.blocked()) return false;
  if (state.spindleMode !== 'mill') {
    events.notify('Lock the C axis first');
    return false;
  }
  stopFeed();
  const from = state.cAngle;
  const delta = ((((target - from) % 360) + 540) % 360) - 180;
  if (!delta) return true;
  if (state.collisionEnabled && state.carvingMode === 'mounted') {
    const pose = readPose();
    const already = toolOverlapsStock(pose, 0.01);
    const n = Math.ceil(Math.abs(delta) / 0.5);
    for (let k = 1; k <= n; k++) {
      state.cAngle = from + (delta * k) / n;
      if (already || toolOverlapsStock(pose, 0.01) || getCollision(pose)) {
        state.cAngle = from;
        events.notify('C blocked: the tool is in the work. Back it off before indexing.');
        return false;
      }
    }
  }
  state.cAngle = wrap(from + delta);
  applySpindleAngle();
  resetCutSweep();
  endStroke();
  changed();
  return true;
}
export const setCAngle = (deg) => turnTo(zero + deg);
export const indexBy = (deg) => turnTo(state.cAngle + deg);
export function zeroC() {
  zero = state.cAngle;
  changed();
}

export function setDivide(n) {
  divide = n >= 2 ? Math.min(120, Math.round(n)) : 0;
  divideFrom = state.cAngle;
  step = 0;
  changed();
}
export function indexNext() {
  if (!divide) {
    events.notify('Set the number of divisions first');
    return false;
  }
  step++;
  if (turnTo(divideFrom + (step * 360) / divide)) return true;
  step--;
  return false;
}

/** Puts a cutter in the post without moving anything; for programs. */
export function mountLive(type, size) {
  state.live.cutter = { type, size: liveSize(type, size) };
  rebuildMountedToolVisual();
  resetCutSweep();
  changed();
}
export function selectLiveCutter(type, size) {
  if (lock.blocked() || !isLiveTool(type)) return false;
  stopFeed();
  mountLive(type, size);
  // A different shape may not fit where the last tool was
  if (state.collisionEnabled && getCollision(readPose())) teleportTo(resolvePose(readPose()));
  retractClear();
  return true;
}
export function removeLiveCutter() {
  if (!state.live.cutter || lock.blocked()) return;
  stopFeed();
  state.live.on = false;
  selectTool(state.mountedTool);
  applyCLock(false);   // the turning screens have no C lock button
  retractClear();
  changed();
}

export function setLiveMotor(on) {
  if (on && state.estop) {
    events.notify('Release the E-stop first');
    return false;
  }
  state.live.on = !!on;
  changed();
  return true;
}
export function setLiveRpm(rpm) {
  const { min, max } = CONFIG.physics.milling.rpm;
  if (Number.isFinite(rpm)) state.live.rpm = Math.min(max, Math.max(min, rpm));
  changed();
}
