// STL export, project save/load and undo/redo. No dependencies, no DOM.
// Units: 1 unit = 1 cm. Profiles are radii sampled at x = i / (N - 1) * L.

const EXPORT_SOLID_EPS = 1e-3;      // cm; walls/radii thinner than this count as removed
const PROJECT_APP_ID = 'lathe-simulator';
const PROJECT_VERSION = 1;          // parts without milled slices keep this
const PROJECT_MILLED_VERSION = 2;
// Safety limits for untrusted project files (not user preferences).
// Undercut ring gaps (see workpiece/profile.js); all-zero arrays are left out of files.
const GAP_SLOTS = 3;
const GAP_LO = Array.from({ length: GAP_SLOTS }, (_, k) => `gapLo${k}`);
const GAP_HI = Array.from({ length: GAP_SLOTS }, (_, k) => `gapHi${k}`);
const PROJECT_EXTRAS = ['rough', 'heat', 'knurl', 'thread', 'threadIn', 'sandGrit', 'sandOff', ...GAP_LO, ...GAP_HI];
export const PROJECT_MAX_CHARS = 12000000;
const PROJECT_MAX_PROGRAM = 200000; // chars; as the G-code editor's limit (config/gcode.json maxSourceBytes)
const PROJECT_MAX_SLICES = 4096;
const PROJECT_MAX_RADIUS = 50;      // cm
const PROJECT_MAX_LENGTH = 200;     // cm
// Milled slice tables (see workpiece/profile.js)
const TABLE_SLOTS = 3;
const TABLE_STEP = 2e-4;            // cm per unit
const PROJECT_MIN_ANGLES = 90;
const PROJECT_MAX_ANGLES = 2880;

/* Slices to keep so that dropped ones lie on the straight line between kept
   neighbours, within tol (cm). caps: optional outer radius limit per ring angle
   (flats, corners), applied before the test. must: optional flags of slices always kept.
   Ends are always kept. */
function simplifyIndices(outer, inner, tol, caps = null, must = null) {
  const n = outer.length;
  const J = caps ? caps.length : 1;
  const ring = (i, j) => (caps ? Math.min(outer[i], caps[j]) : outer[i]);
  const keep = [0];
  let a = 0;
  for (let b = 2; b < n; b++) {
    let straight = true;
    for (let i = a + 1; i < b && straight; i++) {
      if (must && must[i]) { straight = false; break; }   // a must-keep slice is never dropped
      const t = (i - a) / (b - a);
      for (let j = 0; j < J && straight; j++) {
        straight = Math.abs(ring(i, j) - (ring(a, j) + (ring(b, j) - ring(a, j)) * t)) <= tol;
      }
      if (straight && inner) straight = Math.abs(inner[i] - (inner[a] + (inner[b] - inner[a]) * t)) <= tol;
    }
    if (!straight) { keep.push(b - 1); a = b - 1; }
  }
  keep.push(n - 1);
  return keep;
}

/* Split the profile into disjoint solid runs. Each run is a list of stations
   {x, xi, ro, ri}: x = outer position, xi = inner-surface position (differs only
   to keep a blind bore from touching an end face). A "tip" station has ro === ri.
   xs: x of each slice (cm), last one L. */
function exportSolidRuns(outer, inner, xs) {
  const n = outer.length;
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
    const x = xs[i] + (xs[j] - xs[i]) * f;
    return { x, xi: x, ro: r, ri: r, tip: true };
  };

  const runs = [];
  for (let i = 0; i < n; i++) {
    if (!solid(i)) continue;
    const run = [];
    if (i > 0) run.push(tip(i, i - 1));
    let k = i;
    for (; solid(k); k++) {
      const x = xs[k];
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

const EXPORT_MIN_STEP = 2e-4;       // cm; radii closer than this are one ring
const EXPORT_CLIP_SKIN = 2e-3;      // cm; skin kept where an undercut meets a flat

/* Solid radial ranges of each slice, centre outwards, for a profile with undercuts. */
function exportIntervals(outer, inner, gaps) {
  const out = [];
  for (let i = 0; i < outer.length; i++) {
    const o = Number.isFinite(outer[i]) && outer[i] > 0 ? outer[i] : 0;
    let lo = inner && inner[i] > EXPORT_SOLID_EPS ? inner[i] : 0;
    const list = [];
    const add = (a, b) => { if (b - a > EXPORT_SOLID_EPS) list.push([a, b]); };
    for (let k = 0; k < gaps.hi.length && gaps.hi[k][i] > 0; k++) {
      add(lo, Math.min(o, gaps.lo[k][i]));
      lo = Math.max(lo, gaps.hi[k][i]);
    }
    add(lo, o);
    out.push(list);
  }
  return out;
}

/* Surfaces of a profile with undercuts. Between two slices, ranges that overlap
   radially join into one piece with a bottom and a top band. At each slice plane
   a face closes whatever is solid on one side only. */
function exportUndercutSurfaces(slices, L, { ring, band }) {
  const n = slices.length;
  const dx = L / (n - 1);
  const left = slices.map(() => []);    // pieces arriving at slice i: {lo, hi}
  const right = slices.map(() => []);   // pieces leaving slice i
  const pieces = [];
  for (let i = 0; i + 1 < n; i++) {
    const a = slices[i], b = slices[i + 1];
    let p = 0, q = 0;
    let piece = null;
    while (p < a.length && q < b.length) {
      if (Math.min(a[p][1], b[q][1]) - Math.max(a[p][0], b[q][0]) > EXPORT_SOLID_EPS) {
        // ranges are visited in order, so a shared range continues the same piece
        if (piece && (piece.p === p || piece.q === q)) {
          piece.from.hi = a[p][1];
          piece.to.hi = b[q][1];
        } else {
          piece = { i, from: { lo: a[p][0], hi: a[p][1] }, to: { lo: b[q][0], hi: b[q][1] } };
          right[i].push(piece.from);
          left[i + 1].push(piece.to);
          pieces.push(piece);
        }
        piece.p = p;
        piece.q = q;
      }
      if (a[p][1] < b[q][1]) p++;
      else q++;
    }
  }

  for (let i = 0; i < n; i++) {
    // Pieces that would only touch along a circle are pulled apart.
    for (const l of left[i]) {
      for (const r of right[i]) {
        if (Math.abs(l.hi - r.lo) < EXPORT_MIN_STEP) r.lo = l.hi + EXPORT_MIN_STEP;
        else if (Math.abs(r.hi - l.lo) < EXPORT_MIN_STEP) l.lo = r.hi + EXPORT_MIN_STEP;
      }
    }
    // Nearly equal radii become exactly equal.
    const ends = [];
    for (const s of [...left[i], ...right[i]]) ends.push([s, 'lo'], [s, 'hi']);
    ends.sort((u, v) => u[0][u[1]] - v[0][v[1]]);
    const cuts = [];
    for (const [s, key] of ends) {
      if (!cuts.length || s[key] - cuts[cuts.length - 1] >= EXPORT_MIN_STEP) cuts.push(s[key]);
      s[key] = cuts[cuts.length - 1];
    }
  }

  const x = (i) => (i === n - 1 ? L : i * dx);
  for (const { i, from, to } of pieces) {
    band(ring(x(i), from.hi), ring(x(i + 1), to.hi));
    if (from.lo > 0 || to.lo > 0) band(ring(x(i + 1), to.lo), ring(x(i), from.lo));
  }
  for (let i = 0; i < n; i++) {
    const cuts = [...new Set([...left[i], ...right[i]].flatMap((s) => [s.lo, s.hi]))].sort((u, v) => u - v);
    for (let c = 0; c + 1 < cuts.length; c++) {
      const mid = (cuts[c] + cuts[c + 1]) / 2;
      const inside = (s) => mid > s.lo && mid < s.hi;
      const l = left[i].some(inside);
      if (l === right[i].some(inside)) continue;
      const lo = ring(x(i), cuts[c]), hi = ring(x(i), cuts[c + 1]);
      if (l) band(hi, lo);
      else band(lo, hi);
    }
  }
}

/* ---- Milled parts ----------------------------------------------------------
   Every slice (run of identical slices) and angle is one column, half a step to
   each side of its sample. At a corner line shared by four columns, radii closer
   than STL_SNAP become one vertex, so smooth faces stay smooth; where columns
   differ more (a step, a flat's end) walls close what is solid on one side only.
   Each column is a closed prism and shared parts cancel, so the surface is closed. */
const STL_SNAP = 0.05;              // cm
const STL_STRIDE = 1 + 2 * (TABLE_SLOTS + 1);          // one ray: count, lo, hi ...
const STL_MAX_COLUMNS = 700000;     // above this the angle count is halved

function exportMilledSurfaces(outer, inner, L, gaps, milled, maxOuterRadius, emit, tol = 0, innerClip = null) {
  const n = outer.length;
  const N = milled.angles;
  const dx = L / (n - 1);

  const readSlice = (i, stride, out) => {
    const M = N / stride;
    const t = milled.tables[i];
    for (let j = 0; j < M; j++) {
      const at = j * STL_STRIDE;
      const a = j * stride;
      let count = 0;
      const add = (lo, hi) => {
        if (hi - lo <= EXPORT_SOLID_EPS / 2) return;
        out[at + 1 + count * 2] = lo;
        out[at + 2 + count * 2] = hi;
        count++;
      };
      out.fill(0, at, at + STL_STRIDE);
      // A thread in the bore replaces the bore radius (the lowest solid radius) where it has one
      const bore = innerClip ? innerClip(i * dx, (a / N) * Math.PI * 2) : null;
      if (t) {
        let first = true;
        for (let k = 0; k < t.slots; k++) {
          const p = (k * N + a) * 2;
          if (!t.v[p + 1]) continue;
          let lo = t.v[p] * TABLE_STEP;
          const hi = t.v[p + 1] * TABLE_STEP;
          if (first && bore !== null && lo > EXPORT_SOLID_EPS && bore < hi) lo = bore;
          first = false;
          add(lo, hi);
        }
      } else {
        let top = outer[i] > 0 ? outer[i] : 0;
        if (maxOuterRadius) top = Math.min(top, maxOuterRadius(i * dx, (a / N) * Math.PI * 2));
        let lo = bore !== null ? bore : inner && inner[i] > EXPORT_SOLID_EPS ? inner[i] : 0;
        if (gaps) {
          for (let k = 0; k < gaps.hi.length && gaps.hi[k][i] > 0; k++) {
            add(lo, Math.min(top, gaps.lo[k][i]));
            lo = Math.max(lo, gaps.hi[k][i]);
          }
        }
        add(lo, top);
      }
      out[at] = count;
    }
    return out;
  };

  const collect = (stride) => {
    const runs = [];
    let scratch = null;
    for (let i = 0; i < n; i++) {
      scratch ??= new Float32Array((N / stride) * STL_STRIDE);
      readSlice(i, stride, scratch);
      const last = runs[runs.length - 1];
      // Slices whose rays differ by at most tol (cm) share one run, with the first slice's rays
      if (last && scratch.every((v, k) => Math.abs(v - last.rays[k]) <= tol)) last.count++;
      else {
        runs.push({ first: i, count: 1, rays: scratch });
        scratch = null;
      }
    }
    return runs;
  };
  let stride = 1;
  let runs = collect(stride);
  if ((milled.coarse || runs.length * N > STL_MAX_COLUMNS) && N % 2 === 0) runs = collect(stride = 2);

  const M = N / stride;
  const R = runs.length;
  const X = runs.map((r, s) => (s ? (r.first - 0.5) * dx : 0));
  X.push(L);
  const cos = [], sin = [];
  for (let c = 0; c < M; c++) {
    const th = ((c * stride - stride / 2) / N) * Math.PI * 2;
    cos.push(Math.cos(th));
    sin.push(Math.sin(th));
  }

  // Corner line (boundary b, angle corner c): the snapped radius of every lo and hi
  const corner = (b, c) => {
    const lists = [[], []];                          // [value, weight, column] of lo and of hi
    const columns = [(c + M - 1) % M, c];
    let column = 0;
    for (const run of [runs[b - 1], runs[b]]) {
      if (!run) continue;
      for (const j of columns) {
        const bit = 1 << column++;
        const at = j * STL_STRIDE;
        for (let k = 0; k < run.rays[at]; k++) {
          lists[0].push([run.rays[at + 1 + k * 2], run.count, bit]);
          lists[1].push([run.rays[at + 2 + k * 2], run.count, bit]);
        }
      }
    }
    // One ascending list, cut into clusters where the gap is wide, where lo turns to
    // hi, or where one column would be in twice: so no two radii ever change order
    const list = [...lists[0].map((e) => [...e, 0]), ...lists[1].map((e) => [...e, 1])]
      .sort((u, v) => u[0] - v[0] || v[3] - u[3]);
    const maps = [new Map(), new Map()];
    const values = [];
    for (let from = 0; from < list.length;) {
      let to = from + 1;
      let used = list[from][2];
      for (; to < list.length && list[to][3] === list[from][3] && list[to][0] - list[to - 1][0] <= STL_SNAP; to++) {
        if (used & list[to][2] && list[to][0] !== list[to - 1][0]) break;
        used |= list[to][2];
      }
      let sum = 0, weight = 0;
      for (let k = from; k < to; k++) {
        sum += list[k][0] * list[k][1];
        weight += list[k][1];
      }
      // to 0.0001 mm: nearer values would be one point in the file but two here
      const snapped = Math.round((list[from][0] === list[to - 1][0] ? list[from][0] : sum / weight) * 1e5) / 1e5;
      for (let k = from; k < to; k++) maps[list[k][3]].set(list[k][0], snapped);
      values.push(snapped);
      from = to;
    }
    values.sort((u, v) => u - v);
    const x = Math.fround(X[b] * 10);
    const points = new Map();
    const point = (r) => {
      let p = points.get(r);
      if (!p) points.set(r, p = r > 0 ? [x, Math.fround(cos[c] * r * 10), Math.fround(sin[c] * r * 10)] : [x, 0, 0]);
      return p;
    };
    return {
      lo: (v) => maps[0].get(v),
      hi: (v) => maps[1].get(v),
      point,
      // Vertices from radius p to radius q, with every vertex of this line in between
      chain(p, q) {
        const low = Math.min(p, q), high = Math.max(p, q);
        const out = [];
        for (let k = 0; k < values.length; k++) {
          const v = values[k];
          if (v >= low && v <= high && v !== values[k - 1]) out.push(point(v));
        }
        return p > q ? out.reverse() : out;
      }
    };
  };

  // The part of a face (between corner lines u and w) solid on exactly one side
  const wall = (rayA, atA, rayB, atB, u, w, flipA) => {
    const events = [];
    const push = (rays, at, side) => {
      if (!rays) return;
      for (let k = 0; k < rays[at]; k++) {
        events.push([rays[at + 1 + k * 2], 1, side], [rays[at + 2 + k * 2], 0, side]);
      }
    };
    push(rayA, atA, 0);
    push(rayB, atB, 1);
    events.sort((p, q) => p[0] - q[0] || p[1] - q[1]);      // at one radius, tops first
    const inside = [false, false];
    for (let e = 0; e + 1 < events.length; e++) {
      const [t0, type0, side] = events[e];
      inside[side] = !inside[side];
      if (inside[0] === inside[1]) continue;
      const [t1, type1] = events[e + 1];
      const U = u.chain(type0 ? u.lo(t0) : u.hi(t0), type1 ? u.lo(t1) : u.hi(t1));
      const W = w.chain(type0 ? w.lo(t0) : w.hi(t0), type1 ? w.lo(t1) : w.hi(t1));
      const flip = inside[0] ? flipA : !flipA;
      const tri = (a, b, c) => (flip ? emit(a, c, b) : emit(a, b, c));
      let i = 0, j = 0;
      while (i + 1 < U.length || j + 1 < W.length) {
        const nextU = (i + 1) / Math.max(1, U.length - 1);
        const nextW = (j + 1) / Math.max(1, W.length - 1);
        if (j + 1 < W.length && (i + 1 >= U.length || nextW <= nextU)) { tri(U[i], W[j], W[j + 1]); j++; }
        else { tri(U[i], W[j], U[i + 1]); i++; }
      }
    }
  };

  const row = (b) => Array.from({ length: M }, (_, c) => corner(b, c));
  let left = row(0);
  for (let s = 0; s <= R; s++) {
    // Faces across the axis at boundary s: between run s - 1 and run s
    for (let j = 0; j < M; j++) {
      const at = j * STL_STRIDE;
      wall(runs[s - 1]?.rays, at, runs[s]?.rays, at, left[j], left[(j + 1) % M], true);
    }
    if (s === R) break;
    const right = row(s + 1);
    const rays = runs[s].rays;
    for (let j = 0; j < M; j++) {
      const at = j * STL_STRIDE;
      const k = (j + 1) % M;
      const before = ((j + M - 1) % M) * STL_STRIDE;
      wall(rays, before, rays, at, left[j], right[j], false);          // face at angle corner j
      for (let r = 0; r < rays[at]; r++) {
        for (let type = 0; type < 2; type++) {                        // 0 bottom, 1 top
          const t = rays[at + 1 + r * 2 + type];
          const get = (c) => c.point(type ? c.hi(t) : c.lo(t));
          const p00 = get(left[j]), p01 = get(left[k]), p10 = get(right[j]), p11 = get(right[k]);
          if (type) { emit(p00, p01, p10); emit(p01, p11, p10); }
          else { emit(p00, p10, p01); emit(p01, p10, p11); }
        }
      }
    }
    left = right;
  }
}

// ---- Real threads ------------------------------------------------------------
// A threaded slice keeps the root radius the threading pass left. An external crest stands
// depth above it; an internal crest stands depth into the bore. The phase is the one the screen's
// thread shader uses (x / pitch - theta / 2 pi), so the shape lines up with what is seen.
const THREAD_WALL_MIN = 0.05;       // cm; an internal and an external thread keep this much wall
const THREAD_STATIONS = 12;         // stations per pitch wanted, by resampling the profile
const THREAD_MAX_SPLIT = 8;

/** 1 at a crest, 0 at a root, for an axial position x and angle theta (radians). */
export function threadCrest(x, theta, pitch) {
  const u = x / pitch - theta / (2 * Math.PI);
  return Math.abs((u - Math.floor(u)) - 0.5) * 2;
}

const resample = (a, k) => {
  const n = a.length, out = new Float32Array((n - 1) * k + 1);
  for (let m = 0; m < out.length; m++) {
    const p = m / k, i = Math.min(n - 2, Math.floor(p)), f = p - i;
    out[m] = a[i] + (a[i + 1] - a[i]) * f;
  }
  return out;
};
const spread = (a, k) => {
  const out = new Float32Array((a.length - 1) * k + 1);
  for (let m = 0; m < out.length; m++) out[m] = a[Math.round(m / k)];
  return out;
};

/** A per-slice list repeated split times (one entry per station), as buildSTL needs it. */
export function spreadList(list, split) {
  if (split <= 1) return list;
  return Array.from({ length: (list.length - 1) * split + 1 }, (_, m) => list[Math.round(m / split)]);
}

/**
 * Reshapes threaded slices into real thread surfaces for buildSTL. pitch / innerPitch: per-slice
 * pitch (cm) of external and internal threads, 0 where none. depthRatio: depth as a share of pitch.
 * Returns the profile to pass to buildSTL (outer, inner), a clip(x, theta) for the outer surface
 * (Infinity where no thread), innerClip(x, theta) for the bore (null where no thread), and split:
 * how many stations each slice became (callers repeat their other per-slice lists with spreadList).
 * A milled slice gets its bore thread too; its flats are not reshaped.
 */
export function shapeThreads(outer, inner, L, { pitch = null, innerPitch = null, depthRatio = 0.6 } = {}) {
  const n = outer.length;
  const finest = Math.min(...[pitch, innerPitch].flatMap((p) => (p ? Array.from(p).filter((v) => v > 0) : [])));
  // Finer stations where a pitch is short for the slice spacing
  const split = finest < Infinity
    ? Math.min(THREAD_MAX_SPLIT, Math.max(1, Math.ceil((THREAD_STATIONS * L) / ((n - 1) * finest)))) : 1;
  const rootOut = split > 1 ? resample(outer, split) : Float32Array.from(outer);
  const N = rootOut.length, dx = L / (N - 1);
  // The end faces are never threaded, so the thread clip is open (Infinity) at both ends
  const ext = pitch ? spread(pitch, split) : new Float32Array(N);
  const int = innerPitch ? spread(innerPitch, split) : new Float32Array(N);
  for (const a of [ext, int]) { a[0] = 0; a[N - 1] = 0; }
  const threaded = Uint8Array.from({ length: N }, (_, m) => (ext[m] > 0 || int[m] > 0 ? 1 : 0));
  const boreIn = inner ? (split > 1 ? resample(inner, split) : Float32Array.from(inner)) : new Float32Array(N);
  const outerNew = Float32Array.from(rootOut);
  const threadDepth = (p) => depthRatio * p;
  for (let m = 0; m < N; m++) if (ext[m] > 0) outerNew[m] = rootOut[m] + threadDepth(ext[m]);
  const clip = (x, theta) => {
    const m = Math.min(N - 1, Math.max(0, Math.round(x / dx)));
    if (!(ext[m] > 0)) return Infinity;
    return rootOut[m] + threadDepth(ext[m]) * threadCrest(x, theta, ext[m]);
  };
  const innerClip = (x, theta) => {
    const m = Math.min(N - 1, Math.max(0, Math.round(x / dx)));
    if (!(int[m] > 0)) return null;
    const bore = boreIn[m] - threadDepth(int[m]) * (1 - threadCrest(x, theta, int[m]));
    return Math.max(0, Math.min(bore, rootOut[m] - THREAD_WALL_MIN));
  };
  return { outer: outerNew, inner: boreIn, clip, innerClip, threaded, split };
}

/** Binary STL (millimetres), revolved about +X, outward normals.
    gaps: optional {lo: [array per slot], hi: [...]} undercut radii per slice.
    milled: optional {angles, tables: [table or null per slice], coarse}: coarse halves the angles.
    simplify: optional tolerance (cm) for dropping slices on straight or tapered stretches
    (round, square, hex and bored parts only; the clip must not vary along the length).
    innerClip: optional bore radius (cm) per (x, theta) from shapeThreads, or null where the bore is plain.
    threaded: optional flags per slice of the threaded slices, which simplify never drops. */
export function buildSTL(outer, inner, L, radialSegments = 48, maxOuterRadius = null, gaps = null, milled = null, simplify = 0, innerClip = null, threaded = null) {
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

  const isMilled = !!milled && milled.tables.some(Boolean);
  if (isMilled) exportMilledSurfaces(outer, inner, L, gaps, milled, maxOuterRadius, tri, simplify, innerClip);
  const undercut = !isMilled && !!gaps && gaps.hi.some((a) => a.some((v) => v > 0));
  if (undercut) {
    const top = outer.reduce((m, r) => Math.max(m, r), 0);
    // Every radius is clipped to flats and bark, keeping their order so walls never merge.
    const clipped = (x, r) => {
      const X = Math.fround(x * 10);
      if (r === 0) return new Array(segs).fill([X, 0, 0]);
      return Array.from({ length: segs }, (_, j) => {
        let rj = r;
        if (maxOuterRadius) {
          const knee = maxOuterRadius(x, (j / segs) * Math.PI * 2) - EXPORT_CLIP_SKIN;
          if (r > knee && top > knee) rj = knee + EXPORT_CLIP_SKIN * Math.min(1, (r - knee) / (top - knee));
        }
        return [X, Math.fround(cos[j] * rj * 10), Math.fround(sin[j] * rj * 10)];
      });
    };
    exportUndercutSurfaces(exportIntervals(outer, inner, gaps), L, { ring: clipped, band });
  }

  const plain = !undercut && !isMilled;
  // An internal thread's bore: the profile's radius is replaced by innerClip where it has a thread
  const bore = (x, r) => {
    const pts = ring(x, r);
    if (!innerClip) return pts;
    for (let j = 0; j < segs; j++) {
      const v = innerClip(x, (j / segs) * Math.PI * 2);
      if (v !== null) pts[j] = [Math.fround(x * 10), Math.fround(cos[j] * v * 10), Math.fround(sin[j] * v * 10)];
    }
    return pts;
  };
  const dx = L / (outer.length - 1);
  const caps = plain && simplify > 0 && maxOuterRadius
    ? Array.from({ length: segs }, (_, j) => maxOuterRadius(0, (j / segs) * Math.PI * 2)) : null;
  const keep = plain && simplify > 0 ? simplifyIndices(outer, inner, simplify, caps, threaded)
    : Array.from({ length: outer.length }, (_, i) => i);
  const pick = (a) => (a ? keep.map((i) => a[i]) : null);
  const xs = keep.map((i) => (i === outer.length - 1 ? L : i * dx));
  for (const run of plain ? exportSolidRuns(pick(outer), pick(inner), xs) : []) {
    const outerRings = run.map((s) => ring(s.x, s.ro, true));
    const innerRings = run.map((s, i) => (s.tip ? outerRings[i] : bore(s.xi, s.ri)));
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

// Keeps only well formed gaps (ascending, inside the outer radius), packed into the first slots.
function projectGaps(out) {
  const zero = new Float32Array(out.outer.length);
  const lo = GAP_LO.map((key) => out[key] ?? zero), hi = GAP_HI.map((key) => out[key] ?? zero);
  const fixedLo = GAP_LO.map(() => new Float32Array(zero.length));
  const fixedHi = GAP_HI.map(() => new Float32Array(zero.length));
  for (let i = 0; i < zero.length; i++) {
    let used = 0;
    let floor = out.inner[i];
    for (let k = 0; k < GAP_SLOTS; k++) {
      if (!(hi[k][i] > lo[k][i] && lo[k][i] >= floor && hi[k][i] <= out.outer[i])) continue;
      fixedLo[used][i] = lo[k][i];
      fixedHi[used][i] = hi[k][i];
      floor = hi[k][i];
      used++;
    }
  }
  for (let k = 0; k < GAP_SLOTS; k++) {
    delete out[GAP_LO[k]];
    delete out[GAP_HI[k]];
    if (!fixedHi[k].some((v) => v > 0)) continue;
    out[GAP_LO[k]] = fixedLo[k];
    out[GAP_HI[k]] = fixedHi[k];
  }
}

/* A table as base64: slot count, then per slot the lo and the hi values around the
   part, each as zigzag varint differences; a zero difference is followed by how
   often it repeats. */
export function encodeTable(table, angles) {
  const bytes = [table.slots];
  const varint = (v) => {
    for (; v > 127; v >>>= 7) bytes.push((v & 127) | 128);
    bytes.push(v);
  };
  for (let part = 0; part < table.slots * 2; part++) {
    const base = (part >> 1) * angles * 2 + (part & 1);
    let prev = 0;
    for (let a = 0; a < angles;) {
      const d = table.v[base + a * 2] - prev;
      prev += d;
      a++;
      varint(d < 0 ? -2 * d - 1 : 2 * d);
      if (d) continue;
      let run = 0;
      while (a < angles && table.v[base + a * 2] === prev) { a++; run++; }
      varint(run);
    }
  }
  let text = '';
  for (let k = 0; k < bytes.length; k += 8192) text += String.fromCharCode(...bytes.slice(k, k + 8192));
  return btoa(text);
}

/** Strict: throws unless the text is exactly one well formed table. */
export function decodeTable(text, angles) {
  const bad = () => new Error('Invalid project: bad milled table');
  if (typeof text !== 'string' || text.length > angles * 48 || !/^[A-Za-z0-9+/]+={0,2}$/.test(text)) throw bad();
  let bytes;
  try {
    bytes = atob(text);
  } catch {
    throw bad();
  }
  const slots = bytes.charCodeAt(0);
  if (!(slots >= 1 && slots <= TABLE_SLOTS)) throw bad();
  let at = 1;
  const varint = () => {
    let v = 0;
    for (let shift = 0; shift < 21; shift += 7) {
      if (at >= bytes.length) throw bad();
      const b = bytes.charCodeAt(at++);
      v |= (b & 127) << shift;
      if (b < 128) return v;
    }
    throw bad();
  };
  const v = new Uint16Array(angles * slots * 2);
  for (let part = 0; part < slots * 2; part++) {
    const base = (part >> 1) * angles * 2 + (part & 1);
    let prev = 0;
    for (let a = 0; a < angles;) {
      const z = varint();
      prev += z & 1 ? -(z + 1) / 2 : z / 2;
      if (prev < 0 || prev > 65535) throw bad();
      v[base + a++ * 2] = prev;
      if (z) continue;
      const run = varint();
      if (run > angles - a) throw bad();
      for (let r = 0; r < run; r++) v[base + a++ * 2] = prev;
    }
  }
  if (at !== bytes.length) throw bad();
  for (let a = 0; a < angles; a++) {                  // ranges ascend, empty slots last
    let floor = 0, ended = false;
    for (let k = 0; k < slots; k++) {
      const lo = v[(k * angles + a) * 2], hi = v[(k * angles + a) * 2 + 1];
      if (!hi && !lo) { ended = true; continue; }
      if (ended || hi <= lo || lo < floor) throw bad();
      floor = hi;
    }
  }
  return { slots, v };
}

// {tables: [base64], runs: [[first slice, slice count, table]]} -> one table or null per slice
function projectMilled(src, angles, slices) {
  if (!Number.isInteger(angles) || angles < PROJECT_MIN_ANGLES || angles > PROJECT_MAX_ANGLES) {
    throw new Error('Invalid project: angles is out of range');
  }
  if (!src || !Array.isArray(src.tables) || !Array.isArray(src.runs) ||
      src.tables.length > slices || src.runs.length > slices) {
    throw new Error('Invalid project: milled is malformed');
  }
  const tables = src.tables.map((t) => decodeTable(t, angles));
  const out = new Array(slices).fill(null);
  let next = 0;
  for (const run of src.runs) {
    const [first, count, index] = Array.isArray(run) && run.length === 3 ? run : [];
    if (!Number.isInteger(first) || !Number.isInteger(count) || !Number.isInteger(index) ||
        first < next || count < 1 || first + count > slices || !tables[index]) {
      throw new Error('Invalid project: bad milled run');
    }
    out.fill(tables[index], first, first + count);
    next = first + count;
  }
  return out;
}

// Per slice tables -> the saved form, identical tables stored once
function packMilled(list, angles) {
  const tables = [];
  const index = new Map();
  const runs = [];
  list.forEach((t, i) => {
    if (!t) return;
    const text = encodeTable(t, angles);
    if (!index.has(text)) index.set(text, tables.push(text) - 1);
    const at = index.get(text);
    const last = runs[runs.length - 1];
    if (last && last[0] + last[1] === i && last[2] === at) last[1]++;
    else runs.push([i, 1, at]);
  });
  return { tables, runs };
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
  projectGaps(out);
  for (const key of ['stockDia', 'stockLen']) {
    if (src[key] !== undefined && src[key] !== null) out[key] = projectLength(src[key], key);
  }
  if (typeof src.shortened === 'boolean') out.shortened = src.shortened;   // faced or shortened part
  if (src.program !== undefined && src.program !== null) {
    if (typeof src.program !== 'string' || src.program.length > PROJECT_MAX_PROGRAM) throw new Error('Invalid project: program is not text, or is too long');
    out.program = src.program;
  }
  if (src.tools !== undefined && src.tools !== null) out.tools = projectTools(src.tools);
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

// G-code program and tool table (optional; older files have neither)
const isPlainObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
function projectNumber(v, name) {
  if (typeof v !== 'number' || !Number.isFinite(v) || Math.abs(v) > 1e4) throw new Error(`Invalid project: ${name} is not a number`);
  return v;
}
function projectTools(v) {
  if (!isPlainObject(v)) throw new Error('Invalid project: tools must be an object');
  const out = {};
  for (const [station, entry] of Object.entries(v)) {
    if (!/^\d{1,4}$/.test(station) || !isPlainObject(entry)) throw new Error('Invalid project: bad tool station');
    const e = {};
    if (entry.tool !== undefined) {
      if (typeof entry.tool !== 'string' || !/^\w{1,32}$/.test(entry.tool)) throw new Error('Invalid project: bad tool name');
      e.tool = entry.tool;
    }
    if (entry.size !== undefined) {
      // a size is null (the default), a number, or the gear's {module, number}
      e.size = entry.size === null ? null : isPlainObject(entry.size)
        ? Object.fromEntries(Object.entries(entry.size).filter(([k]) => /^\w{1,16}$/.test(k)).map(([k, x]) => [k, projectNumber(x, 'size')]))
        : projectNumber(entry.size, 'size');
    }
    for (const key of ['offsetX', 'offsetZ', 'noseRadius', 'tip']) {
      if (entry[key] !== undefined && entry[key] !== null) e[key] = projectNumber(entry[key], key);
    }
    out[station] = e;
  }
  return out;
}

/** obj: {outer, inner, length, stockDia?, stockLen?, material?, chuckType?, blankShape?, blueprint?,
    milled?: [table or null per slice], angles?} */
export function serializeProject(obj) {
  const p = projectFields(obj);
  p.outer = Array.from(p.outer);
  p.inner = Array.from(p.inner);
  for (const key of PROJECT_EXTRAS) if (p[key]) p[key] = Array.from(p[key]);
  let version = PROJECT_VERSION;
  const extra = {};
  if (obj.milled?.some(Boolean)) {
    if (obj.milled.length !== p.outer.length) throw new Error('Invalid project: milled length mismatch');
    version = PROJECT_MILLED_VERSION;
    extra.angles = obj.angles;
    extra.milled = packMilled(obj.milled, obj.angles);
  }
  const text = JSON.stringify({ app: PROJECT_APP_ID, version, ...p, ...extra });
  if (text.length > PROJECT_MAX_CHARS) throw new Error('This part is too detailed to save');
  return text;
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
  if (data.version !== PROJECT_VERSION && data.version !== PROJECT_MILLED_VERSION) {
    throw new Error('Invalid project: unsupported version');
  }
  const out = projectFields(data);
  if (data.version === PROJECT_MILLED_VERSION) {
    out.angles = data.angles;
    out.milled = projectMilled(data.milled, data.angles, out.outer.length);
  }
  return out;
}

/**
 * Snapshots are {outer, inner, length, ... , milled?}. Arrays are copied on the way in;
 * milled slice tables are shared and marked `frozen`, so the next cut copies them.
 * The history is capped by entries and by bytes.
 */
export function createUndoStack(limit = 50, maxBytes = 40e6) {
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
    if (s.cAngle !== undefined) out.cAngle = s.cAngle;
    if (s.milled) {
      out.angles = s.angles;
      out.milled = s.milled.slice();
      for (const t of out.milled) if (t) t.frozen = true;
    }
    return out;
  };
  /** Bytes held, a table shared between entries counted once. */
  const bytes = () => {
    const seen = new Set();
    let sum = 0;
    for (const s of [...past, ...future]) {
      sum += s.outer.byteLength * (2 + PROJECT_EXTRAS.length);
      for (const t of s.milled ?? []) {
        if (!t || seen.has(t)) continue;
        seen.add(t);
        sum += t.v.byteLength;
      }
    }
    return sum;
  };
  const keep = (list, s) => {
    list.push(copy(s));
    if (list.length > max) list.shift();
    while (list.length > 1 && bytes() > maxBytes) list.shift();
  };
  return {
    /** Call with the state *before* a change. Clears the redo history. */
    push(snapshot) {
      future = [];
      keep(past, snapshot);
    },
    undo(current) {
      if (!past.length) return null;
      const s = past.pop();
      keep(future, current);
      return s;
    },
    redo(current) {
      if (!future.length) return null;
      const s = future.pop();
      keep(past, current);
      return s;
    },
    clear() {
      past = [];
      future = [];
    },
    get bytes() { return bytes(); },
    get canUndo() { return past.length > 0; },
    get canRedo() { return future.length > 0; }
  };
}
