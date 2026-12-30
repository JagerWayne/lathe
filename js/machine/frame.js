// Static structure: bench, bed (with leadscrew) and headstock.
import * as THREE from 'three';
import { CONFIG } from '../config.js';
import { scene } from '../scene/renderer.js';
import { matRed, matYellow, matBlack, matAnodized, matSteel, matDarkSteel, matBench } from '../scene/surfaces.js';
import { latheGroup, addMesh } from './parts.js';
import { roundSegments } from '../constants.js';

// Workshop Floor & 1 cm Grid
const g = CONFIG.appearance.grid;
const benchGeo = new THREE.PlaneGeometry(240, 240);
const bench = new THREE.Mesh(benchGeo, matBench);
bench.rotation.x = -Math.PI / 2;
bench.receiveShadow = true;
scene.add(bench);

const grid = new THREE.GridHelper(g.size, g.divisions, g.centerColor, g.color);
grid.position.y = 0.02;
scene.add(grid);

// --- 4A. EXTRUSION BED: 60 cm (L) x 16 cm (W) x 6 cm (H) ---
// Recessed central chip trough allows 15 cm diameter (7.5 cm radius) stock at Y = 12 cm
const bedGroup = new THREE.Group();
latheGroup.add(bedGroup);

// Lower solid base plate (60 x 16 x 2.4)
addMesh(bedGroup, new THREE.BoxGeometry(60, 2.4, 16), matBlack, 0, 1.2, 0);
// Front & rear aluminum T-slot extrusion rails (height up to Y=6)
addMesh(bedGroup, new THREE.BoxGeometry(60, 3.6, 3.2), matBlack, 0, 4.2, 6.4);
addMesh(bedGroup, new THREE.BoxGeometry(60, 3.6, 3.2), matBlack, 0, 4.2, -6.4);
// Center linear rail strips inside trough
addMesh(bedGroup, new THREE.BoxGeometry(58, 0.8, 1.4), matSteel, 0, 2.8, 2.4);
addMesh(bedGroup, new THREE.BoxGeometry(58, 0.8, 1.4), matSteel, 0, 2.8, -2.4);
// Yellow bed skirt aprons along front & back (matching reference profile)
addMesh(bedGroup, new THREE.BoxGeometry(60.4, 1.4, 0.7), matYellow, 0, 5.1, 8.05);
addMesh(bedGroup, new THREE.BoxGeometry(60.4, 1.4, 0.7), matYellow, 0, 5.1, -8.05);
// T-slot groove highlights along top of rails
addMesh(bedGroup, new THREE.BoxGeometry(59.6, 0.15, 0.6), matDarkSteel, 0, 6.02, 6.4);
addMesh(bedGroup, new THREE.BoxGeometry(59.6, 0.15, 0.6), matDarkSteel, 0, 6.02, -6.4);

// Extrusion right end-cap profile (silver T-slot cross-section detail)
addMesh(bedGroup, new THREE.BoxGeometry(0.3, 5.2, 14.8), matSteel, 30.05, 3.0, 0);
for (let zOff of [-5.2, -1.8, 1.8, 5.2]) {
  addMesh(bedGroup, new THREE.BoxGeometry(0.36, 1.2, 1.2), matBlack, 30.08, 3.0, zOff);
}
// End tension hex bolts
const boltGeo = new THREE.CylinderGeometry(0.45, 0.45, 1.2, 6);
for (let zOff of [-6.4, 6.4]) {
  addMesh(bedGroup, boltGeo, matSteel, 30.6, 1.6, zOff, 0, 0, Math.PI / 2);
  addMesh(bedGroup, boltGeo, matSteel, -30.6, 1.6, zOff, 0, 0, Math.PI / 2);
}
// Side bed bolts
for (let xOff = -24; xOff <= 24; xOff += 8) {
  addMesh(bedGroup, new THREE.CylinderGeometry(0.3, 0.3, 0.5, 6), matSteel, xOff, 1.5, 8.1, Math.PI / 2, 0, 0);
}

// Longitudinal Bed Leadscrew (front)
export const bedLeadscrew = addMesh(
  bedGroup,
  new THREE.CylinderGeometry(0.45, 0.45, 42, roundSegments(12)),
  matSteel,
  2, 4.4, 8.6, 0, 0, Math.PI / 2
);
bedLeadscrew.userData.fixed = false;
// Leadscrew bearing blocks
addMesh(bedGroup, new THREE.BoxGeometry(1.4, 1.0, 1.6), matAnodized, -18.5, 4.4, 8.6);
addMesh(bedGroup, new THREE.BoxGeometry(1.4, 1.0, 1.6), matAnodized, 23.0, 4.4, 8.6);

// --- 4B. HEADSTOCK (Left): 16 cm x 16 cm x 18 cm ---
const headstockGroup = new THREE.Group();
headstockGroup.position.set(-22, 6, 0); // Spans X: -30..-14, Y: 6..24, Z: -8..+8
latheGroup.add(headstockGroup);

// Stepped chamfered red housing (extruded octagon-like cross-section)
const hsShape = new THREE.Shape();
hsShape.moveTo(-8, 0);
hsShape.lineTo(8, 0);
hsShape.lineTo(8, 13.5);
hsShape.lineTo(5.2, 18);
hsShape.lineTo(-5.2, 18);
hsShape.lineTo(-8, 13.5);
hsShape.closePath();

const hsGeo = new THREE.ExtrudeGeometry(hsShape, { depth: 16, bevelEnabled: true, bevelThickness: 0.35, bevelSize: 0.35, bevelSegments: 2 });
hsGeo.rotateY(Math.PI / 2);
hsGeo.translate(-8, 0, 0);
const headstockBody = addMesh(headstockGroup, hsGeo, matRed);

// Black belt-cover band wrapping around headstock (reference detail)
const beltGeo = new THREE.ExtrudeGeometry(hsShape, { depth: 1.5, bevelEnabled: false });
beltGeo.rotateY(Math.PI / 2);
beltGeo.translate(-4.2, 0.05, 0);
const beltMesh = addMesh(headstockGroup, beltGeo, matBlack);
beltMesh.scale.set(1, 1.01, 1.02);

// Yellow accent side plate & rear raised spine
addMesh(headstockGroup, new THREE.BoxGeometry(15.6, 1.2, 16.4), matYellow, 0, 0.6, 0);
// The spine stays low and to the rear, outside the swing of Ø150 stock
addMesh(headstockGroup, new THREE.BoxGeometry(9.4, 1.6, 1.6), matRed, 9.7, 0.8, -7.2);
addMesh(headstockGroup, new THREE.BoxGeometry(9.4, 0.3, 1.6), matYellow, 9.7, 1.75, -7.2);

// Top 4 hex bolts on headstock
const topBoltGeo = new THREE.CylinderGeometry(0.55, 0.55, 1.1, 6);
for (let bx of [-5.2, 1.8]) {
  for (let bz of [-2.8, 2.8]) {
    addMesh(headstockGroup, topBoltGeo, matSteel, bx, 18.5, bz);
  }
}

// Circular black bearing flange on right face of headstock (centered at spindle Y=12 -> local Y=6)
addMesh(headstockGroup, new THREE.CylinderGeometry(4.4, 4.6, 0.9, roundSegments(32)), matBlack, 8.3, 6.0, 0, 0, 0, Math.PI / 2);
for (let a = 0; a < 4; a++) {
  const ang = a * Math.PI / 2 + Math.PI / 4;
  addMesh(headstockGroup, new THREE.CylinderGeometry(0.32, 0.32, 0.6, roundSegments(10)), matSteel, 8.7, 6.0 + Math.sin(ang) * 3.5, Math.cos(ang) * 3.5, 0, 0, Math.PI / 2);
}
