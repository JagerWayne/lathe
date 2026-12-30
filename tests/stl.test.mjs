// STL detail levels: a reduced mesh must stay closed and keep the part's size.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSTL } from '../js/modules/export.js';

const N = 801, L = 6;                       // cm; slices 0..N-1
const TABLE_STEP = 2e-4;                    // cm, as in workpiece/profile.js
const at = (f) => Array.from({ length: N }, (_, i) => f(i / (N - 1)));
// Turned profile: a plain run, a taper, a plain run, a step and a rounded shoulder
const turned = (t) => (t < 0.25 ? 1.5 : t < 0.5 ? 1.5 - (t - 0.25) * 2 : t < 0.75 ? 1.0
  : t < 0.85 ? 1.2 : 1.2 - 0.2 * Math.sqrt(1 - ((t - 0.85) / 0.15) ** 2));
const outer = at(turned);
const hexClip = (x, theta) => 1.2 / Math.cos((((theta % (Math.PI / 3)) + Math.PI / 3) % (Math.PI / 3)) - Math.PI / 6);
const PARTS = {
  round: { outer, inner: null, clip: null, gaps: null, milled: null, segs: 128 },
  hex: { outer, inner: null, clip: hexClip, gaps: null, milled: null, segs: 126 },
  bored: { outer, inner: at((t) => (t < 0.9 ? 0.5 : 0)), clip: null, gaps: null, milled: null, segs: 128 },
  gap: {
    outer: at(() => 1.5), inner: null, clip: null, milled: null, segs: 128,
    gaps: { lo: [at((t) => (t > 0.4 && t < 0.5 ? 0.9 : 0))], hi: [at((t) => (t > 0.4 && t < 0.5 ? 1.1 : 0))] }
  },
  milled: {
    outer: at(() => 1.5), inner: null, clip: null, gaps: null, segs: 128,
    milled: { angles: 360, tables: at((t) => (t > 0.3 && t < 0.7 ? flatTable() : null)) }
  },
  wobbly: {
    outer: at(() => 1.5), inner: null, clip: null, gaps: null, segs: 128,
    milled: {
      angles: 360,
      tables: Array.from({ length: N }, (_, i) => (i > 0.3 * (N - 1) && i < 0.7 * (N - 1) ? flatTable(i % 2 ? 0.0004 : 0) : null))
    }
  }
};
// Slices 0.3..0.7 of the milled parts have a flat over 90 degrees of the 360 angle samples.
// wobble: radius added to the 1.5 cm side on odd slices, as slight cutter differences would.
function flatTable(wobble = 0) {
  const v = new Uint16Array(360 * 2);
  for (let a = 0; a < 360; a++) {
    const r = a < 90 ? 1.2 : 1.5 + wobble;
    v[a * 2 + 1] = Math.round(r / TABLE_STEP);
  }
  return { slots: 1, v };
}

// Detail levels as in config/ui.json (radialSegments, simplifyMm, coarseAngles)
const LEVELS = [
  { id: 'draft', segs: 48, simplify: 0.05 / 10, coarse: true },
  { id: 'normal', segs: 128, simplify: 0.01 / 10, coarse: false },
  { id: 'fine', segs: 256, simplify: 0.002 / 10, coarse: false }
];
// Sided blanks round the ring count to a multiple of the sides, as files.js does
const ringsFor = (part, segs) => (part.clip ? 6 * Math.max(2, Math.round(segs / 6)) : segs);
const EXTENT_CM = 0.05 / 10;               // the draft tolerance; coarse angles move a flat's edge by about 0.02 mm

function build(part, segs, simplify, coarse) {
  const milled = part.milled ? { ...part.milled, coarse } : null;
  return buildSTL(part.outer, part.inner, L, segs, part.clip, part.gaps, milled, simplify);
}

// Triangles as three [x, y, z] points, in mm
function readTris(buf) {
  const v = new DataView(buf), n = v.getUint32(80, true), out = [];
  for (let t = 0; t < n; t++) {
    const base = 84 + t * 50 + 12;
    const pts = [];
    for (let k = 0; k < 3; k++) pts.push([0, 1, 2].map((c) => v.getFloat32(base + (k * 3 + c) * 4, true)));
    out.push(pts);
  }
  return out;
}

// Every directed edge has its reverse, as often: a closed surface with consistent normals
function assertClosed(tris, label) {
  const key = (p) => p.map((x) => Math.round(x * 1e4)).join(' ');   // 0.0001 mm
  const count = new Map();
  for (const [a, b, c] of tris) {
    for (const [p, q] of [[a, b], [b, c], [c, a]]) {
      const k = `${key(p)}|${key(q)}`;
      count.set(k, (count.get(k) ?? 0) + 1);
    }
  }
  for (const [k, n] of count) {
    const [p, q] = k.split('|');
    assert.equal(count.get(`${q}|${p}`) ?? 0, n, `${label}: open edge ${k}`);
  }
}

function measure(tris) {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  let volume = 0;
  for (const [a, b, c] of tris) {
    for (const p of [a, b, c]) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], p[k]); hi[k] = Math.max(hi[k], p[k]); }
    volume += (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6;
  }
  return { lo, hi, volume, tris: tris.length };
}

for (const [name, part] of Object.entries(PARTS)) {
  test(`${name}: reduced STL is closed and keeps its size`, () => {
    for (const level of LEVELS) {
      const segs = ringsFor(part, level.segs);
      // Same ring count and full detail as the reference: only the slices and angles differ
      const ref = measure(readTris(build(part, segs, 0, false)));
      assert.ok(ref.volume > 0, 'reference volume');
      const red = readTris(build(part, segs, level.simplify, level.coarse));
      assertClosed(red, `${name} ${level.id}`);
      const m = measure(red);
      for (let k = 0; k < 3; k++) {
        assert.ok(Math.abs(m.lo[k] - ref.lo[k]) < EXTENT_CM && Math.abs(m.hi[k] - ref.hi[k]) < EXTENT_CM,
          `${name} ${level.id}: extent ${k}`);
      }
      assert.ok(Math.abs(m.volume - ref.volume) / ref.volume < 0.002, `${name} ${level.id}: volume`);
    }
  });
}
