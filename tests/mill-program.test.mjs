// The flat and gear programs the milling card writes must run in the app's own interpreter,
// with the cutter asked for, one full-depth pass per side or tooth, and evenly spaced C angles.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { compile } from '../js/gcode/interpreter.js';
import { flatProgram, gearProgram, gearFits } from '../js/gcode/mill-program.js';
import { cutterNumber, gearData } from '../js/sim/gearmath.js';

const config = JSON.parse(readFileSync(new URL('../config/gcode.json', import.meta.url)));
const { millProgram } = config;
// An unfaced bar: the end face is this far past work Z0 (the app's G54 Z leaves the facing allowance)
const faceZ = config.facingAllowanceMm;
const near = (a, b, tol = 1e-4) => assert.ok(Math.abs(a - b) <= tol, `${a} != ${b}`);
const angleDiff = (a, b) => (((a - b) % 360) + 540) % 360 - 180;
const base = { ...config, workOffsets: { G54: { x: 0, z: 79 } }, start: { x: 100, z: 50 } };
// Feed moves that end at depth z (the program writes mm to 3 decimals)
const cuts = (r, z, tol = 1e-3) => r.steps.filter((s) => s.type === 'feed' && s.to && Math.abs(s.to.z - z) < tol);

test('the flat program is the hex sample with the same moves', () => {
  const src = flatProgram({ sides: 6, across: 17, length: 12, barDia: 20, station: 9, size: 16, faceZ, cfg: millProgram });
  assert.match(src, /M98 P60010/);
  assert.match(src, /H60\n/);
  const r = compile(src, base);
  assert.deepEqual(r.alarms, []);
  assert.equal(r.steps.find((s) => s.type === 'tool').size, 16);
});

test('flats: every side, for 1 to 8 sides and several sizes', () => {
  for (let sides = 1; sides <= 8; sides++) {
    for (const across of [10, 14, 17]) {
      const src = flatProgram({ sides, across, length: 12, barDia: 20, station: 9, size: 16, faceZ, cfg: millProgram });
      const r = compile(src, base);
      assert.deepEqual(r.alarms, [], `${sides} sides ${across} AF`);
      assert.equal(r.steps.find((s) => s.type === 'tool').size, 16);
      const flats = cuts(r, faceZ - 12);
      assert.equal(flats.length, sides, `${sides} sides`);
      for (const [i, s] of flats.entries()) {
        near(s.to.x, across, 1e-6);
        near(angleDiff(s.to.c, (i * 360) / sides), 0, 1e-4);
      }
    }
  }
});

// The tool table holds only M1 No. 3 (station 10). The sweep adds a station for each other cutter, from 40.
const stationFor = (i) => 40 + i;

function gearTools(cutters) {
  const tools = { ...config.tools };
  cutters.forEach(({ module, number }, i) => {
    tools[stationFor(i)] = { tool: 'gear', size: { module, number }, offsetX: 0, offsetZ: 0, noseRadius: 0, tip: 0 };
  });
  return tools;
}

test('gears: one full-depth tooth space per tooth, for several modules and tooth counts', () => {
  const cases = [];
  for (const module of [0.5, 1, 1.5, 2]) {
    for (const teeth of [12, 13, 17, 20, 21, 35, 77, 120]) cases.push({ module, teeth, number: cutterNumber(teeth) });
  }
  const seen = [...new Map(cases.map((c) => [`${c.module}/${c.number}`, c])).values()];
  const tools = gearTools(seen);
  for (const { module, teeth, number } of cases) {
    const station = stationFor(seen.findIndex((c) => c.module === module && c.number === number));
    const src = gearProgram({ module, teeth, width: 12, station, number, faceZ, cfg: millProgram });
    const r = compile(src, { ...base, tools });
    // Too big for the X travel: the app's interpreter must say so, and the card refuses to write it
    if (!gearFits({ module, teeth }, millProgram, config.limits.xMax)) {
      assert.equal(r.alarms[0]?.code, '902', `M${module} Z${teeth} should leave the travel`);
      continue;
    }
    assert.deepEqual(r.alarms, [], `M${module} Z${teeth}`);
    assert.deepEqual(r.steps.find((s) => s.type === 'tool').size, { module, number });
    const g = gearData(module, teeth);
    const passes = cuts(r, faceZ - (12 + g.overtravel + millProgram.gear.clearanceMm));
    assert.equal(passes.length, teeth, `M${module} Z${teeth} passes`);
    // Index steps must not drift: every pass sits at its own angle, a whole turn in all
    for (const [i, s] of passes.entries()) {
      near(angleDiff(s.to.c, (i * 360) / teeth), 0, 1e-3);
    }
    assert.equal(passes.at(-1).to.x, g.cutterX);
  }
});

test('the gear program is the tooth space of the gear sample', () => {
  const src = gearProgram({ module: 1, teeth: 20, width: 12, station: 10, number: 3, faceZ, cfg: millProgram });
  assert.match(src, /M98 P200010/);
  assert.match(src, /H18\n/);
  const r = compile(src, base);
  assert.deepEqual(r.alarms, []);
});
