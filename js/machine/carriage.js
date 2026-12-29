// Carriage, cross-slide, tool post and the mounted tool model.
import * as THREE from 'three';
import { CONFIG } from '../config.js';
import { SPINDLE_Y } from '../constants.js';
import { state } from '../state.js';
import { getMountedToolSpec } from '../sim/tools.js';
import { matRed, matYellow, matBlack, matAnodized, matSteel, matDarkSteel, matBrass, matCarbide } from '../scene/surfaces.js';
import { latheGroup, addMesh } from './parts.js';

const size = CONFIG.machine.carriage;

// --- 4E. CROSS-SLIDE CARRIAGE & TOOL POST ---
export const carriageGroup = new THREE.Group();
latheGroup.add(carriageGroup);

// Main saddle block riding on front bed rail
const saddleBody = addMesh(carriageGroup, new THREE.BoxGeometry(size.saddleWidth - 0.2, 3.4, 4.2), matAnodized, 0, 6.6, 7.6);
// Front clamping bolts (matching reference image)
addMesh(carriageGroup, new THREE.CylinderGeometry(0.65, 0.65, 0.9, 6), matBrass, -1.8, 6.4, 9.9, Math.PI / 2, 0, 0);
addMesh(carriageGroup, new THREE.CylinderGeometry(0.65, 0.65, 0.9, 6), matBrass, 1.8, 6.4, 9.9, Math.PI / 2, 0, 0);
// Red carriage accent trim
addMesh(carriageGroup, new THREE.BoxGeometry(size.saddleWidth, 0.55, 4.4), matRed, 0, 8.4, 7.6);
// Cross-slide guide rails spanning Z
addMesh(carriageGroup, new THREE.BoxGeometry(4.4, 1.0, 12.0), matBlack, 0, 8.8, 6.8);
// Orientation is baked into the geometry so rotation.z spins about the shaft.
export const crossLeadscrew = addMesh(carriageGroup, new THREE.CylinderGeometry(0.32, 0.32, 13.4, 10).rotateX(Math.PI / 2), matSteel, 0, 8.8, 7.2);
// Cross-slide handwheel at front
export const crossWheel = addMesh(carriageGroup, new THREE.CylinderGeometry(1.4, 1.4, 0.6, 18), matYellow, 0, 8.8, 14.0, Math.PI / 2, 0, 0);

// Moving Cross-Slide & Tool Post (moves along Z)
export const crossSlideGroup = new THREE.Group();
carriageGroup.add(crossSlideGroup);

addMesh(crossSlideGroup, new THREE.BoxGeometry(size.crossSlideWidth, 1.5, 5.2), matAnodized, 0, 10.0, 2.8);
// Compound angle top plate
const compoundPlate = addMesh(crossSlideGroup, new THREE.BoxGeometry(3.8, 0.7, 4.2), matYellow, 0, 11.0, 2.8, 0, -0.18, 0);
// Tool post block
const toolPostMesh = addMesh(crossSlideGroup, new THREE.BoxGeometry(size.toolpostWidth, 2.2, size.toolpostWidth), matBlack, 0, 12.2, 2.8);
addMesh(crossSlideGroup, new THREE.CylinderGeometry(0.45, 0.45, 1.0, 6), matSteel, 0, 13.6, 2.8);

// Active Mounted Tool Holder (tip sits precisely at local (0, SPINDLE_Y, 0))
export const mountedToolGroup = new THREE.Group();
mountedToolGroup.position.set(0, SPINDLE_Y, 0);
crossSlideGroup.add(mountedToolGroup);

const toolShank = addMesh(mountedToolGroup, new THREE.BoxGeometry(0.8, 0.8, 4.2), matDarkSteel, 0, 0, 2.5);
const toolTipMesh = addMesh(mountedToolGroup, new THREE.BoxGeometry(0.4, 0.5, 1.0), matSteel, 0, 0, 0.4);

export function rebuildMountedToolVisual() {
  const toolKey = state.mountedTool;
  const widthCm = getMountedToolSpec().width;

  toolTipMesh.geometry.dispose();
  if (toolKey === 'hss') {
    toolTipMesh.geometry = new THREE.BoxGeometry(widthCm, 0.55, 1.1);
    toolTipMesh.material = matSteel;
    toolTipMesh.position.set(0, 0, 0.55);
  } else if (toolKey === 'carbide') {
    const tri = new THREE.CylinderGeometry(0.42, 0.42, 0.28, 3);
    tri.rotateY(Math.PI);
    toolTipMesh.geometry = tri;
    toolTipMesh.material = matCarbide;
    toolTipMesh.position.set(0, 0.08, 0.38);
  } else if (toolKey === 'parting') {
    toolTipMesh.geometry = new THREE.BoxGeometry(widthCm, 0.9, 1.8);
    toolTipMesh.material = matSteel;
    toolTipMesh.position.set(0, -0.1, 0.9);
  } else {
    const cone = new THREE.ConeGeometry(widthCm * 0.6, 1.1, 4);
    cone.rotateX(-Math.PI / 2);
    toolTipMesh.geometry = cone;
    toolTipMesh.material = matCarbide;
    toolTipMesh.position.set(0, 0, 0.55);
  }
}
