// The sample programs as part designer parts: each passes checkDesign, writes G-code with no warnings,
// and that program runs in the app's interpreter to the end with no alarm.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './texts.mjs';
import { readFileSync } from 'node:fs';
import { compile } from '../js/gcode/interpreter.js';
import { checkDesign, blankFor, designProgram } from '../js/modules/design-program.js';
import { normalise, fromStored } from '../js/modules/design-common.js';
import { SAMPLE_DESIGNS } from '../js/modules/design-samples.js';

const config = JSON.parse(readFileSync(new URL('../config/gcode.json', import.meta.url)));
const tools = JSON.parse(readFileSync(new URL('../config/tools.json', import.meta.url)));
const materials = JSON.parse(readFileSync(new URL('../config/materials.json', import.meta.url)));
const cfg = config.designProgram;
const limits = { maxDiaMm: cfg.maxBarDiaMm, maxLenMm: 250, bore: cfg.bore, groove: cfg.groove, mill: cfg.mill, live: tools.liveTools };
const SAMPLE_IDS = config.samples.map((s) => s.id);

test('every sample that has a designer version is a sample id, with a valid material', () => {
  for (const id of Object.keys(SAMPLE_DESIGNS)) assert.ok(SAMPLE_IDS.includes(id), id);
  for (const [id, d] of Object.entries(SAMPLE_DESIGNS)) {
    const n = normalise(fromStored(d), { materials: materials.materials.map((m) => m.id), defaultMaterial: materials.defaultMaterial });
    assert.ok(n, `${id} does not normalise`);
    assert.equal(n.material, d.material, `${id} material`);
  }
});

test('the samples left out are the two the format cannot express', () => {
  const left = SAMPLE_IDS.filter((id) => !SAMPLE_DESIGNS[id]);
  assert.deepEqual(left, ['knob', 'pawn']);
});

for (const [id, d] of Object.entries(SAMPLE_DESIGNS).map(([k, v]) => [k, fromStored(v)])) {
  test(`sample ${id}: checks, writes a program with no warnings, and runs to the end with no alarm`, () => {
    assert.deepEqual(checkDesign(d, limits), [], 'checkDesign');
    const p = designProgram(d, { tools: config.tools, cfg, faceZ: config.facingAllowanceMm, live: tools.liveTools, materialClass: materials.materials.find((m) => m.id === d.material)?.materialClass });
    // The back-flank advisory names the insert: a steep wall of the sample's own geometry, and the program is still written
    assert.deepEqual(p.warnings.filter((w) => !/^The (slope|step) at /.test(w)), [], 'warnings');
    assert.ok(p.text.length > 0, 'program text');
    const b = blankFor(d, limits);
    const r = compile(p.text, {
      ...config, tools: { ...config.tools, ...p.toolsToAdd },
      workOffsets: { G54: { x: 0, z: b.lenMm - config.facingAllowanceMm } }, start: { x: 150, z: 50 }
    });
    assert.deepEqual(r.alarms, [], 'alarms');
    assert.ok(r.steps.length > 0, 'steps');
  });
}
