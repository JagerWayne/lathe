import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { compile } from '../js/gcode/interpreter.js';

// Tool nose radius compensation (G41 / G42): js/gcode/nose-comp.js and its hooks in interpreter.js.
const config = JSON.parse(readFileSync(new URL('../config/gcode.json', import.meta.url)));
const base = {
  dialect: 'fanuc-a', tools: config.tools, workOffsets: { G54: { x: 0, z: 0 } }, start: { x: 100, z: 50 },
  rapidMmMin: 3000, maxRpm: 3000, blockDelete: false, toolpost: 'front'
};
const HEAD = 'G97 S800 M03\nG99\nT0101\n';      // station 1: OD tool, R0.8, tip 3
const TAIL = '\nG40 G00 X100 Z50\nM30';
const run = (src, extra) => compile(src, { ...base, ...extra });
const code = (src, extra) => run(src, extra).alarms[0]?.code;
const arcs = (r) => r.steps.filter((s) => s.arc && s.centre);
const near = (a, b, tol = 0.001) => assert.ok(Math.abs(a - b) <= tol, `${a} != ${b}`);

/** The programmed arc's centre (z, r = X/2), from three of its programmed points. */
function arcCentre(r) {
  const list = arcs(r);
  const prog = [list[0].from, ...list.map((s) => s.to)].map((p) => ({ z: p.z, r: p.x / 2 }));
  const [a, b, c] = [prog[0], prog[Math.floor(prog.length / 2)], prog.at(-1)];
  const d = 2 * (a.z * (b.r - c.r) + b.z * (c.r - a.r) + c.z * (a.r - b.r));
  const uz = ((a.z ** 2 + a.r ** 2) * (b.r - c.r) + (b.z ** 2 + b.r ** 2) * (c.r - a.r) + (c.z ** 2 + c.r ** 2) * (a.r - b.r)) / d;
  const ur = ((a.z ** 2 + a.r ** 2) * (c.z - b.z) + (b.z ** 2 + b.r ** 2) * (a.z - c.z) + (c.z ** 2 + c.r ** 2) * (b.z - a.z)) / d;
  return { z: uz, r: ur };
}

/** Distances from the arc's centre of the centre-path points of its middle chunks (the ends meet lines). */
function interiorRadii(r) {
  const { z, r: cr } = arcCentre(r);
  return arcs(r).slice(1, -1).flatMap((s) => s.centre.map((p) => Math.hypot(p.z - z, p.x / 2 - cr)));
}

const ARC = (side, g, extra = '') => `${HEAD}${side} G00 X24 Z-14\nG01 X20 Z-12 F0.2\n${g} X16 Z-10 ${extra}\nG01 X16 Z-4${TAIL}`;

test('G41 and G42 are accepted, and cancel with G40', () => {
  const r = run(`${HEAD}G42 G00 X24 Z-14\nG01 X20 Z-12 F0.2\nG01 X20 Z-4\nG40 G00 X100 Z50\nM30`);
  assert.deepEqual(r.alarms, []);
  assert.ok(r.steps.filter((s) => s.centre).length >= 3);
});

test('chamfer corners: the centre path shifts 0.469 mm in Z and 0.937 mm in diameter', () => {
  // OD at X20 / R10 turned by G42 with R0.8 and a 45 degree chamfer to the face at Z0.
  const r = run(`${HEAD}G42 G00 X24 Z-14\nG01 X20 Z-10 F0.2\nG01 X20 Z-2\nG01 X16 Z0\nG01 X10${TAIL}`);
  assert.deepEqual(r.alarms, []);
  const chamfer = r.steps.find((s) => s.to && s.to.x === 16 && s.to.z === 0);
  const start = chamfer.centre[0];         // corner OD / chamfer
  const end = chamfer.centre.at(-1);       // corner chamfer / face
  const shiftStart = { x: start.x - 20, z: start.z + 2 };
  const shiftEnd = { x: end.x - 16, z: end.z };
  near(shiftEnd.z - shiftStart.z, -0.469);            // toward the chuck
  near(Math.abs(shiftEnd.x - shiftStart.x), 0.937);   // diameter
});

test('convex R2 arc (G41) has a centre path of radius 2.8', () => {
  const r = run(ARC('G41', 'G02', 'R2'));
  assert.deepEqual(r.alarms, []);
  for (const v of interiorRadii(r)) assert.ok(v > 2.79 && v < 2.87, `radius ${v}`);
});

test('concave R2 arc (G42) has a centre path of radius 1.2', () => {
  const r = run(ARC('G42', 'G02', 'R2'));
  assert.deepEqual(r.alarms, []);
  for (const v of interiorRadii(r)) assert.ok(v > 1.19 && v < 1.22, `radius ${v}`);
});

test('concave R3 arc (G41) has a centre path of radius 2.2', () => {
  const r = run(ARC('G41', 'G03', 'R3'));
  assert.deepEqual(r.alarms, []);
  for (const v of interiorRadii(r)) assert.ok(v > 2.19 && v < 2.26, `radius ${v}`);
});

test('concave arc smaller than the nose radius is alarm 042', () => {
  // R0.5 under G41: the centre path would reverse (0.5 < R0.8)
  assert.equal(code(`${HEAD}G41 G00 X24 Z-14\nG01 X20 Z-12 F0.2\nG03 X19 Z-11.5 R0.5\nG01 X19 Z-4${TAIL}`), '042');
});

test('rear toolpost: G41 with G02 is the mirror of G42 with G03 at the front', () => {
  const front = run(ARC('G42', 'G03', 'R3'), { toolpost: 'front' });
  const rear = run(ARC('G41', 'G02', 'R3'), { toolpost: 'rear' });
  const pts = (r) => arcs(r).flatMap((s) => s.centre.map((p) => [+p.x.toFixed(4), +p.z.toFixed(4)]));
  assert.deepEqual(pts(rear), pts(front));
});

test('G41 / G42 start only in a G00 block with a move, once', () => {
  assert.equal(code(`${HEAD}G41 G01 X20 Z-10 F0.2\nG40 G00 X100 Z50\nM30`), '040');   // the block would cut
  assert.equal(code(`${HEAD}G42 G00 X24\nG42 G00 X20 Z-10\nG40\nM30`), '040');       // already on
  assert.equal(code(`${HEAD}G42\nG01 X20 Z-10 F0.2\nG40 G00 X100 Z50\nM30`), '040'); // no move in the block
  assert.equal(code(`${HEAD}G40 G00 X100 Z50\nM30`), undefined);                    // nothing to cancel
});

test('G41 / G42 need a tool: T first, with a tip 0 to 9', () => {
  assert.equal(code('G97 S800 M03\nG99\nG42 G00 X24 Z-14\nG40\nM30'), '030');
  const tools = { ...config.tools, 1: { ...config.tools[1], tip: 12 } };
  assert.equal(code(`${HEAD}G42 G00 X24 Z-14\nG40\nM30`, { tools }), '030');
});

test('a nose compensation still on at threading, a tool change or a roughing cycle is alarm 043', () => {
  const on = `${HEAD}G42 G00 X24 Z-14\n`;
  assert.equal(code(`${on}G32 Z-30 F1.5\nG40 G00 X100 Z50\nM30`), '043');
  assert.equal(code(`${on}G01 X20 Z-12 F0.2\nT0202\nG40 G00 X100 Z50\nM30`), '043');
  assert.equal(code(`${on}G71 U1 R0.5\nG71 P10 Q20 U0.4 W0.1 F0.2\nN10 G01 X20 Z-12\nN20 G01 X16 Z-4\nG40 G00 X100 Z50\nM30`), '043');
  assert.equal(code(`${on}G01 X20 Z-12 F0.2\nG40 G00 X100 Z50\nG32 Z-30 F1.5\nM30`), undefined);  // cancelled first
});

test('G70 finishing runs with nose compensation', () => {
  const r = run(`${HEAD}G42 G00 X24 Z-14\nG70 P100 Q130\nG40 G00 X100 Z50\nM30\nN100 G01 X20 Z-12 F0.2\nN110 G01 X20 Z-4\nN130 G01 X16 Z-4`);
  assert.deepEqual(r.alarms, []);
  assert.ok(r.steps.some((s) => s.centre && s.type === 'feed'));
});

test('a compensated step keeps its programmed points, so the sim cuts the profile', () => {
  const r = run(`${HEAD}G42 G00 X24 Z-14\nG01 X20 Z-12 F0.2\nG01 X20 Z-4\nG40 G00 X100 Z50\nM30`);
  const cut = r.steps.filter((s) => s.type === 'feed');
  assert.deepEqual(cut.map((s) => [s.to.x, s.to.z]), [[20, -12], [20, -4]]);
});

test('a tool with no nose radius compensates nothing', () => {
  const tools = { ...config.tools, 1: { ...config.tools[1], noseRadius: 0 } };
  const r = run(`${HEAD}G42 G00 X24 Z-14\nG01 X20 Z-12 F0.2\nG01 X20 Z-4\nG40 G00 X100 Z50\nM30`, { tools });
  assert.deepEqual(r.alarms, []);
  // with no offset every centre point is a programmed point
  for (const s of r.steps.filter((st) => st.centre)) {
    for (const p of s.centre) assert.ok([s.from, s.to].some((q) => q.x === p.x && q.z === p.z), JSON.stringify(p));
  }
});

test('an inside corner too tight for the nose is alarm 041', () => {
  // a 0.1 mm line followed by an inside corner: the centre path would run backwards
  assert.equal(code(`${HEAD}G41 G00 X24 Z-14\nG01 X20 Z-12 F0.2\nG01 X20 Z-12.1\nG01 X10 Z-12.1${TAIL}`), '041');
});
