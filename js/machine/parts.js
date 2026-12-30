// Root group of the lathe model and the mesh helper used to build it.
import * as THREE from 'three';
import { scene } from '../scene/renderer.js';

export const latheGroup = new THREE.Group();
scene.add(latheGroup);

export function addMesh(parent, geo, mat, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  m.rotation.set(rx, ry, rz);
  m.castShadow = true;
  m.receiveShadow = true;
  m.userData.fixed = true;   // may be joined by batch.js: clear this to move or hide it later
  parent.add(m);
  return m;
}
