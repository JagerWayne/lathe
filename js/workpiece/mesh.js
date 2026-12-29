// Workpiece mesh, rebuilt in place from the profile.
// Topology is fixed: every segment between two slices owns both of its rings, so a
// shoulder can have split (crease) normals without rebuilding indices. Each end
// cap has its own centre + ring vertices with planar UVs.
import * as THREE from 'three';
import { SEGMENTS, RADIAL_SEGS, CREASE_COS, CHUCK_FACE_X, SPINDLE_Y } from '../constants.js';
import { state, stock } from '../state.js';
import { scene } from '../scene/renderer.js';
import { STOCK_MATERIALS } from '../scene/surfaces.js';
import { updateChuckJaws } from '../machine/spindle.js';
import { profileRadii } from './profile.js';

export let workpieceMesh = null;
let workpieceDirty = false;

const RING_VERTS = RADIAL_SEGS + 1;
const SIDE_VERTS = SEGMENTS * 2 * RING_VERTS;
const CAP_VERTS = 1 + RING_VERTS;              // centre + ring
const RING_COS = new Float32Array(RING_VERTS);
const RING_SIN = new Float32Array(RING_VERTS);
for (let j = 0; j < RING_VERTS; j++) {
  const theta = (j / RADIAL_SEGS) * Math.PI * 2;
  RING_COS[j] = Math.cos(theta);
  RING_SIN[j] = Math.sin(theta);
}
const segNx = new Float32Array(SEGMENTS);
const segNr = new Float32Array(SEGMENTS);

export function buildWorkpieceMesh() {
  if (workpieceMesh) {
    scene.remove(workpieceMesh);
    workpieceMesh.geometry.dispose();
  }

  stock.dia = state.stockDia;
  stock.len = state.stockLen;
  profileRadii.fill(stock.dia * 0.5);

  const totalVerts = SIDE_VERTS + 2 * CAP_VERTS;
  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  const uvs = new Float32Array(totalVerts * 2);
  const indices = [];

  // Side quads, wound counter-clockwise seen from outside
  for (let s = 0; s < SEGMENTS; s++) {
    for (let j = 0; j < RADIAL_SEGS; j++) {
      const a = s * 2 * RING_VERTS + j;
      const b = a + RING_VERTS;
      const c = b + 1;
      const d = a + 1;
      indices.push(a, d, b, b, d, c);
    }
    for (let e = 0; e < 2; e++) {
      for (let j = 0; j < RING_VERTS; j++) {
        const k = ((s * 2 + e) * RING_VERTS + j) * 2;
        uvs[k] = ((s + e) / SEGMENTS) * 2.0;
        uvs[k + 1] = (j / RADIAL_SEGS) * 2.0;
      }
    }
  }
  const sideIndexCount = indices.length;

  // End caps: left faces -X, right faces +X
  for (let cap = 0; cap < 2; cap++) {
    const centre = SIDE_VERTS + cap * CAP_VERTS;
    for (let j = 0; j < RADIAL_SEGS; j++) {
      const a = centre + 1 + j;
      if (cap === 0) indices.push(centre, a + 1, a);
      else indices.push(centre, a, a + 1);
    }
    for (let v = 0; v < CAP_VERTS; v++) normals[(centre + v) * 3] = cap === 0 ? -1 : 1;
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(positions, 3).setUsage(THREE.DynamicDrawUsage));
  geom.setAttribute('normal', new THREE.BufferAttribute(normals, 3).setUsage(THREE.DynamicDrawUsage));
  geom.setAttribute('uv', new THREE.BufferAttribute(uvs, 2).setUsage(THREE.DynamicDrawUsage));
  geom.setIndex(indices);
  geom.addGroup(0, sideIndexCount, 0);
  geom.addGroup(sideIndexCount, indices.length - sideIndexCount, 1);

  workpieceMesh = new THREE.Mesh(geom, STOCK_MATERIALS[state.material]);
  workpieceMesh.position.set(CHUCK_FACE_X, SPINDLE_Y, 0);
  workpieceMesh.castShadow = true;
  workpieceMesh.receiveShadow = true;
  scene.add(workpieceMesh);

  syncWorkpieceGeometry();
  geom.computeBoundingSphere();
  updateChuckJaws();
}

function writeVertex(attrArray, index, x, y, z) {
  const k = index * 3;
  attrArray[k] = x;
  attrArray[k + 1] = y;
  attrArray[k + 2] = z;
}

/** Rewrites positions, normals and cap UVs from profileRadii. */
export function syncWorkpieceGeometry() {
  const geom = workpieceMesh.geometry;
  const pos = geom.attributes.position.array;
  const nrm = geom.attributes.normal.array;
  const uv = geom.attributes.uv.array;
  const spacing = stock.len / SEGMENTS;

  // Outward normal of each segment in the (axial, radial) plane
  for (let s = 0; s < SEGMENTS; s++) {
    const dr = profileRadii[s + 1] - profileRadii[s];
    const h = Math.hypot(spacing, dr);
    segNx[s] = -dr / h;
    segNr[s] = spacing / h;
  }

  for (let s = 0; s < SEGMENTS; s++) {
    for (let e = 0; e < 2; e++) {
      const i = s + e;
      let nx = segNx[s];
      let nr = segNr[s];
      const other = e === 0 ? s - 1 : s + 1;
      // Blend with the neighbouring segment unless the edge between them is sharp
      if (other >= 0 && other < SEGMENTS && nx * segNx[other] + nr * segNr[other] > CREASE_COS) {
        nx += segNx[other];
        nr += segNr[other];
        const h = Math.hypot(nx, nr);
        nx /= h;
        nr /= h;
      }
      const x = i * spacing;
      const r = profileRadii[i];
      const row = (s * 2 + e) * RING_VERTS;
      for (let j = 0; j < RING_VERTS; j++) {
        writeVertex(pos, row + j, x, RING_COS[j] * r, RING_SIN[j] * r);
        writeVertex(nrm, row + j, nx, RING_COS[j] * nr, RING_SIN[j] * nr);
      }
    }
  }

  for (let cap = 0; cap < 2; cap++) {
    const centre = SIDE_VERTS + cap * CAP_VERTS;
    const x = cap === 0 ? 0 : stock.len;
    const r = profileRadii[cap === 0 ? 0 : SEGMENTS];
    writeVertex(pos, centre, x, 0, 0);
    uv[centre * 2] = 0.5;
    uv[centre * 2 + 1] = 0.5;
    for (let j = 0; j < RING_VERTS; j++) {
      const v = centre + 1 + j;
      writeVertex(pos, v, x, RING_COS[j] * r, RING_SIN[j] * r);
      // Planar mapping scaled to the blank, so the pattern is revealed rather than squashed
      uv[v * 2] = 0.5 + (RING_SIN[j] * r) / stock.dia;
      uv[v * 2 + 1] = 0.5 + (RING_COS[j] * r) / stock.dia;
    }
  }

  geom.attributes.position.needsUpdate = true;
  geom.attributes.normal.needsUpdate = true;
  geom.attributes.uv.needsUpdate = true;
  workpieceDirty = false;
}

export function markWorkpieceDirty() {
  workpieceDirty = true;
}

export function flushWorkpieceGeometry() {
  if (workpieceDirty) syncWorkpieceGeometry();
}

export function setStockMaterial(key) {
  if (workpieceMesh) workpieceMesh.material = STOCK_MATERIALS[key];
}
