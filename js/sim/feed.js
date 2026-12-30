// Power feed, auto-stop and the threading half-nut.
import * as THREE from 'three';
import { CONFIG } from '../config.js';
import { MIN_CUT_RPM } from '../constants.js';
import { state } from '../state.js';
import { events } from '../events.js';

const { travel } = CONFIG.machine;

export function stopFeed(reason) {
  const active = state.feed.dir || state.threading.engaged;
  state.feed.dir = 0;
  state.threading.engaged = false;
  if (active) {
    events.machineChanged();
    if (reason) events.notify(reason);
  }
}

/** Power feed speed in mill mode (mm/min): the chips' mm/rev at a nominal speed. */
export const millFeedMmPerMin = () => Math.round(state.feed.rate * CONFIG.physics.milling.feedMmMinPerRev);

/** Advances the requested pose; collision checks run afterwards. */
export function updateFeed(dt) {
  const threading = state.threading.engaged;
  if (!threading && !state.feed.dir) return;
  if (state.carvingMode !== 'mounted' || state.collisionActive) return stopFeed();
  const rpm = Math.abs(state.currentRPM);
  const mill = state.spindleMode === 'mill';
  if (mill ? threading : rpm < MIN_CUT_RPM) return;

  // The half-nut is geared to the spindle, so reversing reverses the carriage
  const axis = threading ? 'z' : state.feed.axis;
  const dir = threading ? -state.direction : state.feed.dir;
  const perRev = threading ? state.threading.pitch : state.feed.rate;
  const speed = mill ? millFeedMmPerMin() / 600 : Math.min(CONFIG.physics.feed.maxCmPerSec, (perRev * rpm) / 600);
  const key = axis === 'z' ? 'carriageX' : 'carriageZ';
  const range = axis === 'z' ? travel.carriageZ : travel.crossSlideRadius;
  const limit = axis === 'z' ? state.feed.limitZ : state.feed.limitX;

  const before = state[key];
  let next = THREE.MathUtils.clamp(before + dir * speed * dt, range.min, range.max);
  let stopped = null;
  if (limit !== null && (before - limit) * dir < 0 && (next - limit) * dir >= 0) {
    next = limit;
    stopped = 'Auto-stop reached';
  } else if (next === range.min || next === range.max) {
    stopped = 'End of travel';
  }
  state[key] = next;
  events.poseChanged();
  if (stopped) stopFeed(stopped);
}
