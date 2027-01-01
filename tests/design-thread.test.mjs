// Part designer threads: pitches, what is accepted or rejected, and the G76 lines the app's interpreter must accept.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './texts.mjs';
import { readFileSync } from 'node:fs';
import { compile } from '../js/gcode/interpreter.js';
import { designProgram, blankFor } from '../js/modules/design-program.js';
import { PITCHES, check } from '../js/modules/design-thread.js';
import { fromStored } from '../js/modules/design-common.js';

const config = JSON.parse(readFileSync(new URL('../config/gcode.json', import.meta.url)));
const tools = JSON.parse(readFileSync(new URL('../config/tools.json', import.meta.url)));
const sec = (len, d1, d2, shape = 'line') => ({ len, d1, d2, shape });
const thread = (at, len, pitch, side = 'out') => ({ type: 'thread', side, at, len, pitch });
const groove = (at, width, dia, side = 'out') => ({ type: 'groove', side, at, width, dia });
const design = (sections, features = [], bore = []) => fromStored({ material: 'maple', partOff: false, sections, bore, features });
const limits = { maxDiaMm: config.designProgram.maxBarDiaMm, maxLenMm: 200 };

test('PITCHES are the sizes of the threading cutters in the tool table', () => {
  assert.deepEqual(PITCHES, tools.mountedTools.threadExt.sizes);
  assert.deepEqual(PITCHES, tools.mountedTools.threadInt.sizes);
});

test('a thread on a plain cylinder with a groove at its run-out is accepted', () => {
  assert.deepEqual(check(design([sec(30, 24, 24)], [thread(0, 20, 2), groove(20, 3, 20.5)])), []);
});

test('an inside thread on a bore with a groove at its run-out is accepted', () => {
  const d = design([sec(40, 30, 30)], [thread(0, 20, 2, 'in'), groove(20, 3, 17, 'in')], [sec(40, 14, 14)]);
  assert.deepEqual(check(d), []);
});

test('rejects what the tool cannot cut', () => {
  const msg = (d) => check(d).map((p) => p.message).join(' | ');
  assert.match(msg(design([sec(30, 24, 24)], [thread(0, 20, 5)])), /no cutter for a 5 mm pitch/);
  assert.match(msg(design([sec(30, 20, 24)], [thread(0, 20, 2)])), /one plain diameter/);
  assert.match(msg(design([sec(60, 24, 24)], [thread(20, 20, 2)])), /no room/);
  // A shoulder up right after the thread: the cutter runs into it
  assert.match(msg(design([sec(20, 24, 24), sec(20, 30, 30)], [thread(0, 20, 2)])), /no room/);
  assert.match(msg(design([sec(30, 24, 24)], [thread(20, 20, 2)])), /runs past the end|no room/);
  assert.match(msg(design([sec(30, 24, 24)], [thread(0, 20, 2, 'in')])), /has no hole/);
  assert.match(msg(design([sec(30, 24, 24)], [thread(0, 20, 2), groove(10, 2, 20)])), /cuts into/);
  // Inside: a bore that is not there at the run-out, and a wall that is too thin
  assert.match(msg(design([sec(40, 30, 30)], [thread(10, 20, 2, 'in')], [sec(40, 14, 14)])), /no room/);
  assert.match(msg(design([sec(40, 17, 17)], [thread(0, 20, 2, 'in'), groove(20, 3, 17, 'in')], [sec(40, 14, 14)])), /wall/);
});

test('G76 numbers: outside root and inside major as the sample program has them', () => {
  const p = designProgram(design([sec(30, 24, 24)], [thread(0, 20, 2), groove(20, 3, 20.5)]),
    { tools: config.tools, cfg: config.designProgram, faceZ: config.facingAllowanceMm });
  assert.equal(p.warnings.length, 0);
  assert.match(p.text, /G76 P010060 Q100 R0\.05/);
  assert.match(p.text, /G76 X21\.546 Z-20\.000 P1227 Q350 F2/);
  assert.match(p.text, /G00 Z4\.000/);
});

test('the program with threads compiles with no alarm on the app interpreter', () => {
  const cases = [
    design([sec(30, 24, 24)], [thread(0, 20, 2), groove(20, 3, 20.5)]),
    design([sec(40, 30, 30)], [thread(0, 20, 2, 'in'), groove(20, 3, 17, 'in')], [sec(40, 14, 14)]),
  ];
  for (const d of cases) {
    const p = designProgram(d, { tools: config.tools, cfg: config.designProgram, faceZ: config.facingAllowanceMm });
    const b = blankFor(d, limits);
    const r = compile(p.text, { ...config, workOffsets: { G54: { x: 0, z: b.lenMm - config.facingAllowanceMm } }, start: { x: 150, z: 50 } });
    assert.deepEqual(r.alarms, []);
  }
});

test('a chamfer or taper at the start of the thread is a lead-in, and a bigger bore is one inside', () => {
  const lead = design([sec(2, 22, 24), sec(28, 24, 24)], [thread(0, 20, 2), groove(20, 3, 20.5)]);
  assert.deepEqual(check(lead), []);
  const bore = design([sec(40, 30, 30)], [thread(0, 20, 2, 'in'), groove(20, 3, 17, 'in')], [sec(2, 17, 14), sec(38, 14, 14)]);
  assert.deepEqual(check(bore), []);
  // A taper over the whole thread is not a lead-in
  assert.match(check(design([sec(30, 20, 24)], [thread(0, 20, 2)])).map((p) => p.message).join(' '), /plain diameter|short chamfer/);
});

test('an inside thread needs a bore of 9 mm or more', () => {
  const d = design([sec(40, 30, 30)], [thread(0, 20, 2, 'in'), groove(20, 3, 6, 'in')], [sec(40, 8, 8)]);
  assert.match(check(d).map((p) => p.message).join(' '), /hole of 9 mm or more/);
});

test('the coarse metric pitches M8, M12 and M20 are cut at their lead, with a cutter of that size', () => {
  for (const P of [1.25, 1.75, 2.5]) {
    assert.ok(PITCHES.includes(P));
    const d = design([sec(30, 24, 24)], [thread(0, 20, P), groove(20, 3, 20)]);
    const p = designProgram(d, { tools: config.tools, cfg: config.designProgram, faceZ: config.facingAllowanceMm });
    assert.equal(p.warnings.length, 0);
    assert.match(p.text, new RegExp(`F${P}\\n|F${P}$`, 'm'));
  }
});

test('the 0.5 and 0.75 mm pitches have cutters, and their G76 lines compile with no alarm', () => {
  for (const P of [0.5, 0.75]) {
    for (const side of ['out', 'in']) {
      const d = side === 'out' ? design([sec(30, 24, 24)], [thread(0, 20, P), groove(20, 3, 20.5)]) : design([sec(40, 30, 30)], [thread(0, 20, P, 'in'), groove(20, 3, 17, 'in')], [sec(40, 14, 14)]);
      assert.deepEqual(check(d), [], `${P} ${side}`);
      const p = designProgram(d, { tools: { ...config.tools }, cfg: config.designProgram, faceZ: config.facingAllowanceMm });
      assert.deepEqual(p.warnings, []);
      const b = blankFor(d, limits);
      const r = compile(p.text, { ...config, tools: { ...config.tools, ...p.toolsToAdd }, workOffsets: { G54: { x: 0, z: b.lenMm - config.facingAllowanceMm } }, start: { x: 150, z: 50 } });
      assert.deepEqual(r.alarms, [], `${P} ${side}`);
    }
  }
});
