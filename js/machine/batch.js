// Fewer draw calls: fixed machine parts that share a material and move together are
// joined into one mesh, and parts too small to show a shadow stop casting one.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { CONFIG } from '../config.js';
import { latheGroup } from './parts.js';

/** Joins the plain mesh children of `group` (not those the program moves or hides). */
function join(group) {
  const sets = new Map();
  for (const m of group.children) {
    if (!m.isMesh || !m.userData.fixed || m.children.length) continue;
    const key = `${m.material.uuid} ${m.castShadow} ${m.receiveShadow}`;
    if (!sets.has(key)) sets.set(key, []);
    sets.get(key).push(m);
  }
  for (const set of sets.values()) {
    if (set.length < 2) continue;
    const parts = set.map((m) => {
      m.updateMatrix();
      const g = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone();
      return g.applyMatrix4(m.matrix);
    });
    const geometry = mergeGeometries(parts);
    parts.forEach((g) => g.dispose());
    if (!geometry) continue;
    const joined = new THREE.Mesh(geometry, set[0].material);
    joined.castShadow = set[0].castShadow;
    joined.receiveShadow = set[0].receiveShadow;
    group.add(joined);
    set.forEach((m) => m.removeFromParent());
  }
}

export function batchMachine() {
  const groups = [];
  latheGroup.traverse((o) => { if (o.children.length) groups.push(o); });
  groups.forEach(join);
  const small = CONFIG.view.graphics.minShadowRadiusCm;
  latheGroup.traverse((o) => {
    if (!o.isMesh || o.isInstancedMesh) return;
    o.geometry.computeBoundingSphere();
    if (o.geometry.boundingSphere.radius < small) o.castShadow = false;
  });
}
