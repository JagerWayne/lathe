// Workpiece mesh: outer skin, bore and both end faces, rebuilt in place from the
// profile. Every segment between two slices owns both of its rings, so a shoulder
// can have split (crease) normals without rebuilding indices. Square and hex
// blanks duplicate the ring vertex at each corner so their flats stay flat.
// Segments touching a slice with undercut gaps are collapsed here and drawn from
// the solid intervals into a child mesh of strips instead. Segments touching a
// milled slice are collapsed too and drawn by milled.js, a child per slice block.
import * as THREE from 'three';
import { CONFIG } from '../config.js';
import { SEGMENTS, RADIAL_SEGS, CREASE_COS, CHUCK_FACE_X, SPINDLE_Y } from '../constants.js';
import { state, stock } from '../state.js';
import { scene } from '../scene/renderer.js';
import { stockMaterial } from '../kit.js';
import { updateChuckJaws } from '../machine/spindle.js';
import {
  profileRadii, innerRadii, roughness, heat, knurl, thread, threadIn,
  getSliceSpacing, blankLimit, newBlank, hasGaps, solidIntervals, isMilled, commitSlices
} from './profile.js';
import { writeMilled } from './milled.js';

export let workpieceMesh = null;
let dirty = null;                   // [first, last] slice changed since the last sync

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
  geom.setIndex(new THREE.BufferAttribute(new Uint32Array(index), 1).setUsage(THREE.DynamicDrawUsage));
  geom.userData = { segments, cols, runs: [] };
  return geom;
}

/**
 * Draws runs of identical segments (a cylinder or an even taper with one finish) as
 * one band from the first ring to the last: the picture is the same, with a small
 * part of the triangles. The vertices stay as they are; only the index changes.
 */
function writeIndex(mesh, i0, i1, round, smooth) {
  const geom = mesh.geometry;
  const { segments, cols, runs } = geom.userData;
  const C = cols.length;
  const spacing = getSliceSpacing();
  const sideVerts = segments * 2 * C;
  const same = (a, b) => Math.abs(a - b) < 2e-6;

  const next = [];                               // side, first segment, last segment
  for (let side = 0; side < 2; side++) {
    const radius = side === 0 ? profileRadii : innerRadii;
    const drop = (s) => radius[s + 1] - radius[s];
    // The end rings share a smoothed normal with a neighbour at a slight angle
    const bends = (s, o) => o >= i0 && o < i1 && !same(drop(s), drop(o)) &&
      Math.cos(Math.atan(drop(s) / spacing) - Math.atan(drop(o) / spacing)) > CREASE_COS;
    let open = -1;                               // position in `next` of a run that may grow
    for (let n = 0; n < i1 - i0; n++) {
      const s = i0 + n;
      if (hasGaps(s) || hasGaps(s + 1) || isMilled(s) || isMilled(s + 1) || (radius[s] <= 0 && radius[s + 1] <= 0)) {
        open = -1;
        continue;
      }
      const plain = smooth && !bends(s, s - 1) && !bends(s, s + 1) && (round || same(drop(s), 0));
      if (plain && open >= 0) {
        const a = i0 + next[open + 1];
        const code = knurl[a] || knurl[a + 1];
        if (same(drop(s), drop(a)) && (knurl[s] || knurl[s + 1]) === code && thread[s] === thread[a] &&
            thread[s + 1] === thread[a] && threadIn[s] === threadIn[a] && threadIn[s + 1] === threadIn[a] &&
            Math.abs(roughness[s + 1] - roughness[a]) < 0.005 && Math.abs(roughness[a + 1] - roughness[a]) < 0.005 &&
            Math.abs(heat[s + 1] - heat[a]) < 0.005 && Math.abs(heat[a + 1] - heat[a]) < 0.005) {
          next[open + 2] = n;
          continue;
        }
      }
      next.push(side, n, n);
      open = plain ? next.length - 3 : -1;
    }
  }

  let from = 0;
  while (from < next.length && from < runs.length && next[from] === runs[from]) from++;
  if (from === next.length && from === runs.length) return;
  from -= from % 3;
  geom.userData.runs = next;

  const attr = geom.index;
  const index = attr.array;
  const band = (C - 1) * 6;
  let at = (from / 3) * band;
  const start = Math.min(at, geom.userData.indexPending ?? at);
  const quad = (a, b, c, d, flip) => {
    if (flip) { index[at++] = a; index[at++] = b; index[at++] = d; index[at++] = b; index[at++] = c; index[at++] = d; }
    else { index[at++] = a; index[at++] = d; index[at++] = b; index[at++] = b; index[at++] = d; index[at++] = c; }
  };
  for (let k = from; k < next.length; k += 3) {
    const side = next[k];
    const lo = side * sideVerts + next[k + 1] * 2 * C;
    const hi = side * sideVerts + (next[k + 2] * 2 + 1) * C;
    for (let j = 0; j < C - 1; j++) quad(lo + j, hi + j, hi + j + 1, lo + j + 1, side === 1);
  }
  for (let cap = 0; cap < 2; cap++) {
    const base = 2 * sideVerts + cap * 2 * C;
    for (let j = 0; j < C - 1; j++) quad(base + j, base + C + j, base + C + j + 1, base + j + 1, cap === 1);
  }
  geom.setDrawRange(0, at);
  geom.userData.indexPending = start;
  attr.clearUpdateRanges();
  attr.addUpdateRange(start, at - start);
  attr.needsUpdate = true;
}

/** Writes slices i0..i1 of the profile into the mesh (spare segments collapse). */
function writeGeometry(mesh, i0, i1, from = i0, to = i1, budget) {
  const geom = mesh.geometry;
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

  // Changed slices also move the normals of the segments next to them
  const whole = from <= i0 && to >= i1;
  const first = whole ? 0 : Math.max(0, from - i0 - 2);
  const last = whole ? segments : Math.min(segments, to - i0 + 2);

  for (let side = 0; side < 2; side++) {
    const radius = side === 0 ? profileRadii : innerRadii;
    const segN = (s) => {   // normal of segment s in the (axial, radial) plane
      const dr = radius[s + 1] - radius[s];
      const h = Math.hypot(spacing, dr);
      return [-dr / h, spacing / h];
    };
    for (let n = first; n < last; n++) {
      const s = i0 + n;
      for (let e = 0; e < 2; e++) {
        const row = side * sideVerts + (n * 2 + e) * C;
        if (s >= i1 || hasGaps(s) || hasGaps(s + 1) || isMilled(s) || isMilled(s + 1)) { // drawn elsewhere: degenerate
          const at = Math.min(s, i1);
          for (let j = 0; j < C; j++) put(row + j, at * spacing, 0, 0, 1, 0, 0, at, 2);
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
      const ro = hasGaps(i) || isMilled(i) ? 0 : colRadius(i, c);   // capped per interval
      const ri = Math.min(innerRadii[i], ro);
      put(base + j, x, c.cos * ri, c.sin * ri, nx, 0, 0, i, 2);
      put(base + C + j, x, c.cos * ro, c.sin * ro, nx, 0, 0, i, 2);
    }
  }

  upload(mesh, first, last);
  writeIndex(mesh, i0, i1, round, !CONFIG.materials.blankShapes[stock.shape]?.harmonics);
  writeGaps(mesh, i0, i1, atLimit, round);
  writeMilled(mesh, i0, i1, from, to, makeMesh, budget);
}

/** Sends the GPU only the segments written since the mesh was last drawn. */
function upload(mesh, first, last) {
  const { segments, cols, pending } = mesh.geometry.userData;
  const C = cols.length;
  const a = Math.min(first, pending?.[0] ?? first);
  const b = Math.max(last, pending?.[1] ?? last);
  mesh.geometry.userData.pending = [a, b];
  const sideVerts = segments * 2 * C;
  for (const [name, size] of ATTRS) {
    const attr = mesh.geometry.attributes[name];
    attr.clearUpdateRanges();
    for (const [at, count] of [[a * 2 * C, (b - a) * 2 * C], [sideVerts + a * 2 * C, (b - a) * 2 * C], [2 * sideVerts, 4 * C]]) {
      attr.addUpdateRange(at * size, count * size);
    }
    attr.needsUpdate = true;
  }
}

/**
 * The undercut parts as strips between two rings. A ring is { i: slice, r, nx, nr, t }
 * (t: 0 outer skin, 1 bore, 2 other). A strip [P, Q] faces along Q - P turned
 * a quarter turn, so swapping the rings turns it over.
 */
function gapStrips(i0, i1) {
  const spacing = getSliceSpacing();
  const strips = [];
  const cache = new Map();
  const solids = (i) => {
    if (!cache.has(i)) cache.set(i, solidIntervals(i));
    return cache.get(i);
  };
  const overlap = (p, q) => Math.min(p[1], q[1]) - Math.max(p[0], q[0]) > 1e-4;

  const flat = (i, lo, hi, nx) => {                 // annulus in the plane of slice i
    const inner = { i, r: lo, nx, nr: 0, t: 2 };
    const outer = { i, r: hi, nx, nr: 0, t: 2 };
    strips.push(nx < 0 ? [inner, outer] : [outer, inner]);
  };

  // Band from slice s to s + 1; top faces outwards, else towards the axis
  const band = (s, list, top) => {
    const edge = (ivs) => (top ? ivs[ivs.length - 1][1] : ivs[0][0]);
    const r = [edge(list[0]), edge(list[1])];
    if (!top && r[0] <= 0 && r[1] <= 0) return;
    const flip = top ? 1 : -1;
    const segN = (dr) => {
      const h = Math.hypot(spacing, dr);
      return [-dr / h, spacing / h];
    };
    const rings = [0, 1].map((e) => {
      const i = s + e;
      let [nx, nr] = segN(r[1] - r[0]);
      const j = e === 0 ? s - 1 : s + 2;
      if (j >= i0 && j <= i1) {                     // smooth into the neighbour segment
        const next = solids(j).filter((q) => list[e].some((p) => overlap(p, q)));
        if (next.length) {
          const [ox, or] = segN(e === 0 ? r[0] - edge(next) : edge(next) - r[1]);
          if (nx * ox + nr * or > CREASE_COS) {
            nx += ox; nr += or;
            const h = Math.hypot(nx, nr);
            nx /= h; nr /= h;
          }
        }
      }
      const t = top ? (r[e] === profileRadii[i] ? 0 : 2) : (r[e] === innerRadii[i] ? 1 : 2);
      return { i, r: r[e], nx: nx * flip, nr: nr * flip, t, seg: s };
    });
    strips.push(top ? rings : [rings[1], rings[0]]);
  };

  for (let s = i0; s < i1; s++) {
    if ((!hasGaps(s) && !hasGaps(s + 1)) || isMilled(s) || isMilled(s + 1)) continue;
    let parts = solids(s).map((p) => [[p], []]);    // [at s, at s + 1], joined by radial overlap
    for (const q of solids(s + 1)) {
      const hit = parts.filter((c) => c[0].some((p) => overlap(p, q)));
      const joined = [hit.flatMap((c) => c[0]), [...hit.flatMap((c) => c[1]), q]];
      parts = [...parts.filter((c) => !hit.includes(c)), joined];
    }
    for (const list of parts) {
      if (list[0].length && list[1].length) {
        band(s, list, false);
        band(s, list, true);
        for (let e = 0; e < 2; e++) {               // gaps one side has inside the part
          for (let k = 1; k < list[e].length; k++) flat(s + e, list[e][k - 1][1], list[e][k][0], e ? 1 : -1);
        }
      } else {                                      // ends here: cap it
        for (let e = 0; e < 2; e++) {
          for (const [lo, hi] of list[e]) flat(s + e, lo, hi, e ? -1 : 1);
        }
      }
    }
  }

  for (const [i, nx] of [[i0, -1], [i1, 1]]) {      // end faces
    if (hasGaps(i) && !isMilled(i)) for (const [lo, hi] of solids(i)) flat(i, lo, hi, nx);
  }
  return strips;
}

function createStripGeometry(capacity, cols) {
  const C = cols.length;
  const geom = new THREE.BufferGeometry();
  for (const [name, size] of ATTRS) {
    geom.setAttribute(name, new THREE.BufferAttribute(new Float32Array(capacity * 2 * C * size), size).setUsage(THREE.DynamicDrawUsage));
  }
  const index = [];
  for (let s = 0; s < capacity; s++) {
    for (let j = 0; j < C - 1; j++) {
      const a = s * 2 * C + j;
      index.push(a, a + 1, a + C, a + 1, a + C + 1, a + C);
    }
  }
  geom.setIndex(index);
  geom.userData = { capacity };
  return geom;
}

/** Fills the child mesh with the undercut strips, creating or growing it as needed. */
function writeGaps(mesh, i0, i1, atLimit, round) {
  const strips = gapStrips(i0, i1);
  let child = mesh.userData.gaps;
  if (!strips.length) {
    child?.geometry.setDrawRange(0, 0);
    return;
  }
  const { cols } = mesh.geometry.userData;
  const C = cols.length;
  if (!child || child.geometry.userData.capacity < strips.length) {
    const geom = createStripGeometry(Math.max(64, strips.length * 2), cols);
    if (child) {
      child.geometry.dispose();
      child.geometry = geom;
    } else {
      child = mesh.userData.gaps = makeMesh(geom);
      child.material = mesh.material;
      mesh.add(child);
    }
  }
  const geom = child.geometry;
  const A = geom.attributes;
  const spacing = getSliceSpacing();
  let v = 0;
  for (const rings of strips) {
    for (const { i, r, nx, nr, t, seg } of rings) {
      const x = i * spacing;
      for (let j = 0; j < C; j++, v++) {
        const c = cols[j];
        let ny = c.cos;
        let nz = c.sin;
        let radius = r;
        if (!round) {
          radius = Math.min(r, atLimit(c.theta, x));
          const lim = t === 0 ? atLimit(c.at, x) : r;
          if (lim < r) {                            // on the raw blank face: tilt the normal
            const tilt = (atLimit(c.at + 2e-3, x) - atLimit(c.at - 2e-3, x)) / 4e-3 / lim;
            const h = Math.hypot(1, tilt);
            ny = (c.cos + tilt * c.sin) / h;
            nz = (c.sin - tilt * c.cos) / h;
          }
        }
        A.position.setXYZ(v, x, c.cos * radius, c.sin * radius);
        A.normal.setXYZ(v, nx, ny * nr, nz * nr);
        A.aRough.array[v] = roughness[i];
        A.aHeat.array[v] = heat[i];
        A.aKnurl.array[v] = t === 0 ? knurl[seg] || knurl[seg + 1] : 0;
        A.aThread.array[v] = t === 0 ? thread[i] : t === 1 ? threadIn[i] : 0;
      }
    }
  }
  geom.setDrawRange(0, strips.length * (C - 1) * 6);
  geom.boundingSphere = null;                       // picking recomputes it
  for (const [name] of ATTRS) A[name].needsUpdate = true;
}

function makeMesh(geom) {
  const m = new THREE.Mesh(geom, stockMaterial(state.material));
  m.castShadow = true;
  m.receiveShadow = true;
  m.frustumCulled = false;
  m.onAfterRender = () => { m.geometry.userData.pending = m.geometry.userData.indexPending = null; };
  return m;
}

/** Frees a workpiece or piece mesh, including its undercut and milled children. */
export function disposeMeshGeometry(mesh) {
  mesh.traverse((o) => o.geometry?.dispose());
}

/** (Re)creates the mesh for the current profile and blank shape. */
export function rebuildWorkpieceMesh() {
  const rotation = workpieceMesh ? workpieceMesh.rotation.x : 0;
  if (workpieceMesh) {
    scene.remove(workpieceMesh);
    disposeMeshGeometry(workpieceMesh);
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

export function syncWorkpieceGeometry(from = 0, to = stock.end, budget) {
  commitSlices();
  writeGeometry(workpieceMesh, 0, stock.end, from, to, budget);
  setStockMaterial(state.material);
  updateChuckJaws();
  dirty = null;
}

/** Marks slices i0..i1 as changed; everything when called without them. */
export function markWorkpieceDirty(i0, i1 = i0) {
  if (i0 === undefined) [i0, i1] = [0, SEGMENTS];
  dirty = dirty ? [Math.min(dirty[0], i0), Math.max(dirty[1], i1)] : [i0, i1];
}

/** `budget`: milled blocks to rebuild now; the others follow on later calls. */
export function flushWorkpieceGeometry(budget) {
  if (dirty) syncWorkpieceGeometry(...dirty, budget);
  else if (workpieceMesh.userData.queue?.size) {
    writeMilled(workpieceMesh, 0, stock.end, stock.end, stock.end, makeMesh, budget);
  }
}

export function setStockMaterial(id) {
  if (!workpieceMesh) return;
  const mat = stockMaterial(id);
  mat.userData.setBlank(stock.shape, stock.dia * 0.5);
  workpieceMesh.traverse((o) => { o.material = mat; });
}

/** Standalone mesh of slices i0..i1 (a parted-off piece), in workpiece space. */
export function createPieceMesh(i0, i1) {
  const mesh = makeMesh(createGeometry(i1 - i0, makeColumns()));
  writeGeometry(mesh, i0, i1);
  return mesh;
}

