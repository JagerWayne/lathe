// Hex head (a new end section and its flats), the thread's relief groove, and the weak spot warning.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import './texts.mjs';
import * as S from '../js/modules/design-shapes.js';
import { HEADS, THREADS } from '../js/modules/design-standards.js';
import { remove, duplicate, setFeature } from '../js/modules/design-edit.js';
import { checkDesign, designProgram } from '../js/modules/design-program.js';
import { weakSpot, reliefThread } from '../js/modules/design-thread.js';
import { fromStored, toStored, normalise } from '../js/modules/design-common.js';
import { compile } from '../js/gcode/interpreter.js';

const gcode = JSON.parse(readFileSync(new URL('../config/gcode.json', import.meta.url)));
const tools = JSON.parse(readFileSync(new URL('../config/tools.json', import.meta.url)));
const cfg = gcode.designProgram;
const limits = { maxDiaMm: cfg.maxBarDiaMm, maxLenMm: 250, bore: cfg.bore, groove: cfg.groove, mill: cfg.mill, live: tools.liveTools };
const sel = (kind, index) => ({ kind, index });
const load = (d) => normalise(fromStored(d), { materials: ['al6061'], defaultMaterial: 'al6061' });
const values = (id, d, s) => Object.fromEntries(S.fields(id, d, s, limits).map((f) => [f.key, f.value]));
const add = (id, d, s, over = {}) => {
  const r = S.build(id, { ...values(id, d, s), ...over }, d, s, 'on', limits);
  assert.ok(!r.error, r.error);
  return r.design;
};
const cylinder = (dia, len = 20) => load({ sections: [{ len, d1: dia, d2: dia, shape: 'line' }] });
const bolt = (dia) => add('hexHead', add('thread', cylinder(dia), sel('section', 0)), sel('section', 0));

function writes(design) {
  assert.deepEqual(checkDesign(design, limits), []);
  const r = designProgram(design, { tools: {}, cfg, faceZ: gcode.facingAllowanceMm, live: tools.liveTools });
  assert.ok(r.text, r.warnings.join(' '));
  const alarms = compile(r.text, { dialect: 'fanuc-a', tools: r.tools, workOffsets: { G54: { x: 0, z: 0 } }, start: { x: 150, z: 50 }, rapidMmMin: 3000, maxRpm: 3000, blockDelete: false, toolpost: 'front' }).alarms;
  assert.deepEqual(alarms, []);
}

test('hex head: a new end section with six flats, picked from the shank, and every size can be cut', () => {
  assert.equal(values('hexHead', cylinder(8), sel('section', 0)).head, 'hex8');
  for (const h of HEADS) {
    const d = add('hexHead', cylinder(Math.min(h.dia, h.across - 2)), sel('section', 0), { head: h.id, len: 6 });
    assert.equal(d.sections.length, 2, h.id);
    assert.deepEqual(d.features, [{ type: 'flats', at: 20, len: 6, sides: 6, across: h.across }]);
    writes(d);
  }
});

test('a bolt from a cylinder, a thread and a hex head writes a program, with no weak spot', () => {
  for (const t of THREADS) {
    const d = bolt(t.dia);
    writes(d);
    assert.equal(weakSpot(d), null, t.id);
  }
});

test('the relief groove is linked to its thread: saved, copied, moved and removed with it', () => {
  const d = bolt(10);
  const groove = d.features[1];
  assert.equal(reliefThread(d.features, groove), 0);
  assert.deepEqual(load(JSON.parse(JSON.stringify(toStored(d)))), d);
  const old = { material: 'al6061', partOff: false, sections: [{ len: 20, d1: 10, d2: 10, shape: 'line' }], bore: [], features: [{ type: 'groove', side: 'out', at: 5, width: 3, dia: 8 }] };
  assert.equal(JSON.stringify(toStored(load(old))), JSON.stringify(old));

  const moved = setFeature(d, 0, { len: d.features[0].len - 2 }, limits);
  assert.equal(moved.design.features[1].at, groove.at - 2);
  assert.match(setFeature(d, 0, { len: d.features[0].len + 1 }, limits).error, /leave the section/);   // not into the head
  assert.deepEqual(remove(d, sel('feature', 0), limits).design.features.map((f) => f.type), ['flats']);
  assert.match(remove(d, sel('feature', 1), limits).error, /no room for the tool to start and stop/);   // the thread still needs it

  const two = duplicate(add('thread', cylinder(10), sel('section', 0)), sel('section', 0), limits);
  assert.ok(!two.error, two.error);
});

test('weak spot: a groove or a neck thinner than the thread core, with the size that mends it', () => {
  const stored = (features, sections) => load({ sections, features });
  const grooved = stored([{ type: 'thread', side: 'out', at: 0, len: 12, pitch: 1.5 }, { type: 'groove', side: 'out', at: 12, width: 3, dia: 7.9 }],
    [{ len: 20, d1: 10, d2: 10, shape: 'line' }]);
  const w = weakSpot(grooved);
  assert.deepEqual([w.feature, w.dia, w.core], [1, 7.9, 8.16]);
  assert.equal(weakSpot(w.design), null);
  assert.deepEqual(checkDesign(w.design, limits), []);

  const necked = stored([{ type: 'thread', side: 'out', at: 0, len: 10, pitch: 1.5 }],
    [{ len: 15, d1: 10, d2: 10, shape: 'line' }, { len: 5, d1: 6, d2: 6, shape: 'line' }, { len: 10, d1: 14, d2: 14, shape: 'line' }]);
  const n = weakSpot(necked);
  assert.deepEqual([n.section, n.dia], [1, 6]);
  assert.equal(weakSpot(n.design), null);
  assert.equal(weakSpot(cylinder(10)), null);
});
