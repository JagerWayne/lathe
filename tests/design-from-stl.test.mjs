// STL to design: meshes are sampled from known designs (shapeAt), read back, and the recovered
// design must match the truth to 0.3 mm of diameter.
import test from 'node:test';
import assert from 'node:assert/strict';
import { designFromStl } from '../js/modules/design-from-stl.js';
import { shapeAt, geometry } from '../js/modules/design-common.js';
import { checkDesign } from '../js/modules/design-program.js';

const LIMITS = { maxDiaMm: 65, maxLenMm: 250 };
const TAU = Math.PI * 2;

// ---- mesh from a design: x = along the part (mm), y/z = radius * (cos, sin) of the angle ----
function stlOf(design, A = 120, step = 0.5) {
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
  const band = (a, b, ra, rb) => {
    for (let j = 0; j < A; j++) {
      const k = (j + 1) % A;
      const p0 = P(a.z, ra(a)[j], j), p1 = P(b.z, rb(b)[j], j), p2 = P(b.z, rb(b)[k], k), p3 = P(a.z, ra(a)[k], k);
      tris.push([p0, p1, p2], [p0, p2, p3]);
    }
  };
  for (let i = 0; i + 1 < rings.length; i++) {
    band(rings[i], rings[i + 1], (r) => r.outer, (r) => r.outer);
    band(rings[i], rings[i + 1], (r) => r.inner, (r) => r.inner);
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
function worstError(got, truth, L, n = 400) {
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
const recover = (design) => designFromStl(toStl(stlOf(design)), LIMITS);

test('a stepped shaft with a cone and an arc comes back within 0.3 mm', () => {
  const truth = {
    partOff: false, bore: [], features: [],
    sections: [
      { len: 10, d1: 10, d2: 10, shape: 'line' },
      { len: 15, d1: 10, d2: 14, shape: 'line' },
      { len: 10, d1: 14, d2: 20, shape: 'convex' },
      { len: 20, d1: 20, d2: 20, shape: 'line' }
    ]
  };
  const { design, warnings } = recover(truth);
  assert.ok(design.sections.length <= 6, `sections: ${design.sections.length}`);
  assert.ok(worstError(design, truth, lengthOf(truth)) <= 0.3);
  assert.deepEqual(checkDesign(design, LIMITS), []);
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
  assert.ok(design.bore.length >= 1);
  assert.ok(design.bore.every((s, i, all) => s.d2 <= s.d1 + 1e-9 && (i === 0 || s.d1 <= all[i - 1].d2 + 1e-9)));
  assert.ok(Math.abs(design.bore.reduce((t, s) => t + s.len, 0) - 25) <= 0.3);
  assert.ok(worstError(design, truth, 50) <= 0.3);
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

test('a part with the big end at the start is turned end for end: the small end is the free end', () => {
  const truth = {
    partOff: false, bore: [], features: [],
    sections: [
      { len: 30, d1: 20, d2: 20, shape: 'line' },
      { len: 30, d1: 20, d2: 12, shape: 'line' }
    ]
  };
  // Mesh built with the big end at z = 0: the reader must put the small end first
  const flipped = { ...truth, sections: [{ len: 30, d1: 12, d2: 20, shape: 'line' }, { len: 30, d1: 20, d2: 20, shape: 'line' }] };
  const { design } = designFromStl(toStl(stlOf(truth)), LIMITS);
  assert.ok(design.sections[0].d1 <= design.sections.at(-1).d2, 'small end first');
  assert.ok(worstError(design, flipped, 60) <= 0.3);
});

test('a bore open at both ends is listed, not modelled', () => {
  const truth = {
    partOff: false, features: [],
    sections: [{ len: 40, d1: 20, d2: 20, shape: 'line' }],
    bore: [{ len: 40, d1: 8, d2: 8, shape: 'line' }]
  };
  const { design, warnings } = recover(truth);
  assert.deepEqual(design.bore, []);
  assert.ok(warnings.some((w) => /both ends/.test(w)));
});

test('a file that is not an STL is refused with a plain message', () => {
  assert.throws(() => designFromStl(new ArrayBuffer(0), LIMITS), (e) => e instanceof Error && /empty/.test(e.message));
});

test('sections stay within 20 for a part with many small steps', () => {
  const sections = [];
  for (let i = 0; i < 40; i++) {
    const d1 = 10 + i * 0.25;
    sections.push({ len: 2, d1, d2: d1 + 0.25 * (i % 2 ? 1.5 : 0.5), shape: 'line' });
  }
  for (let i = 1; i < sections.length; i++) sections[i].d1 = sections[i - 1].d2;
  const truth = { partOff: false, bore: [], features: [], sections };
  const { design } = recover(truth);
  assert.ok(design.sections.length <= 20, `sections: ${design.sections.length}`);
  assert.ok(worstError(design, truth, lengthOf(truth)) <= 0.3);
});
