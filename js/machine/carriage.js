// Carriage, apron, cross-slide, compound, tool post, coolant and the mounted tool.
import * as THREE from 'three';
import { SPINDLE_Y, roundSegments } from '../constants.js';
import { CONFIG } from '../config.js';
import { getMountedToolSpec } from '../sim/tools.js';
import { state } from '../state.js';
import { matRed, matYellow, matBlack, matAnodized, matSteel, matDarkSteel, matBrass } from '../scene/surfaces.js';
import { hardware } from '../kit.js';
import { disposeHardware } from '../modules/hardware.js';
import { latheGroup, addMesh } from './parts.js';

const size = CONFIG.machine.carriage;

export const carriageGroup = new THREE.Group();
latheGroup.add(carriageGroup);

const CROSS_Y = 7.4;   // cross-slide screw: its wheel passes under the slide

// Saddle, trim and cross rails sit far enough forward to pass under Ø15 cm stock
addMesh(carriageGroup, new THREE.BoxGeometry(size.saddleWidth - 0.2, 3.4, 3.6), matAnodized, 0, 6.6, 8.6);
addMesh(carriageGroup, new THREE.CylinderGeometry(0.65, 0.65, 0.9, 6), matBrass, -2.8, 6.4, 10.5, Math.PI / 2, 0, 0);
addMesh(carriageGroup, new THREE.CylinderGeometry(0.65, 0.65, 0.9, 6), matBrass, 2.8, 6.4, 10.5, Math.PI / 2, 0, 0);
addMesh(carriageGroup, new THREE.BoxGeometry(size.saddleWidth, 0.55, 3.6), matRed, 0, 8.4, 8.6);
addMesh(carriageGroup, new THREE.BoxGeometry(4.4, 0.95, 5.25), matBlack, 0, 8.775, 10.175);
// Orientation is baked into the geometry so rotation.z spins about the shaft.
export const crossLeadscrew = addMesh(carriageGroup, new THREE.CylinderGeometry(0.32, 0.32, 7.1, roundSegments(10)).rotateX(Math.PI / 2), matSteel, 0, CROSS_Y, 10.35);
crossLeadscrew.userData.fixed = false;
export const crossWheel = new THREE.Group();
crossWheel.position.set(0, CROSS_Y, 14.0);
carriageGroup.add(crossWheel);
addMesh(crossWheel, new THREE.CylinderGeometry(1.4, 1.4, 0.6, roundSegments(18)).rotateX(Math.PI / 2), matYellow);
addMesh(crossWheel, new THREE.CylinderGeometry(0.25, 0.25, 1.0, roundSegments(10)).rotateX(Math.PI / 2), matBlack, 0, 1.0, 0.7);
export const crossCollar = hardware.createMicrometerCollar();
crossCollar.position.set(0, CROSS_Y, 13.35);
carriageGroup.add(crossCollar);

export const apron = hardware.createApronHandwheel();
carriageGroup.add(apron);

export const crossSlideGroup = new THREE.Group();
carriageGroup.add(crossSlideGroup);
// Offset lets long-reach tools and boring bars sit away from the post
const postGroup = new THREE.Group();
crossSlideGroup.add(postGroup);

const crossPlate = addMesh(postGroup, new THREE.BoxGeometry(size.crossSlideWidth, 1.5, 4.4), matAnodized, 0, 10.0, 3.6);
crossPlate.userData.fixed = false;
export const compound = hardware.createCompoundRest();
crossSlideGroup.add(compound);

// Tool post and tool swivel together about the vertical axis through the tool tip
const swivelGroup = new THREE.Group();
crossSlideGroup.add(swivelGroup);
const post = new THREE.Group();
swivelGroup.add(post);
addMesh(post, new THREE.BoxGeometry(size.toolpostWidth, 2.2, size.toolpostWidth), matBlack, 0, 12.2, 2.8);
addMesh(post, new THREE.CylinderGeometry(0.45, 0.45, 1.0, 6), matSteel, 0, 13.6, 2.8);

export const coolantHose = hardware.createCoolantHose();
crossSlideGroup.add(coolantHose);

// Active mounted tool: its tip sits at local (0, 0, 0), on the spindle axis height
export const mountedToolGroup = new THREE.Group();
mountedToolGroup.position.set(0, SPINDLE_Y, 0);
swivelGroup.add(mountedToolGroup);

// Offset of the slide from the post: its chuck side ends flush with the post
const crossShift = (size.crossSlideWidth - size.toolpostWidth) / 2;

/** Turns the live cutter while its motor runs (slowed, so the flutes can be seen). */
export function spinLiveCutter(dt) {
  const spin = toolModel?.userData.spin;
  if (!spin) return;
  spin.object.scale[spin.mirror] = state.live.direction < 0 ? -1 : 1;   // the other hand for reverse
  if (state.live.on) spin.object.rotation[spin.axis] += state.live.direction * Math.min(spin.max, state.live.rpm / 60) * dt;
}

/** Places the post, compound and tool for the current swivel angle. */
export function applySwivel() {
  const spec = getMountedToolSpec();
  const extra = spec.reach - size.toolpostSetback;
  const { x, z } = spec.postCentre;
  swivelGroup.rotation.y = THREE.MathUtils.degToRad(spec.angle);
  swivelGroup.position.z = spec.shift;
  post.position.set(spec.postOffset, 0, extra);
  compound.position.x = x;
  compound.position.z = z;
  compound.userData.setAngle(state.compoundAngle);
  // The cross slide widens toward the swivelled compound so it stays supported
  postGroup.position.set((spec.postOffset + x) / 2 + crossShift, 0, extra + spec.shift);
  crossPlate.scale.x = 1 + Math.abs(x - spec.postOffset) / size.crossSlideWidth;
}

let toolModel = null;
let extension = null;
export function rebuildMountedToolVisual() {
  const spec = getMountedToolSpec();
  if (toolModel) disposeHardware(toolModel);
  if (extension) {
    extension.removeFromParent();
    extension.geometry.dispose();
  }
  toolModel = spec.live ? hardware.createLiveTool(spec) : hardware.createMountedTool(spec.key, { size: spec.size });
  mountedToolGroup.add(toolModel);
  extension = null;
  if (spec.extension) {
    const { x, width, z0, z1 } = spec.extension;
    extension = addMesh(mountedToolGroup, new THREE.BoxGeometry(width, 0.7, z1 - z0), matDarkSteel, x, -0.45, (z0 + z1) / 2);
    extension.userData.fixed = false;
  }
  applySwivel();
}
