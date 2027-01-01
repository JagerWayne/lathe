// Part designer smooth sections: a monotone cubic (PCHIP) through Start, one or two middle diameters and End.
// They are sampled into chords, so the checks, the profile and the G-code see only straight pieces.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './texts.mjs';
import { readFileSync } from 'node:fs';
import { compile } from '../js/gcode/interpreter.js';
import { checkDesign, designProgram, blankFor, BLANK } from '../js/modules/design-program.js';
import { normalise, profilePoints, radiusAt, envelopeOf, smoothChords, midRFor, fromStored, toStored } from '../js/modules/design-common.js';
import { resize, flip, createHistory } from '../js/modules/design-edit.js';
import * as S from '../js/modules/design-shapes.js';

const config = JSON.parse(readFileSync(new URL('../config/gcode.json', import.meta.url)));
const tools = JSON.parse(readFileSync(new URL('../config/tools.json', import.meta.url)));
const cfg = config.designProgram;
const limits = { maxDiaMm: cfg.maxBarDiaMm, maxLenMm: 200, groove: cfg.groove, bore: cfg.bore, mill: cfg.mill, live: tools.liveTools };
const sm = (len, d1, d2, mids) => ({ len, d1, d2, shape: 'spline', mids });
const design = (sections, extra = {}) => fromStored({ material: 'al6061', partOff: false, sections, bore: [], features: [], ...extra });
const model = (sections) => fromStored({ sections }).sections;
const diaAt = (points, z) => 2 * radiusAt(points, z);   // the model holds radii
const near = (a, b, tol) => assert.ok(Math.abs(a - b) <= tol, `${a} != ${b} (tol ${tol})`);
const norm = (d) => normalise(d, { materials: ['al6061'], defaultMaterial: 'al6061' });

test('normalise keeps the middle diameters of a smooth section and refuses bad ones', () => {
  const n = norm(design([sm(20, 10, 20, [14])]));
  assert.deepEqual(toStored(n).sections[0], sm(20, 10, 20, [14]));
  assert.deepEqual(toStored(norm(design([sm(20, 10, 20, [12, 16])]))).sections[0].mids, [12, 16]);
  assert.equal(norm(design([sm(20, 10, 20, [])])), null);               // no middle: not a smooth section
  assert.equal(norm(design([sm(20, 10, 20, [1, 2, 3])])), null);        // more than two
  assert.equal(norm(design([sm(20, 10, 20, [-1])])), null);
  assert.equal(norm(design([sm(20, 10, 20, undefined)])), null);
});

test('a smooth section runs exactly through its ends, and its chords add up to its length', () => {
  const s = sm(20, 10, 30, [12]);
  const ch = toStored({ sections: smoothChords(model([s])[0]) }).sections;
  assert.equal(ch[0].d1, 10);
  assert.equal(ch.at(-1).d2, 30);
  near(ch.reduce((t, c) => t + c.len, 0), 20, 1e-9);
  assert.ok(ch.every((c) => c.shape === 'line' && c.len <= 1 + 1e-9));
  for (let k = 1; k < ch.length; k++) near(ch[k].d1, ch[k - 1].d2, 1e-12);   // chords join
});

test('the curve passes through its middle diameters', () => {
  const one = profilePoints({ sections: model([sm(20, 10, 30, [12])]) });
  near(diaAt(one, 10), 12, 0.02);
  const two = profilePoints({ sections: model([sm(30, 20, 20, [8, 26])]) });
  near(diaAt(two, 10), 8, 0.02);
  near(diaAt(two, 20), 26, 0.02);
  near(diaAt(two, 0), 20, 1e-9);
});

test('the curve never overshoots its diameters: between knots it stays between them', () => {
  const cases = [[10, 12, 30], [16, 19.5, 20], [20, 10, 20], [20, 26, 8], [3, 20, 0], [10, 20, 10, 30]];
  for (const y of cases) {
    const mids = y.slice(1, -1);
    const s = sm(20, y[0], y.at(-1), mids);
    for (const c of toStored({ sections: smoothChords(model([s])[0]) }).sections) {
      for (const v of [c.d1, c.d2]) assert.ok(v >= Math.min(...y) - 1e-9 && v <= Math.max(...y) + 1e-9, `${v} outside ${y}`);
    }
  }
});

test('with middle diameters on the line between the ends, the curve is that line', () => {
  const p = profilePoints({ sections: model([sm(20, 10, 30, [20])]) });
  for (const z of [2.5, 5, 10, 15, 17.5]) near(diaAt(p, z), 10 + z, 0.01);
});

test('a smooth section that goes below its neighbours is a dip, charged to its own card', () => {
  const env = envelopeOf(model([{ len: 10, d1: 20, d2: 20, shape: 'line' }, sm(20, 20, 10, [14])]));
  assert.equal(env.dips.length, 1);
  assert.equal(env.dips[0].section, 1);
  near(2 * env.dips[0].lowR, 10, 1e-9);
  assert.equal(2 * env.dips[0].topR, 20);
});

test('checks: a valid curve passes; a middle over the bar or a curve below 0 is a problem on its card', () => {
  assert.deepEqual(checkDesign(design([sm(20, 10, 30, [12])]), limits), []);
  const over = checkDesign(design([sm(20, 10, 20, [cfg.maxBarDiaMm])]), limits);
  assert.match(over[0].message, /too wide/);
  assert.equal(over[0].section, 0);
  assert.deepEqual(checkDesign(design([sm(12, 3, 3, [20, 0])]), limits), []);   // a waist down to 0 is a valid shape
  assert.match(checkDesign(design([sm(10, 5, 5, [-1])]), limits)[0].message, /below 0/);
});

test('the program for a smooth section is G01 chords, no arcs, and the interpreter runs it with no alarm', () => {
  const d = design([sm(20, 10, 20, [14]), { len: 10, d1: 20, d2: 20, shape: 'line' }, sm(15, 20, 12, [18, 14])], { material: 'al6061' });
  assert.deepEqual(checkDesign(d, limits), []);
  const p = designProgram(d, { tools: config.tools, cfg, faceZ: config.facingAllowanceMm });
  assert.ok(!/G0[23] /.test(p.text), 'no arc words in the program');
  const b = blankFor(d, limits);
  const r = compile(p.text, { ...config, tools: { ...config.tools, ...p.toolsToAdd }, workOffsets: { G54: { x: 0, z: b.lenMm - config.facingAllowanceMm } }, start: { x: 150, z: 50 } });
  assert.deepEqual(r.alarms, []);
});

test('a bulge sets the bar from its largest diameter, and its program compiles with no alarm', () => {
  const d = design([sm(20, 10, 10, [20])]);
  assert.deepEqual(checkDesign(d, limits), []);
  const peak = 2 * Math.max(...profilePoints({ sections: d.sections }).map((p) => p.r));
  near(peak, 20, 0.01);
  assert.ok(blankFor(d, limits).diaMm >= peak + BLANK.allowMm - 1e-9);
  const p = designProgram(d, { tools: config.tools, cfg, faceZ: config.facingAllowanceMm });
  const b = blankFor(d, limits);
  const r = compile(p.text, { ...config, tools: { ...config.tools, ...p.toolsToAdd }, workOffsets: { G54: { x: 0, z: b.lenMm - config.facingAllowanceMm } }, start: { x: 150, z: 50 } });
  assert.deepEqual(r.alarms, []);
});

test('flipping a smooth section mirrors its middle diameters and its chords', () => {
  const s = sm(20, 10, 30, [14, 26]);
  const f = flip(design([s]), limits).design.sections[0];
  assert.deepEqual(f.midR, [13, 7]);
  assert.deepEqual(smoothChords(f).map((c) => c.r2).reverse().map((v) => +v.toFixed(6)), smoothChords(model([s])[0]).map((c) => c.r1).map((v) => +v.toFixed(6)));
});

test('resizing keeps the middle; changing the shape to a curve drops it; midsFor fills in evenly', () => {
  const d = design([sm(20, 10, 30, [14])]);
  const sel = { kind: 'section', index: 0 };
  assert.deepEqual(resize(d, sel, { len: 25 }, limits).design.sections[0].midR, [7]);
  assert.deepEqual(resize(d, sel, { midR: [9] }, limits).design.sections[0].midR, [9]);
  const convex = resize(d, sel, { shape: 'convex' }, limits).design.sections[0];
  assert.equal('midR' in convex, false);
  assert.deepEqual(midRFor({ r1: 5, r2: 20 }, 1), [12.5]);
  assert.deepEqual(midRFor({ r1: 5, r2: 20, midR: [6] }, 2), [6, 15]);
});

test('a saved shape keeps the middle diameters, and copy (ownShape then build) gives the same curve back', () => {
  const d = design([{ len: 10, d1: 10, d2: 10, shape: 'line' }, sm(20, 10, 30, [14])]);
  const sel = { kind: 'section', index: 1 };
  const entry = S.ownShape(d, sel);
  assert.deepEqual(entry.sections[0].mids, [14]);
  const limitsRaw = { ...limits, live: tools.liveTools };
  const out = S.build('own', entry, d, sel, 'after', limitsRaw);
  assert.equal(out.error, undefined);
  assert.equal(out.design.sections[2].shape, 'spline');
  assert.deepEqual(out.design.sections[2].midR, [7]);
});

test('undo and redo bring a smooth section back', () => {
  const h = createHistory(design([sm(20, 10, 30, [14])]));
  h.push(design([sm(20, 10, 30, [18])]));
  assert.deepEqual(h.current().sections[0].midR, [9]);
  assert.deepEqual(h.undo().sections[0].midR, [7]);
  assert.deepEqual(h.redo().sections[0].midR, [9]);
});

test('a smooth section that dips is cut by the parting blade, and the program runs with no alarm', () => {
  const d = design([{ len: 10, d1: 20, d2: 20, shape: 'line' }, sm(20, 20, 12, [12])], { partOff: false });
  assert.deepEqual(checkDesign(d, limits), []);
  const p = designProgram(d, { tools: config.tools, cfg, faceZ: config.facingAllowanceMm });
  const b = blankFor(d, limits);
  const r = compile(p.text, { ...config, tools: { ...config.tools, ...p.toolsToAdd }, workOffsets: { G54: { x: 0, z: b.lenMm - config.facingAllowanceMm } }, start: { x: 150, z: 50 } });
  assert.deepEqual(r.alarms, []);
});
