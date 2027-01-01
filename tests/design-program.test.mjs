// The part designer's G-code: checks, profile geometry and the programs the app's own interpreter must run.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './texts.mjs';
import { readFileSync } from 'node:fs';
import { compile } from '../js/gcode/interpreter.js';
import { arcPoints } from '../js/gcode/arcs.js';
import { checkDesign, blankFor, profilePoints, designProgram, BLANK } from '../js/modules/design-program.js';
import { envelopeOf, fromStored } from '../js/modules/design-common.js';
import { bladeFor } from '../js/modules/design-groove.js';

const config = JSON.parse(readFileSync(new URL('../config/gcode.json', import.meta.url)));
const cfg = config.designProgram;
const limits = { maxDiaMm: cfg.maxBarDiaMm, maxLenMm: 200, groove: cfg.groove };
const near = (a, b, tol = 1e-6) => assert.ok(Math.abs(a - b) <= tol, `${a} != ${b}`);
const sec = (len, d1, d2, shape = 'line') => ({ len, d1, d2, shape });
const design = (sections, extra = {}) => fromStored({ material: 'maple', partOff: false, sections, ...extra });
// The model holds radii; these read it back in diameters
const points = (d) => profilePoints(d).map((p) => ({ z: p.z, d: 2 * p.r }));
const envelope = (sections) => {
  const e = envelopeOf(sections);
  return { pieces: e.pieces.map((p) => ({ ...p, d0: 2 * p.r0, d1: 2 * p.r1 })), dips: e.dips.map((d) => ({ ...d, top: 2 * d.topR, low: 2 * d.lowR })) };
};
const total = (d) => d.sections.reduce((t, s) => t + s.len, 0);

// Every program is compiled with the bar the screen would mount (G54 Z = bar length less the facing)
function compileDesign(d) {
  const p = designProgram(d, { tools: config.tools, cfg, faceZ: config.facingAllowanceMm });
  const b = blankFor(d, limits);
  const r = compile(p.text, { ...config, tools: { ...config.tools, ...p.toolsToAdd }, workOffsets: { G54: { x: 0, z: b.lenMm - config.facingAllowanceMm } }, start: { x: 150, z: 50 } });
  return { p, r, b };
}

const CASES = {
  steppedShaft: design([sec(10, 16, 16), sec(15, 24, 24), sec(10, 30, 30)]),
  taper: design([sec(20, 12, 24)], { material: 'al6061' }),
  convexArc: design([sec(10, 4, 24, 'convex')], { material: 'al6061' }),
  concaveArc: design([sec(12, 10, 30, 'concave')], { material: 'al6061' }),
  roundNoseFromZero: design([sec(6, 0, 16, 'convex'), sec(14, 16, 16)]),
  fullBar: design([sec(10, 90, limits.maxDiaMm - BLANK.allowMm)]),
  tinyPart: design([sec(3, 6, 6)], { material: 'al6061' }),
  overForty: design([sec(20, 44, 44)], { partOff: true }),
  ball: design([sec(6, 6, 6), sec(7, 6, 20, 'convex'), sec(7, 20, 6, 'convex'), sec(6, 6, 6)], { material: 'al6061' }),
  doubleTaper: design([sec(10, 10, 20), sec(10, 20, 10), sec(10, 10, 20)]),
  neck: design([sec(20, 20, 20), sec(10, 12, 12), sec(10, 20, 20)]),
  partOffSteps: design([sec(10, 16, 16), sec(15, 24, 24), sec(10, 30, 30)], { partOff: true }),
};

test('checkDesign passes a valid part and names the rule that fails', () => {
  assert.deepEqual(checkDesign(CASES.steppedShaft, limits), []);
  assert.deepEqual(checkDesign(CASES.roundNoseFromZero, limits), []);
  assert.deepEqual(checkDesign(CASES.convexArc, limits), []);
  assert.deepEqual(checkDesign(design([sec(5, 20, 20, 'convex')]), limits), []);   // dr = 0 is a plain line
  assert.equal(checkDesign(design([]), limits)[0].message, 'The part has no sections. Add a cylinder or a curve.');
  // A neck or a ball may shrink towards the chuck: the blade cuts the dip, if it can reach and fit it
  assert.deepEqual(checkDesign(design([sec(10, 20, 20), sec(5, 12, 12)]), limits), []);
  assert.deepEqual(checkDesign(design([sec(10, 20, 12)]), limits), []);
  const thin = checkDesign(design([sec(10, 20, 20), sec(0.5, 12, 12)]), limits);
  assert.deepEqual(thin.map((p) => p.section), [1]);
  assert.match(thin[0].message, /Section 2 gets narrower over only 0\.5 mm, too short for the 1 mm grooving blade/);
  const shallow = { ...limits, groove: { ...cfg.groove, reachMm: 3 } };
  const deep = checkDesign(design([sec(10, 20, 20), sec(5, 6, 6)]), shallow);
  assert.deepEqual(deep.map((p) => p.section), [1]);
  assert.match(deep[0].message, /Section 2 drops 7\.0 mm below the part before it, and the grooving blade reaches 3 mm/);
  assert.equal(checkDesign(design([sec(0, 20, 20)]), limits)[0].section, 0);
  assert.match(checkDesign(design([sec(10, 20, 20, 'wavy')]), limits)[0].message, /unknown shape/);
  assert.match(checkDesign(design([sec(10, 20, 200)]), limits)[0].message, /too wide/);
  const long = checkDesign(design([sec(150, 20, 20), sec(60, 20, 20)]), limits);
  assert.match(long[0].message, /takes 200 mm/);
  assert.match(checkDesign(design([sec(10, 100, 110)]), limits).map((p) => p.message).join(' '), /too wide|largest/);
});

test('profilePoints: a step is two points at one z; arcs bulge the right way', () => {
  const steps = points(CASES.steppedShaft);
  const atTen = steps.filter((p) => p.z === 10).map((p) => p.d);
  assert.deepEqual(atTen, [16, 24]);
  assert.equal(points(CASES.taper).at(-1).z, 20);
  // Convex: outside the chord between the ends; concave: inside it
  const chord = (d1, d2, z) => d1 + (d2 - d1) * z / 10;
  const convex = points(CASES.convexArc);
  const concave = points(design([sec(10, 4, 24, 'concave')]));
  const mid = (pts) => pts.reduce((best, p) => (Math.abs(p.z - 5) < Math.abs(best.z - 5) ? p : best));
  assert.ok(mid(convex).d > chord(4, 24, mid(convex).z) + 5, 'convex bulges outward');
  assert.ok(mid(concave).d < chord(4, 24, mid(concave).z) - 5, 'concave cuts inward');
  // Far end of a rounded nose from diameter 0 sits on the axis at z = 0
  assert.equal(points(CASES.roundNoseFromZero)[0].d, 0);
});

test('envelopeOf: the running maximum is cut by G71, the parts under it are dips', () => {
  // A ball: rising to 20 at z = 13, falling back to 6 at z = 20, then the stem. The falling side and the stem are one dip.
  assert.deepEqual(envelope(CASES.ball.sections).dips.map((d) => [d.a, d.b, d.top, d.low, d.section]), [[13, 26, 20, 6, 2]]);
  // A double taper: the second and third sections sit under the first one's 20 mm, so one dip from 10 to 30
  assert.deepEqual(envelope(CASES.doubleTaper.sections).dips.map((d) => [d.a, d.b, d.top, d.low, d.section]), [[10, 30, 20, 10, 1]]);
  // The envelope is never smaller than the one before it, and a rising section is split where it crosses the maximum
  let top = 0;
  for (const p of envelope(CASES.doubleTaper.sections).pieces) {
    assert.ok(p.d0 >= top - 1e-9 && p.d1 >= top - 1e-9, 'envelope never gets smaller');
    top = Math.max(top, p.d1);
  }
  const split = envelope(fromStored({ sections: [sec(10, 10, 30)] }).sections).pieces;   // rising through 20 at z = 5: flat-free, one line, no dip
  assert.equal(split.length, 1);
  assert.deepEqual(envelope(fromStored({ sections: [sec(10, 20, 20), sec(10, 10, 30)] }).sections).dips.map((d) => [d.a, d.b]), [[10, 15]]);   // flat dip to the crossing
  // An arc that rises through the maximum keeps its centre: the split piece is the same arc
  const arc = envelope(fromStored({ sections: [sec(10, 20, 20), sec(10, 6, 30, 'convex')] }).sections).pieces.at(-1);
  assert.ok(arc.arc && arc.arc.convex && Math.abs(arc.d0 - 20) < 1e-6);
});

test('bladeFor: the widest blade that fits the cut; none under 1 mm', () => {
  const cfg = config.designProgram.groove;
  assert.equal(bladeFor(1, cfg), 1);
  assert.equal(bladeFor(2.5, cfg), 2);
  assert.equal(bladeFor(6, cfg), 6);
  assert.equal(bladeFor(0.9, cfg), null);
});

test('G03 is the convex arc, G02 the concave one, in the app interpreter', () => {
  // from (z=-10, d=4) to (z=-20, d=24): convex R (ds^2 + dr^2) / (2 ds), mid-arc diameter above the chord
  const from = { x: 4, z: 0 };
  const to = { x: 24, z: -10 };
  const dr = 10;
  const ds = 10;
  const R = (ds * ds + dr * dr) / (2 * ds);
  // Largest gap from the straight chord, diameter at each point against the chord at its own z
  const chordGap = (pts) => pts.map((p) => p.x - (4 + 2 * -p.z)).reduce((a, b) => (Math.abs(b) > Math.abs(a) ? b : a));
  const g3 = chordGap(arcPoints(from, to, { cw: false, r: R }));
  assert.ok(g3 > 5, `G03 bulges outward by ${g3}`);
  const Rc = (ds * ds + dr * dr) / (2 * dr);
  const g2 = chordGap(arcPoints(from, to, { cw: true, r: Rc }));
  assert.ok(g2 < -5, `G02 cuts inward by ${g2}`);
});

test('blankFor: a little over the largest diameter, and the grip, clearance and blade lengths', () => {
  const b = blankFor(CASES.steppedShaft, limits);
  assert.equal(b.diaMm, 30 + BLANK.allowMm);
  assert.equal(b.lenMm, config.facingAllowanceMm + total(CASES.steppedShaft) + BLANK.bladeMm + BLANK.clearanceMm + BLANK.gripMm);
});

test('every case compiles with no alarm and writes the bar it needs', () => {
  for (const [name, d] of Object.entries(CASES)) {
    const { p, r, b } = compileDesign(d);
    assert.deepEqual(r.alarms, [], name);
    assert.match(p.text, new RegExp(`\\(STOCK D${b.diaMm.toFixed(3)} L${b.lenMm.toFixed(3)}`), name);
    assert.ok(r.steps.some((s) => s.type === 'feed' && s.to), name);
  }
});

test('the part-off uses the blade only when the bar fits the blade', () => {
  const small = designProgram(CASES.partOffSteps, { tools: config.tools, cfg, faceZ: 1 });
  assert.match(small.text, /G01 X-1\.000 F0\.06\n/);
  assert.deepEqual(small.warnings, []);
  const big = designProgram(CASES.overForty, { tools: config.tools, cfg, faceZ: 1 });
  assert.doesNotMatch(big.text, /G01 X-1\.000/);
  assert.match(big.warnings[0], /not cut off/);
  assert.deepEqual(compileDesign(CASES.overForty).r.alarms, []);
});

test('tools: rough the larger nose, finish the smaller, add what the table lacks', () => {
  const p = designProgram(CASES.steppedShaft, { tools: config.tools, cfg, faceZ: 1 });
  assert.match(p.text, /\nT0101\n/);                  // station 1 (nose 0.8) roughs
  assert.match(p.text, /\nT0202\n/);                  // station 2 (nose 0.4) finishes
  assert.deepEqual(p.toolsToAdd, {});
  // An empty table: the two turning tools, facing and parting go to the free stations
  const bare = designProgram(CASES.partOffSteps, { tools: {}, cfg, faceZ: 1 });
  assert.equal(bare.toolsToAdd[1].tool, 'turnRH');
  assert.equal(bare.toolsToAdd[1].noseRadius, 0.8);
  assert.equal(bare.toolsToAdd[2].noseRadius, 0.4);
  assert.equal(bare.toolsToAdd[3].tool, 'facing');
  assert.equal(bare.toolsToAdd[4].tool, 'parting');
  // One turning tool serves rough and finish, and the parting and facing cutters are already there
  const one = designProgram(CASES.partOffSteps, { tools: { 1: config.tools[1], 3: config.tools[3], 7: config.tools[7] }, cfg, faceZ: 1 });
  assert.deepEqual(one.toolsToAdd, {});
  assert.equal(one.text.split('\nT0101\n').length - 1, 1);   // rough and finish share the tool: one tool word
  assert.ok(!/G00 X150\.000 Z50\.000\nT0101/.test(one.text), 'no park before the same tool');
  assert.deepEqual(one.warnings, []);
  // A full table writes no program
  const full = {};
  for (let n = 1; n <= 99; n++) full[n] = { tool: 'drillAxial', size: 5, noseRadius: 0, tip: 0, offsetX: 0, offsetZ: 0 };
  const none = designProgram(CASES.steppedShaft, { tools: full, cfg, faceZ: 1 });
  assert.equal(none.text, '');
  assert.match(none.warnings[0], /tool table is full/);
});

test('material class speeds replace the defaults; a class not listed keeps them', () => {
  const css = (text) => [...text.matchAll(/G96 S(\d+)/g)].map((m) => Number(m[1]));
  const plain = designProgram(CASES.steppedShaft, { tools: config.tools, cfg, faceZ: 1 });
  const wood = designProgram(CASES.steppedShaft, { tools: config.tools, cfg, faceZ: 1, materialClass: 'wood' });
  assert.deepEqual(css(plain.text), [180, 180, 220]);
  assert.deepEqual(css(wood.text), [220, 200, 260]);
  const unknown = designProgram(CASES.steppedShaft, { tools: config.tools, cfg, faceZ: 1, materialClass: 'nope' });
  assert.equal(unknown.text, plain.text);
  assert.equal(compileDesign(CASES.steppedShaft).r.alarms.length, 0);
});

test('arcs stay one-way whichever side is longer', () => {
  for (const shape of ['convex', 'concave']) {
    for (const [len, d2] of [[20, 16], [3, 26], [10, 26]]) {
      const pts = points(fromStored({ sections: [{ len, d1: 6, d2, shape }] }));
      pts.slice(1).forEach((p, i) => {
        assert.ok(p.z >= pts[i].z - 1e-6 && p.d >= pts[i].d - 1e-6, `${shape} ${len}/${d2} turns back`);
      });
    }
  }
});
