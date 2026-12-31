// Spindle and workholding: faceplate, 3/4-jaw chucks, ER32 collet and spur drive.
import * as THREE from 'three';
import { CONFIG } from '../config.js';
import { SPINDLE_Y, CHUCK_FACE_X, roundSegments } from '../constants.js';
import { state, stock } from '../state.js';
import { profileRadii, getSliceSpacing, blankLimit } from '../workpiece/profile.js';
import { matYellow, matBlack, matSteel, matBrass } from '../scene/surfaces.js';
import { hardware } from '../kit.js';
import { latheGroup, addMesh } from './parts.js';

const { faceplateRadius } = CONFIG.machine.chuck;
const jawCfg = CONFIG.tools.workholding.jawChuck;

export const spindleGroup = new THREE.Group();
spindleGroup.position.set(-14, SPINDLE_Y, 0);
latheGroup.add(spindleGroup);

// Stepped spindle shaft
addMesh(spindleGroup, new THREE.CylinderGeometry(1.9, 2.1, 3.6, roundSegments(28)), matSteel, 1.8, 0, 0, 0, 0, Math.PI / 2);

// Faceplate with its wood screws
const faceplateGroup = new THREE.Group();
spindleGroup.add(faceplateGroup);
addMesh(faceplateGroup, new THREE.CylinderGeometry(faceplateRadius, faceplateRadius, 0.95, roundSegments(40)), matSteel, 4.02, 0, 0, 0, 0, Math.PI / 2);
addMesh(faceplateGroup, new THREE.CylinderGeometry(0.55, 0.75, 0.6, roundSegments(16)), matBrass, 4.6, 0, 0, 0, 0, Math.PI / 2);
for (let i = 0; i < 4; i++) {
  const a = (i * Math.PI) / 2;
  addMesh(faceplateGroup, new THREE.BoxGeometry(0.2, 0.45, 2.2), matBlack, 4.45, Math.sin(a) * 2.8, Math.cos(a) * 2.8, a, 0, 0);
}
addMesh(faceplateGroup, new THREE.TorusGeometry(faceplateRadius - 0.15, 0.12, 8, roundSegments(40)), matYellow, 4.4, 0, 0, 0, Math.PI / 2, 0);
const screws = hardware.createFaceplateScrews();
faceplateGroup.add(screws);

const holders = {
  faceplate: faceplateGroup,
  '3jaw': hardware.createThreeJawChuck(),
  '4jaw': hardware.createFourJawChuck(),
  collet: hardware.createColletChuck(),
  spur: hardware.createSpurDrive()
};
for (const g of Object.values(holders)) if (g !== faceplateGroup) spindleGroup.add(g);

const jawCount = { '3jaw': 3, '4jaw': 4 };
// Depth past the stock face that the device covers (material there cannot be cut)
export const chuckEnvelope = { reach: 0, radius: faceplateRadius + 0.2, bodyRadius: faceplateRadius + 0.2 };

/** Radius the holder grips at, at ring angle theta. */
function gripRadius(theta, depth) {
  const spacing = getSliceSpacing();
  let r = 0;
  for (let i = 0; i <= stock.end && i * spacing <= depth; i++) {
    r = Math.max(r, Math.min(profileRadii[i], blankLimit(theta, i * spacing)));
  }
  return r;
}

export function updateChuckJaws() {
  const type = state.chuckType;
  for (const [key, g] of Object.entries(holders)) g.visible = key === type;
  const depth = jawCfg.jawDepth + jawCfg.lipDepth;
  const count = jawCount[type];
  const env = chuckEnvelope;
  if (count) {
    const g = holders[type];
    g.userData.setStockRadius(Array.from({ length: count }, (_, i) => gripRadius((i / count) * Math.PI * 2, depth)));
    env.reach = g.userData.reachX - g.userData.jaws[0].parent.position.x - CONFIG.tools.faceX;
    env.radius = g.userData.outerRadius;
    env.bodyRadius = jawCfg.bodyRadius + 0.1;
    return;
  }
  const grip = Math.max(0.05, gripRadius(0, 1));
  if (type === 'faceplate') {
    screws.userData.setStockRadius(stock.dia * 0.5);
    Object.assign(env, { reach: 0, radius: faceplateRadius + 0.2, bodyRadius: faceplateRadius + 0.2 });
    return;
  }
  const g = holders[type];
  g.userData.setStockRadius(grip);
  const reach = type === 'collet' ? g.userData.reachX - CONFIG.tools.faceX : 0;
  Object.assign(env, { reach, radius: g.userData.outerRadius, bodyRadius: g.userData.outerRadius });
}

/** World X of the right-most face of the holder. */
export const holderFrontX = () => CHUCK_FACE_X + chuckEnvelope.reach;
