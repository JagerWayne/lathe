// Freehand carving: pointer input on the 3D view and on the PiP.
import * as THREE from 'three';
import { CONFIG } from '../config.js';
import { CHUCK_FACE_X, SPINDLE_Y } from '../constants.js';
import { chuckEnvelope } from '../machine/spindle.js';
import { state, stock } from '../state.js';
import { canvas, camera, controls, pipCam } from '../scene/renderer.js';
import { beginManualSweep, flushManualSweep } from '../sim/cutting.js';
import { fingerAim, fingerDepth } from '../ui/finger.js';

const raycaster = new THREE.Raycaster();
const carvePlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -SPINDLE_Y);
const pointerNDC = new THREE.Vector2();
const intersectPt = new THREE.Vector3();

export function setChiselTarget(worldX, worldZ) {
  const half = state.chiselWidthMm / 20;
  const minX = CHUCK_FACE_X + Math.max(0.2, chuckEnvelope.reach + half + 0.05);
  const maxX = CHUCK_FACE_X + stock.len - 0.1;
  let x = THREE.MathUtils.clamp(worldX, minX, maxX);
  if (state.steadyRest.on) x = clearOfSteadyRest(x, half, minX, maxX);
  state.manualWorldX = x;
  state.manualWorldZ = THREE.MathUtils.clamp(worldZ, 0, CONFIG.machine.travel.chisel.maxRadius);
}

/** Keeps the chisel, its handle and the tool rest out of the steady rest. */
function clearOfSteadyRest(x, half, minX, maxX) {
  const restX = CHUCK_FACE_X + state.steadyRest.pos;
  const { halfWidth } = CONFIG.machine.steadyRest;
  const margin = halfWidth + Math.max(half, CONFIG.tools.manual.handleRadius) + 0.05;
  if (Math.abs(x - restX) >= margin) return x;
  // The tool rest needs about 5 cm between the chuck and the steady rest
  const leftOk = restX - margin >= minX && restX - halfWidth - (CHUCK_FACE_X + chuckEnvelope.reach + 0.1) >= 4.9;
  const rightOk = restX + margin <= maxX;
  if (leftOk && (x < restX || !rightOk)) return restX - margin;
  return rightOk ? restX + margin : x;
}

function startManualStroke() {
  beginManualSweep();
  state.isManualDragging = true;
}

function project3DPointerToCarve(clientX, clientY) {
  const rect = canvas.getBoundingClientRect();
  pointerNDC.x = ((clientX - rect.left) / rect.width) * 2 - 1;
  pointerNDC.y = -((clientY - rect.top) / rect.height) * 2 + 1;
  raycaster.setFromCamera(pointerNDC, camera);
  if (raycaster.ray.intersectPlane(carvePlane, intersectPt)) {
    setChiselTarget(intersectPt.x, fingerDepth(intersectPt.z));
    return true;
  }
  return false;
}

let activeTouchCount = 0;
canvas.addEventListener('pointerdown', (e) => {
  activeTouchCount++;
  if (state.carvingMode === 'manual' && !state.measuring && state.handCut && activeTouchCount === 1) {
    if (project3DPointerToCarve(...fingerAim(e))) {
      // Lock orbit if user starts dragging near the workpiece envelope
      if (state.manualWorldZ < stock.dia * 0.5 + 3.0) {
        startManualStroke();
        controls.enabled = false;
      }
    }
  } else if (activeTouchCount >= 2) {
    state.isManualDragging = false;
    controls.enabled = true;
  }
});

canvas.addEventListener('pointermove', (e) => {
  if (state.carvingMode === 'manual' && state.isManualDragging) {
    project3DPointerToCarve(...fingerAim(e));
  }
});

function endManualDrag() {
  if (state.isManualDragging) flushManualSweep();
  activeTouchCount = Math.max(0, activeTouchCount - 1);
  if (activeTouchCount === 0) {
    state.isManualDragging = false;
    controls.enabled = true;
  }
}
window.addEventListener('pointerup', endManualDrag);
window.addEventListener('pointercancel', endManualDrag);

// Direct carving inside the 2D Top-Down PiP frame
export const pipFrame = document.getElementById('pip-frame');
function projectPiPPointerToCarve(clientX, clientY) {
  const rect = pipFrame.getBoundingClientRect();
  const nx = ((clientX - rect.left) / rect.width) * 2 - 1;
  const ny = ((clientY - rect.top) / rect.height) * 2 - 1;
  const wx = pipCam.position.x + nx * ((pipCam.right - pipCam.left) * 0.5);
  const wz = pipCam.position.z + ny * ((pipCam.top - pipCam.bottom) * 0.5);
  setChiselTarget(wx, fingerDepth(wz));
}

pipFrame.addEventListener('pointerdown', (e) => {
  if (e.target.id === 'btn-pip-cycle') return;
  if (state.carvingMode === 'manual' && !state.measuring && state.handCut) {
    startManualStroke();
    pipFrame.setPointerCapture(e.pointerId);
    projectPiPPointerToCarve(...fingerAim(e));
  }
});
pipFrame.addEventListener('pointermove', (e) => {
  if (state.carvingMode === 'manual' && state.isManualDragging && pipFrame.hasPointerCapture(e.pointerId)) {
    projectPiPPointerToCarve(...fingerAim(e));
  }
});
pipFrame.addEventListener('pointerup', (e) => {
  if (pipFrame.hasPointerCapture(e.pointerId)) {
    pipFrame.releasePointerCapture(e.pointerId);
    state.isManualDragging = false;
    flushManualSweep();
  }
});
