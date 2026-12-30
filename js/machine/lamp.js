// Articulated work lamp.
import * as THREE from 'three';
import { CONFIG } from '../config.js';
import { SPINDLE_Y, roundSegments } from '../constants.js';
import { scene } from '../scene/renderer.js';
import { matRed, matYellow, matBlack, matAnodized } from '../scene/surfaces.js';
import { latheGroup, addMesh } from './parts.js';

const lamp = CONFIG.appearance.lights.workLamp;

// --- 4D. ARTICULATED WORK LIGHT ---
const lampGroup = new THREE.Group();
lampGroup.position.set(-14, 21, -7.2);
latheGroup.add(lampGroup);

addMesh(lampGroup, new THREE.CylinderGeometry(0.7, 0.9, 1.2, roundSegments(16)), matBlack, 0, 0, 0);
addMesh(lampGroup, new THREE.CylinderGeometry(0.28, 0.28, 12, roundSegments(12)), matAnodized, 3.2, 4.6, 1.4, 0.22, 0, -0.58);
addMesh(lampGroup, new THREE.SphereGeometry(0.55, 14, 14), matYellow, 6.4, 9.2, 2.8);
addMesh(lampGroup, new THREE.CylinderGeometry(0.26, 0.26, 10, roundSegments(12)), matAnodized, 10.6, 10.4, 3.4, 0.12, 0, -1.32);

const lampHead = new THREE.Group();
lampHead.position.set(15.2, 11.2, 4.0);
lampHead.rotation.set(0.35, 0, 0.5);
lampGroup.add(lampHead);
addMesh(lampHead, new THREE.ConeGeometry(1.9, 2.6, 20), matRed, 0, 0, 0);
const ledBulbMat = new THREE.MeshStandardMaterial({
  color: 0xfffbeb, emissive: 0xfde68a, emissiveIntensity: lamp.bulbGlow, roughness: 0.2
});
addMesh(lampHead, new THREE.CircleGeometry(1.6, roundSegments(20)), ledBulbMat, 0, -1.28, 0, Math.PI / 2, 0, 0);

const workSpot = new THREE.SpotLight(lamp.color, lamp.intensity, lamp.distance, THREE.MathUtils.degToRad(lamp.angleDeg), lamp.penumbra, lamp.decay);
workSpot.position.set(1.2, 31.2, -3.2);
workSpot.target.position.set(0, SPINDLE_Y, 0);
scene.add(workSpot);
scene.add(workSpot.target);

export function setWorkLight(on) {
  workSpot.visible = on;
  ledBulbMat.emissiveIntensity = on ? lamp.bulbGlow : 0;
}
setWorkLight(CONFIG.ui.defaults.workLight);
