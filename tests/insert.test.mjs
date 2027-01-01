// Turning inserts (ISO 1832 code, holder angles) and the back-flank warnings.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './texts.mjs';
import './texts.mjs';
import { readFileSync } from 'node:fs';
import { insertOf, reachDeg, wallDeg, flankProblems, narrowerInsert, flankMessage, stepFlank, SHAPES } from '../js/modules/insert.js';
import { flankWarning, finishEntry, designProgram } from '../js/modules/design-program.js';
import { compile } from '../js/gcode/interpreter.js';
import { fromStored } from '../js/modules/design-common.js';

const config = JSON.parse(readFileSync(new URL('../config/gcode.json', import.meta.url)));
const near = (a, b, tol = 1e-6) => assert.ok(Math.abs(a - b) <= tol, `${a} != ${b}`);
const wall = (z0, d0, z1, d1) => ({ z0, d0, z1, d1 });
const C = insertOf({ tool: 'turnRH', shape: 'C', clearance: 'N', noseRadius: 0.8, holderFront: 5, holderBack: 5 });
// A wall at angle deg from the axis, 10 mm long: the radius grows by 10 tan(deg)
const at = (deg, z0 = 0) => wall(z0, 20, z0 + 10, 20 + 20 * Math.tan(deg * Math.PI / 180));

test('old tool entries get the drawn turning tool: C, N, 0.8 mm, holder 5 and 5 degrees', () => {
  assert.deepEqual(insertOf({ tool: 'turnRH', noseRadius: 0.8 }), { shape: 'C', clearance: 'N', nose: 0.8, front: 5, back: 5 });
  assert.deepEqual(insertOf({ tool: 'turnRH' }), { shape: 'C', clearance: 'N', nose: 0.8, front: 5, back: 5 });
});

test('unknown codes fall back to the defaults; the nose radius is kept', () => {
  const ins = insertOf({ shape: 'Q', clearance: 'Z', noseRadius: 1.2, holderFront: 3 });
  assert.equal(ins.shape, 'C');
  assert.equal(ins.clearance, 'N');
  assert.equal(ins.nose, 1.2);
  assert.equal(ins.front, 3);
  assert.equal(insertOf({ shape: 'toString' }).shape, 'C');
});

test('the side edge reach: nose half angle from 90, plus clearance and holder back angle', () => {
  near(reachDeg(C), 55);                                                  // 90 - 40 + 0 + 5
  near(reachDeg({ ...C, shape: 'D' }), 67.5);                             // 90 - 27.5 + 5
  near(reachDeg({ ...C, shape: 'V' }), 77.5);                             // 90 - 17.5 + 5
  near(reachDeg({ ...C, shape: 'R' }), 50);                               // round: taken as 90
  near(reachDeg({ ...C, clearance: 'C' }), 62);                           // +7 clearance
});

test('wall angles: 0 along the axis, 90 a flat shoulder, null for a point', () => {
  near(wallDeg(wall(0, 20, 10, 20)), 0);
  near(wallDeg(wall(0, 20, 0, 30)), 90);
  near(wallDeg(wall(0, 20, 10, 30)), Math.atan(0.5) * 180 / Math.PI);     // radius 5 over 10 mm
  assert.equal(wallDeg(wall(3, 20, 3, 20)), null);
});

test('a steep taper is flagged with C, a narrower V reaches it', () => {
  assert.equal(flankProblems([at(40)], C).length, 0);
  const bad = flankProblems([at(60)], C);
  assert.equal(bad.length, 1);
  assert.equal(bad[0].face, false);
  assert.equal(flankProblems([at(60)], { ...C, shape: 'D' }).length, 0);
  assert.equal(narrowerInsert([at(60)], C), 'D');
  assert.equal(narrowerInsert([at(70)], C), 'V');
  assert.equal(narrowerInsert([at(80)], C), null);
  assert.equal(narrowerInsert([at(60)], { ...C, shape: 'V' }), null);   // nothing narrower than V
});

test('a shoulder is not a taper problem; it needs end clearance', () => {
  assert.equal(flankProblems([at(90)], C).length, 0);
  assert.equal(flankProblems([at(90)], { ...C, front: 0 }).length, 1);
  assert.equal(flankProblems([at(90)], { ...C, front: 0, clearance: 'A' }).length, 0);  // 3 degrees of clearance
  assert.equal(flankProblems([at(90)], { ...C, front: 0 })[0].face, true);
});

test('the message names the wall and the narrower insert', () => {
  const text = flankMessage([at(60, 12)], C, 'Back flank: ');
  assert.match(text, /^Back flank: a wall at 17\.0 mm is 60 deg/);
  assert.match(text, /Try a D insert \(55 deg nose\)/);
  assert.equal(flankMessage([at(20)], C), null);
});

test('G-code: a turning station with a steep feed gets one warning on that feed line', () => {
  const tools = { 1: { tool: 'turnRH', noseRadius: 0.8 }, 2: { tool: 'drillAxial', size: 4 } };
  const feed = (line, from, to) => ({ type: 'feed', line, from, to });
  const steps = [
    { type: 'tool', station: 1 },
    feed(4, { x: 20, z: 0 }, { x: 20, z: -10 }),          // along the axis
    feed(5, { x: 20, z: -10 }, { x: 40, z: -12 }),         // 84 deg: a flat-ish shoulder, but not a face
    feed(6, { x: 40, z: -12 }, { x: 40, z: -20 }),
    { type: 'tool', station: 2 },
    feed(8, { x: 40, z: -20 }, { x: 10, z: -30 })          // a drill: not checked
  ];
  const lines = ['G21', 'T0101', 'G00 X20 Z2', 'G01 X20 Z-10', 'G71 P1 Q2', 'G01 X40 Z-12', 'G01 X40 Z-20', 'T0202', 'G01 X10 Z-30'];
  const out = stepFlank(steps, tools, lines);
  assert.equal(out.length, 1);
  assert.equal(out[0].line, 5);
  assert.match(out[0].message, /^T1: /);
  assert.deepEqual(stepFlank([{ type: 'tool', station: 1 }, feed(2, { x: 20, z: 0 }, { x: 20, z: -10 })], tools, lines), []);
  // A cycle's move on a G71 line is not judged, nor an arc chord
  assert.deepEqual(stepFlank([{ type: 'tool', station: 1 }, feed(4, { x: 20, z: -10 }, { x: 40, z: -12 })], tools, lines), []);
  assert.deepEqual(stepFlank([{ type: 'tool', station: 1 }, { ...feed(5, { x: 20, z: -10 }, { x: 40, z: -12 }), arc: true }], tools, lines), []);
});

test('the designer: the outside profile warns, a stepped shaft does not', () => {
  const tools = config.tools;
  const shaft = fromStored({ sections: [{ len: 10, d1: 16, d2: 16, shape: 'line' }, { len: 15, d1: 24, d2: 24, shape: 'line' }] });
  assert.equal(flankWarning(shaft, tools), null);
  const steep = fromStored({ sections: [{ len: 5, d1: 10, d2: 27.32, shape: 'line' }] });   // 60 deg wall
  assert.match(flankWarning(steep, tools), /too steep for the cutting tool/);
  assert.match(flankWarning(steep, tools), /Make the slope 55° or less\./);
  const v = { 1: { tool: 'turnRH', noseRadius: 0.8, shape: 'V' } };
  assert.equal(flankWarning(steep, v), null);
  assert.equal(finishEntry({ 3: { tool: 'turnRH', noseRadius: 0.4 }, 4: { tool: 'turnLH', noseRadius: 1.6 } }).noseRadius, 0.4);
});

test('the designer program still writes, with the flank warning listed', () => {
  const cfg = config.designProgram;
  const steep = fromStored({ material: 'maple', partOff: false, sections: [{ len: 5, d1: 10, d2: 27.32, shape: 'line' }] });
  const p = designProgram(steep, { tools: config.tools, cfg, faceZ: config.facingAllowanceMm });
  assert.ok(p.text.length > 0);
  assert.equal(p.warnings.length, 1);
  assert.match(p.warnings[0], /^The slope at /);
});

test('G-code: compile reports the warning with its line, and the program still runs', () => {
  const src = 'G21 G40\nG97 S800 M03\nT0101\nG00 X20 Z2\nG01 Z-10 F0.2\nG01 X55 Z-20 F0.2\nM30\n';   // line 5: dia 20 to 55 over 10 mm, about 60 deg
  const r = compile(src, { ...config, tools: config.tools, workOffsets: { G54: { x: 0, z: 60 } }, start: { x: 150, z: 50 } });
  assert.equal(r.alarms.length, 0);
  assert.equal(r.steps.length > 0, true);
  const flank = r.warnings.filter((w) => /^T1: /.test(w.message));
  assert.equal(flank.length, 1);
  assert.equal(flank[0].line, 5);
});

test('shape table keeps the ISO 1832 nose angles', () => {
  assert.deepEqual(SHAPES, { R: null, S: 90, C: 80, W: 80, T: 60, D: 55, V: 35 });
});
