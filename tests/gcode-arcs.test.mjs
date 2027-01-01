// Arc radius tolerance (0.002 mm; 0.0002 in in inch mode) and the sweep limit of negative R arcs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { compile } from '../js/gcode/interpreter.js';
import { arcPoints } from '../js/gcode/arcs.js';

const config = JSON.parse(readFileSync(new URL('../config/gcode.json', import.meta.url)));
const base = {
  dialect: 'fanuc-a', tools: config.tools, workOffsets: { G54: { x: 0, z: 0 } }, start: { x: 100, z: 50 },
  rapidMmMin: 3000, maxRpm: 3000, blockDelete: false
};
const code = (src) => compile(src, base).alarms[0]?.code;
const HEAD = 'G97 S800 M03\nG99\nG00 X40.0 Z0\n';

test('I/K arc: radius mismatch up to 0.002 mm is accepted, more is alarm 020', () => {
  // start r = 20, centre (z -10, r 20): the end is 0.0015 mm or 0.0025 mm off the radius of 10
  const from = { x: 40, z: 0 };
  assert.ok(arcPoints(from, { x: 60.003, z: -10 }, { cw: false, i: 0, k: -10 }).length > 0);
  assert.throws(() => arcPoints(from, { x: 60.005, z: -10 }, { cw: false, i: 0, k: -10 }), (e) => e.code === '020');
});

test('inch mode: the radius tolerance is 0.0002 in (0.00508 mm)', () => {
  // the same arc in inches, off by 0.0001 in (0.00254 mm): too much for 0.002 mm, fine for 0.0002 in
  const inch = `G20\nG97 S800 M03\nG00 X1.5748 Z0\nG03 X2.3624 Z-0.3937 I0 K-0.3937 F0.01`;
  assert.deepEqual(compile(inch, base).alarms, []);
  const off = `G20\nG97 S800 M03\nG00 X1.5748 Z0\nG03 X2.3626 Z-0.3937 I0 K-0.3937 F0.01`;   // 0.0003 in off: 0.00762 mm
  assert.equal(code(off), '020');
});

test('negative R: a sweep above 359.999 degrees is rejected, one below is accepted', () => {
  assert.equal(code(`${HEAD}G03 X40.0 Z0.1 R-100.0 F0.1`), undefined);       // about 359.94 degrees
  assert.equal(code(`${HEAD}G03 X40.0 Z0.001 R-100.0 F0.1`), '020');          // about 359.9994 degrees
  assert.equal(code(`${HEAD}G03 X40.0 Z0.1 R5.0 F0.1`), undefined);
});

test('I/K full circle is still allowed', () => {
  assert.equal(code(`${HEAD}G03 X40.0 Z0 I-10.0 K0 F0.1`), undefined);
});
