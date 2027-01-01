import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { compile } from '../js/gcode/interpreter.js';
import { lex } from '../js/gcode/lexer.js';

const config = JSON.parse(readFileSync(new URL('../config/gcode.json', import.meta.url)));
const base = {
  dialect: 'fanuc-a', tools: config.tools, workOffsets: { G54: { x: 0, z: 0 } }, start: { x: 100, z: 50 },
  rapidMmMin: 3000, maxRpm: 3000, blockDelete: false
};
const run = (src, extra) => compile(src, { ...base, ...extra });
const ok = (src, extra) => {
  const r = run(src, extra);
  assert.deepEqual(r.alarms, []);
  return r;
};
const moves = (r) => r.steps.filter((s) => ['rapid', 'feed', 'thread'].includes(s.type));
const ends = (r) => moves(r).map((s) => [s.type[0], +s.to.x.toFixed(3), +s.to.z.toFixed(3)]);
const code = (src, extra) => run(src, extra).alarms[0]?.code;
const near = (a, b, tol = 0.01) => assert.ok(Math.abs(a - b) <= tol, `${a} != ${b}`);
const HEAD = 'G97 S800 M03\nG99\n';

test('words, comments, %, O, N, lowercase, ;', () => {
  const r = ok('%\nO0001 (name)\nN10 g00 x40. z2. (go) ; G97 S500 M03 ; G01 Z0 F0.2\n%\nG99999', { workOffsets: {} });
  assert.deepEqual(ends(r), [['r', 40, 2], ['f', 40, 0]]);
  assert.equal(r.steps[0].line, 2);
  assert.equal(lex('(a) X1 ; Z2').length, 2);
});

test('syntax alarms with line and column', () => {
  assert.equal(code('G00 X'), '005');
  assert.equal(code('G00 X1.0 #'), '004');
  assert.equal(code('(open'), '004');
  assert.equal(code('G84 Z-1.0'), '010');
  assert.equal(code('G41'), '040');
  assert.equal(code('M97 P1'), '010');
  assert.equal(code('G00 Y1.0'), '010');
  assert.equal(code('G00 G01 X1.0'), '004');
  assert.equal(code('G00 X1.0 X2.0'), '004');
  const a = run('G00 X50.0\n  G41').alarms[0];
  assert.deepEqual([a.line, a.col], [1, 2]);
  assert.ok(a.message && a.hint);
});

test('steps stop before the first alarm', () => {
  const r = run('G00 X50.0 Z5.0\nG99 G01 X40.0\nG00 X60.0');
  assert.equal(r.alarms[0].code, '011');
  assert.equal(moves(r).length, 1);
});

test('block delete', () => {
  assert.equal(moves(ok('/G00 X50.0', { blockDelete: true })).length, 0);
  assert.equal(moves(ok('/G00 X50.0')).length, 1);
});

test('absolute, incremental, units, offsets', () => {
  assert.deepEqual(ends(ok('G00 X40.0 Z2.0\nU-2.0 W-1.0')), [['r', 40, 2], ['r', 38, 1]]);
  assert.deepEqual(ends(ok('G20\nG00 X1.0 Z0.1')), [['r', 25.4, 2.54]]);
  assert.equal(code('G00 X1.0\nG20'), '004');
  const r = ok('G00 X40.0 Z2.0\nT0101\nG00 X30.0', {
    workOffsets: { G54: { x: 0, z: 80 } }, tools: { 1: { tool: 'turnRH', offsetX: 2, offsetZ: -1 } }
  });
  const [first, second] = moves(r);
  assert.deepEqual(first.offset, { x: 0, z: 80 });
  assert.deepEqual(second.offset, { x: 2, z: 79 });
  near(second.from.x + second.offset.x, 40);      // the machine did not move on the tool change
  near(second.from.z + second.offset.z, 82);
  assert.equal(code('G55'), '029');
  assert.equal(code('T9999'), '030');
  assert.equal(code('T1'), '030');
});

test('spindle, speed limit, coolant, gear, stops, tool', () => {
  const r = ok('G50 S2000\nG96 S180 M03\nM08\nM41\nT0303\nM00\nM01\nM09\nM05\nM30\nG00 X1.0');
  const types = r.steps.map((s) => s.type);
  assert.deepEqual(types, ['spindle', 'spindle', 'coolant', 'gear', 'tool', 'stop', 'stop', 'coolant', 'spindle', 'stop']);
  assert.deepEqual([r.steps[1].mode, r.steps[1].value, r.steps[1].max, r.steps[1].direction], ['css', 180, 2000, 1]);
  assert.deepEqual([r.steps[4].station, r.steps[4].offset, r.steps[4].tool, r.steps[4].size], [3, 3, 'parting', 3]);
  assert.equal(ok('G97 S9000 M04').steps[0].value, 3000);
});

test('dwell and G28', () => {
  const r = ok('G04 X1.5\nG04 P500\nG04 U2.0');
  assert.deepEqual(r.steps.map((s) => s.seconds), [1.5, 0.5, 2]);
  assert.deepEqual(ends(ok('G00 X40.0 Z2.0\nG28 U0', { home: { x: 200, z: 280 } })), [['r', 40, 2], ['r', 200, 2]]);
});

test('feed modes and spindle checks', () => {
  assert.equal(code('G01 X10.0 F0.2'), '901');
  const r = ok('G98\nG01 X10.0 F100.0');
  assert.equal(moves(r)[0].feedMode, 'min');
  assert.equal(code(HEAD + 'G01 X10.0 F0.2\nG98\nG01 X5.0'), '011');
  assert.equal(code(HEAD + 'G00 X-10.0', { limits: config.limits }), '902');
});

const radiusError = (points, cz, cx, r) => Math.max(...points.map((s) => Math.abs(Math.hypot(s.to.z - cz, s.to.x / 2 - cx) - r)));

test('G03 and G02 with R and IK', () => {
  for (const words of ['R5.0', 'I0 K-5.0']) {
    const arc = moves(ok(`${HEAD}G00 X20.0 Z0\nG03 X30.0 Z-5.0 ${words} F0.1`)).slice(1);
    assert.ok(arc.every((s) => s.arc && s.type === 'feed'));
    assert.ok(radiusError(arc, -5, 10, 5) < 1e-6);
    assert.ok(arc.every((s) => s.to.x >= 20 && s.to.x <= 30.0001));
    for (const s of arc) {                                   // chord error
      const mid = Math.hypot((s.from.z + s.to.z) / 2 + 5, (s.from.x + s.to.x) / 4 - 10);
      assert.ok(5 - mid <= 0.0051);
    }
  }
  const fillet = moves(ok(`${HEAD}G00 X30.0 Z-27.0\nG02 X36.0 Z-30.0 R3.0 F0.1`)).slice(1);
  assert.ok(radiusError(fillet, -27, 18, 3) < 1e-6);
  const big = moves(ok(`${HEAD}G00 X20.0 Z0\nG03 X30.0 Z-5.0 R-5.0 F0.1`)).slice(1);
  assert.ok(radiusError(big, 0, 15, 5) < 1e-6);
  assert.equal(code(HEAD + 'G02 X20.0 Z0 R1.0 F0.1'), '020');
  assert.equal(code(HEAD + 'G00 X20.0 Z0\nG02 X30.0 Z-5.0 I1.0 K0 F0.1'), '020');
  assert.equal(code(HEAD + 'G02 X30.0 Z-5.0 F0.1'), '020');
  assert.equal(code(HEAD + 'G00 X20.0 Z0\nG03 X30.0 Z-5.0 R5.0 I0 K-5.0 F0.1'), '020');
  assert.equal(code(HEAD + 'G00 X20.0 Z0\nG03 X30.0 Z-5.0 R5.0 K-5.0 F0.1'), '020');
});

test('G90 with repeats, taper and cancel', () => {
  const r = ok(HEAD + 'G00 X42.0 Z2.0\nG90 X36.0 Z-30.0 F0.25\nX32.0\nG00 X50.0');
  assert.deepEqual(ends(r), [['r', 42, 2],
    ['r', 36, 2], ['f', 36, -30], ['f', 42, -30], ['r', 42, 2],
    ['r', 32, 2], ['f', 32, -30], ['f', 42, -30], ['r', 42, 2], ['r', 50, 2]]);
  const t = ends(ok(HEAD + 'G00 X42.0 Z2.0\nG90 X30.0 Z-30.0 R-4.0 F0.25'));
  assert.deepEqual(t[1], ['r', 22, 2]);
});

test('G94', () => {
  assert.deepEqual(ends(ok(HEAD + 'G00 X42.0 Z2.0\nG94 X10.0 Z-2.0 F0.15')).slice(1),
    [['r', 42, -2], ['f', 10, -2], ['f', 10, 2], ['r', 42, 2]]);
});

const G71 = `${HEAD}G00 X42.0 Z2.0
G71 U2.0 R0.5
G71 P100 Q200 U0.4 W0.1 F0.25
N100 G00 X20.0
G01 Z-10.0 F0.1
X30.0 Z-20.0
N200 X42.0
G00 X60.0
M30`;

test('G71 cycle points', () => {
  const r = ok(G71);
  const list = ends(r).slice(1);
  // Offset profile: (20.4,2.1) (20.4,-9.9) (30.4,-19.9) (42.4,-19.9). Levels 38, 34, 30, 26, 22.
  assert.deepEqual(list.slice(0, 4), [['r', 38, 2], ['f', 38, -19.9], ['f', 39, -19.4], ['r', 39, 2]]);
  const depth = list.filter((m) => m[0] === 'f' && [38, 34, 30, 26, 22].includes(m[1])).map((m) => m[2]);
  // on the taper: z = -9.9 - (level - 20.4)
  assert.deepEqual(depth, [-19.9, -19.9, -19.5, -15.5, -11.5]);
  assert.deepEqual(list.slice(-7), [['r', 20.4, 2], ['f', 20.4, 2.1], ['f', 20.4, -9.9], ['f', 30.4, -19.9],
    ['f', 42.4, -19.9], ['r', 42, 2], ['r', 60, 2]]);
});

test('G70 follows the profile and returns; profile is skipped afterwards', () => {
  const src = G71.replace('G00 X60.0', 'G70 P100 Q200');
  const r = ok(src);
  const tail = ends(r).slice(-5);
  assert.deepEqual(tail, [['r', 20, 2], ['f', 20, -10], ['f', 30, -20], ['f', 42, -20], ['r', 42, 2]]);
  const finish = moves(r).filter((s) => s.line === 6);
  assert.equal(finish[0].feed, 0.1);
  assert.equal(r.blocks[finish[0].block].line, 6);
});

test('G71 boring', () => {
  const r = ok(`${HEAD}G00 X18.0 Z2.0\nG71 U1.0 R0.5\nG71 P1 Q2 U-0.4 W0.1 F0.2\nN1 G00 X26.0\nG01 Z-10.0\nN2 X18.0`);
  const list = ends(r).slice(1);
  assert.deepEqual(list.slice(0, 4), [['r', 20, 2], ['f', 20, -9.9], ['f', 19, -9.4], ['r', 19, 2]]);
  assert.ok(list.every((m) => m[1] <= 25.6));
});

test('G72 cycle points', () => {
  const r = ok(`${HEAD}G00 X42.0 Z2.0\nG72 W2.0 R0.5\nG72 P300 Q340 U0.2 W0.1 F0.2
N300 G00 Z-10.0\nG01 X30.0 F0.1\nX20.0 Z-5.0\nN340 Z2.0`);
  const list = ends(r).slice(1);
  // Offset profile: (42.2,-9.9) (30.2,-9.9) (20.2,-4.9) (20.2,2.1). Levels 0,-2,-4,-6,-8.
  assert.deepEqual(list.slice(0, 4), [['r', 42, 0], ['f', 20.2, 0], ['f', 21.2, 0.5], ['r', 42, 0.5]]);
  near(list.find((m) => m[0] === 'f' && m[2] === -8)[1], 26.4);
  assert.deepEqual(list.slice(-2), [['f', 20.2, 2.1], ['r', 42, 2]]);
});

test('cycle alarms', () => {
  const g71 = (profile, line2 = 'G71 P1 Q2 U0.4 W0.1 F0.2') =>
    code(`${HEAD}G00 X42.0 Z2.0\nG71 U2.0 R0.5\n${line2}\n${profile}`);
  assert.equal(g71('N1 G00 X20.0\nN2 G01 Z-10.0', 'G71 P1'), '061');
  assert.equal(g71('N1 G00 X20.0', 'G71 P1 Q2'), '063');
  assert.equal(g71('N1 G00 X20.0 Z1.0\nN2 G01 X42.0'), '065');
  assert.equal(g71('N1 G00 X30.0\nG01 Z-10.0\nX20.0 Z-20.0\nN2 X42.0'), '064');
  assert.equal(g71('N1 G00 X20.0\nM08\nN2 X42.0'), '066');
  assert.equal(run(`${HEAD}G00 X42.0 Z2.0\nG71 U2.0 R0.5\nG71 P1 Q2\nN1 G00 X20.0\nM08\nN2 X42.0`).alarms[0].line, 6);
});

test('G75 pecks', () => {
  const r = ok(`${HEAD}G00 X26.0 Z-30.0\nG75 R0.5\nG75 X20.5 Z-28.0 P1500 Q2000 F0.06`);
  assert.deepEqual(ends(r).slice(1), [
    ['f', 23, -30], ['r', 24, -30], ['f', 20.5, -30], ['r', 26, -30],
    ['r', 26, -28], ['f', 23, -28], ['r', 24, -28], ['f', 20.5, -28], ['r', 26, -28], ['r', 26, -30]]);
});

test('G32 and G92 threads', () => {
  const g32 = moves(ok(HEAD + 'G00 X23.0 Z6.0\nG32 Z-27.0 F2.0'))[1];
  assert.deepEqual([g32.type, g32.pitch, g32.to.z], ['thread', 2, -27]);
  const r = ok(HEAD + 'G00 X28.0 Z6.0\nG92 X23.1 Z-27.0 F2.0\nX22.5\nG00 X50.0');
  const t = moves(r).filter((s) => s.type === 'thread');
  assert.deepEqual(t.map((s) => [s.to.x, s.to.z]), [[23.1, -27], [22.5, -27]]);
  assert.equal(code('G96 S100 M03\nG32 Z-5.0 F2.0'), '905');
  assert.equal(code('G32 Z-5.0 F2.0'), '901');
  assert.equal(code('G97 S3000 M03\nG32 Z-5.0 F10.0'), '906');
});

test('G76 passes', () => {
  const r = ok(HEAD + 'G00 X28.0 Z6.0\nG76 P010060 Q100 R0.05\nG76 X21.546 Z-27.0 P1227 Q350 F2.0');
  const t = moves(r).filter((s) => s.type === 'thread');
  // depths .35 .495 .606 .7 .8 .9 1.0 1.1 1.177, then full 1.227
  assert.equal(t.length, 10);
  near(t[0].to.x, 21.546 + 2 * (1.227 - 0.35), 1e-6);
  near(t[1].to.x, 21.546 + 2 * (1.227 - 0.35 * Math.SQRT2), 1e-6);
  near(t[9].to.x, 21.546, 1e-6);
  near(t[9].from.z, 6, 1e-6);
  near(t[0].from.z, 6 + (1.227 - 0.35) * Math.tan(Math.PI / 6), 1e-6);
  assert.ok(t.every((s) => s.pitch === 2 && s.to.z === -27));
});

test('limits and speed', () => {
  assert.equal(code(HEAD + 'G00 X42.0 Z2.0\nG90 X36.0 Z-3.0 F0.2\nX35.0', { maxSteps: 5 }), '903');
  const big = `${HEAD}${'G00 X40.0 Z2.0\nG00 X41.0 Z3.0\n'.repeat(6500)}`;
  assert.ok(big.length > 190000);
  const start = performance.now();
  ok(big);
  assert.ok(performance.now() - start < 2000);
  const many = `${HEAD}G00 X42.0 Z2.0\n${'G70 P1 Q2\n'.repeat(5000)}N1 G00 X20.0\n${'X20.0\n'.repeat(5000)}N2 X42.0`;
  assert.equal(code(many), '903');
  assert.ok(typeof code('G\u0000'.repeat(1000)) === 'string');
});

test('samples compile cleanly, part the work off and keep clear of the chuck', () => {
  assert.equal(new Set(config.samples.map((s) => s.id)).size, config.samples.length);
  for (const sample of config.samples) {
    const source = sample.lines.join('\n');
    const len = Number(/\(STOCK D[\d.]+ L([\d.]+)/.exec(source)?.[1]);
    assert.ok(len > 0 && sample.name && sample.group, sample.id);
    const z0 = len - 1;                              // the automatic work offset
    const r = compile(source, { ...config, workOffsets: { G54: { x: 0, z: z0 } } });
    assert.deepEqual(r.alarms, [], sample.id);
    assert.deepEqual(r.warnings, [], sample.id);
    // The last cut is the parting tool going through (past any bore), then M30
    let tool = '';
    let last = null;
    for (const s of r.steps) {
      if (s.type === 'tool') tool = s.tool;
      else if (s.type === 'feed') last = { tool, s };
      if (s.to) assert.ok(s.to.z + z0 >= 30, `${sample.id} line ${s.line}: too near the chuck`);
    }
    assert.equal(last.tool, 'parting', sample.id);
    assert.ok(last.s.to.x <= 12 && last.s.to.z < 0, sample.id);
    assert.equal(r.steps.at(-1).kind, 'M30', sample.id);
  }
  for (const t of Object.values(config.tools)) assert.ok(t.tool);
});
