// Part designer: milled features. The planner refuses what the cutter cannot make, the programs run in
// the app's own interpreter with no alarm, and the shape (shapeAt) matches what the cutter cuts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './texts.mjs';
import './texts.mjs';
import { readFileSync } from 'node:fs';
import { compile } from '../js/gcode/interpreter.js';
import { checkDesign, blankFor, designProgram, BLANK } from '../js/modules/design-program.js';
import { shapeAt, fromStored } from '../js/modules/design-common.js';

const config = JSON.parse(readFileSync(new URL('../config/gcode.json', import.meta.url)));
const toolsCfg = JSON.parse(readFileSync(new URL('../config/tools.json', import.meta.url)));
const live = toolsCfg.liveTools;
const cfg = config.designProgram;
const limits = { maxDiaMm: cfg.maxBarDiaMm, maxLenMm: 200, live, mill: cfg.mill };
const near = (a, b, tol = 1e-6) => assert.ok(Math.abs(a - b) <= tol, `${a} != ${b}`);
const sec = (len, d1, d2 = d1, shape = 'line') => ({ len, d1, d2, shape });
const design = (sections, features = []) => fromStored({ material: 'maple', partOff: false, sections, features });
const SHAFT = [sec(10, 16), sec(20, 24), sec(10, 30)];
const messages = (d) => checkDesign(d, limits).map((p) => p.message);

function compileDesign(d) {
  const p = designProgram(d, { tools: config.tools, cfg, faceZ: config.facingAllowanceMm, live });
  const b = blankFor(d, limits);
  const tools = { ...config.tools, ...p.toolsToAdd };
  const r = compile(p.text, { ...config, tools, workOffsets: { G54: { x: 0, z: b.lenMm - config.facingAllowanceMm } }, start: { x: 150, z: 50 } });
  return { p, r, b };
}

test('config: the X travel matches the gcode limits; the cutter lists are not empty', () => {
  assert.equal(cfg.mill.xMaxMm, config.limits.xMax);
  assert.ok(live.endRadial.sizes.length > 0);
  assert.ok(live.gear.modules.length > 0);
});

test('flats: a free-end flat is cut, and the flat runs out past the back face by the cutter radius', () => {
  const d = design([sec(30, 24)], [{ type: 'flats', at: 0, len: 30, sides: 6, across: 20 }]);
  assert.deepEqual(checkDesign(d, limits), []);
  const { p, r, b } = compileDesign(d);
  assert.deepEqual(r.alarms, []);
  assert.match(p.text, /M154/);
  assert.match(p.text, /M155/);
  assert.match(p.text, /C60\.000/);
  assert.ok(b.lenMm > config.facingAllowanceMm + 30 + BLANK.gripMm, 'bar is long enough for the overrun');
  // six sides: each one plunges to X 20 and feeds along Z, so two moves end at that X per side
  const cuts = r.steps.filter((s) => s.type === 'feed' && s.to && Math.abs(s.to.x - 20) < 1e-6);
  assert.equal(cuts.length, 12);
});

test('flats: a flat in the middle is refused when the cutter would reach full-diameter metal', () => {
  const msg = messages(design(SHAFT, [{ type: 'flats', at: 2, len: 24, sides: 6, across: 17 }]));
  assert.equal(msg.length, 1);
  assert.match(msg[0], /cutter for Flats 1 would hit the part/);
});

test('flats: refused when the chord is wider than the widest end mill', () => {
  assert.match(messages(design(SHAFT, [{ type: 'flats', at: 30, len: 10, sides: 1, across: 6 }]))[0], /widest cutter/);
  assert.deepEqual(messages(design([sec(30, 24)], [{ type: 'flats', at: 0, len: 30, sides: 1, across: 14 }])), []);
});

test('flats: sides, across and length are checked', () => {
  assert.match(messages(design([sec(30, 24)], [{ type: 'flats', at: 0, len: 30, sides: 9, across: 20 }]))[0], /need 1 to 8 sides/);
  assert.match(messages(design([sec(30, 24)], [{ type: 'flats', at: 0, len: 30, sides: 6, across: 30 }]))[0], /too wide: this section is only 24 mm/);
  assert.match(messages(design([sec(30, 24)], [{ type: 'flats', at: 20, len: 20, sides: 1, across: 20 }]))[0], /past the chuck end/);
});

test('slots: the width must be an end mill size; the slot is cut at each of its positions', () => {
  assert.match(messages(design([sec(30, 24)], [{ type: 'slot', at: 4, len: 10, width: 5, depth: 2, count: 1 }]))[0], /no cutter that wide/);
  const d = design([sec(30, 24)], [{ type: 'slot', at: 4, len: 14, width: 4, depth: 2, count: 2 }]);
  assert.deepEqual(checkDesign(d, limits), []);
  const { r } = compileDesign(d);
  assert.deepEqual(r.alarms, []);
  // each slot plunges to X 20 and feeds along Z
  assert.equal(r.steps.filter((s) => s.type === 'feed' && s.to && Math.abs(s.to.x - 20) < 1e-6).length, 4);
});

test('cross holes: a drill with a point; off-size drills and holes too deep for the flute are refused', () => {
  const d = design([sec(30, 24)], [{ type: 'crossHole', at: 15, dia: 4, depth: 6, count: 3 }]);
  assert.deepEqual(checkDesign(d, limits), []);
  const { r } = compileDesign(d);
  assert.deepEqual(r.alarms, []);
  assert.equal(r.steps.filter((s) => s.type === 'feed' && s.to && s.to.x > 0 && s.to.x < 12).length, 3);
  assert.match(messages(design([sec(30, 24)], [{ type: 'crossHole', at: 15, dia: 4, depth: 11, count: 1 }]))[0], /drill would pass the centre/);
  assert.match(messages(design([sec(30, 24)], [{ type: 'crossHole', at: 15, dia: 7, depth: 2, count: 1 }]))[0], /no 7 mm drill/);
  // a 2 mm drill 17 mm deep into a 50 mm bar: the flute (16 mm) does not reach the rim
  assert.match(messages(design([sec(40, 50)], [{ type: 'crossHole', at: 20, dia: 2, depth: 17, count: 1 }]))[0], /too deep for the 2 mm cutter/);
});

test('gears: a gear at the free end over the whole blank; the blank must be the outside diameter', () => {
  const d = design([sec(26, 14)], [{ type: 'gear', at: 0, width: 26, module: 1, teeth: 12 }]);
  assert.deepEqual(checkDesign(d, limits), []);
  const { p, r } = compileDesign(d);
  assert.deepEqual(r.alarms, []);
  // one tooth space per tooth, C spaced 30 degrees
  const cs = [...p.text.matchAll(/C(\d+\.\d+)\n/g)].map((m) => Number(m[1]));
  assert.ok(cs.includes(330));
  assert.match(messages(design([sec(26, 20)], [{ type: 'gear', at: 0, width: 26, module: 1, teeth: 12 }]))[0], /needs a 14\.0 mm blank/);
  assert.match(messages(design([sec(26, 14)], [{ type: 'gear', at: 0, width: 26, module: 3, teeth: 12 }]))[0], /that module/);
});

test('gears: a gear in the middle of a stepped shaft is refused (the disc would cut the next step)', () => {
  const d = design([sec(10, 14), sec(12, 14), sec(10, 30)], [{ type: 'gear', at: 10, width: 12, module: 1, teeth: 12 }]);
  assert.equal(messages(d).length, 1);
  assert.match(messages(d)[0], /cutter for Gear 1 would hit/);
});

test('the milled features are planned only when the cutter list is given', () => {
  assert.deepEqual(checkDesign(design(SHAFT), { maxDiaMm: cfg.maxBarDiaMm, maxLenMm: 200 }), []);
  assert.match(checkDesign(design(SHAFT, [{ type: 'slot', at: 0, len: 5, width: 4, depth: 1, count: 1 }]),
    { maxDiaMm: cfg.maxBarDiaMm, maxLenMm: 200 })[0].message, /cutter list is missing/);
});

test('shapeAt: a slot has round ends; a cross hole is a cone at its centre', () => {
  const s = design([sec(30, 24)], [{ type: 'slot', at: 4, len: 14, width: 4, depth: 2, count: 1 }]);
  assert.ok(Math.abs(shapeAt(s, 11, 0).outer - 10) < 1e-9, 'slot floor on the centre line');
  // a ray 5.7 degrees off the centre line: the slot is narrow at the round end, wide in the middle
  const off = Math.asin(0.1);
  assert.equal(shapeAt(s, 6, off).outer, 10);
  assert.equal(shapeAt(s, 4.1, off).outer, 12, 'at the very end the slot does not reach this ray');
  const h = design([sec(30, 24)], [{ type: 'crossHole', at: 15, dia: 4, depth: 6, count: 1 }]);
  // cone apex: the drill point ends at Rb - (D/2) / tan(59 deg) from the axis
  const apex = (12 - 6) - 2 / Math.tan(59 * Math.PI / 180);
  near(shapeAt(h, 15, 0).outer, apex, 0.03);
  assert.ok(shapeAt(h, 15, Math.PI).outer > 11.9, 'the opposite side is solid');
  assert.ok(shapeAt(h, 15, 0.5).outer > 11.9, 'a ray well off the hole is solid');
});
