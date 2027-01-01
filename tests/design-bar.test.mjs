// Designer blanks: the bar size, and rounding it up to a standard bar when the Setup tab asks for it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { blankFor, designProgram } from '../js/modules/design-program.js';
import { fromStored } from '../js/modules/design-common.js';

const config = JSON.parse(readFileSync(new URL('../config/gcode.json', import.meta.url)));
const cfg = config.designProgram;
const limits = { maxDiaMm: cfg.maxBarDiaMm, maxLenMm: 200, groove: cfg.groove };
const sec = (len, d1, d2, shape = 'line') => ({ len, d1, d2, shape });
const part = fromStored({ material: 'maple', partOff: false, sections: [sec(10, 16, 16), sec(15, 24, 24)] });   // 24 mm + 2 mm allowance = 26 mm

test('without rounding the blank is the part plus allowances', () => {
  const b = blankFor(part, limits);
  assert.equal(b.diaMm, 26);
  assert.ok(b.lenMm > 25);
});

test('with the standard bars a blank rounds up to the next bar size', () => {
  const b = blankFor(part, limits, cfg.standardBar);
  assert.equal(b.diaMm, 28);                                          // 26 -> 28 mm bar
  assert.equal(b.lenMm, 75);                                          // 51 mm -> 75 mm bar
});

test('a size above the last standard bar is kept', () => {
  const big = fromStored({ ...part, sections: [sec(10, 120, 120)] });
  assert.equal(blankFor(big, { ...limits, maxDiaMm: 200 }, cfg.standardBar).diaMm, 122);
});

test('the program writes the rounded bar in its STOCK comment', () => {
  const plain = designProgram(part, { tools: config.tools, cfg, faceZ: 1 });
  const round = designProgram(part, { tools: config.tools, cfg, faceZ: 1, roundBar: true });
  assert.match(plain.text, /\(STOCK D26\.000 L51\.000/);
  assert.match(round.text, /\(STOCK D28\.000 L75\.000/);
});
