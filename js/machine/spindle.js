// Spindle, faceplate and 3-jaw chuck (rotating parts).
import * as THREE from 'three';
import { CONFIG } from '../config.js';
import { SPINDLE_Y, SLICES, SEGMENTS, JAW_DEPTH } from '../constants.js';
import { stock } from '../state.js';
import { profileRadii } from '../workpiece/profile.js';
import { matYellow, matBlack, matAnodized, matSteel, matDarkSteel, matBrass } from '../scene/surfaces.js';
import { latheGroup, addMesh } from './parts.js';

const { chuck } = CONFIG.machine;

// --- 4C. SPINDLE, FACEPLATE & 3-JAW CHUCK (Centered at Y = 12 cm) ---
export const spindleGroup = new THREE.Group();
spindleGroup.position.set(-14, SPINDLE_Y, 0);
latheGroup.add(spindleGroup);

// Stepped spindle shaft
addMesh(spindleGroup, new THREE.CylinderGeometry(1.9, 2.1, 3.6, 28), matSteel, 1.8, 0, 0, 0, 0, Math.PI / 2);

// Faceplate Assembly (Radius 4.5 cm)
export const faceplateGroup = new THREE.Group();
spindleGroup.add(faceplateGroup);
addMesh(faceplateGroup, new THREE.CylinderGeometry(chuck.faceplateRadius, chuck.faceplateRadius, 0.95, 40), matSteel, 4.02, 0, 0, 0, 0, Math.PI / 2);
addMesh(faceplateGroup, new THREE.CylinderGeometry(0.55, 0.75, 0.6, 16), matBrass, 4.6, 0, 0, 0, 0, Math.PI / 2);
// Reference visual notches so spin is unmistakable
for (let i = 0; i < 4; i++) {
  const a = (i * Math.PI) / 2;
  addMesh(faceplateGroup, new THREE.BoxGeometry(0.2, 0.45, 2.2), matBlack, 4.45, Math.sin(a) * 2.8, Math.cos(a) * 2.8, a, 0, 0);
}

// 3-Jaw Chuck Assembly (upgradable toggle)
export const chuckGroup = new THREE.Group();
chuckGroup.visible = false;
spindleGroup.add(chuckGroup);
addMesh(chuckGroup, new THREE.CylinderGeometry(chuck.bodyRadius - 0.1, chuck.bodyRadius - 0.1, 2.8, 36), matSteel, 3.1, 0, 0, 0, 0, Math.PI / 2);
addMesh(chuckGroup, new THREE.CylinderGeometry(chuck.bodyRadius, chuck.bodyRadius, 0.4, 36), matYellow, 2.1, 0, 0, 0, 0, Math.PI / 2);
// Each jaw: a master slide on the chuck face (behind the stock end) plus a
// gripping finger that wraps the outside of the stock.
const chuckJaws = [];
const jawGeo = new THREE.BoxGeometry(1, 1, 1);
for (let i = 0; i < 3; i++) {
  const jawPivot = new THREE.Group();
  jawPivot.rotation.x = (i * Math.PI * 2) / 3;
  const slide = addMesh(jawPivot, jawGeo, matDarkSteel, 4.2, 0, 0);
  const finger = addMesh(jawPivot, jawGeo, matAnodized, 4.5 + JAW_DEPTH / 2, 0, 0);
  chuckGroup.add(jawPivot);
  chuckJaws.push({ slide, finger });
}

/** Radius the jaws grip at: the largest radius inside the clamped zone. */
function getGripRadius() {
  const spacing = stock.len / SEGMENTS;
  let r = 0;
  for (let i = 0; i < SLICES && i * spacing <= JAW_DEPTH; i++) r = Math.max(r, profileRadii[i]);
  return r;
}
export let jawInnerR = 4;
export let jawOuterR = 6;

export function updateChuckJaws() {
  jawInnerR = getGripRadius();
  jawOuterR = Math.min(jawInnerR + chuck.jawMaxHeight, Math.max(jawInnerR + chuck.jawMinHeight, chuck.jawPreferredOuterRadius));
  const slideIn = Math.min(jawInnerR, 3.0);
  for (const { slide, finger } of chuckJaws) {
    finger.scale.set(JAW_DEPTH, jawOuterR - jawInnerR, chuck.jawWidth);
    finger.position.y = (jawInnerR + jawOuterR) / 2;
    slide.scale.set(0.62, jawOuterR - slideIn, chuck.jawWidth - 0.1);
    slide.position.y = (slideIn + jawOuterR) / 2;
  }
}
