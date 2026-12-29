// Per-frame simulation step: spindle, collisions, part positions and cutting.
import { CONFIG } from '../config.js';
import { CHUCK_FACE_X, SPINDLE_Y, MIN_CUT_RPM } from '../constants.js';
import { state, stock, getTailstockWorldX, getLiveCenterTipWorldX, getToolWorldX } from '../state.js';
import { matAnodized } from '../scene/surfaces.js';
import { bedLeadscrew } from '../machine/frame.js';
import { spindleGroup } from '../machine/spindle.js';
import { carriageGroup, crossSlideGroup, crossLeadscrew, crossWheel, mountedToolGroup } from '../machine/carriage.js';
import { tailstockGroup, tailHandwheel, quillGroup, liveCenter } from '../machine/tailstock.js';
import { manualToolGroup, chiselBlade } from '../machine/chisel.js';
import { workpieceMesh, flushWorkpieceGeometry } from '../workpiece/mesh.js';
import { toolOverlapsStock } from './tools.js';
import {
  readPose, getSpindleDemandRPM, isSpindleStopped, raiseCollision, enforceCollisions, updateCollisionFlash
} from './collision.js';
import { updateCutting } from './cutting.js';

const { spindle } = CONFIG.physics;

export function updateMachineTransforms(dt) {
  // Spindle RPM ramp-up / ramp-down
  const desired = getSpindleDemandRPM();
  const accel = state.estop ? spindle.estopRpmPerSec : spindle.accelRpmPerSec;
  const wasTurning = Math.abs(state.currentRPM) >= MIN_CUT_RPM;
  if (state.currentRPM < desired) {
    state.currentRPM = Math.min(desired, state.currentRPM + accel * dt);
  } else if (state.currentRPM > desired) {
    state.currentRPM = Math.max(desired, state.currentRPM - accel * dt);
  }

  // Spindle coasting to a halt with the tool still touching
  if (wasTurning && isSpindleStopped() && state.collisionEnabled &&
      state.carvingMode === 'mounted' && toolOverlapsStock(readPose(), -CONFIG.machine.safety.stoppedTouchTolerance)) {
    raiseCollision({
      kind: 'contact', part: 'tool', title: 'SPINDLE STOPPED IN CUT',
      msg: 'The spindle stopped with the tool still touching the stock.', mat: matAnodized
    });
  }

  enforceCollisions();

  const radPerSec = (state.currentRPM * Math.PI * 2) / 60;
  spindleGroup.rotation.x += radPerSec * dt;
  if (workpieceMesh) workpieceMesh.rotation.x += radPerSec * dt;

  // Tailstock position & quill
  tailstockGroup.position.x = getTailstockWorldX();
  quillGroup.position.x = -state.quillExt;
  tailHandwheel.rotation.x = state.quillExt * 2.8;

  // Spin live center if touching stock end
  if (getLiveCenterTipWorldX() <= CHUCK_FACE_X + stock.len + 0.05) {
    liveCenter.rotation.x += radPerSec * dt;
  }

  // Carriage & Cross-Slide
  carriageGroup.position.x = getToolWorldX();
  crossSlideGroup.position.z = state.carriageZ;
  bedLeadscrew.rotation.x = state.carriageX * 2.5;
  crossLeadscrew.rotation.z = state.carriageZ * 3.0;
  crossWheel.rotation.y = state.carriageZ * 3.0;

  // Tool visibility
  mountedToolGroup.visible = (state.carvingMode === 'mounted');
  manualToolGroup.visible = (state.carvingMode === 'manual');
  if (state.carvingMode === 'manual') {
    manualToolGroup.position.set(state.manualWorldX, SPINDLE_Y, state.manualWorldZ);
    chiselBlade.scale.x = (state.chiselWidthMm * 0.1) / 0.8;
  }

  updateCutting(dt);
  flushWorkpieceGeometry();

  updateCollisionFlash(dt);
}
