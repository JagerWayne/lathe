// STL to design: meshes are sampled from known designs (shapeAt), read back, and the recovered
// design must match the truth to 0.3 mm of diameter.
import test from 'node:test';
import assert from 'node:assert/strict';
import { designFromStl } from '../js/modules/design-from-stl.js';
import { shapeAt, geometry, fromStored, toStored } from '../js/modules/design-common.js';
import { checkDesign } from '../js/modules/design-program.js';

const LIMITS = { maxDiaMm: 65, maxLenMm: 250 };
// The test's designs are in diameters (the stored form); the model holds radii
const read = (buf, limits) => { const r = designFromStl(buf, limits); return { ...r, design: toStored(r.design) }; };
const TAU = Math.PI * 2;

// ---- mesh from a design: x = along the part (mm), y/z = radius * (cos, sin) of the angle ----
function stlOf(stored, A = 120, step = 0.5) {
  const design = fromStored(stored);
  const secs = geometry(design.sections);
  const L = secs[secs.length - 1].s1;
  const cuts = [0, L];
  for (const s of secs) cuts.push(s.s0, s.s1);
  for (const f of design.features ?? []) cuts.push(f.at, f.at + (f.len ?? f.width ?? 0));
  for (const b of geometry(design.bore ?? [])) cuts.push(b.s0, b.s1);
  const zs = new Set();
  for (let z = 0; z <= L + 1e-9; z += step) zs.add(Math.min(L, z));
  for (const c of cuts) for (const d of [-1e-3, 0, 1e-3]) if (c + d >= 0 && c + d <= L) zs.add(c + d);
  const st = [...zs].sort((a, b) => a - b);
  const cache = {};
  const rings = st.map((z) => {
    const outer = [];
    const inner = [];
    for (let j = 0; j < A; j++) {
      const s = shapeAt(design, z, (j / A) * TAU, cache);
      outer.push(s.outer);
      inner.push(s.inner);
    }
    return { z, outer, inner };
  });
  const P = (z, r, j) => [z, r * Math.cos((j / A) * TAU), r * Math.sin((j / A) * TAU)];
  const tris = [];
  const band = (a, b, ra) => {
    for (let j = 0; j < A; j++) {
      const k = (j + 1) % A;
      const p0 = P(a.z, ra(a)[j], j), p1 = P(b.z, ra(b)[j], j), p2 = P(b.z, ra(b)[k], k), p3 = P(a.z, ra(a)[k], k);
      tris.push([p0, p1, p2], [p0, p2, p3]);
    }
  };
  for (let i = 0; i + 1 < rings.length; i++) {
    band(rings[i], rings[i + 1], (r) => r.outer);
    band(rings[i], rings[i + 1], (r) => r.inner);
  }
  for (const end of [rings[0], rings[rings.length - 1]]) {
    for (let j = 0; j < A; j++) {
      const k = (j + 1) % A;
      const o0 = P(end.z, end.outer[j], j), o1 = P(end.z, end.outer[k], k);
      const i0 = P(end.z, end.inner[j], j), i1 = P(end.z, end.inner[k], k);
      tris.push([o0, o1, i1], [o0, i1, i0]);
    }
  }
  return tris;
}
// Mesh edits: mirror along the part, turn about the part's axis, or lay the part along mesh z
const mirror = (tris, L) => tris.map((t) => t.map(([x, y, z]) => [L - x, y, z]));
const turn = (tris, deg) => {
  const c = Math.cos((deg * Math.PI) / 180);
  const s = Math.sin((deg * Math.PI) / 180);
  return tris.map((t) => t.map(([x, y, z]) => [x, y * c - z * s, y * s + z * c]));
};
const alongZ = (tris) => tris.map((t) => t.map(([x, y, z]) => [y, z, x]));

// Binary STL bytes
function toStl(tris) {
  const buf = new ArrayBuffer(84 + 50 * tris.length);
  const v = new DataView(buf);
  v.setUint32(80, tris.length, true);
  tris.forEach((t, i) => {
    t.forEach((p, k) => p.forEach((c, m) => v.setFloat32(84 + 50 * i + 12 + 12 * k + 4 * m, c, true)));
  });
  return buf;
}

// Worst diameter error (mm) of the recovered design against the truth, outside and bore, along the part
function worstError(gotStored, truthStored, L, n = 400) {
  const got = fromStored(gotStored);
  const truth = fromStored(truthStored);
  let worst = 0;
  for (let i = 1; i < n; i++) {
    const z = (L * i) / n;
    const a = shapeAt(got, z, 0);
    const b = shapeAt(truth, z, 0);
    worst = Math.max(worst, Math.abs(2 * a.outer - 2 * b.outer), Math.abs(2 * a.inner - 2 * b.inner));
  }
  return worst;
}
const lengthOf = (d) => geometry(d.sections).at(-1).s1;
const recover = (design) => read(toStl(stlOf(design)), LIMITS);

test('a shaft with two steps and a cone comes back within 0.3 mm, steps kept', () => {
  const truth = {
    partOff: false, bore: [], features: [],
    sections: [
      { len: 10, d1: 10, d2: 10, shape: 'line' },
      { len: 10, d1: 14, d2: 14, shape: 'line' },
      { len: 10, d1: 14, d2: 20, shape: 'convex' },
      { len: 20, d1: 20, d2: 20, shape: 'line' }
    ]
  };
  const { design, warnings } = recover(truth);
  assert.ok(design.sections.length <= 6, `sections: ${design.sections.length}`);
  assert.ok(design.sections.some((s) => Math.abs(s.d1 - 14) <= 0.1 && Math.abs(s.len - 10) <= 0.3), JSON.stringify(design.sections));
  assert.ok(worstError(design, truth, lengthOf(truth)) <= 0.3, JSON.stringify(design.sections));
  assert.deepEqual(checkDesign(fromStored(design), LIMITS), []);
  assert.ok(warnings.some((w) => /Largest deviation/.test(w)));
});

test('a dip becomes an outside groove with its width and bottom diameter', () => {
  const truth = {
    partOff: false, bore: [],
    sections: [{ len: 60, d1: 20, d2: 20, shape: 'line' }],
    features: [{ type: 'groove', side: 'out', at: 25, width: 2, dia: 12 }]
  };
  const { design } = recover(truth);
  const g = design.features.find((f) => f.type === 'groove');
  assert.ok(g, 'groove found');
  assert.equal(g.side, 'out');
  assert.ok(Math.abs(g.at - 25) <= 0.3 && Math.abs(g.width - 2) <= 0.3 && Math.abs(g.dia - 12) <= 0.3, JSON.stringify(g));
  assert.ok(worstError(design, truth, 60) <= 0.3);
});

test('a bore open at the free end comes back as bore sections, depth and diameter within 0.3 mm', () => {
  const truth = {
    partOff: false, features: [],
    sections: [{ len: 50, d1: 20, d2: 20, shape: 'line' }],
    bore: [{ len: 25, d1: 8, d2: 8, shape: 'line' }]
  };
  const { design } = recover(truth);
  assert.equal(design.bore.length, 1, JSON.stringify(design.bore));
  assert.ok(Math.abs(design.bore[0].len - 25) <= 0.3 && Math.abs(design.bore[0].d1 - 8) <= 0.3, JSON.stringify(design.bore));
  assert.ok(worstError(design, truth, 50) <= 0.3);
});

test('a counterbore (two bore diameters) comes back as two bore sections', () => {
  const truth = {
    partOff: false, features: [],
    sections: [{ len: 50, d1: 20, d2: 20, shape: 'line' }],
    bore: [{ len: 10, d1: 8, d2: 8, shape: 'line' }, { len: 15, d1: 5, d2: 5, shape: 'line' }]
  };
  const { design } = recover(truth);
  assert.ok(design.bore.length >= 2 && design.bore.length <= 4, JSON.stringify(design.bore));
  assert.ok(worstError(design, truth, 50) <= 0.3, JSON.stringify(design.bore));
});

test('a through bore is kept as bore sections over the whole length', () => {
  const truth = {
    partOff: false, features: [],
    sections: [{ len: 40, d1: 20, d2: 20, shape: 'line' }],
    bore: [{ len: 40, d1: 8, d2: 8, shape: 'line' }]
  };
  const { design, warnings } = recover(truth);
  assert.ok(design.bore.length >= 1, JSON.stringify(design.bore));
  assert.ok(Math.abs(design.bore.reduce((t, s) => t + s.len, 0) - 40) <= 0.3);
  assert.ok(worstError(design, truth, 40) <= 0.3);
  assert.ok(warnings.every((w) => /Largest deviation/.test(w)), JSON.stringify(warnings));
});

test('a blind bore at the far end of a constant-diameter part is found: the open end becomes the free end', () => {
  const L = 50;
  const truth = {
    partOff: false, features: [],
    sections: [{ len: L, d1: 20, d2: 20, shape: 'line' }],
    bore: [{ len: 25, d1: 8, d2: 8, shape: 'line' }]
  };
  // The bore is at mesh z = L - 25..L: the mirrored mesh of the truth
  const { design } = read(toStl(mirror(stlOf(truth), L)), LIMITS);
  assert.ok(design.bore.length >= 1, JSON.stringify(design.bore));
  assert.ok(worstError(design, truth, L) <= 0.3);
});

test('a bore from the chuck end (big end) is listed, not modelled', () => {
  // Big end at z = 0 holds the bore, so the bore is at the chuck once the small end is made free
  const truth = {
    partOff: false, features: [],
    sections: [{ len: 30, d1: 20, d2: 20, shape: 'line' }, { len: 20, d1: 14, d2: 14, shape: 'line' }],
    bore: [{ len: 10, d1: 8, d2: 8, shape: 'line' }]
  };
  const { design, warnings } = read(toStl(stlOf(truth)), LIMITS);
  assert.deepEqual(design.bore, []);
  assert.ok(warnings.some((w) => /chuck end/.test(w)), JSON.stringify(warnings));
});

test('regular flats (two sides) become a flats feature', () => {
  const truth = {
    partOff: false, bore: [],
    sections: [{ len: 60, d1: 20, d2: 20, shape: 'line' }],
    features: [{ type: 'flats', at: 30, len: 20, sides: 2, across: 16 }]
  };
  const { design, warnings } = recover(truth);
  const f = design.features.find((x) => x.type === 'flats');
  assert.ok(f, JSON.stringify(design.features));
  assert.equal(f.sides, 2);
  assert.ok(Math.abs(f.across - 16) <= 0.3 && Math.abs(f.at - 30) <= 0.3 && Math.abs(f.len - 20) <= 0.3, JSON.stringify(f));
  assert.ok(!warnings.some((w) => /not round or regular flats/.test(w)));
});

test('a hex (six flats at the designer angle) is recognised as six sides', () => {
  const truth = {
    partOff: false, bore: [],
    sections: [{ len: 60, d1: 20, d2: 20, shape: 'line' }],
    features: [{ type: 'flats', at: 20, len: 20, sides: 6, across: 16 }]
  };
  const { design } = recover(truth);
  const f = design.features.find((x) => x.type === 'flats');
  assert.ok(f, JSON.stringify(design.features));
  assert.equal(f.sides, 6);
});

test('a hex turned 30 degrees is not recognised and says so', () => {
  const truth = {
    partOff: false, bore: [],
    sections: [{ len: 60, d1: 20, d2: 20, shape: 'line' }],
    features: [{ type: 'flats', at: 20, len: 20, sides: 6, across: 16 }]
  };
  const { design, warnings } = read(toStl(turn(stlOf(truth), 30)), LIMITS);
  assert.ok(!design.features.some((f) => f.type === 'flats'), JSON.stringify(design.features));
  assert.ok(warnings.some((w) => /not round or regular flats/.test(w)), JSON.stringify(warnings));
});

test('a part with the big end at the start is turned end for end: the small end is the free end', () => {
  const truth = {
    partOff: false, bore: [], features: [],
    sections: [
      { len: 30, d1: 20, d2: 20, shape: 'line' },
      { len: 30, d1: 20, d2: 12, shape: 'line' }
    ]
  };
  // Mesh has the big end at z = 0: the reader must put the small end first
  const flipped = {
    partOff: false, bore: [], features: [],
    sections: [{ len: 30, d1: 12, d2: 20, shape: 'line' }, { len: 30, d1: 20, d2: 20, shape: 'line' }]
  };
  const { design } = read(toStl(stlOf(truth)), LIMITS);
  assert.ok(design.sections[0].d1 <= design.sections.at(-1).d2, 'small end first');
  assert.ok(worstError(design, flipped, 60) <= 0.3);
});

test('the same part along mesh z is read the same', () => {
  const truth = {
    partOff: false, bore: [], features: [],
    sections: [
      { len: 10, d1: 10, d2: 10, shape: 'line' },
      { len: 10, d1: 14, d2: 14, shape: 'line' },
      { len: 30, d1: 14, d2: 20, shape: 'convex' }
    ]
  };
  const { design } = read(toStl(alongZ(stlOf(truth))), LIMITS);
  assert.ok(worstError(design, truth, 50) <= 0.3);
});

test('a file that is not an STL is refused with a plain message', () => {
  assert.throws(() => read(new ArrayBuffer(0), LIMITS), (e) => e instanceof Error && /empty/.test(e.message));
});

test('sections stay within 20 for a part with many small steps', () => {
  const sections = [];
  for (let i = 0; i < 40; i++) {
    sections.push({ len: 2, d1: 10, d2: 10 + 0.25 * (i % 2 ? 1.5 : 0.5), shape: 'line' });
  }
  for (let i = 1; i < sections.length; i++) sections[i].d1 = sections[i - 1].d2;
  const truth = { partOff: false, bore: [], features: [], sections };
  const { design } = recover(truth);
  assert.ok(design.sections.length <= 20, `sections: ${design.sections.length}`);
  assert.ok(worstError(design, truth, lengthOf(truth)) <= 0.3);
});
