// Part designer knurling: the wheel's sizes, what is refused, and the G-code the app's interpreter accepts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './texts.mjs';
import { readFileSync } from 'node:fs';
import { compile } from '../js/gcode/interpreter.js';
import { designProgram, blankFor, checkDesign } from '../js/modules/design-program.js';
import { sizeOf, check } from '../js/modules/design-knurl.js';
import { normalise, fromStored, toStored } from '../js/modules/design-common.js';

const config = JSON.parse(readFileSync(new URL('../config/gcode.json', import.meta.url)));
const tools = JSON.parse(readFileSync(new URL('../config/tools.json', import.meta.url)));
const sec = (len, d1, d2 = d1, shape = 'line') => ({ len, d1, d2, shape });
const knurl = (at, len, pitch = 1.6, pattern = 1) => ({ type: 'knurl', at, len, pitch, pattern });
const groove = (at, width, dia) => ({ type: 'groove', side: 'out', at, width, dia });
const design = (sections, features = []) => fromStored({ material: 'alu', partOff: false, sections, bore: [], features });
const limits = { maxDiaMm: config.designProgram.maxBarDiaMm, maxLenMm: 200, groove: config.designProgram.groove, knurl: config.designProgram.knurl, live: tools.liveTools, mill: config.designProgram.mill };
const runs = (d) => {
  const p = designProgram(d, { tools: config.tools, cfg: config.designProgram, faceZ: config.facingAllowanceMm });
  const b = blankFor(d, limits);
  const r = compile(p.text, { ...config, tools: { ...config.tools, ...p.toolsToAdd }, workOffsets: { G54: { x: 0, z: b.lenMm - config.facingAllowanceMm } }, start: { x: 150, z: 50 } });
  return { p, alarms: r.alarms };
};

test('every pattern and pitch has a knurl wheel in the tool table', () => {
  for (const p of config.designProgram.knurl.patterns) {
    for (const mm of config.designProgram.knurl.pitchesMm) {
      const size = sizeOf({ pattern: p, pitch: mm });
      assert.ok(tools.mountedTools.knurl.sizes.includes(size), `no wheel of size ${size}`);
    }
  }
  assert.equal(sizeOf(knurl(0, 10, 1.6, 1)), 1.16);
});

test('a knurl on a plain cylinder is accepted', () => {
  assert.deepEqual(check(design([sec(30, 24, 24)], [knurl(0, 20)]), limits), []);
  assert.deepEqual(checkDesign(design([sec(30, 24, 24)], [knurl(0, 20)]), limits), []);
});

test('what the wheel cannot knurl is refused', () => {
  const msg = (d) => check(d, limits).map((p) => p.message).join(' | ');
  assert.match(msg(design([sec(30, 24, 24)], [knurl(0, 20, 2.5)])), /no wheel for a 2\.5 mm pitch/);
  assert.match(msg(design([sec(30, 24, 24)], [knurl(0, 20, 1.6, 2)])), /unknown pattern/);
  assert.match(msg(design([sec(30, 24, 24)], [knurl(0, 1.5)])), /shorter than the wheel/);
  assert.match(msg(design([sec(30, 24, 24)], [knurl(20, 20)])), /past the end/);
  assert.match(msg(design([sec(30, 20, 24)], [knurl(0, 20)])), /one plain diameter/);
  assert.match(msg(design([sec(30, 3, 3)], [knurl(0, 20)])), /needs 6 mm or more/);
  assert.match(msg(design([sec(30, 24, 24)], [knurl(0, 20), groove(10, 3, 20)])), /overlaps groove 2/);
  assert.match(msg(design([sec(30, 24, 24)], [knurl(0, 20), knurl(15, 10)])), /overlaps knurling 2/);
  // Touching end to end is fine
  assert.deepEqual(check(design([sec(30, 24, 24)], [knurl(0, 10), knurl(10, 10)]), limits), []);
});

test('a knurl survives storage with its pattern kept as a number', () => {
  const raw = JSON.parse(JSON.stringify(design([sec(30, 24, 24)], [knurl(2, 12, 1, 3)])));
  const d = normalise(raw, { materials: ['alu'], defaultMaterial: 'alu' });
  assert.deepEqual(d.features, [{ type: 'knurl', at: 2, len: 12, pitch: 1, pattern: 3 }]);
});

test('the program runs the wheel from 4 mm in to 4 mm short of the end, and the app interpreter accepts it', () => {
  const { p, alarms } = runs(design([sec(30, 24, 24)], [knurl(0, 20, 1.6, 1)]));
  assert.deepEqual(p.warnings, []);
  assert.match(p.text, /\(KNURL DIAMOND 1\.6 MM PITCH\)/);
  assert.match(p.text, /G01 X22\.400 F0\.05/);      // pressed 0.8 mm into the D24 bar
  assert.match(p.text, /G01 Z-16\.000 F0\.2/);     // centre runs to 20 - 4 mm
  assert.match(p.text, /G00 X30\.000 Z-4\.000/);     // starts 4 mm in, clear of the bar
  assert.deepEqual(Object.values(p.toolsToAdd).map((t) => [t.tool, t.size]), [['knurl', 1.16]]);
  assert.deepEqual(alarms, []);
});

test('a knurl with a groove and a thread in the same part compiles with no alarm', () => {
  const d = design([sec(30, 24, 24), sec(10, 20, 20)], [
    { type: 'thread', side: 'out', at: 0, len: 8, pitch: 1.5 },
    groove(8, 4, 20),
    knurl(12, 12, 2, 4)
  ]);
  const { p, alarms } = runs(d);
  assert.deepEqual(p.warnings, []);
  assert.deepEqual(alarms, []);
});

test('the Add menu makes a knurl on the selected section, and refuses one that does not fit', async () => {
  const { build, MENU } = await import('../js/modules/design-shapes.js');
  assert.ok(MENU.some((g) => g.items.some((i) => i.id === 'knurl')));
  const d = design([sec(30, 24, 24), sec(10, 20, 20)]);
  const ok = build('knurl', { pattern: 'straight', pitch: '1.6', offset: 4, len: 16 }, d, { kind: 'section', index: 0 }, 'on', limits);
  assert.equal(ok.error, undefined);
  assert.deepEqual(ok.design.features, [{ type: 'knurl', at: 4, len: 16, pitch: 1.6, pattern: 3 }]);
  const tooLong = build('knurl', { pattern: 'diamond', pitch: '1.6', offset: 10, len: 30 }, d, { kind: 'section', index: 0 }, 'on', limits);
  assert.match(tooLong.error, /must fit inside it/);
  const short = build('knurl', { pattern: 'diamond', pitch: '1.6', offset: 0, len: 1.5 }, d, { kind: 'section', index: 0 }, 'on', limits);
  assert.match(short.error, /shorter than the wheel/);
});

test('a bigger diameter within clearMm of the knurl is refused: the wheel needs clear room beside it', () => {
  const msg = (d) => check(d, limits).map((p) => p.message).join(' | ');
  const neck = [sec(10, 24), sec(20, 16), sec(10, 24)];
  assert.match(msg(design(neck, [knurl(10, 10)])), /too close to a wider section\. Leave 1 mm/);
  assert.deepEqual(check(design(neck, [knurl(11.2, 8)]), limits), []);
});

test('a knurl takes the widest wheel that fits its length, and each wheel is as wide as its outline', () => {
  const wheelOf = (len) => Object.values(designProgram(design([sec(30, 24, 24)], [knurl(0, len)]), { tools: {}, cfg: config.designProgram, faceZ: config.facingAllowanceMm }).toolsToAdd).map((t) => t.tool).filter((t) => t.startsWith('knurl'));
  assert.deepEqual(wheelOf(8), ['knurl']);
  assert.deepEqual(wheelOf(7.9), ['knurl4']);
  assert.deepEqual(wheelOf(4), ['knurl4']);
  assert.deepEqual(wheelOf(3.9), ['knurl2']);
  assert.deepEqual(wheelOf(2), ['knurl2']);
  for (const w of config.designProgram.knurl.wheels) {
    const xs = tools.mountedTools[w.tool].outline.map((p) => p[0]);
    assert.equal(Math.max(...xs) - Math.min(...xs), w.widthMm, w.tool);
  }
});

test('the 2 mm and 4 mm wheels knurl with no alarm, and the 8 mm table entry keeps its meaning', () => {
  assert.deepEqual(check(design([sec(30, 24, 24)], [knurl(0, 2)]), limits), []);
  assert.deepEqual(check(design([sec(30, 24, 24)], [knurl(0, 3.9, 1.6, 3)]), limits), []);
  for (const len of [2, 4, 7.9]) {
    const { alarms } = runs(design([sec(30, 24, 24)], [knurl(0, len, 1.6, 4)]));
    assert.deepEqual(alarms, [], `len ${len}`);
  }
  assert.ok(tools.mountedTools.knurl.sizes.includes(1.16));
});
