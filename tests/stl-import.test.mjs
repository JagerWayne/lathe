// STL import: meshes built here become parts; round trips go through the app's own
// serializeProject / parseProject / buildSTL. Units: mm in meshes, cm in projects.
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseStl, stlToProject, STL_MAX_TRIANGLES } from '../js/modules/stl-import.js';
import { buildSTL, serializeProject, parseProject, PROJECT_MAX_CHARS } from '../js/modules/export.js';

const TAU = Math.PI * 2;
const LIMITS = { minDia: 0.1, maxDia: 15, minLen: 0.5, maxLen: 20, angles: 360, material: 'steel', chuckType: 'faceplate' };
const SLICES = 800;
const SEG = SLICES - 1;

// ---- mesh builders (mm; triangles are arrays of three [x, y, z] points) -----------
// A closed polygon [x, r] revolved about the x axis: a solid of revolution (holes too)
function revolve(poly, segs) {
  const tris = [];
  const P = (x, r, th) => [x, r * Math.cos(th), r * Math.sin(th)];
  for (let k = 0; k < poly.length; k++) {
    const [x0, r0] = poly[k];
    const [x1, r1] = poly[(k + 1) % poly.length];
    for (let j = 0; j < segs; j++) {
      const a = (j / segs) * TAU;
      const b = ((j + 1) / segs) * TAU;
      const A = P(x0, r0, a), B = P(x1, r1, a), C = P(x1, r1, b), D = P(x0, r0, b);
      tris.push([A, B, C], [A, C, D]);
    }
  }
  return tris;
}
// A convex polygon [y, z] extruded along x from x0 to x1, capped
function prism(poly, x0, x1) {
  const tris = [];
  const V = (x, i) => [x, poly[i][0], poly[i][1]];
  const n = poly.length;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    tris.push([V(x0, i), V(x1, i), V(x1, j)], [V(x0, i), V(x1, j), V(x0, j)]);
  }
  for (let i = 1; i < n - 1; i++) {
    tris.push([V(x0, 0), V(x0, i + 1), V(x0, i)], [V(x1, 0), V(x1, i), V(x1, i + 1)]);
  }
  return tris;
}
const flat = (tris) => {
  const out = new Float32Array(tris.length * 9);
  tris.forEach((t, k) => t.forEach((p, v) => out.set(p, k * 9 + v * 3)));
  return out;
};
const parsedOf = (tris) => ({ triangles: flat(tris), size: {} });
// The mesh in a file: binary STL (80 byte header, count, 50 bytes a triangle)
function binaryStl(tris) {
  const buf = new ArrayBuffer(84 + 50 * tris.length);
  const dv = new DataView(buf);
  dv.setUint32(80, tris.length, true);
  tris.forEach((t, k) => {
    const o = 84 + 50 * k + 12;
    t.forEach((p, v) => p.forEach((c, j) => dv.setFloat32(o + 12 * v + 4 * j, c, true)));
  });
  return buf;
}
function asciiStl(tris) {
  const lines = ['solid part'];
  for (const t of tris) {
    lines.push('  facet normal 0 0 0', '    outer loop');
    for (const p of t) lines.push(`      vertex ${p.join(' ')}`);
    lines.push('    endloop', '  endfacet');
  }
  lines.push('endsolid part');
  return new TextEncoder().encode(lines.join('\n')).buffer;
}

// Project round trip through the app's own save/load and STL export
function roundTrip(project, segs = 96) {
  const back = parseProject(serializeProject(project));
  const gaps = { lo: [], hi: [] };
  for (let k = 0; k < 3; k++) {
    if (back[`gapHi${k}`]) { gaps.lo.push(back[`gapLo${k}`]); gaps.hi.push(back[`gapHi${k}`]); }
  }
  const milled = back.milled?.some(Boolean) ? { angles: back.angles, tables: back.milled } : null;
  const stl = buildSTL(back.outer, back.inner, back.length, segs, null, gaps.hi.length ? gaps : null, milled);
  return parseStl(stl);
}
// Vertices of the output mesh on the station at x (mm): their radius and angle
function ring(tris, xmm) {
  const pts = [];
  for (let k = 0; k < tris.length; k += 9) {
    for (let v = 0; v < 9; v += 3) {
      const x = tris[k + v];
      if (Math.abs(x - xmm) < 1e-3) pts.push([Math.hypot(tris[k + v + 1], tris[k + v + 2]), Math.atan2(tris[k + v + 2], tris[k + v + 1])]);
    }
  }
  return pts;
}
const stationX = (i, Lcm) => ((i / SEG) * Lcm) * 10;   // mm of slice i

// ---- parseStl -----------------------------------------------------------------------
test('binary and ASCII files read to the same triangles and size', () => {
  const tris = revolve([[0, 0], [0, 10], [30, 10], [30, 0]], 12);
  const b = parseStl(binaryStl(tris));
  const a = parseStl(asciiStl(tris));
  assert.equal(b.triangles.length, tris.length * 9);
  assert.equal(a.triangles.length, tris.length * 9);
  for (let k = 0; k < b.triangles.length; k++) assert.ok(Math.abs(a.triangles[k] - b.triangles[k]) < 1e-4);
  assert.deepEqual(b.size, { x: 30, y: 20, z: 20 });
});

test('a binary file whose header starts with "solid" is still binary', () => {
  const buf = binaryStl(revolve([[0, 0], [0, 5], [10, 5], [10, 0]], 8));
  new Uint8Array(buf).set(new TextEncoder().encode('solid CAD export'), 0);
  assert.equal(parseStl(buf).triangles.length, 64 * 9);   // 4 edges x 8 segments x 2 triangles
});

test('broken files throw a plain message', () => {
  const good = binaryStl(revolve([[0, 0], [0, 5], [10, 5], [10, 0]], 8));
  const cases = {
    empty: [new ArrayBuffer(0), /empty/],
    tooShort: [new Uint8Array([1, 2, 3, 4, 5, 6]).buffer, /too short/],
    truncated: [good.slice(0, good.byteLength - 60), /cut short|not a valid/],
    zeroTriangles: [binaryStl([]), /no triangles/],
    nan: [(() => { const b = good.slice(0); new DataView(b).setFloat32(84 + 12, NaN, true); return b; })(), /not a number/],
    asciiNoVertices: [new TextEncoder().encode('solid x\nendsolid x').buffer, /no triangles/],
    asciiBadNumber: [new TextEncoder().encode('solid x\nvertex 1 two 3\nvertex 1 1 1\nvertex 2 2 2\nendsolid').buffer, /not a number/],
    asciiNoEnd: [new TextEncoder().encode('solid x\nfacet normal 0 0 0\nvertex 1 1 1\nvertex 2 2 2\nvertex 3 3 3\n').buffer, /endsolid/],
    asciiTooBig: [new TextEncoder().encode('solid x\nvertex 1e300 0 0\nvertex 1 1 1\nvertex 2 2 2\nendsolid x').buffer, /not a number/],
    asciiCut: [new TextEncoder().encode('solid x\nvertex 1 1 1\nvertex 2 2 2\nvertex 3 3 3\nvertex 4 4 4\nendsolid').buffer, /cut short|missing a vertex/],
    overLimit: [(() => { const b = new ArrayBuffer(84 + 50 * (STL_MAX_TRIANGLES + 1)); new DataView(b).setUint32(80, STL_MAX_TRIANGLES + 1, true); return b; })(), /limit/],
    notStl: [new TextEncoder().encode('this is a photo of a lathe, not a model, and it is long enough to pass the size test').buffer, /not a valid STL/]
  };
  for (const [name, [buf, re]] of Object.entries(cases)) {
    assert.throws(() => parseStl(buf), (e) => e instanceof Error && re.test(e.message), name);
  }
});

// ---- stlToProject: shapes -----------------------------------------------------------
test('cylinder: radius within 0.1 mm, length, and a round project', () => {
  const tris = revolve([[0, 0], [0, 10], [40, 10], [40, 0]], 96);
  const { project, warnings } = stlToProject(parsedOf(tris), { axis: 'x', flip: false, scale: 1 }, LIMITS);
  assert.deepEqual(warnings, []);
  assert.ok(Math.abs(project.length - 4) < 1e-9);
  assert.ok(Math.abs(project.outer[400] - 1) < 0.01);
  assert.ok(Math.abs(project.inner[400]) < 0.01);
  assert.equal(project.milled.some(Boolean), false);
  const back = roundTrip(project);
  const r = ring(back.triangles, stationX(400, project.length)).map((p) => p[0]);
  assert.ok(r.length > 0);
  for (const x of r) assert.ok(Math.abs(x - 10) < 0.1, `radius ${x} mm`);
});

test('stepped shaft: both diameters, the step lands at the right place', () => {
  const tris = revolve([[0, 0], [0, 10], [20, 10], [20, 6], [50, 6], [50, 0]], 96);
  const { project, warnings } = stlToProject(parsedOf(tris), { axis: 'x', flip: false, scale: 1 }, LIMITS);
  assert.deepEqual(warnings, []);
  assert.ok(Math.abs(project.outer[100] - 1) < 0.01, 'big end');
  assert.ok(Math.abs(project.outer[700] - 0.6) < 0.01, 'small end');
  assert.ok(Math.abs(project.stockDia - 2) < 0.01);
  const back = roundTrip(project);
  const big = ring(back.triangles, stationX(100, project.length)).map((p) => p[0]);
  const small = ring(back.triangles, stationX(700, project.length)).map((p) => p[0]);
  assert.ok(big.every((r) => Math.abs(r - 10) < 0.1));
  assert.ok(small.every((r) => Math.abs(r - 6) < 0.1));
});

test('tube with bore: inner and outer radius survive the round trip', () => {
  const tris = revolve([[0, 6], [0, 10], [30, 10], [30, 6]], 96);
  const { project } = stlToProject(parsedOf(tris), { axis: 'x', flip: false, scale: 1 }, LIMITS);
  assert.ok(Math.abs(project.inner[400] - 0.6) < 0.01);
  assert.ok(Math.abs(project.outer[400] - 1) < 0.01);
  const back = roundTrip(project);
  const rs = ring(back.triangles, stationX(400, project.length)).map((p) => p[0]).sort((a, b) => a - b);
  assert.ok(Math.abs(rs[0] - 6) < 0.1, `bore ${rs[0]}`);
  assert.ok(Math.abs(rs[rs.length - 1] - 10) < 0.1, `outer ${rs[rs.length - 1]}`);
});

test('internal groove is a gap in the slice, not a bore', () => {
  // Solid bar with a closed void inside: r 3..6 mm, x 20..30 mm (the void revolves too)
  const tris = [...revolve([[0, 0], [0, 10], [50, 10], [50, 0]], 96), ...revolve([[20, 3], [20, 6], [30, 6], [30, 3]], 96)];
  const { project, warnings } = stlToProject(parsedOf(tris), { axis: 'x', flip: false, scale: 1 }, LIMITS);
  assert.deepEqual(warnings, []);
  const mid = Math.round((25 / 50) * SEG);
  assert.ok(Math.abs(project.gapLo0[mid] - 0.3) < 0.01, `gap lo ${project.gapLo0[mid]}`);
  assert.ok(Math.abs(project.gapHi0[mid] - 0.6) < 0.01, `gap hi ${project.gapHi0[mid]}`);
  assert.ok(Math.abs(project.inner[mid]) < 0.01);
  const back = roundTrip(project);
  const rs = ring(back.triangles, stationX(mid, project.length)).map((p) => p[0]);
  assert.ok(rs.some((r) => Math.abs(r - 3) < 0.1), 'void wall at 3 mm');
  assert.ok(rs.some((r) => Math.abs(r - 6) < 0.1), 'void wall at 6 mm');
});

test('hex bar: flats face the angles of the angle convention (no mirroring)', () => {
  // Flat normals at 20, 80, ... degrees in local (y = cos t, z = sin t) coordinates; a = 4 mm
  const a = 4, Rc = a / Math.cos(Math.PI / 6);
  const poly = Array.from({ length: 6 }, (_, k) => {
    const t = ((50 + 60 * k) * Math.PI) / 180;
    return [Rc * Math.cos(t), Rc * Math.sin(t)];
  });
  const tris = prism(poly, 0, 30);
  const { project, warnings } = stlToProject(parsedOf(tris), { axis: 'x', flip: false, scale: 1 }, LIMITS);
  assert.deepEqual(warnings, []);
  assert.ok(project.milled[400], 'hex slice is a milled table');
  const table = project.milled[400];
  const radiusAt = (deg) => {
    const i = ((Math.round(deg) % 360) + 360) % 360;
    return table.v[(0 * 360 + i) * 2 + 1] * 2e-4;
  };
  assert.ok(Math.abs(radiusAt(20) - 0.4) < 0.01, `flat at 20 deg: ${radiusAt(20)}`);
  assert.ok(Math.abs(radiusAt(80) - 0.4) < 0.01, `flat at 80 deg: ${radiusAt(80)}`);
  assert.ok(Math.abs(radiusAt(340) - 0.4 / Math.cos((20 * Math.PI) / 180)) < 0.01, `corner side at 340 deg: ${radiusAt(340)}`);
  const back = roundTrip(project);
  const verts = ring(back.triangles, 0);              // a prism is one section: buildSTL puts its rings at the ends
  const near = (deg) => Math.min(...verts.filter(([, t]) => Math.abs(((t * 180) / Math.PI - deg + 540) % 360 - 180) < 0.6).map(([r]) => r));
  assert.ok(Math.abs(near(20) - 4) < 0.1, `flat at 20 after round trip: ${near(20)}`);
  // -20 deg is 4.26 mm on a true hex (a mirrored one would have a flat there: 4.0 mm)
  assert.ok(near(340) > 4.2 && near(340) < 4.3, `not the -20 deg side: ${near(340)}`);
});

test('flip on the hex: the flats land at -20 degrees (a turn, not a mirror)', () => {
  const a = 4, Rc = a / Math.cos(Math.PI / 6);
  const poly = Array.from({ length: 6 }, (_, k) => {
    const t = ((50 + 60 * k) * Math.PI) / 180;
    return [Rc * Math.cos(t), Rc * Math.sin(t)];
  });
  const table = stlToProject(parsedOf(prism(poly, 0, 30)), { axis: 'x', flip: true, scale: 1 }, LIMITS).project.milled[400];
  const r = (deg) => table.v[deg * 2 + 1] * 2e-4;
  assert.ok(Math.abs(r(340) - 0.4) < 0.01, `flat at 340: ${r(340)}`);
  assert.ok(Math.abs(r(20) - 0.4 / Math.cos((20 * Math.PI) / 180)) < 0.01, `flat side at 20: ${r(20)}`);
});

test('axis y and z keep the same local shape (cyclic axes, no mirror)', () => {
  const poly = Array.from({ length: 6 }, (_, k) => {
    const t = ((50 + 60 * k) * Math.PI) / 180;
    return [(4 / Math.cos(Math.PI / 6)) * Math.cos(t), (4 / Math.cos(Math.PI / 6)) * Math.sin(t)];
  });
  const local = prism(poly, 0, 30);
  // local (lx, ly, lz) placed on the mesh: axis y -> mesh (lz, lx, ly); axis z -> mesh (ly, lz, lx)
  const onY = local.map((t) => t.map(([lx, ly, lz]) => [lz, lx, ly]));
  const onZ = local.map((t) => t.map(([lx, ly, lz]) => [ly, lz, lx]));
  const ref = stlToProject(parsedOf(local), { axis: 'x', flip: false, scale: 1 }, LIMITS).project;
  for (const [axis, tris] of [['y', onY], ['z', onZ]]) {
    const p = stlToProject(parsedOf(tris), { axis, flip: false, scale: 1 }, LIMITS).project;
    assert.equal(p.length.toFixed(6), ref.length.toFixed(6), axis);
    for (let k = 0; k < 360; k += 7) {
      const u = ref.milled[400].v[(0 * 360 + k) * 2 + 1];
      const w = p.milled[400].v[(0 * 360 + k) * 2 + 1];
      assert.ok(Math.abs(u - w) <= 2, `axis ${axis} angle ${k}: ${u} vs ${w}`);
    }
  }
});

test('an app export re-imports to the same part (stepped, bore, groove, hex)', () => {
  const check = (name, project, samples) => {
    const { project: back, warnings } = stlToProject(roundTrip(project), { axis: 'x', flip: false, scale: 1 }, { ...LIMITS, angles: 360 });
    assert.deepEqual(warnings, [], name);
    assert.ok(Math.abs(back.length - project.length) < 0.01, `${name} length`);
    for (const i of samples) {
      assert.ok(Math.abs(back.outer[i] - project.outer[i]) < 0.01, `${name} outer at ${i}`);
      assert.ok(Math.abs(back.inner[i] - project.inner[i]) < 0.01, `${name} inner at ${i}`);
    }
    return back;
  };
  const shaft = stlToProject(parsedOf(revolve([[0, 0], [0, 10], [20, 10], [20, 6], [50, 6], [50, 0]], 96)), { axis: 'x', flip: false, scale: 1 }, LIMITS).project;
  check('stepped', shaft, [100, 700]);
  const tube = stlToProject(parsedOf(revolve([[0, 6], [0, 10], [30, 10], [30, 6]], 96)), { axis: 'x', flip: false, scale: 1 }, LIMITS).project;
  check('bore', tube, [400]);
  const groove = stlToProject(parsedOf([...revolve([[0, 0], [0, 10], [50, 10], [50, 0]], 96), ...revolve([[20, 3], [20, 6], [30, 6], [30, 3]], 96)]), { axis: 'x', flip: false, scale: 1 }, LIMITS).project;
  const back = check('groove', groove, [400]);
  assert.ok(Math.abs(back.gapLo0[400] - 0.3) < 0.01 && Math.abs(back.gapHi0[400] - 0.6) < 0.01, 'groove gap');
  const hexPoly = Array.from({ length: 6 }, (_, k) => {
    const t = ((50 + 60 * k) * Math.PI) / 180;
    return [(4 / Math.cos(Math.PI / 6)) * Math.cos(t), (4 / Math.cos(Math.PI / 6)) * Math.sin(t)];
  });
  const hex = stlToProject(parsedOf(prism(hexPoly, 0, 30)), { axis: 'x', flip: false, scale: 1 }, LIMITS).project;
  const hb = stlToProject(roundTrip(hex), { axis: 'x', flip: false, scale: 1 }, { ...LIMITS, angles: 360 }).project;
  for (const deg of [20, 80, 340, 50]) {
    const a = hb.milled[400] ?? hb.milled[0];
    assert.ok(a, 'hex comes back milled');
    const want = hex.milled[400].v[deg * 2 + 1] * 2e-4;
    const got = a.v[deg * 2 + 1] * 2e-4;
    assert.ok(Math.abs(got - want) < 0.01, `hex at ${deg} deg: ${got} vs ${want}`);
  }
});

test('flip puts the other end at the chuck', () => {
  const tris = revolve([[0, 0], [0, 10], [20, 10], [20, 6], [50, 6], [50, 0]], 48);
  const plain = stlToProject(parsedOf(tris), { axis: 'x', flip: false, scale: 1 }, LIMITS).project;
  const flipped = stlToProject(parsedOf(tris), { axis: 'x', flip: true, scale: 1 }, LIMITS).project;
  assert.ok(Math.abs(plain.outer[100] - 1) < 0.01 && Math.abs(plain.outer[700] - 0.6) < 0.01);
  assert.ok(Math.abs(flipped.outer[100] - 0.6) < 0.01 && Math.abs(flipped.outer[700] - 1) < 0.01);
});

test('scale multiplies the size', () => {
  const tris = revolve([[0, 0], [0, 10], [20, 10], [20, 0]], 48);
  const p = stlToProject(parsedOf(tris), { axis: 'x', flip: false, scale: 0.5 }, LIMITS).project;
  assert.ok(Math.abs(p.stockDia - 1) < 0.01);
  assert.ok(Math.abs(p.length - 1) < 1e-9);
});

test('off-axis part: warned, and its radii match the geometry within 0.1 mm', () => {
  // Cylinder R = 10 mm about the origin plus a pad at y 12..18 mm. The bounding box centre is
  // y = 4 mm, so the cylinder's axis sits 4 mm off the spindle at (y, z) = (-4, 0).
  const tris = [...revolve([[0, 0], [0, 10], [30, 10], [30, 0]], 96), ...prism([[12, -3], [12, 3], [18, 3], [18, -3]], 0, 30)];
  const { project, warnings } = stlToProject(parsedOf(tris), { axis: 'x', flip: false, scale: 1 }, LIMITS);
  assert.ok(warnings.some((w) => /off the spindle axis/.test(w)), warnings.join(' | '));
  // Ray from the origin at angle t hits the circle centred (-4, 0), radius 10: r = d.c + sqrt((d.c)^2 - |c|^2 + R^2)
  const expect = (deg) => {
    const t = (deg * Math.PI) / 180;
    const dc = -4 * Math.cos(t);
    return dc + Math.sqrt(dc * dc - 16 + 100);
  };
  const table = project.milled[400];
  for (const deg of [90, 180, 270]) {
    const got = table.v[deg * 2 + 1] * 2e-4 * 10;
    assert.ok(Math.abs(got - expect(deg)) < 0.1, `${deg} deg: ${got} mm, expected ${expect(deg)}`);
  }
});

test('a plain keyway or a hex does not count as off the axis', () => {
  const hex = prism([[3.46, 2], [0, 4], [-3.46, 2], [-3.46, -2], [0, -4], [3.46, -2]], 0, 30);
  const { warnings } = stlToProject(parsedOf(hex), { axis: 'x', flip: false, scale: 1 }, LIMITS);
  assert.ok(!warnings.some((w) => /off the spindle axis/.test(w)), warnings.join(' | '));
});

test('a hole in the surface gives a not-closed warning and still converts', () => {
  const tris = revolve([[0, 0], [0, 10], [30, 10], [30, 0]], 48);
  const hole = tris.filter((_, k) => k !== 96 + 10);  // one triangle of the side (edge 1 starts at 96)
  const { warnings } = stlToProject(parsedOf(hole), { axis: 'x', flip: false, scale: 1 }, LIMITS);
  assert.ok(warnings.some((w) => /not closed/.test(w)), warnings.join(' | '));
});

test('more than three solid layers: the core stays, the thinnest of the rest goes', () => {
  // rings at r = [1, 1.2], [2, 3], [3.5, 4.5], [5, 6] mm: the core [1, 1.2] is the thinnest
  const rings = [[1, 1.2], [2, 3], [3.5, 4.5], [5, 6]].flatMap(([lo, hi]) => revolve([[0, lo], [0, hi], [20, hi], [20, lo]], 96));   // fine enough to be round
  const { project, warnings } = stlToProject(parsedOf(rings), { axis: 'x', flip: false, scale: 1 }, LIMITS);
  assert.ok(warnings.some((w) => /more than 3 solid layers/.test(w)), warnings.join(' | '));
  assert.ok(warnings.some((w) => /thinner than 0.4 mm/.test(w)), 'the 0.2 mm core is a thin wall');
  assert.ok(Math.abs(project.inner[400] - 0.1) < 0.001, `core kept: inner ${project.inner[400]}`);
  assert.ok(Math.abs(project.outer[400] - 0.6) < 0.001, `outer ${project.outer[400]}`);
  // the gap runs from the core's top (1.2 mm) to the next ring (3.5 mm): the 2..3 mm ring is the one dropped
  assert.ok(Math.abs(project.gapLo0[400] - 0.12) < 0.001 && Math.abs(project.gapHi0[400] - 0.35) < 0.001, `gap ${project.gapLo0[400]} ${project.gapHi0[400]}`);
});

test('parts outside the limits throw plain sentences', () => {
  const big = revolve([[0, 0], [0, 10], [20, 10], [20, 0]], 32);
  assert.throws(() => stlToProject(parsedOf(big), { axis: 'x', flip: false, scale: 1 }, { ...LIMITS, maxDia: 1.5 }), /across\. The lathe takes/);
  assert.throws(() => stlToProject(parsedOf(big), { axis: 'x', flip: false, scale: 1 }, { ...LIMITS, maxLen: 1 }), /long\. The lathe takes/);
  assert.throws(() => stlToProject(parsedOf(big), { axis: 'q', flip: false, scale: 1 }, LIMITS), /axis/);
  assert.throws(() => stlToProject(parsedOf(big), { axis: 'x', flip: false, scale: 0 }, LIMITS), /scale/);
});

test('a 200k-triangle part converts in a few seconds', () => {
  const poly = [[0, 0.5]];
  for (let k = 0; k < 100; k++) poly.push([k * 0.5, 1 + (k % 2) * 0.2]);
  poly.push([50, 0]);
  const tris = revolve(poly, 1000);
  assert.ok(tris.length >= 190000 && tris.length <= 210000, `${tris.length} triangles`);
  const t0 = Date.now();
  const { project } = stlToProject(parsedOf(tris), { axis: 'x', flip: false, scale: 1 }, LIMITS);
  const ms = Date.now() - t0;
  assert.ok(ms < 10000, `${ms} ms`);
  assert.ok(project.outer.length === SLICES);
});

test('at the app angle count (1440): 200k triangles, save and load, and a tapered milled part', () => {
  const poly = [[0, 0.5]];
  for (let k = 0; k < 100; k++) poly.push([k * 0.5, 1 + (k % 2) * 0.2]);
  poly.push([50, 0]);
  const big = revolve(poly, 1000);
  const t0 = Date.now();
  const { project } = stlToProject(parsedOf(big), { axis: 'x', flip: false, scale: 1 }, { ...LIMITS, angles: 1440 });
  const convert = Date.now() - t0;
  const text = serializeProject(project);
  const back = parseProject(text);
  console.log(`1440 angles, ${big.length} triangles: convert ${convert} ms, save ${text.length} chars`);
  assert.ok(text.length < PROJECT_MAX_CHARS);
  assert.ok(convert < 3000, `${convert} ms`);       // desktop Node measures about 0.8 s
  // A hex that tapers from 3 to 4 mm: every slice has its own table, so the file is at its largest
  const taper = [];
  for (let k = 0; k < 40; k++) {
    const x0 = (k * 50) / 40, x1 = ((k + 1) * 50) / 40;
    const ap = 3 + k / 40;
    const Rc = ap / Math.cos(Math.PI / 6);
    const poly6 = Array.from({ length: 6 }, (_, j) => {
      const t = ((50 + 60 * j) * Math.PI) / 180;
      return [Rc * Math.cos(t), Rc * Math.sin(t)];
    });
    taper.push(...prism(poly6, x0, x1));
  }
  const tp = stlToProject(parsedOf(taper), { axis: 'x', flip: false, scale: 1 }, { ...LIMITS, angles: 1440 });
  const tt = serializeProject(tp.project);
  assert.ok(tt.length < PROJECT_MAX_CHARS, `taper ${tt.length} chars`);
  assert.equal(parseProject(tt).milled.filter(Boolean).length, 800);
  console.log(`tapered milled part at 1440: ${tt.length} chars`);
});
