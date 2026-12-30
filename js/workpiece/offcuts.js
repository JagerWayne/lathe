// Parted-off pieces tumbling into the chip pan.
import * as THREE from 'three';
import { CONFIG } from '../config.js';
import { CHUCK_FACE_X, SPINDLE_Y } from '../constants.js';
import { state } from '../state.js';
import { scene } from '../scene/renderer.js';
import { createPieceMesh, disposeMeshGeometry } from './mesh.js';
import { profileRadii, getSliceSpacing } from './profile.js';
import { captureSlices } from '../project/files.js';
import { keepPart } from '../project/parts.js';
import { events } from '../events.js';

const pieces = [];
const panY = CONFIG.materials.chips.panY;

/** Call before the slices are erased from the profile. */
export function dropPiece(i0, i1) {
  const spacing = getSliceSpacing();
  const mid = ((i0 + i1) / 2) * spacing;
  let radius = 0.2;
  for (let i = i0; i <= i1; i++) radius = Math.max(radius, profileRadii[i]);
  const mesh = createPieceMesh(i0, i1);
  mesh.position.x = -mid;
  const pivot = new THREE.Group();
  pivot.add(mesh);
  pivot.position.set(CHUCK_FACE_X + mid, SPINDLE_Y, 0);
  scene.add(pivot);
  const piece = { pivot, radius, vy: 0, vz: 2, spin: (state.currentRPM * Math.PI) / 30, tumble: (Math.random() - 0.5) * 2 };
  pieces.push(piece);
  while (pieces.length > CONFIG.machine.parting.maxPieces) removePiece(pieces[0]);
  // The slices are erased after this; the STL is made only if the player saves it
  const cap = captureSlices(i0, i1), length = (i1 - i0) * spacing * 10, dia = radius * 20;
  keepPart({ cap, length, dia });
  events.pieceCut({ piece, cap, length, dia });
}

export function removePiece(p) {
  const k = pieces.indexOf(p);
  if (k < 0) return;
  pieces.splice(k, 1);
  scene.remove(p.pivot);
  disposeMeshGeometry(p.pivot.children[0]);
}

export function clearPieces() {
  while (pieces.length) removePiece(pieces[0]);
}

export function updatePieces(dt) {
  for (const p of pieces) {
    const floor = panY + p.radius;
    if (p.pivot.position.y <= floor && Math.abs(p.vy) < 1) continue;
    p.vy -= CONFIG.machine.offcutGravity * dt;
    p.pivot.position.y += p.vy * dt;
    p.pivot.position.z = Math.min(5, p.pivot.position.z + p.vz * dt);
    p.pivot.rotation.x += Math.min(12, Math.abs(p.spin)) * Math.sign(p.spin) * dt;
    p.pivot.rotation.z += p.tumble * dt;
    if (p.pivot.position.y <= floor) {
      p.pivot.position.y = floor;
      p.vy = Math.abs(p.vy) > 8 ? -p.vy * 0.25 : 0;
      p.pivot.rotation.z = 0;
      p.spin *= 0.4;
      p.tumble = 0;
      p.vz *= 0.3;
    }
  }
}
