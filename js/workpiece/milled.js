// Display of milled slices: one child mesh per block of BLOCK slice segments, rebuilt
// only when something in it changed. Columns lie at display angles; identical slices
// next to each other are one segment. Where the four corners of a cell have the same
// ranges the faces run corner to corner; where they differ (a sliver or a cut ends)
// each corner gets its own quarter cell, closed by flat walls.
import * as THREE from 'three';
import { CONFIG } from '../config.js';
import { CREASE_COS } from '../constants.js';
import { stock } from '../state.js';
import {
  profileRadii, innerRadii, roughness, heat, gapLo, gapHi, milled,
  ANGLES, RAY_STRIDE, readRays, sameSlice, anyMilled, getSliceSpacing
} from './profile.js';

const BLOCK = 16;
const RANGES = 4;
let STEP = 1;                                       // part angles per display column
let COLS = ANGLES;
const cos = new Float64Array(ANGLES + 1);
const sin = new Float64Array(ANGLES + 1);
/** Angles a milled slice is drawn with (the cut itself always keeps all of them). */
export function setMilledDetail(displayAngles) {
  const step = Math.max(1, Math.round(ANGLES / displayAngles));
  STEP = ANGLES % step ? 1 : step;
  COLS = ANGLES / STEP;
  for (let j = 0; j <= COLS; j++) {
    cos[j] = Math.cos((j / COLS) * Math.PI * 2);
    sin[j] = Math.sin((j / COLS) * Math.PI * 2);
  }
}
setMilledDetail(CONFIG.machine.mesh.displayAngles);

// ---- Output buffers (scratch, grown as needed) ------------------------------------
let cap = 0;
let pos, nrm, rgh, hot, index;
let verts = 0;
let indices = 0;
function grow(need) {
  if (need <= cap) return;
  const next = Math.max(need, cap * 2, 16384);
  const keep = (A, old, size) => {
    const a = new A(next * size);
    if (old) a.set(old);
    return a;
  };
  pos = keep(Float32Array, pos, 3);
  nrm = keep(Float32Array, nrm, 3);
  rgh = keep(Float32Array, rgh, 1);
  hot = keep(Float32Array, hot, 1);
  index = keep(Uint32Array, index, 3);              // up to 1.5 quads of indices per vertex
  cap = next;
}

let finishSlice = 0;                                // whose roughness and heat new vertices take
function vertex(x, c, s, r, nx, ny, nz) {
  const v = verts++;
  pos[v * 3] = x; pos[v * 3 + 1] = c * r; pos[v * 3 + 2] = s * r;
  nrm[v * 3] = nx; nrm[v * 3 + 1] = ny; nrm[v * 3 + 2] = nz;
  rgh[v] = roughness[finishSlice];
  hot[v] = heat[finishSlice];
  return v;
}
const tri = (a, b, c) => {
  index[indices++] = a; index[indices++] = b; index[indices++] = c;
};
const quad = (a, b, c, d) => { tri(a, b, c); tri(a, c, d); };

// Flat face in the plane x, between angles t0 and t1 (in columns), facing dir along x
function faceX(x, t0, t1, lo0, hi0, lo1, hi1, dir) {
  grow(verts + 4);
  const c0 = angleCos(t0), s0 = angleSin(t0), c1 = angleCos(t1), s1 = angleSin(t1);
  const a = vertex(x, c0, s0, lo0, dir, 0, 0);
  const b = vertex(x, c1, s1, lo1, dir, 0, 0);
  const c = vertex(x, c1, s1, hi1, dir, 0, 0);
  const d = vertex(x, c0, s0, hi0, dir, 0, 0);
  if (dir < 0) quad(a, b, c, d);
  else quad(a, d, c, b);
}
const angleCos = (t) => (Number.isInteger(t) ? cos[t] : Math.cos((t / COLS) * Math.PI * 2));
const angleSin = (t) => (Number.isInteger(t) ? sin[t] : Math.sin((t / COLS) * Math.PI * 2));

// Flat face in the half plane at angle t from x0 to x1, facing dir around the axis
function faceAngle(t, x0, x1, lo, hi, dir) {
  grow(verts + 4);
  const c = angleCos(t), s = angleSin(t);
  const ny = -s * dir, nz = c * dir;
  const a = vertex(x0, c, s, lo, 0, ny, nz);
  const b = vertex(x1, c, s, lo, 0, ny, nz);
  const d = vertex(x1, c, s, hi, 0, ny, nz);
  const e = vertex(x0, c, s, hi, 0, ny, nz);
  if (dir > 0) quad(a, b, d, e);
  else quad(a, e, d, b);
}

// Parts of the radial line solid in exactly one of two rays: fn(lo, hi, firstIsSolid)
function difference(A, a, B, b, fn) {
  const cuts = [];
  for (let k = 0; k < A[a] * 2; k++) cuts.push(A[a + 1 + k]);
  for (let k = 0; k < B[b] * 2; k++) cuts.push(B[b + 1 + k]);
  cuts.sort((u, v) => u - v);
  const inside = (R, at, r) => {
    for (let k = 0; k < R[at]; k++) if (r > R[at + 1 + k * 2] && r < R[at + 2 + k * 2]) return true;
    return false;
  };
  for (let c = 0; c + 1 < cuts.length; c++) {
    if (cuts[c + 1] - cuts[c] < 1e-4) continue;
    const mid = (cuts[c] + cuts[c + 1]) / 2;
    const first = inside(A, a, mid);
    if (first !== inside(B, b, mid)) fn(cuts[c], cuts[c + 1], first);
  }
}

const overlap = (A, a, B, b, k) => Math.min(A[a + 2 + k * 2], B[b + 2 + k * 2]) - Math.max(A[a + 1 + k * 2], B[b + 1 + k * 2]) > 1e-4;

/** True if the rays at (A, a) .. (D, d), going round a cell, have matching ranges. */
function matched(A, a, B, b, C, c, D, d) {
  const n = A[a];
  if (B[b] !== n || C[c] !== n || D[d] !== n) return false;
  for (let k = 0; k < n; k++) {
    if (!overlap(A, a, B, b, k) || !overlap(B, b, C, c, k) || !overlap(C, c, D, d, k) || !overlap(D, d, A, a, k)) return false;
  }
  return true;
}

// ---- Smooth faces -----------------------------------------------------------------
let faceNormals = new Float32Array(0);              // per segment, column, range, side
let flags = new Uint8Array(0);                      // per segment, column: cell is matched
const NSTRIDE = RANGES * 2 * 3;

/** Which cells are matched, and the normals of their faces (zero where there is none). */
function computeNormals(xs, rays) {
  const segs = xs.length - 1;
  if (flags.length < segs * COLS) {
    faceNormals = new Float32Array(segs * COLS * NSTRIDE);
    flags = new Uint8Array(segs * COLS);
  }
  faceNormals.fill(0, 0, segs * COLS * NSTRIDE);
  for (let g = 0; g < segs; g++) {
    const A = rays[g], B = rays[g + 1];
    const dx = xs[g + 1] - xs[g];
    for (let j = 0; j < COLS; j++) {
      const a = j * RAY_STRIDE, b = ((j + 1) % COLS) * RAY_STRIDE;
      const ok = matched(A, a, B, a, B, b, A, b);
      flags[g * COLS + j] = ok ? 1 : 0;
      if (!ok) continue;
      for (let k = 0; k < A[a]; k++) {
        for (let side = 0; side < 2; side++) {
          const r00 = A[a + 1 + k * 2 + side], r01 = A[b + 1 + k * 2 + side];
          const r10 = B[a + 1 + k * 2 + side], r11 = B[b + 1 + k * 2 + side];
          // diagonals (0,j)->(1,j+1) and (1,j)->(0,j+1)
          const uy = cos[j + 1] * r11 - cos[j] * r00, uz = sin[j + 1] * r11 - sin[j] * r00;
          const vy = cos[j + 1] * r01 - cos[j] * r10, vz = sin[j + 1] * r01 - sin[j] * r10;
          const nx = vy * uz - vz * uy, ny = (vz + uz) * dx, nz = -(uy + vy) * dx;
          const len = Math.sqrt(nx * nx + ny * ny + nz * nz);
          if (!len) continue;
          const f = (side ? 1 : -1) / len;
          const o = (g * COLS + j) * NSTRIDE + (k * 2 + side) * 3;
          faceNormals[o] = nx * f; faceNormals[o + 1] = ny * f; faceNormals[o + 2] = nz * f;
        }
      }
    }
  }
}

/**
 * Vertex at a cell corner: the face's normal averaged with the neighbours below the
 * crease angle. `prev` (the previous column's vertex) is used again if it matches.
 * (Locals only: summing in module variables is several times slower.)
 */
function corner(prev, x, col, r, g, j, slot, dg, dj, segs) {
  const N = faceNormals;
  const row = g * COLS;
  const side = dj < 0 ? (j ? j - 1 : COLS - 1) : (j + 1 < COLS ? j + 1 : 0);
  const own = (row + j) * NSTRIDE + slot * 3;
  const ox = N[own], oy = N[own + 1], oz = N[own + 2];
  let sx = ox, sy = oy, sz = oz;
  const axial = g + dg >= 0 && g + dg < segs;
  for (let m = 0; m < 3; m++) {
    if (m && !axial) break;
    const o = m === 0 ? (row + side) * NSTRIDE + slot * 3 : m === 1 ? own + dg * COLS * NSTRIDE
      : (row + dg * COLS + side) * NSTRIDE + slot * 3;
    const x1 = N[o], y1 = N[o + 1], z1 = N[o + 2];
    if (ox * x1 + oy * y1 + oz * z1 > CREASE_COS) { sx += x1; sy += y1; sz += z1; }
  }
  const len = Math.sqrt(sx * sx + sy * sy + sz * sz) || 1;
  sx /= len; sy /= len; sz /= len;
  if (prev >= 0 && Math.abs(nrm[prev * 3] - sx) + Math.abs(nrm[prev * 3 + 1] - sy) + Math.abs(nrm[prev * 3 + 2] - sz) < 2e-3) return prev;
  return vertex(x, cos[col], sin[col], r, sx, sy, sz);
}

const last = Array.from({ length: RANGES * 2 }, () => [-2, -1, -1]);   // column, vertex at a, at b

// ---- One block ---------------------------------------------------------------------
function quarterCells(x0, x1, A, B, sliceA, sliceB, j) {
  const xm = (x0 + x1) / 2;
  const a = j * RAY_STRIDE, b = ((j + 1) % COLS) * RAY_STRIDE;
  const tm = j + 0.5;
  for (const [R, slice, xa, xb] of [[A, sliceA, x0, xm], [B, sliceB, xm, x1]]) {
    finishSlice = slice;
    for (const [at, t0, t1] of [[a, j, tm], [b, tm, j + 1]]) {
      for (let k = 0; k < R[at]; k++) {
        for (let side = 0; side < 2; side++) {
          const r = R[at + 1 + k * 2 + side];
          if (r < 1e-6) continue;
          grow(verts + 4);
          const d = side ? 1 : -1;
          const c0 = angleCos(t0), s0 = angleSin(t0), c1 = angleCos(t1), s1 = angleSin(t1);
          const v00 = vertex(xa, c0, s0, r, 0, c0 * d, s0 * d);
          const v01 = vertex(xa, c1, s1, r, 0, c1 * d, s1 * d);
          const v11 = vertex(xb, c1, s1, r, 0, c1 * d, s1 * d);
          const v10 = vertex(xb, c0, s0, r, 0, c0 * d, s0 * d);
          if (side) quad(v00, v01, v11, v10);
          else quad(v00, v10, v11, v01);
        }
      }
    }
    difference(R, a, R, b, (lo, hi, first) => faceAngle(tm, xa, xb, lo, hi, first ? 1 : -1));
  }
  finishSlice = sliceA;
  for (const [at, t0, t1] of [[a, j, tm], [b, tm, j + 1]]) {
    difference(A, at, B, at, (lo, hi, first) => faceX(xm, t0, t1, lo, hi, lo, hi, first ? 1 : -1));
  }
}

function endFace(x, R, slice, dir) {
  finishSlice = slice;
  for (let j = 0; j < COLS; j++) {
    const a = j * RAY_STRIDE, b = ((j + 1) % COLS) * RAY_STRIDE;
    if (matched(R, a, R, b, R, b, R, a)) {
      for (let k = 0; k < R[a]; k++) faceX(x, j, j + 1, R[a + 1 + k * 2], R[a + 2 + k * 2], R[b + 1 + k * 2], R[b + 2 + k * 2], dir);
    } else {
      for (const [at, t0, t1] of [[a, j, j + 0.5], [b, j + 0.5, j + 1]]) {
        for (let k = 0; k < R[at]; k++) {
          const lo = R[at + 1 + k * 2], hi = R[at + 2 + k * 2];
          faceX(x, t0, t1, lo, hi, lo, hi, dir);
        }
      }
    }
  }
}

const rayPool = [];
const nearSame = (i, j) => sameSlice(i, j) && Math.abs(roughness[i] - roughness[j]) < 0.02 && Math.abs(heat[i] - heat[j]) < 0.02;

/** Fills the output buffers with block b of the stock i0..i1. */
function buildBlock(b, i0, i1) {
  verts = indices = 0;
  grow(1);
  const spacing = getSliceSpacing();
  const from = Math.max(i0, b * BLOCK);
  const to = Math.min(i1, (b + 1) * BLOCK);
  // Stations: the block's slices with runs of identical ones reduced to their ends,
  // plus one slice on each side for the normals
  const stations = [];
  if (from > i0) stations.push(from - 1);
  for (let i = from; i <= to; i++) {
    if (i === from || i === to || !nearSame(i, i - 1) || !nearSame(i, i + 1)) stations.push(i);
  }
  if (to < i1) stations.push(to + 1);
  const xs = stations.map((i) => i * spacing);
  const rays = stations.map((i, n) => readRays(i, STEP, (rayPool[n] ??= new Float64Array(ANGLES * RAY_STRIDE))));
  computeNormals(xs, rays);
  const segs = stations.length - 1;

  for (let g = 0; g < segs; g++) {
    const sa = stations[g], sb = stations[g + 1];
    if (sa < from || sb > to || (!milled[sa] && !milled[sb])) continue;
    const A = rays[g], B = rays[g + 1];
    const x0 = xs[g], x1 = xs[g + 1];
    for (const l of last) l[0] = -2;
    for (let j = 0; j < COLS; j++) {
      const a = j * RAY_STRIDE, c = ((j + 1) % COLS) * RAY_STRIDE;
      if (!flags[g * COLS + j]) {
        quarterCells(x0, x1, A, B, sa, sb, j);
        continue;
      }
      for (let k = 0; k < A[a]; k++) {
        for (let side = 0; side < 2; side++) {
          if (A[a + 1 + k * 2 + side] < 1e-6 && A[c + 1 + k * 2 + side] < 1e-6 &&
              B[a + 1 + k * 2 + side] < 1e-6 && B[c + 1 + k * 2 + side] < 1e-6) continue;   // on the axis
          const slot = k * 2 + side;
          const l = last[slot];
          const shared = l[0] === j - 1;
          grow(verts + 4);
          finishSlice = sa;
          const v00 = corner(shared ? l[1] : -1, x0, j, A[a + 1 + k * 2 + side], g, j, slot, -1, -1, segs);
          finishSlice = sb;
          const v10 = corner(shared ? l[2] : -1, x1, j, B[a + 1 + k * 2 + side], g, j, slot, 1, -1, segs);
          finishSlice = sa;
          const v01 = corner(-1, x0, j + 1, A[c + 1 + k * 2 + side], g, j, slot, -1, 1, segs);
          finishSlice = sb;
          const v11 = corner(-1, x1, j + 1, B[c + 1 + k * 2 + side], g, j, slot, 1, 1, segs);
          l[0] = j; l[1] = v01; l[2] = v11;
          if (side) { tri(v00, v01, v10); tri(v01, v11, v10); }
          else { tri(v00, v10, v01); tri(v01, v10, v11); }
        }
      }
    }
  }
  if (from === i0 && milled[i0]) endFace(i0 * spacing, readRays(i0, STEP, (rayPool.end ??= new Float64Array(ANGLES * RAY_STRIDE))), i0, -1);
  if (to === i1 && milled[i1]) endFace(i1 * spacing, readRays(i1, STEP, (rayPool.end ??= new Float64Array(ANGLES * RAY_STRIDE))), i1, 1);
}

/** Everything the look of a block depends on, to skip blocks that did not change. */
function signature(b, i0, i1) {
  const sig = [i0, i1, getSliceSpacing(), stock.shape, STEP];
  for (let i = Math.max(i0, b * BLOCK - 1); i <= Math.min(i1, (b + 1) * BLOCK + 1); i++) {
    const t = milled[i];
    sig.push(t, t ? t.rev : profileRadii[i], innerRadii[i], Math.round(roughness[i] * 50), Math.round(heat[i] * 50));
    for (let k = 0; k < gapHi.length; k++) sig.push(gapLo[k][i], gapHi[k][i]);
  }
  return sig;
}

const ATTRS = [['position', 3], ['normal', 3], ['aRough', 1], ['aHeat', 1], ['aKnurl', 1], ['aThread', 1]];

function createGeometry(vertexCap, indexCap) {
  const geom = new THREE.BufferGeometry();
  for (const [name, size] of ATTRS) {
    geom.setAttribute(name, new THREE.BufferAttribute(new Float32Array(vertexCap * size), size).setUsage(THREE.DynamicDrawUsage));
  }
  geom.setIndex(new THREE.BufferAttribute(new Uint32Array(indexCap), 1).setUsage(THREE.DynamicDrawUsage));
  geom.userData = { vertexCap, indexCap };
  return geom;
}

function store(geom) {
  const data = { position: pos, normal: nrm, aRough: rgh, aHeat: hot };
  for (const [name, size] of ATTRS) {
    if (!data[name]) continue;                      // aKnurl and aThread stay zero
    const attr = geom.attributes[name];
    attr.array.set(data[name].subarray(0, verts * size));
    attr.clearUpdateRanges();
    attr.addUpdateRange(0, verts * size);
    attr.needsUpdate = true;
  }
  geom.index.array.set(index.subarray(0, indices));
  geom.index.clearUpdateRanges();
  geom.index.addUpdateRange(0, indices);
  geom.index.needsUpdate = true;
  geom.setDrawRange(0, indices);
  // A generous sphere for sorting and picking; computing the exact one costs more than it saves
  (geom.boundingSphere ??= new THREE.Sphere()).set(new THREE.Vector3(stock.len / 2, 0, 0), Math.hypot(stock.len / 2 + 1, stock.dia));
}

function remove(mesh, blocks, b) {
  const block = blocks.get(b);
  if (!block) return;
  if (block.child) {
    mesh.remove(block.child);
    block.child.geometry.dispose();
  }
  blocks.delete(b);
}

/**
 * Brings the milled children of `mesh` (stock slices i0..i1) up to date after slices
 * from..to changed. makeMesh(geometry) wraps a geometry like the other stock meshes.
 */
export function writeMilled(mesh, i0, i1, from, to, makeMesh, budget = Infinity) {
  const blocks = (mesh.userData.milled ??= new Map());
  const first = Math.floor(i0 / BLOCK);
  const final = Math.floor(Math.max(i0, i1 - 1) / BLOCK);
  for (const b of [...blocks.keys()]) if (b < first || b > final) remove(mesh, blocks, b);
  const lo = Math.max(first, Math.floor((from - 2) / BLOCK));
  const hi = Math.min(final, Math.floor((to + 2) / BLOCK));
  // The end moves when the stock is faced or parted off
  // Rebuilding is the dearest part of milling: blocks already on screen may wait a
  // frame or two for their turn, so that one cut does not stall a frame
  const queue = (mesh.userData.queue ??= new Set());
  const todo = new Set([...queue].filter((b) => b >= first && b <= final));   // longest waiting first
  todo.add(final);
  for (let b = lo; b <= hi; b++) todo.add(b);
  queue.clear();
  let left = budget;
  for (const b of todo) {
    if (!anyMilled(Math.max(i0, b * BLOCK), Math.min(i1, (b + 1) * BLOCK))) {
      remove(mesh, blocks, b);
      continue;
    }
    const sig = signature(b, i0, i1);
    let block = blocks.get(b);
    if (block && block.sig.length === sig.length && sig.every((v, k) => v === block.sig[k])) continue;
    if (block && left <= 0) {
      queue.add(b);
      continue;
    }
    left--;
    buildBlock(b, i0, i1);
    if (!block) blocks.set(b, block = { child: null });
    block.sig = sig;
    const need = block.child?.geometry.userData;
    if (!need || need.vertexCap < verts || need.indexCap < indices) {
      const geom = createGeometry(Math.ceil(verts * 1.3) + 64, Math.ceil(indices * 1.3) + 96);
      if (block.child) {
        block.child.geometry.dispose();
        block.child.geometry = geom;
      } else {
        block.child = makeMesh(geom);
        block.child.material = mesh.material;
        mesh.add(block.child);
      }
    }
    store(block.child.geometry);
  }
}
