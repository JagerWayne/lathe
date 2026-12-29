// Tailstock, quill and live center.
import * as THREE from 'three';
import { SPINDLE_Y } from '../constants.js';
import { matRed, matYellow, matBlack, matAnodized, matSteel, matDarkSteel } from '../scene/surfaces.js';
import { latheGroup, addMesh } from './parts.js';

// --- 4F. TAILSTOCK (Right) ---
export const tailstockGroup = new THREE.Group();
latheGroup.add(tailstockGroup);

// Base riding on extrusion bed
addMesh(tailstockGroup, new THREE.BoxGeometry(10.5, 2.2, 13.4), matBlack, 5.2, 7.1, 0);
// Chamfered red rear body (matching reference)
const tsShape = new THREE.Shape();
tsShape.moveTo(-4.8, 0);
tsShape.lineTo(4.8, 0);
tsShape.lineTo(4.8, 8.8);
tsShape.lineTo(2.4, 12.2);
tsShape.lineTo(-2.4, 12.2);
tsShape.lineTo(-4.8, 8.8);
tsShape.closePath();
const tsGeo = new THREE.ExtrudeGeometry(tsShape, { depth: 5.5, bevelEnabled: true, bevelThickness: 0.25, bevelSize: 0.25, bevelSegments: 2 });
tsGeo.rotateY(Math.PI / 2);
addMesh(tailstockGroup, tsGeo, matRed, 4.6, 8.0, 0);

// Forward yellow quill barrel housing (matching reference front block)
addMesh(tailstockGroup, new THREE.BoxGeometry(5.6, 4.4, 4.4), matYellow, 2.4, SPINDLE_Y, 0);
// Tailstock lock lever
addMesh(tailstockGroup, new THREE.CylinderGeometry(0.22, 0.22, 3.6, 10), matSteel, 4.5, 10.6, 4.2, 0.7, 0, 0);
addMesh(tailstockGroup, new THREE.SphereGeometry(0.55, 12, 12), matYellow, 4.5, 11.8, 5.4);

// Rear knurled handwheel
export const tailHandwheel = new THREE.Group();
tailHandwheel.position.set(11.4, SPINDLE_Y, 0);
tailstockGroup.add(tailHandwheel);
addMesh(tailHandwheel, new THREE.CylinderGeometry(3.4, 3.4, 2.0, 24), matBlack, 0, 0, 0, 0, 0, Math.PI / 2);
for (let i = 0; i < 12; i++) {
  const a = (i * Math.PI * 2) / 12;
  addMesh(tailHandwheel, new THREE.BoxGeometry(1.9, 0.35, 0.35), matDarkSteel, 0, Math.sin(a) * 3.4, Math.cos(a) * 3.4);
}

// Extendable Quill & Rotating Live Center
export const quillGroup = new THREE.Group();
quillGroup.position.set(0, SPINDLE_Y, 0);
tailstockGroup.add(quillGroup);
addMesh(quillGroup, new THREE.CylinderGeometry(1.15, 1.15, 5.6, 24), matSteel, 1.4, 0, 0, 0, 0, Math.PI / 2);

export const liveCenter = new THREE.Group();
liveCenter.position.set(-1.4, 0, 0);
quillGroup.add(liveCenter);
addMesh(liveCenter, new THREE.CylinderGeometry(1.3, 1.1, 1.2, 24), matAnodized, -0.6, 0, 0, 0, 0, Math.PI / 2);
addMesh(liveCenter, new THREE.ConeGeometry(0.95, 2.0, 24), matSteel, -2.2, 0, 0, 0, 0, Math.PI / 2);
