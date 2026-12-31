// Part designer threads: pitches, what is accepted or rejected, and the G76 lines the app's interpreter must accept.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { compile } from '../js/gcode/interpreter.js';
import { designProgram, blankFor } from '../js/modules/design-program.js';
import { PITCHES, check } from '../js/modules/design-thread.js';

const config = JSON.parse(readFileSync(new URL('../config/gcode.json', import.meta.url)));
const tools = JSON.parse(readFileSync(new URL('../config/tools.json', import.meta.url)));
const sec = (len, d1, d2, shape = 'line') => ({ len, d1, d2, shape });
const thread = (at, len, pitch, side = 'out') => ({ type: 'thread', side, at, len, pitch });
const groove = (at, width, dia, side = 'out') => ({ type: 'groove', side, at, width, dia });
const design = (sections, features = [], bore = []) => ({ material: 'maple', partOff: false, sections, bore, features });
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
  assert.match(msg(design([sec(30, 24, 24)], [thread(0, 20, 2.5)])), /pitch 2\.5 mm has no cutter/);
  assert.match(msg(design([sec(30, 20, 24)], [thread(0, 20, 2)])), /plain cylinder/);
  assert.match(msg(design([sec(60, 24, 24)], [thread(20, 20, 2)])), /clear room/);
  // A shoulder up right after the thread: the cutter runs into it
  assert.match(msg(design([sec(20, 24, 24), sec(20, 30, 30)], [thread(0, 20, 2)])), /clear room/);
  assert.match(msg(design([sec(30, 24, 24)], [thread(20, 20, 2)])), /runs past the end|clear room/);
  assert.match(msg(design([sec(30, 24, 24)], [thread(0, 20, 2, 'in')])), /needs a bore first/);
  assert.match(msg(design([sec(30, 24, 24)], [thread(0, 20, 2), groove(10, 2, 20)])), /cuts into/);
  // Inside: a bore that is not there at the run-out, and a wall that is too thin
  assert.match(msg(design([sec(40, 30, 30)], [thread(10, 20, 2, 'in')], [sec(40, 14, 14)])), /clear room/);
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
