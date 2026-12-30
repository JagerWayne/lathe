// Wireframe ghost of the pending blank, shown until Reset Stock Blank is tapped.
import * as THREE from 'three';
import { CONFIG } from '../config.js';
import { CHUCK_FACE_X, SPINDLE_Y } from '../constants.js';
import { state } from '../state.js';
import { kit } from '../kit.js';
import { scene } from './renderer.js';

const material = new THREE.LineBasicMaterial({
  color: CONFIG.appearance.ghost.blankColor, transparent: true, opacity: 0.6, depthTest: false
});
const lines = new THREE.LineSegments(new THREE.BufferGeometry(), material);
lines.position.set(CHUCK_FACE_X, SPINDLE_Y, 0);
lines.visible = false;
lines.userData.photoHide = true;   // not in a photo
scene.add(lines);

export function updateBlankPreview(show) {
  lines.visible = show;
  if (!show) return;
  const pts = [];
  const R = state.stockDia / 2;
  const L = state.stockLen;
  const sides = 48;
  const rings = 5;
  const at = (i, j) => {
    const x = (i / rings) * L;
    const theta = (j / sides) * Math.PI * 2;
    const r = kit.blankRadius(state.blankShape, theta, x, R);
    return [x, Math.cos(theta) * r, Math.sin(theta) * r];
  };
  for (let i = 0; i <= rings; i++) {
    for (let j = 0; j < sides; j++) pts.push(...at(i, j), ...at(i, j + 1));
  }
  for (let j = 0; j < sides; j += 6) {
    for (let i = 0; i < rings; i++) pts.push(...at(i, j), ...at(i + 1, j));
  }
  lines.geometry.dispose();
  lines.geometry = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
}
