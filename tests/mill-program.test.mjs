// The flat and gear programs the milling card writes must run in the app's own interpreter,
// with the cutter asked for, one full-depth pass per side or tooth, and evenly spaced C angles.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { compile } from '../js/gcode/interpreter.js';
import { flatProgram, gearProgram, gearFits, pickStation } from '../js/gcode/mill-program.js';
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

// ---- The card writes a program for every cutter it offers, adding the cutter to the tool table ----
const liveSizes = JSON.parse(readFileSync(new URL('../config/tools.json', import.meta.url))).liveTools;
const word = (v) => +v.toFixed(3);   // the program's number format

/** A tool table as the card sees it: the config's table, with `added` written to free stations. */
function addTo(table, { tool, size }) {
  const { station, add } = pickStation(table, tool, size);
  if (add) table[station] = { tool, size, offsetX: 0, offsetZ: 0, noseRadius: 0, tip: 0 };
  return station;
}

test('pickStation: the cutter it has, else the lowest free station, else null', () => {
  const table = { ...config.tools };
  assert.deepEqual(pickStation(table, 'endRadial', 16), { station: 9, add: false });
  assert.deepEqual(pickStation(table, 'gear', { module: 1, number: 3 }), { station: 10, add: false });
  assert.deepEqual(pickStation(table, 'gear', { module: 0.5, number: 3 }), { station: 19, add: true });
  const full = Object.fromEntries(Array.from({ length: 99 }, (_, i) => [i + 1, { tool: 'turnRH', size: null }]));
  assert.equal(pickStation(full, 'endRadial', 6), null);
  assert.deepEqual(pickStation({ ...full, 50: undefined }, 'endRadial', 6), { station: 50, add: true });
});

test('every end mill the card offers writes a program, and a second write reuses its station', () => {
  for (const size of liveSizes.endRadial.sizes) {
    const table = { ...config.tools };
    const station = addTo(table, { tool: 'endRadial', size });
    const src = flatProgram({ sides: 6, across: size + 1, length: 12, barDia: 30, station, size, faceZ, cfg: millProgram });
    const r = compile(src, { ...base, tools: table });
    assert.deepEqual(r.alarms, [], `end mill ${size}`);
    assert.equal(r.steps.find((s) => s.type === 'tool').size, size);
    // The tool clears the end face by its own radius (a Ø20 cutter reaches 10 mm either side of its Z)
    assert.ok(src.includes(`Z${word(faceZ + Math.max(millProgram.flat.clearanceMm, size / 2 + millProgram.flat.endMarginMm))}`), `end mill ${size}`);
    assert.equal(addTo(table, { tool: 'endRadial', size }), station, 'second write');
  }
});

test('every gear module and cutter number writes a program from the default table', () => {
  const table = { ...config.tools };
  const seen = new Set();
  for (const module of liveSizes.gear.modules) {
    for (let teeth = 12; teeth <= 120; teeth++) {
      const number = cutterNumber(teeth);
      if (seen.has(`${module}/${number}`)) continue;
      seen.add(`${module}/${number}`);
      const station = addTo(table, { tool: 'gear', size: { module, number } });
      const src = gearProgram({ module, teeth, width: 12, station, number, faceZ, cfg: millProgram });
      const r = compile(src, { ...base, tools: table });
      if (!gearFits({ module, teeth }, millProgram, config.limits.xMax)) {
        assert.equal(r.alarms[0]?.code, '902', `M${module} Z${teeth}`);
        continue;
      }
      assert.deepEqual(r.alarms, [], `M${module} Z${teeth}`);
      assert.deepEqual(r.steps.find((s) => s.type === 'tool').size, { module, number });
    }
  }
  assert.ok(seen.size >= 16, `only ${seen.size} module/cutter pairs`);
});
