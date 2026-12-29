// Freehand carving: pointer input on the 3D view and on the PiP.
import * as THREE from 'three';
import { CONFIG } from '../config.js';
import { CHUCK_FACE_X, SPINDLE_Y } from '../constants.js';
import { chuckEnvelope } from '../machine/spindle.js';
import { state, stock } from '../state.js';
import { canvas, camera, controls, pipCam } from '../scene/renderer.js';
import { beginManualSweep, flushManualSweep } from '../sim/cutting.js';

const raycaster = new THREE.Raycaster();
const carvePlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -SPINDLE_Y);
const pointerNDC = new THREE.Vector2();
const intersectPt = new THREE.Vector3();

export function setChiselTarget(worldX, worldZ) {
  const minX = CHUCK_FACE_X + Math.max(0.2, chuckEnvelope.reach + 0.1);
  state.manualWorldX = THREE.MathUtils.clamp(worldX, minX, CHUCK_FACE_X + stock.len - 0.1);
  state.manualWorldZ = THREE.MathUtils.clamp(worldZ, 0, CONFIG.machine.travel.chisel.maxRadius);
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
    setChiselTarget(intersectPt.x, intersectPt.z);
    return true;
  }
  return false;
}

let activeTouchCount = 0;
canvas.addEventListener('pointerdown', (e) => {
  activeTouchCount++;
  if (state.carvingMode === 'manual' && !state.measuring && activeTouchCount === 1) {
    if (project3DPointerToCarve(e.clientX, e.clientY)) {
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
    project3DPointerToCarve(e.clientX, e.clientY);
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
  setChiselTarget(wx, wz);
}

pipFrame.addEventListener('pointerdown', (e) => {
  if (e.target.id === 'btn-pip-cycle') return;
  if (state.carvingMode === 'manual' && !state.measuring) {
    startManualStroke();
    pipFrame.setPointerCapture(e.pointerId);
    projectPiPPointerToCarve(e.clientX, e.clientY);
  }
});
pipFrame.addEventListener('pointermove', (e) => {
  if (state.carvingMode === 'manual' && state.isManualDragging && pipFrame.hasPointerCapture(e.pointerId)) {
    projectPiPPointerToCarve(e.clientX, e.clientY);
  }
});
pipFrame.addEventListener('pointerup', (e) => {
  if (pipFrame.hasPointerCapture(e.pointerId)) {
    pipFrame.releasePointerCapture(e.pointerId);
    state.isManualDragging = false;
    flushManualSweep();
  }
});
