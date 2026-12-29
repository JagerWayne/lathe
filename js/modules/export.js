// STL export, project save/load and undo/redo. No dependencies, no DOM.
// Units: 1 unit = 1 cm. Profiles are radii sampled at x = i / (N - 1) * L.

const EXPORT_SOLID_EPS = 1e-3;      // cm; walls/radii thinner than this count as removed
const PROJECT_APP_ID = 'lathe-simulator';
const PROJECT_VERSION = 1;
// Safety limits for untrusted project files (not user preferences).
const PROJECT_EXTRAS = ['rough', 'heat', 'knurl', 'thread', 'threadIn'];
const PROJECT_MAX_CHARS = 2000000;
const PROJECT_MAX_SLICES = 4096;
const PROJECT_MAX_RADIUS = 50;      // cm
const PROJECT_MAX_LENGTH = 200;     // cm

/* Split the profile into disjoint solid runs. Each run is a list of stations
   {x, xi, ro, ri}: x = outer position, xi = inner-surface position (differs only
   to keep a blind bore from touching an end face). A "tip" station has ro === ri. */
function exportSolidRuns(outer, inner, L) {
  const n = outer.length;
  const dx = L / (n - 1);
  const ro = new Array(n), ri = new Array(n);
  for (let i = 0; i < n; i++) {
    const o = Number.isFinite(outer[i]) && outer[i] > EXPORT_SOLID_EPS ? outer[i] : 0;
    let b = inner && Number.isFinite(inner[i]) && inner[i] > 0 ? inner[i] : 0;
    if (b <= EXPORT_SOLID_EPS) b = 0;
    ro[i] = o;
    ri[i] = b;
  }
  const solid = (i) => i >= 0 && i < n && ro[i] - ri[i] > EXPORT_SOLID_EPS;

  // Point where the wall between solid slice i and empty slice j vanishes.
  const tip = (i, j) => {
    const ti = ro[i] - ri[i];
    const tj = Math.min(0, ro[j] - ri[j]);
    const f = Math.min(0.999, Math.max(0.01, ti / (ti - tj)));
    let r = ro[i] + (ro[j] - ro[i]) * f;
    if (ri[i] > 0) r = Math.max(r, EXPORT_SOLID_EPS);
    else if (r <= EXPORT_SOLID_EPS) r = 0;
    const x = i * dx + (j - i) * dx * f;
    return { x, xi: x, ro: r, ri: r, tip: true };
  };

  const runs = [];
  for (let i = 0; i < n; i++) {
    if (!solid(i)) continue;
    const run = [];
    if (i > 0) run.push(tip(i, i - 1));
    let k = i;
    for (; solid(k); k++) {
      const x = k === n - 1 ? L : k * dx;
      run.push({ x, xi: x, ro: ro[k], ri: ri[k], tip: false });
    }
    if (k < n) run.push(tip(k - 1, k));
    i = k - 1;

    // Remove axis pinches (two separate surface fans meeting at one point).
    const last = run.length - 1;
    for (let s = 0; s <= last; s++) {
      const st = run[s];
      if (st.ri !== 0 || st.tip) continue;
      const left = s > 0 && run[s - 1].ri > 0;
      const right = s < last && run[s + 1].ri > 0;
      if (left && right) st.ri = EXPORT_SOLID_EPS;
      else if (s === 0 && right) st.xi = st.x + 0.01 * (run[1].x - st.x);
      else if (s === last && left) st.xi = st.x - 0.01 * (st.x - run[s - 1].x);
    }
    runs.push(run);
  }
  return runs;
}

/** Binary STL (millimetres), revolved about +X, outward normals. */
export function buildSTL(outer, inner, L, radialSegments = 48, maxOuterRadius = null) {
  if (!outer || outer.length < 2) throw new Error('buildSTL: need at least 2 slices');
  if (inner && inner.length !== outer.length) throw new Error('buildSTL: outer/inner length mismatch');
  if (!(L > 0) || !Number.isFinite(L)) throw new Error('buildSTL: length must be > 0');
  const segs = Math.min(512, Math.max(3, Math.round(radialSegments) || 48));

  const cos = new Array(segs), sin = new Array(segs);
  for (let j = 0; j < segs; j++) {
    const th = (j / segs) * Math.PI * 2;
    cos[j] = Math.cos(th);
    sin[j] = Math.sin(th);
  }

  const tris = [];   // flat mm coordinates, 9 per triangle
  // maxOuterRadius(x, theta) clips outer surfaces (square/hex/live-edge blanks).
  const ring = (x, r, clip = false) => {
    const pts = new Array(segs);
    const X = Math.fround(x * 10);
    if (r === 0) {
      pts.fill([X, 0, 0]);
    } else {
      for (let j = 0; j < segs; j++) {
        const rj = clip && maxOuterRadius ? Math.min(r, maxOuterRadius(x, (j / segs) * Math.PI * 2)) : r;
        pts[j] = [X, Math.fround(cos[j] * rj * 10), Math.fround(sin[j] * rj * 10)];
      }
    }
    return pts;
  };
  const same = (a, b) => a[0] === b[0] && a[1] === b[1] && a[2] === b[2];
  const tri = (a, b, c) => {
    if (same(a, b) || same(b, c) || same(a, c)) return;
    tris.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
  };
  // Band between ring p and ring q; faces outward when q lies at larger x (outer surface).
  const band = (p, q) => {
    for (let j = 0; j < segs; j++) {
      const k = (j + 1) % segs;
      tri(p[j], p[k], q[j]);
      tri(p[k], q[k], q[j]);
    }
  };

  for (const run of exportSolidRuns(outer, inner, L)) {
    const outerRings = run.map((s) => ring(s.x, s.ro, true));
    const innerRings = run.map((s, i) => (s.tip ? outerRings[i] : ring(s.xi, s.ri)));
    const last = run.length - 1;
    for (let s = 0; s < last; s++) {
      band(outerRings[s], outerRings[s + 1]);
      if (run[s].ri > 0 || run[s + 1].ri > 0) band(innerRings[s + 1], innerRings[s]);
    }
    for (const [s, isLeft] of [[0, true], [last, false]]) {
      const st = run[s];
      if (st.tip) continue;
      // Annulus (or disc when there is no bore) closing the end.
      const o = outerRings[s];
      const b = st.ri > 0 ? innerRings[s] : ring(st.x, 0);
      if (isLeft) band(b, o);
      else band(o, b);
    }
  }

  const count = tris.length / 9;
  const buffer = new ArrayBuffer(84 + count * 50);
  const view = new DataView(buffer);
  const header = 'Lathe simulator binary STL (mm)';
  for (let i = 0; i < header.length; i++) view.setUint8(i, header.charCodeAt(i));
  view.setUint32(80, count, true);
  let off = 84;
  for (let t = 0; t < tris.length; t += 9) {
    const ux = tris[t + 3] - tris[t], uy = tris[t + 4] - tris[t + 1], uz = tris[t + 5] - tris[t + 2];
    const vx = tris[t + 6] - tris[t], vy = tris[t + 7] - tris[t + 1], vz = tris[t + 8] - tris[t + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz) || 1;
    view.setFloat32(off, nx / len, true);
    view.setFloat32(off + 4, ny / len, true);
    view.setFloat32(off + 8, nz / len, true);
    off += 12;
    for (let k = 0; k < 9; k++, off += 4) view.setFloat32(off, tris[t + k], true);
    off += 2;
  }
  return buffer;
}

function projectProfile(value, name) {
  if (!(Array.isArray(value) || value instanceof Float32Array || value instanceof Float64Array)) {
    throw new Error(`Invalid project: ${name} must be an array`);
  }
  if (value.length < 2 || value.length > PROJECT_MAX_SLICES) {
    throw new Error(`Invalid project: ${name} has ${value.length} slices`);
  }
  const out = new Float32Array(value.length);
  for (let i = 0; i < value.length; i++) {
    const v = value[i];
    if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > PROJECT_MAX_RADIUS) {
      throw new Error(`Invalid project: ${name}[${i}] is not a valid radius`);
    }
    out[i] = v;
  }
  return out;
}

function projectLength(v, name) {
  if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0 || v > PROJECT_MAX_LENGTH) {
    throw new Error(`Invalid project: ${name} is out of range`);
  }
  return v;
}

// Whitelisted fields only; anything else in the input is dropped.
function projectFields(src) {
  if (!src || typeof src !== 'object' || Array.isArray(src)) {
    throw new Error('Invalid project: not an object');
  }
  const outer = projectProfile(src.outer, 'outer');
  const inner = src.inner === undefined
    ? new Float32Array(outer.length)
    : projectProfile(src.inner, 'inner');
  if (inner.length !== outer.length) throw new Error('Invalid project: outer/inner length mismatch');
  for (let i = 0; i < inner.length; i++) inner[i] = Math.min(inner[i], outer[i]);

  const out = { outer, inner, length: projectLength(src.length, 'length') };
  for (const key of PROJECT_EXTRAS) {
    if (src[key] === undefined || src[key] === null) continue;
    out[key] = projectProfile(src[key], key);
    if (out[key].length !== outer.length) throw new Error(`Invalid project: ${key} length mismatch`);
  }
  for (const key of ['stockDia', 'stockLen']) {
    if (src[key] !== undefined && src[key] !== null) out[key] = projectLength(src[key], key);
  }
  for (const key of ['material', 'chuckType', 'blankShape', 'blueprint']) {
    const v = src[key];
    if (v === undefined || v === null) continue;
    if (typeof v !== 'string' || !/^[\w .+-]{1,48}$/.test(v)) {
      throw new Error(`Invalid project: ${key} is not a valid name`);
    }
    out[key] = v;
  }
  return out;
}

/** obj: {outer, inner, length, stockDia?, stockLen?, material?, chuckType?, blankShape?, blueprint?} */
export function serializeProject(obj) {
  const p = projectFields(obj);
  p.outer = Array.from(p.outer);
  p.inner = Array.from(p.inner);
  for (const key of PROJECT_EXTRAS) if (p[key]) p[key] = Array.from(p[key]);
  return JSON.stringify({ app: PROJECT_APP_ID, version: PROJECT_VERSION, ...p });
}

/** Returns a sanitised project with Float32Array profiles; throws Error on bad input. */
export function parseProject(text) {
  if (typeof text !== 'string') throw new Error('Invalid project: expected text');
  if (text.length > PROJECT_MAX_CHARS) throw new Error('Invalid project: file too large');
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error('Invalid project: not valid JSON');
  }
  if (!data || data.app !== PROJECT_APP_ID) throw new Error('Invalid project: not a lathe project file');
  if (data.version !== PROJECT_VERSION) throw new Error('Invalid project: unsupported version');
  return projectFields(data);
}

/** Snapshots are {outer, inner, length}; they are copied on the way in and out. */
export function createUndoStack(limit = 50) {
  const max = Math.max(1, Math.floor(limit) || 50);
  let past = [];
  let future = [];
  const copy = (s) => {
    const out = {
      outer: Float32Array.from(s.outer),
      inner: s.inner ? Float32Array.from(s.inner) : new Float32Array(s.outer.length),
      length: s.length
    };
    for (const key of PROJECT_EXTRAS) if (s[key]) out[key] = Float32Array.from(s[key]);
    if (s.end !== undefined) out.end = s.end;
    return out;
  };
  const keep = (list, s) => {
    list.push(copy(s));
    if (list.length > max) list.shift();
  };
  return {
    /** Call with the state *before* a change. Clears the redo history. */
    push(snapshot) {
      keep(past, snapshot);
      future = [];
    },
    undo(current) {
      if (!past.length) return null;
      keep(future, current);
      return past.pop();
    },
    redo(current) {
      if (!future.length) return null;
      keep(past, current);
      return future.pop();
    },
    clear() {
      past = [];
      future = [];
    },
    get canUndo() { return past.length > 0; },
    get canRedo() { return future.length > 0; }
  };
}
