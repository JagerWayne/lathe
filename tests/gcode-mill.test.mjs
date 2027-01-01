import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { compile } from '../js/gcode/interpreter.js';

const config = JSON.parse(readFileSync(new URL('../config/gcode.json', import.meta.url)));
const base = { ...config, workOffsets: { G54: { x: 0, z: 79 } }, start: { x: 100, z: 50 } };
const run = (src, extra) => compile(src, { ...base, ...extra });
const ok = (src, extra) => {
  const r = run(src, extra);
  assert.deepEqual(r.alarms, []);
  return r;
};
const code = (src, extra) => run(src, extra).alarms[0]?.code;
const moves = (r) => r.steps.filter((s) => s.to);
const near = (a, b, tol = 0.01) => assert.ok(Math.abs(a - b) <= tol, `${a} != ${b}`);
const sample = (id) => ok(config.samples.find((s) => s.id === id).lines.join('\n'), { workOffsets: config.workOffsets });
const MILL = 'T0909\nM154\nM133 P1500\nG98\n';
const AXIAL = 'T1111\nM154\nM133 P1500\nG98\n';

test('C axis, live motor and tool steps', () => {
  const r = ok('T1010\nM154\nM134 P300\nG00 X30.0 C90.0\nH-30.0\nG28 H0\nM135\nM155\nG00 X40.0\nM30');
  assert.deepEqual(r.steps[0].size, { module: 1, number: 3 });
  assert.deepEqual(r.steps.filter((s) => s.type === 'cmode').map((s) => s.on), [true, false]);
  assert.deepEqual(r.steps.filter((s) => s.type === 'live').map((s) => [s.on, s.rpm, s.direction]), [[true, 300, -1], [false, 0, 0]]);
  assert.deepEqual(moves(r).map((s) => s.to.c), [90, 60, 0, undefined]);
  assert.equal(moves(r)[1].from.c, 90);
  assert.equal(code('M154\nM99 X1.0\nM23'), '010');
  assert.equal(code('M19', { mCodes: { cOn: 19 } }), undefined);
});

test('milling alarms', () => {
  assert.equal(code('T0909\nG98\nG01 X10.0 F50'), '920');
  assert.equal(code('T0909\nM154\nG98\nG01 X10.0 F50'), '923');
  assert.equal(code('T0909\nM154\nM133 P100\nG99\nG01 X10.0 F0.1'), '925');
  assert.equal(code('T0909\nM154\nM133\n'), '923');
  assert.equal(code('M154\nM03'), '922');
  assert.equal(code('G97 S500 M03\nM154'), '922');
  assert.equal(code('M154\nG90 X10.0 Z-5.0 F0.1'), '921');
  assert.equal(code('M154\nG71 U1.0 R0.5'), '921');
  assert.equal(code('M154\nG96 S100'), '921');
  assert.equal(code('T0101\nM154\nG98\nG01 X10.0 F50'), '921');
  assert.equal(code('G00 C10.0'), '924');
});

test('subprograms', () => {
  const sub = '\nM30\nO0010\nG00 W-1.0\nM99';
  assert.equal(moves(ok('M98 P30010' + sub)).length, 3);
  assert.equal(moves(ok('M98 P10 L4' + sub)).length, 4);
  assert.equal(moves(ok('M98 P10\nG00 X5.0' + sub)).length, 2);
  assert.equal(code('M98 P20' + sub), '927');
  assert.equal(code('M98 P10\nM30\nO0010\nG00 W-1.0'), '927');
  assert.equal(code('M98 P10\nM30\nO0010\nM98 P10\nM99'), '927');
  assert.equal(code('M98 P99990010\nM30\nO0010\nM99', { maxSteps: 100 }), '903');
});

test('G83 face drilling and G87 side drilling', () => {
  const r = ok('T1313\nM154\nM133 P1000\nG98\nG00 X10.0 Z5.0 C0\nG83 Z-6.0 R-3.0 Q3000 P200 F50\nC90.0\nG80\nG00 X50.0');
  const feeds = moves(r).filter((s) => s.type === 'feed');
  assert.deepEqual(feeds.map((s) => [s.to.z, s.to.c]), [[-1, 0], [-4, 0], [-6, 0], [-1, 90], [-4, 90], [-6, 90]]);
  assert.equal(r.steps.filter((s) => s.type === 'dwell').length, 2);
  assert.equal(moves(r).at(-2).to.z, 5);
  const side = moves(ok('T1212\nM154\nM133 P1000\nG98\nG00 X30.0 Z-8.0 C0\nG87 X12.0 R-4.0 F50\nG80'));
  assert.deepEqual(side.slice(1).map((s) => [s.type, s.to.x]), [['rapid', 22], ['feed', 12], ['rapid', 22], ['rapid', 30]]);
  assert.equal(code(MILL + 'G83 Z-5.0 F50'), '030');
});

test('G12.1 polar interpolation', () => {
  const r = ok(AXIAL + 'G00 X40.0 C0 Z0\nG12.1\nG01 X22.0 F100\nC11.0\nX-22.0\nG13.1');
  const path = moves(r).filter((s) => s.interp === 'polar');
  const xy = path.map((s) => [s.to.x / 2 * Math.cos(s.to.c * Math.PI / 180), s.to.x / 2 * Math.sin(s.to.c * Math.PI / 180)]);
  for (const [u, v] of xy) assert.ok((Math.abs(v - 11) < 1e-6) || (u >= 11 - 1e-6 && v > -1e-6));
  near(xy.at(-1)[0], -11);
  near(xy.at(-1)[1], 11);
  near(path.at(-1).to.c, 135);
  const arc = moves(ok(AXIAL + 'G00 X20.0 C0\nG12.1\nG03 X0 C10.0 R10.0 F100\nG13.1')).slice(1);
  for (const s of arc) near(s.to.x, 20, 0.02);
  near(arc.at(-1).to.c, 90);
  assert.equal(code(AXIAL + 'G00 X40.0\nG12.1\nG00 X10.0'), '926');
  assert.equal(code(AXIAL + 'G00 X40.0 C5.0\nG12.1'), '926');
  assert.equal(code(AXIAL + 'G00 X20.0 C0\nG12.1\nG03 X0 C10.0 R10.0 I1.0 F100\nG13.1'), '020');
  assert.equal(code(AXIAL + 'G00 X40.0\nG12.1\nG01 X-40.0 F100'), '926');
});

test('G07.1 cylindrical interpolation', () => {
  const r = ok(MILL + 'G00 X18.0 Z0 C0\nG19\nG07.1 C9.0\nG01 Z-5.0 C90.0 F100\nG07.1 C0\nG18');
  const path = moves(r).filter((s) => s.interp === 'cylinder');
  assert.ok(path.length > 20);
  near(path.at(-1).to.c, 90);
  near(path.at(-1).to.z, -5);
});

test('samples 8.3 to 8.5', () => {
  const hex = moves(sample('hex')).filter((s) => s.type === 'feed' && s.to.z === -12);
  assert.deepEqual(hex.map((s) => [s.to.x, s.to.c]), [0, 60, 120, 180, 240, 300].map((c) => [17, c]));
  const gear = moves(sample('gear')).filter((s) => s.type === 'feed' && s.to.z === -21);
  assert.deepEqual(gear.map((s) => s.to.c), Array.from({ length: 20 }, (_, i) => i * 18));
  const square = moves(sample('square-face')).filter((s) => s.interp);
  // the cutter centre follows a square of half side 11 (the 8 mm cutter leaves 14 AF)
  const reach = square.slice(40, -40).map((s) => s.to.x / 2 * Math.max(...[0, 90].map((a) => Math.abs(Math.cos((s.to.c - a) * Math.PI / 180)))));
  for (const r of reach) near(r, 11, 0.001);
  near(square.at(-1).to.c, 360);
});
