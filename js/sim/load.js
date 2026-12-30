// Spindle load, chatter and motor stall.
import { CONFIG } from '../config.js';
import { MIN_CUT_RPM } from '../constants.js';
import { state, stock, getTailstockWorldX } from '../state.js';
import { CHUCK_FACE_X } from '../constants.js';
import { kit } from '../kit.js';
import { chuckEnvelope } from '../machine/spindle.js';
import { getDrill, getTailTipWorldX } from '../machine/tailstock.js';
import { profileRadii } from '../workpiece/profile.js';
import { events } from '../events.js';
import { raiseCollision } from './collision.js';
import { feedPerRev } from './cutting.js';
import { cut } from './milling.js';

const cfg = CONFIG.physics.load;
let held = 0;
let holdTimer = 0;
let radius = 1;
let smoothed = 0;
let overTimer = 0;

export function isSupported() {
  return !getDrill() && getTailTipWorldX() <= CHUCK_FACE_X + stock.len + 0.05 &&
    getTailstockWorldX() > CHUCK_FACE_X + stock.len;
}

/** `contact` is { i, r } when something was cut this frame. */
export function updateLoad(dt, contact) {
  if (state.engagement > 0) {
    if (state.engagement >= held || holdTimer <= 0) held = state.engagement;
    holdTimer = cfg.holdSeconds;
    if (contact) radius = contact.r;
  }
  holdTimer -= dt;
  if (holdTimer <= 0) held = 0;
  state.engagement = 0;

  const cutting = held > 0;
  state.cutDepth = held;
  if (state.spindleMode === 'mill') return updateLiveLoad(dt, cutting);
  if (!cutting) state.sparking = false;
  const spinning = Math.abs(state.currentRPM) >= MIN_CUT_RPM;
  const target = kit.spindleLoad({
    materialId: state.material,
    doc_mm: held,
    diaMm: Math.max(2, radius * 20),
    rpm: state.currentRPM,
    feed: feedPerRev(),
    torqueFactor: CONFIG.machine.gears[state.gear].torqueFactor
  });
  smoothed += (target - smoothed) * Math.min(1, dt / cfg.smoothingSeconds);
  state.load = spinning ? smoothed : 0;

  // Chatter depends on how far the work sticks out unsupported
  const rest = state.steadyRest.on ? state.steadyRest.pos : null;
  const free = stock.len - chuckEnvelope.reach;
  const overhang = rest === null ? free : Math.max(rest, stock.len - rest);
  const supported = isSupported();
  state.chatter = cutting && spinning ? kit.chatterAmount({
    overhangCm: overhang,
    diaCm: Math.max(0.2, (profileRadii[contact?.i ?? stock.end] || radius) * 2),
    rpm: state.currentRPM,
    supported
  }) : 0;

  if (stalled(dt)) {
    overTimer = 0;
    state.powerOn = false;
    state.currentRPM = 0;
    state.feed.dir = 0;
    state.threading.engaged = false;
    smoothed = 0;
    held = 0;
    raiseCollision({
      kind: 'stall', part: 'motor', title: 'MOTOR STALL',
      msg: 'Overload. Take a lighter cut, lower the speed or use LO gear.'
    });
    events.machineChanged();
  }
}

function stalled(dt) {
  overTimer = state.load >= cfg.stallPercent ? overTimer + dt : Math.max(0, overTimer - dt);
  if (overTimer < cfg.stallSeconds) return false;
  overTimer = 0;
  return true;
}

/** Mill mode: the load is that of the cutter motor. */
function updateLiveLoad(dt, cutting) {
  const running = state.live.on && !!state.live.cutter;
  if (!cutting) cut.watts = 0;
  const { idleLoad, watts } = CONFIG.physics.milling;
  const target = running ? idleLoad + (100 * cut.watts) / watts : 0;
  smoothed += (target - smoothed) * Math.min(1, dt / cfg.smoothingSeconds);
  state.load = running ? Math.min(200, smoothed) : 0;
  state.chatter = 0;
  if (stalled(dt)) {
    state.live.on = false;
    state.feed.dir = 0;
    smoothed = 0;
    held = 0;
    cut.watts = 0;
    raiseCollision({
      kind: 'stall', part: 'motor', title: 'MOTOR STALL',
      msg: 'The cutter motor stalled. Feed slower or take a lighter cut.'
    });
    events.machineChanged();
  }
}

/** Fraction the motor slows down under load. */
export function loadSag() {
  const over = (state.load - cfg.sagStartPercent) / Math.max(1, cfg.stallPercent - cfg.sagStartPercent);
  return Math.min(1, Math.max(0, over)) * cfg.maxSag;
}
