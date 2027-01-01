// The start work offset (Setup tab) sets the offset a program begins with, until G54-G59 picks another.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { compile } from '../js/gcode/interpreter.js';

const config = JSON.parse(readFileSync(new URL('../config/gcode.json', import.meta.url)));
const base = {
  dialect: 'fanuc-a', tools: config.tools, start: { x: 100, z: 50 }, rapidMmMin: 3000, maxRpm: 3000, blockDelete: false,
  workOffsets: { G54: { x: 0, z: 0 }, G55: { x: 0, z: 10 }, G56: { x: 5, z: 20 } }
};

test('a program starts with the start offset, and G55-G56 select their own', () => {
  const at = (src, extra) => compile(src, { ...base, ...extra }).steps.find((s) => s.to)?.offset;
  assert.deepEqual(at('G00 X40. Z2.'), { x: 0, z: 0 });
  assert.deepEqual(at('G00 X40. Z2.', { startOffset: 'G55' }), { x: 0, z: 10 });
  assert.deepEqual(at('G55 G00 X40. Z2.'), { x: 0, z: 10 });
  assert.deepEqual(at('G56 G00 X40. Z2.', { startOffset: 'G55' }), { x: 5, z: 20 });
});
