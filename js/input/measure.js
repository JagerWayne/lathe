// Digital caliper: tap the workpiece (3D or PiP) to read the local size.
import * as THREE from 'three';
import { CHUCK_FACE_X, SPINDLE_Y, roundSegments } from '../constants.js';
import { state, stock } from '../state.js';
import { canvas, camera, scene, pipCam } from '../scene/renderer.js';
import { workpieceMesh } from '../workpiece/mesh.js';
import { profileRadii, innerRadii, solidIntervals, sliceIndexAt, getSliceSpacing,
  isMilled, radiusAt, partAngleFacingTool } from '../workpiece/profile.js';
import { pipFrame } from './carve.js';
import { cDisplayAngle } from '../sim/live.js';
import { endViewSlice } from '../ui/pip.js';

const panel = document.getElementById('measure-panel');
const button = document.getElementById('btn-measure');
const raycaster = new THREE.Raycaster();
const ring = new THREE.Mesh(
  new THREE.TorusGeometry(1, 0.05, 6, roundSegments(48)).rotateY(Math.PI / 2),
  new THREE.MeshBasicMaterial({ color: '#22d3ee', depthTest: false, transparent: true })
);
ring.visible = false;
ring.userData.photoHide = true;   // not in a photo
scene.add(ring);
let picked = null;   // local X in cm

export function updateMeasure() {
  if (picked === null) return;
  const i = sliceIndexAt(CHUCK_FACE_X + picked);
  if (i < 0) {
    ring.visible = false;
    panel.textContent = 'Caliper: tap the workpiece';
    return;
  }
  const x = i * getSliceSpacing();
  const ro = profileRadii[i];
  const ri = innerRadii[i];
  let text = `Ø ${(ro * 20).toFixed(2)} mm`;
  if (ri > 0) text += `\nBore Ø ${(ri * 20).toFixed(2)}  Wall ${((ro - ri) * 10).toFixed(2)}`;
  const solid = solidIntervals(i);
  for (let k = 1; k < solid.length; k++) {   // empty rings under the skin
    text += `\nUndercut Ø ${(solid[k - 1][1] * 20).toFixed(2)} to ${(solid[k][0] * 20).toFixed(2)}`;
  }
  if (isMilled(i) || state.live.cutter) {
    // The side of the part that faces the tool now, and the side opposite it
    const deg = partAngleFacingTool((workpieceMesh.rotation.x * 180) / Math.PI);
    const near = radiusAt(i, deg) * 10;
    const far = radiusAt(i, deg + 180) * 10;
    text += `\nAt C ${cDisplayAngle().toFixed(1)}°: R ${near.toFixed(2)}\nAcross   ${(near + far).toFixed(2)}`;
  }
  text += `\nFrom chuck face ${(x * 10).toFixed(1)}\nFrom right end  ${((stock.len - x) * 10).toFixed(1)}`;
  if (panel.textContent !== text) panel.textContent = text;
  ring.visible = true;
  ring.position.set(CHUCK_FACE_X + x, SPINDLE_Y, 0);
  ring.scale.set(1, ro + 0.04, ro + 0.04);
}

export function measureAt(localX) {
  picked = localX;
  updateMeasure();
}

export function setMeasuring(on) {
  state.measuring = on;
  button.classList.toggle('active', on);
  panel.hidden = !on;
  if (on) panel.textContent = 'Caliper: tap the workpiece';
  else {
    picked = null;
    ring.visible = false;
  }
}
button.addEventListener('click', () => setMeasuring(!state.measuring));

let down = null;
const start = (e) => { down = { x: e.clientX, y: e.clientY }; };
const tapped = (e) => state.measuring && down && Math.hypot(e.clientX - down.x, e.clientY - down.y) < 8;
canvas.addEventListener('pointerdown', start);
pipFrame.addEventListener('pointerdown', start);

canvas.addEventListener('pointerup', (e) => {
  if (!tapped(e)) return;
  const rect = canvas.getBoundingClientRect();
  raycaster.setFromCamera(new THREE.Vector2(
    ((e.clientX - rect.left) / rect.width) * 2 - 1,
    -((e.clientY - rect.top) / rect.height) * 2 + 1
  ), camera);
  workpieceMesh.geometry.computeBoundingSphere();
  const hit = raycaster.intersectObject(workpieceMesh)[0];
  if (hit) measureAt(hit.point.x - CHUCK_FACE_X);
});
pipFrame.addEventListener('pointerup', (e) => {
  if (!tapped(e) || e.target.id === 'btn-pip-cycle') return;
  const rect = pipFrame.getBoundingClientRect();
  const slice = endViewSlice();                       // the end view has one slice only
  if (slice !== null) return measureAt(slice * getSliceSpacing());
  const nx = ((e.clientX - rect.left) / rect.width) * 2 - 1;
  measureAt(pipCam.position.x + nx * (pipCam.right - pipCam.left) * 0.5 - CHUCK_FACE_X);
});
