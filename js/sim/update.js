// Per-frame simulation step: spindle, feed, collisions, part positions, cutting, load.
import * as THREE from 'three';
import { CONFIG } from '../config.js';
import { CHUCK_FACE_X, SPINDLE_Y, MIN_CUT_RPM } from '../constants.js';
import { state, stock, getToolWorldX } from '../state.js';
import { matAnodized } from '../scene/surfaces.js';
import { bedLeadscrew } from '../machine/frame.js';
import { spindleGroup } from '../machine/spindle.js';
import {
  carriageGroup, crossSlideGroup, crossLeadscrew, crossWheel, crossCollar, apron, coolantHose, applySwivel, spinLiveCutter
} from '../machine/carriage.js';
import { liveCenter, getDrill, getTailTipWorldX, updateTailstock } from '../machine/tailstock.js';
import { manualToolGroup, getChiselModel } from '../machine/chisel.js';
import { updateExtras, toolRest } from '../machine/extras.js';
import { workpieceMesh, flushWorkpieceGeometry } from '../workpiece/mesh.js';
import { updatePieces } from '../workpiece/offcuts.js';
import {
  readPose, getSpindleDemandRPM, isSpindleStopped, raiseCollision, enforceCollisions,
  updateCollisionFlash, toolOverlapsStock
} from './collision.js';
import { updateCutting } from './cutting.js';
import { updateFeed, stopFeed } from './feed.js';
import { updateLoad, loadSag } from './load.js';
import { chips } from './chips.js';
import { lock } from './machine-control.js';
import { getMountedToolSpec } from './tools.js';
import { setChiselTarget } from '../input/carve.js';

const { spindle } = CONFIG.physics;
const MILLED_PER_FRAME = 2;      // blocks of milled slices redrawn in one frame

/** Spindle RPM ramp-up / ramp-down, sagging under load. */
export function stepSpindle(dt) {
  const desired = getSpindleDemandRPM() * (1 - loadSag());
  const accel = state.estop ? spindle.estopRpmPerSec : spindle.accelRpmPerSec;
  const wasTurning = Math.abs(state.currentRPM) >= MIN_CUT_RPM;
  if (state.currentRPM < desired) {
    state.currentRPM = Math.min(desired, state.currentRPM + accel * dt);
  } else if (state.currentRPM > desired) {
    state.currentRPM = Math.max(desired, state.currentRPM - accel * dt);
  }
  if (getSpindleDemandRPM() === 0 && state.spindleMode !== 'mill') stopFeed();

  // Spindle coasting to a halt with the tool still touching
  const halted = wasTurning && isSpindleStopped();
  const quiet = halted && lock.quietStop;
  if (halted) lock.quietStop = false;
  if (halted && !quiet && state.collisionEnabled &&
      state.carvingMode === 'mounted' && toolOverlapsStock(readPose(), -CONFIG.machine.safety.stoppedTouchTolerance)) {
    raiseCollision({
      kind: 'contact', part: 'tool', title: 'SPINDLE STOPPED IN CUT',
      msg: 'The spindle stopped with the tool still touching the stock.', mat: matAnodized
    });
  }
}

/** Sets spindle and workpiece to the held C angle. */
export function applySpindleAngle() {
  if (state.spindleMode !== 'mill') return;
  spindleGroup.rotation.x = workpieceMesh.rotation.x = THREE.MathUtils.degToRad(state.cAngle);
}

/** `program`: a G-code run has already done this frame's motion, cutting and load. */
export function updateMachineTransforms(dt, program = false) {
  if (!program) {
    stepSpindle(dt);
    updateFeed(dt);
    if (enforceCollisions()) stopFeed('Feed stopped');
  }

  const radPerSec = (state.currentRPM * Math.PI * 2) / 60;
  spindleGroup.rotation.x += radPerSec * dt;
  workpieceMesh.rotation.x += radPerSec * dt;
  applySpindleAngle();
  if (state.estop) state.live.on = false;
  spinLiveCutter(dt);

  updateTailstock();
  // Spin live center if touching stock end
  if (!getDrill() && getTailTipWorldX() <= CHUCK_FACE_X + stock.len + 0.05) {
    liveCenter.rotation.x += radPerSec * dt;
  }

  const mounted = state.carvingMode === 'mounted';
  const { handwheels } = CONFIG.ui;
  carriageGroup.visible = mounted;
  // The saddle sits under the tool post, which a boring bar holds off to one side
  const { postOffset } = getMountedToolSpec();
  carriageGroup.position.x = getToolWorldX() + postOffset;
  crossSlideGroup.position.x = -postOffset;
  crossSlideGroup.position.z = state.carriageZ;
  bedLeadscrew.rotation.x = state.carriageX * Math.PI * 2 / handwheels.carriageCmPerRev;
  const crossAngle = -state.carriageZ * Math.PI * 2 / handwheels.crossCmPerRev;
  crossLeadscrew.rotation.z = crossAngle;
  crossWheel.rotation.z = crossAngle;
  crossCollar.userData.spin(crossAngle);
  apron.userData.setTravel(state.carriageX);
  applySwivel();
  coolantHose.userData.update(dt);

  manualToolGroup.visible = !mounted;
  if (!mounted) {
    // Chuck, steady rest or chisel width may have changed since the last move
    setChiselTarget(state.manualWorldX, state.manualWorldZ);
    const z = state.manualWorldZ;
    manualToolGroup.position.set(state.manualWorldX, SPINDLE_Y, z);
    // Lay the blade down onto the tool rest
    const reach = Math.max(0.5, (toolRest.userData.barZ ?? z + 1) - z);
    manualToolGroup.rotation.x = Math.atan(Math.min(0.5, 0.55 / reach));
    const wheel = getChiselModel()?.userData.wheel;
    if (wheel && state.isManualDragging) wheel.rotation.x -= radPerSec * dt;
  }
  updateExtras(dt);

  if (!program) updateLoad(dt, updateCutting(dt));
  flushWorkpieceGeometry(MILLED_PER_FRAME);

  coolantHose.userData.setMist(mounted && state.coolant && Math.abs(state.currentRPM) >= MIN_CUT_RPM);

  chips.update(dt);
  updatePieces(dt);
  updateCollisionFlash(dt);
}
