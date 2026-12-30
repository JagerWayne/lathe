// STL import: a mesh file becomes a lathe part (project data). Pure: no DOM, no imports.
// Units: parseStl gives mm; stlToProject gives cm, as the project does.
//
// Radii come from rays out of the spindle axis, so the angle convention of
// js/workpiece/profile.js (table angle t = atan2(local z, local y)) holds directly.
// Local axes are a cyclic relabelling of the mesh axes (a turn, never a mirror), and a
// flip is a half turn about local y, so a part is never mirrored.

export const STL_MAX_TRIANGLES = 1000000;
const HEADER = 84;
const RECORD = 50;
const SLICES = 800;                    // config/machine.json mesh.slices: loads 1:1, no resampling
const SEG = SLICES - 1;
const RADIUS_STEP = 2e-4;              // cm per milled table unit (profile.js)
const MAX_TABLE_RADIUS = 65535 * RADIUS_STEP;
const MILL_SLOTS = 3;
const GAP_SLOTS = 3;
const ROUND_TOL = 0.005;               // cm (0.05 mm): ring radii this close count as one round ring
const MIN_RANGE = 2 * RADIUS_STEP;     // thinner solid layers vanish
const MIN_WALL = 0.04;                 // cm: the loader's own wall limit (workpiece/profile.js)
const PROJECT_MIN_ANGLES = 90;
const PROJECT_MAX_ANGLES = 2880;
const AXES = { x: [0, 1, 2], y: [1, 2, 0], z: [2, 0, 1] };   // local x, y, z as mesh axes
// Rays sit this fraction of a step off the table angles: a ray never runs along a mesh vertex
// (the error is under 0.02 degree, far below the 0.1 mm the converter keeps)
const RAY_TURN = 0.0137;

const fail = (msg) => { throw new Error(msg); };
const tooMany = (n) => `The file has ${n} triangles. The limit is ${STL_MAX_TRIANGLES}: simplify the model first.`;

/**
 * Reads a binary or ASCII STL. Returns { triangles: Float32Array (9 numbers per triangle, mm), size: {x, y, z} }.
 * Throws Error with a plain message for an empty, truncated, invalid or too large file.
 */
export function parseStl(input) {
  const bytes = input instanceof ArrayBuffer ? new Uint8Array(input)
    : ArrayBuffer.isView(input) ? new Uint8Array(input.buffer, input.byteOffset, input.byteLength) : null;
  if (!bytes) fail('The file could not be read.');
  if (bytes.byteLength === 0) fail('The file is empty.');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const declared = bytes.byteLength >= HEADER ? view.getUint32(80, true) : 0;
  let triangles;
  if (bytes.byteLength >= HEADER && HEADER + RECORD * declared === bytes.byteLength) {
    if (declared === 0) fail('The file has no triangles.');
    if (declared > STL_MAX_TRIANGLES) fail(tooMany(declared));
    triangles = readBinary(view, declared);
  } else if (isAscii(bytes)) {
    triangles = readAscii(bytes);
  } else if (bytes.byteLength < HEADER) {
    fail('The file is too short to be an STL model. It may be cut off, or not an STL file.');
  } else if (declared <= STL_MAX_TRIANGLES && HEADER + RECORD * declared > bytes.byteLength) {
    fail(`The file is cut short: it should hold ${declared} triangles but ends early.`);
  } else {
    fail('The file is not a valid STL: its size does not match its triangle count.');
  }
  return { triangles, size: boundsSize(triangles) };
}

const isAscii = (bytes) => String.fromCharCode(...bytes.subarray(0, 5)) === 'solid';

function readBinary(view, count) {
  const out = new Float32Array(count * 9);
  for (let t = 0; t < count; t++) {
    const base = HEADER + t * RECORD + 12;             // skip the stored normal
    for (let k = 0; k < 9; k++) {
      const v = view.getFloat32(base + k * 4, true);
      if (!Number.isFinite(v)) fail('The file has a coordinate that is not a number, so it is damaged.');
      out[t * 9 + k] = v;
    }
  }
  return out;
}

function readAscii(bytes) {
  const text = new TextDecoder().decode(bytes);
  if (!/endsolid/.test(text)) fail('The text file is cut short: it has no "endsolid" at the end.');
  const re = /vertex\s+(\S+)\s+(\S+)\s+(\S+)/g;
  const vals = [];
  for (let m; (m = re.exec(text));) {
    for (let k = 1; k <= 3; k++) {
      const v = Math.fround(Number(m[k]));              // what the mesh will hold (float32)
      if (!Number.isFinite(v)) fail('The text file has a coordinate that is not a number.');
      vals.push(v);
    }
    if (vals.length > STL_MAX_TRIANGLES * 9) fail(tooMany(Math.floor(vals.length / 9)));
  }
  if (!vals.length) fail('The file has no triangles.');
  if (vals.length % 9) fail('The file is cut short: a triangle is missing a vertex.');
  return Float32Array.from(vals);
}

function boundsSize(t) {
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (let v = 0; v < t.length; v += 3) {
    for (let k = 0; k < 3; k++) {
      const x = t[v + k];
      if (x < lo[k]) lo[k] = x;
      if (x > hi[k]) hi[k] = x;
    }
  }
  const size = { x: hi[0] - lo[0], y: hi[1] - lo[1], z: hi[2] - lo[2] };
  if (!(size.x > 0 || size.y > 0 || size.z > 0)) fail('The model has no size: all its points are in one place.');
  return size;
}

// Cuts the two edges of triangle b (local cm, 9 numbers) that cross plane x = p; writes
// the two (y, z) points to out[at..at+3]. Returns how many edges were crossed.
function cut(p, C, b, out, at) {
  let m = 0;
  for (let e = 0; e < 3; e++) {
    const a = b + 3 * e;
    const c = b + 3 * ((e + 1) % 3);
    const xa = C[a];
    const xc = C[c];
    if ((xa >= p) === (xc >= p)) continue;
    const s = (p - xa) / (xc - xa);
    if (m < 2) {
      out[at + 2 * m] = C[a + 1] + s * (C[c + 1] - C[a + 1]);
      out[at + 2 * m + 1] = C[a + 2] + s * (C[c + 2] - C[a + 2]);
    }
    m++;
  }
  return m;
}

/**
 * Turns a parsed STL into a project that serializeProject() (js/modules/export.js) accepts.
 * opts: { axis: 'x'|'y'|'z' (the spindle axis of the part), flip: boolean (other end at the chuck),
 *         scale: number (1 = true size) }
 * limits: { minDia, maxDia, minLen, maxLen (cm), angles (table angle count), material, chuckType }
 * Returns { project, warnings: string[] }. Throws Error when the part does not fit the limits.
 */
export function stlToProject(parsed, opts, limits) {
  const tri = parsed?.triangles;
  if (!tri || !tri.length || tri.length % 9) fail('The model has no triangles to turn.');
  const ax = AXES[opts?.axis];
  if (!ax) fail('Choose the axis the part is turned about: x, y or z.');
  const scale = opts.scale;
  if (!(Number.isFinite(scale) && scale > 0)) fail('The scale must be a number above zero.');
  const { minDia, maxDia, minLen, maxLen, angles: A, material, chuckType } = limits ?? {};
  if (![minDia, maxDia, minLen, maxLen].every(Number.isFinite)) fail('The lathe limits are missing.');
  if (!Number.isInteger(A) || A < PROJECT_MIN_ANGLES || A > PROJECT_MAX_ANGLES) fail('The angle count is out of range.');
  const flip = !!opts.flip;
  const warnings = [];

  // Mesh -> local axes (mm); bounds of the part along the axis and across it
  const nv = tri.length / 3;
  const loc = new Float64Array(tri.length);
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (let v = 0; v < nv; v++) {
    for (let k = 0; k < 3; k++) {
      const x = tri[3 * v + ax[k]];
      loc[3 * v + k] = x;
      if (x < lo[k]) lo[k] = x;
      if (x > hi[k]) hi[k] = x;
    }
  }
  const lengthMm = hi[0] - lo[0];
  if (!(lengthMm > 0)) fail('The part has no length along the chosen axis.');

  // Local cm: the axis starts at the chuck end (u = 0), the part's centre is on the spindle axis
  const k = scale * 0.1;
  const cy = (lo[1] + hi[1]) / 2;
  const cz = (lo[2] + hi[2]) / 2;
  const C = new Float64Array(tri.length);
  for (let v = 0; v < nv; v++) {
    const lx = loc[3 * v];
    const ly = loc[3 * v + 1] - cy;
    const lz = loc[3 * v + 2] - cz;
    C[3 * v] = (flip ? hi[0] - lx : lx - lo[0]) * k;
    C[3 * v + 1] = ly * k;
    C[3 * v + 2] = (flip ? -lz : lz) * k;
  }
  const L = lengthMm * k;
  if (L < minLen || L > maxLen) {
    fail(`The part is ${round1(L * 10)} mm long. The lathe takes ${round1(minLen * 10)} to ${round1(maxLen * 10)} mm.`);
  }

  const T = tri.length / 9;

  // Cut the mesh at the slice planes. Planes at the very ends are nudged inside the part.
  const h = L / SEG;
  const plane = (i) => (i === 0 ? L * 1e-6 : i === SEG ? L * (1 - 1e-6) : i * h);
  const range = (t) => {
    const b = 9 * t;
    const xmin = Math.min(C[b], C[b + 3], C[b + 6]);
    const xmax = Math.max(C[b], C[b + 3], C[b + 6]);
    return [xmin, xmax, Math.max(0, Math.floor(xmin / h)), Math.min(SEG, Math.floor(xmax / h) + 1)];
  };
  const start = new Int32Array(SLICES + 1);
  for (let t = 0; t < T; t++) {
    const [xmin, xmax, i0, i1] = range(t);
    for (let i = i0; i <= i1; i++) {
      const p = plane(i);
      if (xmin < p && p <= xmax) start[i + 1]++;
    }
  }
  for (let i = 0; i < SLICES; i++) start[i + 1] += start[i];
  const seg = new Float64Array(4 * start[SLICES]);
  const fill = start.slice();
  const pts = new Float64Array(4);
  for (let t = 0; t < T; t++) {
    const [xmin, xmax, i0, i1] = range(t);
    for (let i = i0; i <= i1; i++) {
      const p = plane(i);
      if (!(xmin < p && p <= xmax)) continue;
      cut(p, C, 9 * t, pts, 0);
      seg.set(pts, 4 * fill[i]++);
    }
  }

  // Each slice: rays from the axis at A angles; hits pair up into solid ranges
  const cosT = new Float64Array(A);
  const sinT = new Float64Array(A);
  for (let a = 0; a < A; a++) {
    const th = ((a + RAY_TURN) * 2 * Math.PI) / A;
    cosT[a] = Math.cos(th);
    sinT[a] = Math.sin(th);
  }
  const angleAt = (th) => {
    const u = (th * A) / (2 * Math.PI) - RAY_TURN;
    return u - A * Math.floor(u / A);
  };
  const outer = new Float32Array(SLICES);
  const inner = new Float32Array(SLICES);
  const gapLo = Array.from({ length: GAP_SLOTS }, () => new Float32Array(SLICES));
  const gapHi = Array.from({ length: GAP_SLOTS }, () => new Float32Array(SLICES));
  const milled = new Array(SLICES).fill(null);
  let hitA = new Int32Array(4096);
  let hitR = new Float64Array(4096);
  let sorted = new Float64Array(4096);
  let bnd = new Float64Array(4096);
  let tmpL = new Float64Array(2048);
  let tmpH = new Float64Array(2048);
  const cnt = new Int32Array(A + 1);
  const posA = new Int32Array(A);
  const RL = new Float64Array(A * MILL_SLOTS);
  const RH = new Float64Array(A * MILL_SLOTS);
  const RN = new Uint8Array(A);
  const ml = new Float64Array(MILL_SLOTS);
  const mh = new Float64Array(MILL_SLOTS);
  const half = A >> 1;
  const ecc = new Float64Array(half);
  let droppedSlices = 0;
  let notClosed = false;
  let thinWalls = false;
  let worstEcc = 0;                                     // cm: how far the part sits off the axis

  for (let i = 0; i < SLICES; i++) {
    const s0 = start[i];
    const s1 = start[i + 1];
    // 1. rays: every segment hits the rays of the angles it spans
    let H = 0;
    for (let j = s0; j < s1; j++) {
      const o = 4 * j;
      const py = seg[o];
      const pz = seg[o + 1];
      const qy = seg[o + 2];
      const qz = seg[o + 3];
      const up = angleAt(Math.atan2(pz, py));
      const uq = angleAt(Math.atan2(qz, qy));
      let d = uq - up;
      if (d > A / 2) d -= A;
      else if (d < -A / 2) d += A;
      const kLo = Math.floor(Math.min(up, up + d));
      const kHi = Math.ceil(Math.max(up, up + d));
      const ex = qy - py;
      const ez = qz - pz;
      for (let q = kLo; q <= kHi; q++) {
        const a = ((q % A) + A) % A;
        const cs = cosT[a];
        const sn = sinT[a];
        const det = ex * sn - ez * cs;
        if (det === 0) continue;
        const r = (ex * pz - ez * py) / det;
        const s = (cs * pz - sn * py) / det;
        if (!(r > 0 && s >= 0 && s < 1)) continue;
        if (H === hitA.length) {
          const na = new Int32Array(H * 2);
          na.set(hitA);
          hitA = na;
          const nr = new Float64Array(H * 2);
          nr.set(hitR);
          hitR = nr;
        }
        hitA[H] = a;
        hitR[H] = r;
        H++;
      }
    }
    if (H === 0) {
      for (let a = 0; a < A; a++) RN[a] = 0;
    } else {
      // 2. sort the hits by angle, then by radius
      if (sorted.length < H) sorted = new Float64Array(H * 2);
      if (bnd.length < H + 2) {
        bnd = new Float64Array(H * 2 + 2);
        tmpL = new Float64Array(H + 2);
        tmpH = new Float64Array(H + 2);
      }
      cnt.fill(0);
      for (let h = 0; h < H; h++) cnt[hitA[h] + 1]++;
      for (let a = 0; a < A; a++) cnt[a + 1] += cnt[a];
      posA.set(cnt.subarray(0, A));
      for (let h = 0; h < H; h++) sorted[posA[hitA[h]]++] = hitR[h];
    }
    // 3. per angle: the solid ranges, from the axis outwards (origin inside when the count is odd)
    let parity = -1;
    let sliceDropped = false;
    for (let a = 0; a < A; a++) {
      const e0 = H ? cnt[a] : 0;
      const e1 = H ? cnt[a + 1] : 0;
      for (let x = e0 + 1; x < e1; x++) {
        const v = sorted[x];
        let y = x - 1;
        while (y >= e0 && sorted[y] > v) { sorted[y + 1] = sorted[y]; y--; }
        sorted[y + 1] = v;
      }
      const n = e1 - e0;
      const inside = n & 1;
      if (parity < 0) parity = inside;
      else if (inside !== parity) notClosed = true;
      let nb = 0;
      if (inside) bnd[nb++] = 0;
      for (let x = e0; x < e1; x++) bnd[nb++] = sorted[x];
      let m = 0;
      for (let q = 0; q + 1 < nb; q += 2) {
        const lo1 = bnd[q];
        const hi1 = bnd[q + 1];
        if (hi1 - lo1 < MIN_RANGE) continue;
        if (m && lo1 - tmpH[m - 1] < MIN_RANGE) { tmpH[m - 1] = hi1; continue; }
        tmpL[m] = lo1;
        tmpH[m] = hi1;
        m++;
      }
      while (m > MILL_SLOTS) {                          // the thinnest layer goes
        // The core (range 0) stays, as in profile.js. Widths are compared at the roundness
        // tolerance so that faceting noise cannot pick a different layer at each angle.
        const key = (q) => Math.round((tmpH[q] - tmpL[q]) / ROUND_TOL);
        let at = 1;
        for (let q = 2; q < m; q++) if (key(q) < key(at)) at = q;
        for (let q = at; q < m - 1; q++) { tmpL[q] = tmpL[q + 1]; tmpH[q] = tmpH[q + 1]; }
        m--;
        sliceDropped = true;
      }
      RN[a] = m;
      for (let q = 0; q < m; q++) {
        RL[a * MILL_SLOTS + q] = tmpL[q];
        RH[a * MILL_SLOTS + q] = tmpH[q];
      }
    }
    if (sliceDropped) droppedSlices++;
    // Off the axis: opposite outer radii differ by twice the offset of an eccentric part. The
    // median over angles ignores keyways and flats (they cover few angles); a hex is symmetric.
    if (H) {
      for (let a = 0; a < half; a++) {
        const ra = RN[a] ? RH[a * MILL_SLOTS + RN[a] - 1] : 0;
        const rb = RN[a + half] ? RH[(a + half) * MILL_SLOTS + RN[a + half] - 1] : 0;
        ecc[a] = Math.abs(ra - rb) / 2;
      }
      ecc.sort();
      worstEcc = Math.max(worstEcc, ecc[half >> 1]);
    }

    // 4. the same at every angle (within the mesh's own faceting): a round slice
    const n0 = RN[0];
    let round = true;
    for (let a = 0; a < A && round; a++) {
      if (RN[a] !== n0) { round = false; break; }
      for (let q = 0; q < n0; q++) {
        if (Math.abs(RL[a * MILL_SLOTS + q] - RL[q]) > ROUND_TOL || Math.abs(RH[a * MILL_SLOTS + q] - RH[q]) > ROUND_TOL) {
          round = false;
          break;
        }
      }
    }
    if (round) {
      // Mean of the angles: range q is [ml[q], mh[q]]; gap q lies between mh[q] and ml[q + 1]
      for (let q = 0; q < n0; q++) {
        let sl = 0;
        let sh = 0;
        for (let a = 0; a < A; a++) { sl += RL[a * MILL_SLOTS + q]; sh += RH[a * MILL_SLOTS + q]; }
        ml[q] = sl / A;
        mh[q] = sh / A;
      }
      if (n0) {
        inner[i] = ml[0];
        outer[i] = mh[n0 - 1];
      }
      for (let q = 0; q + 1 < n0; q++) {
        gapLo[q][i] = mh[q];
        gapHi[q][i] = ml[q + 1];
      }
      // The loader merges walls thinner than 0.4 mm on round slices (normalizeSlice); the core is exempt
      for (let q = 0; q < n0; q++) if ((q > 0 || ml[q] > 0) && mh[q] - ml[q] < MIN_WALL) thinWalls = true;
    } else {
      // 5. a milled slice: a table per angle
      let slots = 0;
      let maxR = 0;
      let minL = Infinity;
      for (let a = 0; a < A; a++) {
        slots = Math.max(slots, RN[a]);
        for (let q = 0; q < RN[a]; q++) {
          maxR = Math.max(maxR, RH[a * MILL_SLOTS + q]);
          if (q === 0) minL = Math.min(minL, RL[a * MILL_SLOTS]);
        }
      }
      if (maxR > MAX_TABLE_RADIUS) {
        fail('This part is too big to keep its shape: it is over 26 cm across and not round.');
      }
      const v = new Uint16Array(A * slots * 2);
      for (let a = 0; a < A; a++) {
        for (let q = 0; q < RN[a]; q++) {
          const at = (q * A + a) * 2;
          v[at] = units(RL[a * MILL_SLOTS + q]);
          v[at + 1] = units(RH[a * MILL_SLOTS + q]);
        }
      }
      milled[i] = { slots, v };
      outer[i] = maxR;
      inner[i] = minL;
    }
  }
  if (droppedSlices) {
    warnings.push(`${droppedSlices} slices have more than ${MILL_SLOTS} solid layers at some angle. The thinnest layers were dropped there.`);
  }
  if (worstEcc > 0.01) {
    warnings.push(`The part sits about ${round1(worstEcc * 10)} mm off the spindle axis, so it would run out of balance on a real lathe.`);
  }
  if (thinWalls) {
    warnings.push('Some walls are thinner than 0.4 mm. The lathe may not keep them when the part is loaded.');
  }
  if (notClosed) {
    warnings.push('The surface is not closed (not watertight) in places, so the result may have holes or extra material there.');
  }
  const spacingMm = (h * 10);
  if (spacingMm > 0.1) {
    warnings.push(`Slices are ${round2(spacingMm)} mm apart, so steps shorter than that are not kept.`);
  }

  const maxOuter = outer.reduce((m, r) => Math.max(m, r), 0);
  if (!(maxOuter > 0)) fail('The part has no solid material.');
  const dia = 2 * maxOuter;
  if (dia < minDia || dia > maxDia) {
    fail(`The part is ${round1(dia * 10)} mm across. The lathe takes ${round1(minDia * 10)} to ${round1(maxDia * 10)} mm.`);
  }

  const project = { outer, inner, length: L, stockDia: dia, stockLen: L, milled, angles: A };
  for (let q = 0; q < GAP_SLOTS; q++) {
    if (gapHi[q].some((v) => v > 0)) {
      project[`gapLo${q}`] = gapLo[q];
      project[`gapHi${q}`] = gapHi[q];
    }
  }
  if (material !== undefined) project.material = material;
  if (chuckType !== undefined) project.chuckType = chuckType;
  return { project, warnings };
}

const units = (r) => Math.min(65535, Math.max(0, Math.round(r / RADIUS_STEP)));
const round1 = (x) => Math.round(x * 10) / 10;
const round2 = (x) => Math.round(x * 100) / 100;
