// Real threads in the STL: closed meshes at every detail level, the thread depth over one pitch,
// and the half-pitch shift between opposite sides of the part.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSTL, shapeThreads, spreadList, threadCrest } from '../js/modules/export.js';

const N = 801, L = 6;                  // cm; slices 0..N-1 over the length
const P = 0.15;                        // pitch, cm (1.5 mm): 20 slices per pitch, 10 for half
const DEPTH = 0.6;                     // depth as a share of pitch, as config/materials.json
const ROOT = 1.0, BORE = 0.4;          // cm
const LEVELS = [48, 128, 256];         // config/ui.json radialSegments

const fill = (v) => Array.from({ length: N }, () => v);
const hexClip = (x, theta) => 1.2 / Math.cos((((theta % (Math.PI / 3)) + Math.PI / 3) % (Math.PI / 3)) - Math.PI / 6);
const flatTable = () => {
  const angles = 360, v = new Uint16Array(angles * 2);
  for (let a = 0; a < angles; a++) v[a * 2 + 1] = Math.round((a < 90 ? 0.8 : 1.0) / 2e-4);
  return { slots: 1, v };
};

/** A part of N slices with the thread pitch on the given slices; returns the STL buffer. */
function build({ segs, inner = null, threaded = (i) => true, bored = false, hex = false, milled = null }) {
  const outer = fill(ROOT);
  const pitch = Float32Array.from({ length: N }, (_, i) => (threaded(i) ? P : 0));
  const innerPitch = bored ? pitch : null;
  const innerSlices = inner ?? (bored ? fill(BORE) : null);
  const shaped = shapeThreads(outer, innerSlices, L, { pitch, innerPitch, depthRatio: DEPTH });
  const shape = hex ? hexClip : null;
  const clip = shape ? (x, t) => Math.min(shape(x, t), shaped.clip(x, t)) : shaped.clip;
  const m = milled ? { angles: 360, tables: spreadList(milled, shaped.split), coarse: false } : null;
  const ringSegs = hex ? 6 * Math.max(2, Math.round(segs / 6)) : segs;
  return buildSTL(shaped.outer, shaped.inner, L, ringSegs, clip, null, m, 0, shaped.innerClip);
}

/** A hex nut: milled flats (table radius per angle, bore first), slices from `n` over length `len` cm. */
function nut({ n, len, pitch, bore }) {
  const angles = 360, v = new Uint16Array(angles * 2);
  for (let a = 0; a < angles; a++) {
    v[a * 2] = Math.round(bore / 2e-4);
    v[a * 2 + 1] = Math.round(hexClip(0, (a / angles) * Math.PI * 2) / 2e-4);
  }
  const table = { slots: 1, v };
  const outer = Array.from({ length: n }, () => 1.2);
  const inner = Array.from({ length: n }, () => bore);
  const innerPitch = Float32Array.from({ length: n }, () => pitch);
  const shaped = shapeThreads(outer, inner, len, { innerPitch, depthRatio: DEPTH });
  const milled = { angles, tables: spreadList(Array.from({ length: n }, () => table), shaped.split), coarse: false };
  return { shaped, milled, buffer: buildSTL(shaped.outer, shaped.inner, len, 96, null, null, milled, 0, shaped.innerClip) };
}

/** Triangles as three [x, y, z] points, in mm (binary STL). */
function triangles(buffer) {
  const view = new DataView(buffer), count = view.getUint32(80, true), out = [];
  for (let t = 0; t < count; t++) {
    const tri = [];
    for (let k = 0; k < 3; k++) {
      const off = 84 + t * 50 + 12 + k * 12;
      tri.push([view.getFloat32(off, true), view.getFloat32(off + 4, true), view.getFloat32(off + 8, true)]);
    }
    out.push(tri);
  }
  return out;
}

/** Every directed edge is used once and its reverse once: a closed, consistently oriented surface. */
function assertClosed(tris) {
  const key = (p) => p.map((v) => v.toFixed(4)).join(',');
  const seen = new Map();
  for (const tri of tris) {
    for (let k = 0; k < 3; k++) {
      const e = `${key(tri[k])}>${key(tri[(k + 1) % 3])}`;
      seen.set(e, (seen.get(e) ?? 0) + 1);
    }
  }
  for (const [e, n] of seen) {
    assert.equal(n, 1, `edge used ${n} times: ${e}`);
    const [a, b] = e.split('>');
    assert.equal(seen.get(`${b}>${a}`), 1, `edge has no partner: ${e}`);
  }
}

/** Radius (mm) and axial position (mm) of the vertices on the ring at angle `want` (radians). */
function ringAt(tris, want, bore = false) {
  const out = new Map();
  for (const tri of tris) for (const [x, y, z] of tri) {
    const th = Math.atan2(z, y);
    const d = Math.abs(Math.atan2(Math.sin(th - want), Math.cos(th - want)));
    if (d < 1e-4 && (bore ? Math.hypot(y, z) < 4 : Math.hypot(y, z) > 4)) out.set(x.toFixed(4), Math.hypot(y, z));
  }
  return [...out.entries()].map(([x, r]) => [Number(x), r]).sort((a, b) => a[0] - b[0]);
}

test('threadCrest is 1 at a crest and 0 at a root, one pitch apart', () => {
  assert.equal(threadCrest(0, 0, P), 1);
  assert.ok(Math.abs(threadCrest(P / 2, 0, P)) < 1e-12);
  assert.ok(Math.abs(threadCrest(0, Math.PI, P) - 0) < 1e-12);
  assert.ok(Math.abs(threadCrest(P, 0, P) - 1) < 1e-12);
});

for (const segs of LEVELS) {
  test(`external thread at ${segs} segments is a closed mesh`, () => assertClosed(triangles(build({ segs }))));
  test(`internal thread in a bore at ${segs} segments is a closed mesh`, () => assertClosed(triangles(build({ segs, bored: true }))));
  test(`hex-clipped threaded part at ${segs} segments is a closed mesh`, () => assertClosed(triangles(build({ segs, hex: true, bored: true }))));
  test(`milled flats with a threaded part at ${segs} segments is a closed mesh`, () => {
    const milled = Array.from({ length: N }, (_, i) => (i < 400 ? { slots: 1, v: flatTable().v } : null));
    assertClosed(triangles(build({ segs, milled, threaded: (i) => i >= 400, bored: false })));
  });
}

test('the external thread goes up by its depth over one pitch', () => {
  const tris = triangles(build({ segs: 128 }));
  const ring = ringAt(tris, 0).filter(([x]) => x >= 10 && x < 10 + P * 10);   // one pitch, in mm
  const radii = ring.map(([, r]) => r);
  const depth = Math.max(...radii) - Math.min(...radii);
  assert.ok(Math.abs(depth - DEPTH * P * 10) < 0.02, `depth ${depth} mm`);   // 0.9 mm
});

test('the pattern shifts half a pitch at the opposite side', () => {
  const tris = triangles(build({ segs: 128 }));
  const a = ringAt(tris, 0), b = ringAt(tris, Math.PI);
  // Same slice grid: P/2 is 10 slices, so the opposite side at x matches side 0 at x + P/2
  const halfMm = (P / 2) * 10;
  const byX = new Map(a.map(([x, r]) => [x.toFixed(2), r]));
  let compared = 0;
  for (const [x, r] of b) {
    const other = byX.get((x + halfMm).toFixed(2));
    if (other === undefined || x < 10 || x > 40) continue;
    assert.ok(Math.abs(r - other) < 0.005, `at x ${x}: ${r} vs ${other}`);
    compared++;
  }
  assert.ok(compared > 50, `compared ${compared}`);
});

test('an internal thread is a bore radius that varies by its depth, and the wall stays thick', () => {
  const tris = triangles(build({ segs: 128, bored: true }));
  const ring = ringAt(tris, 0, true).filter(([x]) => x >= 10 && x < 10 + P * 10);
  const radii = ring.map(([, r]) => r);
  assert.ok(Math.abs((Math.max(...radii) - Math.min(...radii)) - DEPTH * P * 10) < 0.02);
  assert.ok(Math.max(...radii) < ROOT * 10 - 0.5, 'bore leaves a wall');
});

// Hex nut sample: 13 mm long, M16 x 2 (bore 6.9 mm radius), 24 mm across flats, threaded bore and milled flats
const NUT = { len: 1.3, pitch: 0.2, bore: 0.69 };      // cm
const NUT_SLICES = [41, 81];                           // 41 needs stations (split 2), 81 does not

for (const n of NUT_SLICES) {
  test(`hex nut with ${n} slices is a closed mesh`, () => assertClosed(triangles(nut({ n, ...NUT }).buffer)));
}

test('hex nut: the flats stay (12 mm to 13.86 mm corners) and the bore thread is one depth deep', () => {
  const { shaped, buffer } = nut({ n: 41, ...NUT });
  assert.equal(shaped.split, 2, 'the thread needs stations between the slices');
  const pts = triangles(buffer).flat();
  const r = (p) => Math.hypot(p[1], p[2]);
  // Large meshes: reduce, since Math.max(...list) overflows the stack
  const max = (list) => list.reduce((m, v) => Math.max(m, v), -Infinity);
  const min = (list) => list.reduce((m, v) => Math.min(m, v), Infinity);
  const outer = pts.map(r).filter((v) => v > 10);
  // Corners are sampled at 1 degree, so they can fall a little short of 13.86 mm
  assert.ok(Math.abs(max(outer) - 12 / Math.cos(Math.PI / 6)) < 0.1, `corner ${max(outer)} mm`);
  assert.ok(Math.abs(min(outer) - 12) < 0.05, `flat ${min(outer)} mm`);
  const radii = pts.filter((p) => p[0] >= 2 && p[0] < 2 + NUT.pitch * 10 && r(p) < 9).map(r);   // one pitch, in mm
  const depth = max(radii) - min(radii);
  // 12 stations per pitch lose up to a fifth of the depth at the crest and root
  assert.ok(Math.abs(depth - DEPTH * NUT.pitch * 10) < 0.25, `bore depth ${depth} mm`);
  assert.ok(max(radii) < 6.9 + 0.05, 'the crest stands into the bore, not out of it');
  assert.ok(min(outer) - max(radii) > 0.5, 'the wall stays thick');
});
