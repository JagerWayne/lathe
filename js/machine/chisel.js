// Hand-held chisel model used in manual carving mode.
import * as THREE from 'three';
import { scene } from '../scene/renderer.js';
import { matSteel, matBrass, matHandleWood } from '../scene/surfaces.js';
import { addMesh } from './parts.js';

// --- 4G. MANUAL HANDHELD CHISEL MODEL ---
export const manualToolGroup = new THREE.Group();
manualToolGroup.visible = false;
scene.add(manualToolGroup);

export const chiselBlade = addMesh(manualToolGroup, new THREE.BoxGeometry(0.8, 0.28, 7.5), matSteel, 0, 0, 3.8);
addMesh(manualToolGroup, new THREE.CylinderGeometry(0.62, 0.55, 1.2, 16), matBrass, 0, 0, 7.8, Math.PI / 2, 0, 0);
addMesh(manualToolGroup, new THREE.CylinderGeometry(0.95, 0.68, 9.5, 18), matHandleWood, 0, 0, 13.0, Math.PI / 2, 0, 0);
