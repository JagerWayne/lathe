// Tool rest, chuck guard, headstock control panel and steady rest.
import { CONFIG } from '../config.js';
import { CHUCK_FACE_X } from '../constants.js';
import { state, stock } from '../state.js';
import { hardware } from '../kit.js';
import { profileRadii, sliceIndexAt } from '../workpiece/profile.js';
import { latheGroup } from './parts.js';
import { holderFrontX } from './spindle.js';

export const toolRest = hardware.createToolRest();
export const chuckGuard = hardware.createChuckGuard();
export const controlPanel = hardware.createControlPanel();
export const steadyRest = hardware.createSteadyRest();
latheGroup.add(toolRest, chuckGuard, controlPanel, steadyRest);
chuckGuard.userData.setOpen(state.guardOpen);

/** Room along the bed for the tool rest: clear of the chuck and the steady rest. */
function restSpan(x) {
  let min = holderFrontX() + 0.1;
  let max = Infinity;
  if (state.steadyRest.on) {
    const restX = CHUCK_FACE_X + state.steadyRest.pos;
    const { halfWidth } = CONFIG.machine.steadyRest;
    if (x < restX) max = restX - halfWidth;
    else min = restX + halfWidth;
  }
  return { min, max };
}

export function updateExtras(dt) {
  const manual = state.carvingMode === 'manual';
  toolRest.visible = manual;
  if (manual) {
    const i = sliceIndexAt(state.manualWorldX);
    const { min, max } = restSpan(state.manualWorldX);
    toolRest.userData.update(state.manualWorldX, i >= 0 ? profileRadii[i] : stock.dia * 0.5, min, max);
  }

  steadyRest.visible = state.steadyRest.on;
  if (state.steadyRest.on) {
    const x = CHUCK_FACE_X + state.steadyRest.pos;
    const i = sliceIndexAt(x);
    steadyRest.userData.update(x, i >= 0 ? profileRadii[i] : stock.dia * 0.5);
  }

  if (chuckGuard.userData.open !== state.guardOpen) chuckGuard.userData.setOpen(state.guardOpen);
  chuckGuard.userData.update(dt);

  const { spindle } = CONFIG.physics;
  controlPanel.userData.update(state.currentRPM);
  controlPanel.userData.setKnob((state.targetRPM - spindle.minRpm) / (spindle.maxRpm - spindle.minRpm));
}
