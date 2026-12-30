// Tailstock, quill, live center and the swappable drill chuck.
import * as THREE from 'three';
import { CONFIG } from '../config.js';
import { SPINDLE_Y, roundSegments } from '../constants.js';
import { state, getTailstockWorldX } from '../state.js';
import { matRed, matYellow, matBlack, matAnodized, matSteel, matDarkSteel } from '../scene/surfaces.js';
import { hardware } from '../kit.js';
import { disposeHardware } from '../modules/hardware.js';
import { latheGroup, addMesh } from './parts.js';

export const tailstockGroup = new THREE.Group();
latheGroup.add(tailstockGroup);

addMesh(tailstockGroup, new THREE.BoxGeometry(10.5, 2.2, 13.4), matBlack, 5.2, 7.1, 0);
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
addMesh(tailstockGroup, new THREE.BoxGeometry(5.6, 4.4, 4.4), matYellow, 2.4, SPINDLE_Y, 0);
addMesh(tailstockGroup, new THREE.CylinderGeometry(0.22, 0.22, 3.6, roundSegments(10)), matSteel, 4.5, 10.6, 4.2, 0.7, 0, 0);
addMesh(tailstockGroup, new THREE.SphereGeometry(0.55, 12, 12), matYellow, 4.5, 11.8, 5.4);

export const tailHandwheel = new THREE.Group();
tailHandwheel.position.set(11.4, SPINDLE_Y, 0);
tailstockGroup.add(tailHandwheel);
addMesh(tailHandwheel, new THREE.CylinderGeometry(3.4, 3.4, 2.0, roundSegments(24)), matBlack, 0, 0, 0, 0, 0, Math.PI / 2);
for (let i = 0; i < 12; i++) {
  const a = (i * Math.PI * 2) / 12;
  addMesh(tailHandwheel, new THREE.BoxGeometry(1.9, 0.35, 0.35), matDarkSteel, 0, Math.sin(a) * 3.4, Math.cos(a) * 3.4);
}
const tailCollar = hardware.createMicrometerCollar({ radius: 1.5 });
tailCollar.rotation.y = -Math.PI / 2;
tailCollar.position.set(10.0, SPINDLE_Y, 0);
tailstockGroup.add(tailCollar);

export const quillGroup = new THREE.Group();
quillGroup.position.set(0, SPINDLE_Y, 0);
tailstockGroup.add(quillGroup);
addMesh(quillGroup, new THREE.CylinderGeometry(1.15, 1.15, 5.6, roundSegments(24)), matSteel, 1.4, 0, 0, 0, 0, Math.PI / 2);

const TOOL_X = -1.4;   // nose of the quill
export const liveCenter = new THREE.Group();
liveCenter.position.set(TOOL_X, 0, 0);
quillGroup.add(liveCenter);
addMesh(liveCenter, new THREE.CylinderGeometry(1.3, 1.1, 1.2, roundSegments(24)), matAnodized, -0.6, 0, 0, 0, 0, Math.PI / 2);
addMesh(liveCenter, new THREE.ConeGeometry(0.95, 2.0, 24), matSteel, -2.2, 0, 0, 0, 0, Math.PI / 2);

let drill = null;
export const getDrill = () => drill?.userData ?? null;

export function rebuildTailTool() {
  if (drill) disposeHardware(drill);
  drill = null;
  liveCenter.visible = state.tailTool === 'live';
  if (state.tailTool === 'live') return;
  drill = hardware.createDrillChuck({ bit: state.tailTool, diaMm: state.drillDia[state.tailTool] });
  drill.position.x = TOOL_X;
  quillGroup.add(drill);
}

/** World X of the point of whatever is in the quill. */
export function getTailTipWorldX(slide = state.tailstockSlide, quill = state.quillExt) {
  const base = getTailstockWorldX(slide) - quill;
  return drill ? base + TOOL_X + drill.userData.tipX : base - CONFIG.machine.tailstock.liveTipOffset;
}

export function updateTailstock() {
  tailstockGroup.position.x = getTailstockWorldX();
  quillGroup.position.x = -state.quillExt;
  const a = state.quillExt * Math.PI * 2 / CONFIG.ui.handwheels.quillCmPerRev;
  tailHandwheel.rotation.x = a;
  tailCollar.userData.spin(a);
}
