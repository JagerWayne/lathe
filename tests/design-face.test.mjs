// Part designer: sockets, screw slots and hole circles on the open end face.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './texts.mjs';
import { readFileSync } from 'node:fs';
import { compile } from '../js/gcode/interpreter.js';
import { checkDesign, blankFor, designProgram } from '../js/modules/design-program.js';
import { shapeAt, fromStored, toStored, normalise } from '../js/modules/design-common.js';
import * as edit from '../js/modules/design-edit.js';
import { build, fields } from '../js/modules/design-shapes.js';

const json = (p) => JSON.parse(readFileSync(new URL(p, import.meta.url)));
const config = json('../config/gcode.json');
const live = json('../config/tools.json').liveTools;
const cfg = config.designProgram;
const limits = { maxDiaMm: cfg.maxBarDiaMm, maxLenMm: 200, live, mill: cfg.mill, groove: cfg.groove, bore: cfg.bore, knurl: cfg.knurl };
const sec = (len, d1, d2 = d1) => ({ len, d1, d2, shape: 'line' });
const design = (sections, features = [], bore = []) => fromStored({ material: 'al6061', partOff: false, sections, features, bore });
const codes = (d) => checkDesign(d, limits).map((p) => p.code);
const socket = { type: 'socket', at: 0, sides: 6, across: 6, depth: 4 };
const holes = { type: 'holeCircle', at: 0, count: 5, dia: 4, circle: 20, depth: 6 };
const SCREW = [sec(8, 13), sec(20, 8)];

function alarms(d) {
  const p = designProgram(d, { tools: config.tools, cfg, faceZ: config.facingAllowanceMm, live });
  const b = blankFor(d, limits);
  return { p, alarms: compile(p.text, { ...config, tools: { ...config.tools, ...p.toolsToAdd }, workOffsets: { G54: { x: 0, z: b.lenMm - config.facingAllowanceMm } }, start: { x: 150, z: 50 } }).alarms };
}

test('face work: each kind is checked clean and its program runs without an alarm', () => {
  const cases = [
    design(SCREW, [socket]),
    design(SCREW, [{ ...socket, sides: 4, across: 5 }]),
    design(SCREW, [{ type: 'screwSlot', at: 0, arms: 2, width: 2, depth: 3 }]),
    design(SCREW, [{ type: 'screwSlot', at: 0, arms: 4, width: 2, depth: 3 }]),
    design([sec(12, 30)], [holes], [sec(12, 8)]),
    design([sec(12, 30)], [{ ...holes, count: 6 }, socket])
  ];
  for (const d of cases) {
    assert.deepEqual(codes(d), []);
    const r = alarms(d);
    assert.ok(r.p.text.includes('M154'));
    assert.deepEqual(r.alarms, []);
  }
  assert.match(alarms(cases[0]).p.text, /G12\.1/);
});

test('face work: problems have codes, and a fix that clears them', () => {
  const cases = [
    [design(SCREW, [{ ...socket, across: 12 }]), 'faceTooWide'],
    [design([sec(40, 13)], [{ ...socket, depth: 30 }]), 'faceTooDeep'],
    [design(SCREW, [{ type: 'screwSlot', at: 0, arms: 2, width: 2.5, depth: 3 }]), 'faceSize'],
    [design([sec(12, 30)], [{ ...holes, circle: 30 }]), 'faceTooWide'],
    [design([sec(12, 30)], [{ ...holes, count: 12, circle: 10 }]), 'faceCrowded'],
    [design([sec(12, 30)], [holes], [sec(12, 18)]), 'faceClash'],
    [design(SCREW, [socket], [sec(6, 4)]), 'faceClash'],
    [design([sec(12, 30)], [socket, { type: 'screwSlot', at: 0, arms: 2, width: 2, depth: 2 }]), 'faceClash'],
    [design(SCREW, [{ ...socket, at: 8 }]), 'faceNotFree']
  ];
  for (const [d, code] of cases) {
    const problem = checkDesign(d, limits)[0];
    assert.equal(problem?.code, code);
    assert.ok(problem.message && !problem.message.includes('{'), problem.message);
    const fixes = edit.fixesFor(d, problem, limits);
    assert.ok(fixes.length, `${code}: no fix`);
    assert.ok(fixes.every((f) => codes(f.design).length === 0), code);
  }
});

test('face work: saved and loaded again; older designs load as before', () => {
  const d = design([sec(12, 30)], [socket, holes]);
  const stored = JSON.parse(JSON.stringify(toStored(d)));
  assert.deepEqual(stored.features[1], holes);
  assert.deepEqual(normalise(fromStored(stored), { materials: ['al6061'], defaultMaterial: 'al6061' }).features, d.features);
});

test('face work stays on the open face through insert, move and flip, and goes with its section', () => {
  const d = design([sec(8, 13), sec(8, 13)], [socket]);
  const first = { kind: 'section', index: 0 };
  for (const r of [edit.insert(d, first, 'before', limits), edit.move(d, first, 1, limits), edit.flip(d, limits), edit.duplicate(d, first, limits)]) {
    assert.equal(r.error, undefined);
    assert.equal(r.design.features[0].at, 0);
  }
  assert.equal(edit.remove(d, first, limits).design.features.length, 0);
  assert.equal(edit.remove(d, { kind: 'feature', index: 0 }, limits).design.features.length, 0);
});

test('a socket on a head built at the chuck end offers to turn the part round', () => {
  const shank = design([sec(20, 8)]);
  const sel = { kind: 'section', index: 0 };
  const head = build('hexHead', Object.fromEntries(fields('hexHead', shank, sel, limits).map((f) => [f.key, f.value])), shank, sel, 'on', limits);
  const at = { kind: 'section', index: 1 };               // the head, as the Add form picks it
  const values = Object.fromEntries(fields('socket', head.design, at, limits).map((f) => [f.key, f.value]));
  assert.equal(values.across, 6);                          // from the head (13 mm), not the 8 mm shank
  const r = build('socket', values, head.design, at, 'on', limits);
  assert.deepEqual(r.fixes.map((f) => f.label), ['Turn the part round', 'Put it in this end']);
  for (const fix of r.fixes) assert.deepEqual(codes(fix.design), []);
  assert.equal(r.fixes[0].design.sections[0].r1, head.design.sections[1].r1);
});

test('a drill point past the floor may not break out where the part steps down', () => {
  const cases = [
    design([sec(4, 13), sec(16, 5)], [socket]),
    design([sec(6, 30), sec(12, 8)], [{ ...holes, dia: 5, depth: 5.5 }])
  ];
  for (const d of cases) {
    const problem = checkDesign(d, limits)[0];
    assert.equal(problem?.code, 'faceTooDeep');
    const fixed = edit.fixesFor(d, problem, limits).find((f) => f.label.startsWith('Use'));
    assert.deepEqual(codes(fixed.design), []);
  }
});

test('shapeAt: the hex is flat at angle 0, sharp at 30 degrees; holes are gaps in the ray', () => {
  const d = design(SCREW, [socket]);
  assert.ok(Math.abs(shapeAt(d, 2, 0).inner - 3) < 1e-9);
  assert.ok(Math.abs(shapeAt(d, 2, Math.PI / 6).inner - 3 / Math.cos(Math.PI / 6)) < 1e-9);
  assert.equal(shapeAt(d, 5, 0).inner, 0);
  assert.deepEqual(shapeAt(design([sec(12, 30)], [holes]), 2, 0).gaps, [[8, 12]]);
});

test('a threaded socket screw: the threading tool goes round the head, not through it', () => {
  const d = design([sec(8, 16), sec(22, 10)], [
    { type: 'thread', side: 'out', at: 14, len: 10, pitch: 1.5 },
    { type: 'groove', side: 'out', at: 10, width: 4, dia: 8 },
    { type: 'groove', side: 'out', at: 24, width: 4, dia: 8, relief: true },
    { ...socket, across: 8 }
  ]);
  assert.deepEqual(codes(d), []);
  const text = alarms(d).p.text;
  const thread = text.slice(text.indexOf('(THREAD'), text.indexOf('G76'));
  const dia = Number(/G00 X([\d.]+) Z2/.exec(thread)[1]);
  assert.ok(dia > 16, thread);
});
