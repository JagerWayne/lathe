// Workpiece mesh: outer skin, bore and both end faces, rebuilt in place from the
// profile. Every segment between two slices owns both of its rings, so a shoulder
// can have split (crease) normals without rebuilding indices. Square and hex
// blanks duplicate the ring vertex at each corner so their flats stay flat.
import * as THREE from 'three';
import { CONFIG } from '../config.js';
import { SEGMENTS, RADIAL_SEGS, CREASE_COS, CHUCK_FACE_X, SPINDLE_Y } from '../constants.js';
import { state, stock } from '../state.js';
import { scene } from '../scene/renderer.js';
import { stockMaterial } from '../kit.js';
import { updateChuckJaws } from '../machine/spindle.js';
import {
  profileRadii, innerRadii, roughness, heat, knurl, thread, threadIn,
  getSliceSpacing, blankLimit, newBlank
} from './profile.js';

export let workpieceMesh = null;
let workpieceDirty = false;

/** Ring angles. `eval` is nudged into the column's own flat for normals. */
function makeColumns() {
  const def = CONFIG.materials.blankShapes[stock.shape];
  const cols = [];
  if (def?.sides) {
    const per = Math.max(2, Math.round(RADIAL_SEGS / def.sides));
    const phase = THREE.MathUtils.degToRad(def.phaseDeg);
    for (let s = 0; s < def.sides; s++) {
      for (let j = 0; j <= per; j++) {
        const theta = phase + ((s + j / per) / def.sides) * Math.PI * 2;
        cols.push({ theta, at: theta + (j === 0 ? 1e-3 : j === per ? -1e-3 : 0) });
      }
    }
  } else {
    for (let j = 0; j <= RADIAL_SEGS; j++) {
      const theta = (j / RADIAL_SEGS) * Math.PI * 2;
      cols.push({ theta, at: theta });
    }
  }
  for (const c of cols) {
    c.cos = Math.cos(c.theta);
    c.sin = Math.sin(c.theta);
  }
  return cols;
}

const ATTRS = [['position', 3], ['normal', 3], ['aRough', 1], ['aHeat', 1], ['aKnurl', 1], ['aThread', 1]];

/** Geometry for up to `segments` slices-segments with the given ring columns. */
function createGeometry(segments, cols) {
  const C = cols.length;
  const sideVerts = segments * 2 * C;
  const total = 2 * sideVerts + 4 * C;
  const geom = new THREE.BufferGeometry();
  for (const [name, size] of ATTRS) {
    geom.setAttribute(name, new THREE.BufferAttribute(new Float32Array(total * size), size).setUsage(THREE.DynamicDrawUsage));
  }
  const index = [];
  const quad = (a, b, c, d, flip) => {
    if (flip) index.push(a, b, d, b, c, d);
    else index.push(a, d, b, b, d, c);
  };
  for (let side = 0; side < 2; side++) {          // 0 = outer skin, 1 = bore (faces inward)
    for (let s = 0; s < segments; s++) {
      for (let j = 0; j < C - 1; j++) {
        const a = side * sideVerts + s * 2 * C + j;
        quad(a, a + C, a + C + 1, a + 1, side === 1);
      }
    }
  }
  for (let cap = 0; cap < 2; cap++) {             // annuli: inner ring then outer ring
    const base = 2 * sideVerts + cap * 2 * C;
    for (let j = 0; j < C - 1; j++) {
      quad(base + j, base + C + j, base + C + j + 1, base + j + 1, cap === 1);
    }
  }
  geom.setIndex(index);
  geom.userData = { segments, cols };
  return geom;
}

/** Writes slices i0..i1 of the profile into the geometry (spare segments collapse). */
function writeGeometry(geom, i0, i1) {
  const { segments, cols } = geom.userData;
  const C = cols.length;
  const A = geom.attributes;
  const pos = A.position.array;
  const nrm = A.normal.array;
  const spacing = getSliceSpacing();
  const sideVerts = segments * 2 * C;
  const round = !CONFIG.materials.blankShapes[stock.shape]?.sides && !CONFIG.materials.blankShapes[stock.shape]?.harmonics;
  const nom = stock.dia * 0.5;

  // Per column: how far the raw blank reaches, and its tilt r'/r for normals
  const limit = [];
  const tilt = [];
  const atLimit = (theta, x) => (round ? nom : blankLimit(theta, x));
  const colRadius = (i, c) => Math.min(profileRadii[i], atLimit(c.theta, i * spacing));

  const put = (v, x, y, z, nx, ny, nz, i, t, seg) => {
    pos[v * 3] = x; pos[v * 3 + 1] = y; pos[v * 3 + 2] = z;
    nrm[v * 3] = nx; nrm[v * 3 + 1] = ny; nrm[v * 3 + 2] = nz;
    A.aRough.array[v] = roughness[i];
    A.aHeat.array[v] = heat[i];
    // one code per segment: blending two codes would read as a third pattern
    A.aKnurl.array[v] = t === 0 ? knurl[seg] || knurl[seg + 1] : 0;
    A.aThread.array[v] = t === 0 ? thread[i] : t === 1 ? threadIn[i] : 0;
  };

  for (let side = 0; side < 2; side++) {
    const radius = side === 0 ? profileRadii : innerRadii;
    const segN = (s) => {   // normal of segment s in the (axial, radial) plane
      const dr = radius[s + 1] - radius[s];
      const h = Math.hypot(spacing, dr);
      return [-dr / h, spacing / h];
    };
    for (let n = 0; n < segments; n++) {
      const s = i0 + n;
      for (let e = 0; e < 2; e++) {
        const row = side * sideVerts + (n * 2 + e) * C;
        if (s >= i1) {                              // beyond the end: degenerate
          for (let j = 0; j < C; j++) put(row + j, (i1 - 0) * spacing, 0, 0, 1, 0, 0, i1, 2);
          continue;
        }
        const i = s + e;
        let [nx, nr] = segN(s);
        const other = e === 0 ? s - 1 : s + 1;
        if (other >= i0 && other < i1) {
          const [ox, or] = segN(other);
          if (nx * ox + nr * or > CREASE_COS) {
            nx += ox; nr += or;
            const h = Math.hypot(nx, nr);
            nx /= h; nr /= h;
          }
        }
        const x = i * spacing;
        const flip = side === 0 ? 1 : -1;
        for (let j = 0; j < C; j++) {
          const c = cols[j];
          let r = radius[i];
          let ny = c.cos;
          let nz = c.sin;
          if (side === 0 && !round) {
            const lim = atLimit(c.at, x);
            r = colRadius(i, c);
            if (lim < profileRadii[i]) {
              limit[j] = lim;
              tilt[j] = (atLimit(c.at + 2e-3, x) - atLimit(c.at - 2e-3, x)) / 4e-3 / lim;
              ny = c.cos + tilt[j] * c.sin;
              nz = c.sin - tilt[j] * c.cos;
              const h = Math.hypot(ny, nz);
              ny /= h; nz /= h;
            }
          } else if (side === 1) {
            r = Math.min(r, colRadius(i, c));
          }
          put(row + j, x, c.cos * r, c.sin * r, nx * flip, ny * nr * flip, nz * nr * flip, i, side, s);
        }
      }
    }
  }

  for (let cap = 0; cap < 2; cap++) {
    const i = cap === 0 ? i0 : i1;
    const x = i * spacing;
    const nx = cap === 0 ? -1 : 1;
    const base = 2 * sideVerts + cap * 2 * C;
    for (let j = 0; j < C; j++) {
      const c = cols[j];
      const ro = colRadius(i, c);
      const ri = Math.min(innerRadii[i], ro);
      put(base + j, x, c.cos * ri, c.sin * ri, nx, 0, 0, i, 2);
      put(base + C + j, x, c.cos * ro, c.sin * ro, nx, 0, 0, i, 2);
    }
  }

  for (const [name] of ATTRS) A[name].needsUpdate = true;
}

function makeMesh(geom) {
  const m = new THREE.Mesh(geom, stockMaterial(state.material));
  m.castShadow = true;
  m.receiveShadow = true;
  m.frustumCulled = false;
  return m;
}

/** (Re)creates the mesh for the current profile and blank shape. */
export function rebuildWorkpieceMesh() {
  const rotation = workpieceMesh ? workpieceMesh.rotation.x : 0;
  if (workpieceMesh) {
    scene.remove(workpieceMesh);
    workpieceMesh.geometry.dispose();
  }
  workpieceMesh = makeMesh(createGeometry(SEGMENTS, makeColumns()));
  workpieceMesh.position.set(CHUCK_FACE_X, SPINDLE_Y, 0);
  workpieceMesh.rotation.x = rotation;
  scene.add(workpieceMesh);
  syncWorkpieceGeometry();
}

/** Mounts a fresh blank of the pending size, shape and current material. */
export function buildWorkpieceMesh() {
  newBlank();
  rebuildWorkpieceMesh();
}

export function syncWorkpieceGeometry() {
  writeGeometry(workpieceMesh.geometry, 0, stock.end);
  setStockMaterial(state.material);
  updateChuckJaws();
  workpieceDirty = false;
}

export function markWorkpieceDirty() {
  workpieceDirty = true;
}

export function flushWorkpieceGeometry() {
  if (workpieceDirty) syncWorkpieceGeometry();
}

export function setStockMaterial(id) {
  if (!workpieceMesh) return;
  const mat = stockMaterial(id);
  mat.userData.setBlank(stock.shape, stock.dia * 0.5);
  workpieceMesh.material = mat;
}

/** Standalone mesh of slices i0..i1 (a parted-off piece), in workpiece space. */
export function createPieceMesh(i0, i1) {
  const geom = createGeometry(i1 - i0, makeColumns());
  writeGeometry(geom, i0, i1);
  return makeMesh(geom);
}

