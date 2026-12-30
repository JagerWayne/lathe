// The programmed tool path as lines at spindle height; rapids are dashed.
import * as THREE from 'three';
import { SPINDLE_Y, CHUCK_FACE_X } from '../constants.js';
import { scene } from './renderer.js';

const group = new THREE.Group();
group.visible = false;
group.userData.photoHide = true;   // not in a photo
scene.add(group);

const common = { depthTest: false, transparent: true };
const materials = {
  rapid: new THREE.LineDashedMaterial({ ...common, color: '#facc15', dashSize: 0.3, gapSize: 0.2, opacity: 0.8 }),
  feed: new THREE.LineBasicMaterial({ ...common, color: '#22d3ee' }),
  thread: new THREE.LineBasicMaterial({ ...common, color: '#f472b6' })
};

/** path: [{from:{x,z}, to:{x,z}, type}] in machine mm (x = diameter). Empty hides it. */
export function showToolpath(path) {
  for (const line of [...group.children]) {
    group.remove(line);
    line.geometry.dispose();
  }
  for (const type of Object.keys(materials)) {
    const points = path.filter((s) => s.type === type).flatMap((s) => [s.from, s.to])
      .map((p) => new THREE.Vector3(CHUCK_FACE_X + p.z / 10, SPINDLE_Y, p.x / 20));
    if (!points.length) continue;
    const line = new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(points), materials[type]);
    if (type === 'rapid') line.computeLineDistances();
    line.renderOrder = 10;
    group.add(line);
  }
  group.visible = group.children.length > 0;
}
