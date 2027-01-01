// Designer problems: every code has a plain text, fixes key on codes and cure what they say, and "Use X" finds a size.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { TEXTS } from './texts.mjs';
import * as E from '../js/modules/design-edit.js';
import { fromStored } from '../js/modules/design-common.js';
import { checkDesign, flankProblem } from '../js/modules/design-program.js';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const gcode = JSON.parse(read('config/gcode.json'));
const tools = JSON.parse(read('config/tools.json'));
const cfg = gcode.designProgram;
const limits = { maxDiaMm: cfg.maxBarDiaMm, maxLenMm: 250, bore: cfg.bore, groove: cfg.groove, mill: cfg.mill, knurl: cfg.knurl, live: tools.liveTools };
const sec = (len, d1, d2 = d1, shape = 'line') => ({ len, d1, d2, shape });
const design = (sections, features = [], bore = []) => fromStored({ material: 'al6061', partOff: false, sections, bore, features });
const sel = (kind, index) => ({ kind, index });

const fix = (d, re) => E.fixesFor(d, checkDesign(d, limits)[0], limits).find((f) => re.test(f.label));

test('every code in the designer modules has a text, and the texts hold no tool codes or jargon', () => {
  const src = readdirSync(new URL('../js/modules/', import.meta.url)).filter((f) => /^design-|^insert\./.test(f))
    .map((f) => read(`js/modules/${f}`)).join('\n');
  const used = [...src.matchAll(/\b(?:problem|say|no|add|refuse|whole)\(\s*'([A-Za-z.]+)'/g)].map((m) => m[1]);
  assert.ok(used.length > 80, `${used.length} codes found`);
  assert.deepEqual([...new Set(used)].filter((c) => !TEXTS[c]), []);
  for (const [code, text] of Object.entries(TEXTS)) {
    assert.doesNotMatch(text, /\bG\d\d|\bT\d{4}|\binsert\b|boring bar|parting|end mill|flute|\bbore\b|chord/i, code);
  }
});

test('a problem fills every placeholder and names its item', () => {
  const d = design([sec(30, 24)], [{ type: 'groove', side: 'out', at: 2, width: 4, dia: 30 }, { type: 'flats', at: 10, len: 20, sides: 6, across: 30 }]);
  const probs = checkDesign(d, limits);
  assert.deepEqual(probs.map((p) => [p.code, p.feature, p.field]), [['grooveNotDeeper', 0, 'floorR'], ['flatsTooWide', 1, 'across']]);
  for (const p of probs) assert.doesNotMatch(p.message, /[{}]/);
  assert.match(probs[0].message, /^Groove 1 /);
  assert.match(probs[1].message, /^Flats 2 /);
});

test('a refused edit names its new problem, not an older one', () => {
  const d = design([sec(10, 10), sec(20, 24)], [{ type: 'groove', side: 'out', at: 2, width: 4, dia: 30 }, { type: 'flats', at: 10, len: 20, sides: 6, across: 20 }]);
  assert.equal(E.setFeature(d, 1, { across: 30 }, limits).problem.code, 'flatsTooWide');
});

test('a section dropping past the blade: a wider diameter or turning the part round cures it', () => {
  // The real blade reaches further than the widest bar, so this needs a short one
  const short = { ...limits, groove: { ...cfg.groove, reachMm: 3 } };
  const d = design([sec(10, 20), sec(10, 10)]);
  const p = checkDesign(d, short)[0];
  assert.equal(p.code, 'dipDeep');
  for (const re of [/^Use 14$/, /^Turn the part round$/]) {
    const f = E.fixesFor(d, p, short).find((x) => re.test(x.label));
    assert.ok(f, String(re));
    assert.deepEqual(checkDesign(f.design, short), []);
  }
});

test('a dip too short for the blade: "Make it a neck" is offered, keyed on the code', () => {
  const d = design([sec(10, 20), sec(3, 12, 40)]);   // rises out of the dip within 1 mm
  assert.equal(checkDesign(d, limits)[0].code, 'dipNarrow');
  const neck = fix(d, /^Make it a neck$/);
  assert.ok(neck);
  assert.deepEqual(checkDesign(neck.design, limits), []);
});

test('the nearest size that is taken, and a wider section for flats', () => {
  const d = design([sec(30, 13)], [{ type: 'flats', at: 0, len: 30, sides: 6, across: 11 }]);
  const ok = (v) => !E.setFeature(d, 0, { across: v }, limits).error;
  const best = E.closestOk(11, 30, ok, 0.5);
  assert.ok(ok(best) && !ok(best + 0.5), `${best}`);
  const wider = E.widenForAcross(d, 0, 30, limits);
  assert.equal(wider.design.features[0].across, 30);
  assert.deepEqual(checkDesign(wider.design, limits), []);
  assert.equal(E.closestOk(11, 11, ok, 0.5), null);
});

test('a hole problem names its own hole section', () => {
  const d = design([sec(40, 30)], [], [sec(10, 12), sec(10, 14)]);
  const p = checkDesign(d, limits)[0];
  assert.deepEqual(E.problemSel(p), sel('bore', 1));
});

test('a slope too steep for the tool: the longer section cures it', () => {
  const table = { 1: { tool: 'turnRH', size: null, offsetX: 0, offsetZ: 0, noseRadius: 0.4, tip: 3 } };
  const d = design([sec(5, 10, 30), sec(20, 30)]);
  const p = flankProblem(d, table);
  assert.deepEqual([p.code, p.section, p.field], ['flankSlope', 0, 'len']);
  const fixed = E.slopeFix(d, p, table, limits);
  assert.equal(fixed.label, 'Make the slope 55°');
  assert.equal(flankProblem(fixed.design, table), null);
});
