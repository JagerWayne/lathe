// Freehand carving: pointer input on the 3D view and on the PiP.
import * as THREE from 'three';
import { CONFIG } from '../config.js';
import { CHUCK_FACE_X, SPINDLE_Y } from '../constants.js';
import { chuckEnvelope } from '../machine/spindle.js';
import { state, stock } from '../state.js';
import { canvas, camera, controls, pipCam } from '../scene/renderer.js';
import { beginManualSweep, flushManualSweep } from '../sim/cutting.js';
import { pressOnWork } from '../sim/path-geom.js';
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

/** Moves the chisel to (x, z). A press past the end of the stock is refused and moves nothing. */
function aimChisel(x, z, press) {
  if (press && !pressOnWork(x - CHUCK_FACE_X, stock.len)) return false;
  setChiselTarget(x, fingerDepth(z));
  return true;
}

function project3DPointerToCarve(clientX, clientY, press) {
  const rect = canvas.getBoundingClientRect();
  pointerNDC.x = ((clientX - rect.left) / rect.width) * 2 - 1;
  pointerNDC.y = -((clientY - rect.top) / rect.height) * 2 + 1;
  raycaster.setFromCamera(pointerNDC, camera);
  if (raycaster.ray.intersectPlane(carvePlane, intersectPt)) {
    return aimChisel(intersectPt.x, intersectPt.z, press);
  }
  return false;
}

const fingers = new Set();   // pointers that went down on the canvas
let strokeId = null;         // the one of them that is carving

canvas.addEventListener('pointerdown', (e) => {
  if (e.button !== 0) return;               // right and middle buttons only turn and pan the camera
  if (e.isPrimary) fingers.clear();         // forget lost pointers
  fingers.add(e.pointerId);
  if (state.carvingMode === 'manual' && !state.measuring && state.handCut && fingers.size === 1) {
    if (project3DPointerToCarve(...fingerAim(e), true)) {
      // Lock orbit if user starts dragging near the workpiece envelope
      if (state.manualWorldZ < stock.dia * 0.5 + 3.0) {
        strokeId = e.pointerId;
        startManualStroke();
        controls.enabled = false;
      }
    }
  } else if (fingers.size >= 2) {
    if (state.isManualDragging) flushManualSweep();
    state.isManualDragging = false;
    controls.enabled = true;
  }
});

canvas.addEventListener('pointermove', (e) => {
  if (state.carvingMode === 'manual' && state.isManualDragging && e.pointerId === strokeId) {
    project3DPointerToCarve(...fingerAim(e));
  }
});

function endManualDrag(e) {
  if (!fingers.delete(e.pointerId)) return;  // a finger on a lever or the top view
  if (e.pointerId === strokeId) {
    strokeId = null;
    if (state.isManualDragging) flushManualSweep();
    state.isManualDragging = false;
  }
  if (!fingers.size) controls.enabled = true;
}
window.addEventListener('pointerup', endManualDrag);
window.addEventListener('pointercancel', endManualDrag);

// Direct carving inside the 2D Top-Down PiP frame
export const pipFrame = document.getElementById('pip-frame');
function projectPiPPointerToCarve(clientX, clientY, press) {
  const rect = pipFrame.getBoundingClientRect();
  const nx = ((clientX - rect.left) / rect.width) * 2 - 1;
  const ny = ((clientY - rect.top) / rect.height) * 2 - 1;
  const wx = pipCam.position.x + nx * ((pipCam.right - pipCam.left) * 0.5);
  const wz = pipCam.position.z + ny * ((pipCam.top - pipCam.bottom) * 0.5);
  return aimChisel(wx, wz, press);
}

pipFrame.addEventListener('pointerdown', (e) => {
  if (e.target.id === 'btn-pip-cycle' || e.button !== 0) return;
  if (state.carvingMode === 'manual' && !state.measuring && state.handCut &&
      projectPiPPointerToCarve(...fingerAim(e), true)) {
    startManualStroke();
    pipFrame.setPointerCapture(e.pointerId);
  }
});
pipFrame.addEventListener('pointermove', (e) => {
  if (state.carvingMode === 'manual' && state.isManualDragging && pipFrame.hasPointerCapture(e.pointerId)) {
    projectPiPPointerToCarve(...fingerAim(e));
  }
});
function endPiPDrag(e) {
  if (pipFrame.hasPointerCapture(e.pointerId)) {
    pipFrame.releasePointerCapture(e.pointerId);
    state.isManualDragging = false;
    flushManualSweep();
  }
}
pipFrame.addEventListener('pointerup', endPiPDrag);
pipFrame.addEventListener('pointercancel', endPiPDrag);
