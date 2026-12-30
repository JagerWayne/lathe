// Fix-it offers: only for a missing cut feed, and only when the fix leaves no new alarm.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { compile } from '../js/gcode/interpreter.js';
import { findFix } from '../js/gcode/fixes.js';

const config = JSON.parse(readFileSync(new URL('../config/gcode.json', import.meta.url)));
const settings = { ...config, workOffsets: { G54: { x: 0, z: 0 } } };
const check = (text) => compile(text, settings).alarms;
const offer = (text) => findFix(text, check(text), check, config.fixes);

const CUT = [
  '%', 'O0001 (FEED TEST)', 'G21 G99', 'G18 G97 G54', 'T0101', 'G50 S2500', 'G96 S180 M03',
  'G00 X40.0 Z2.0', 'G01 X30.0 Z0.0 (ROUGH)', 'G00 X150.0 Z50.0', 'M05', 'M30', '%'
].join('\n');

test('a cut with no feed gets F0.1 before its comment, and the alarm goes', () => {
  assert.equal(check(CUT)[0].code, '011');
  const fix = offer(CUT);
  assert.ok(fix, 'an offer is made');
  assert.equal(fix.label, 'add F0.1 to this cut');
  assert.match(fix.text, /G01 X30\.0 Z0\.0 F0\.1 \(ROUGH\)/);
  assert.deepEqual(check(fix.text), []);
});

test('no offer for a feed in inches, in G98 mm/min, or for a thread', () => {
  assert.equal(offer(CUT.replace('G21 G99', 'G20 G99')), null);
  assert.equal(offer(CUT.replace('G21 G99', 'G21 G98')), null);
  const thread = CUT.replace('G01 X30.0 Z0.0 (ROUGH)', 'G32 X30.0 Z-20.0');
  assert.notEqual(check(thread)[0]?.message, undefined);
  assert.equal(offer(thread), null);
});

test('a tool word with no offer: the fix would be a guess', () => {
  assert.equal(offer(CUT.replace('T0101', 'T1')), null);
});

test('no offer when the program has no simple alarm', () => {
  assert.deepEqual(check(CUT.replace('G01 X30.0 Z0.0 (ROUGH)', 'G01 X30.0 F0.1 Z0.0')), []);
  assert.equal(offer(CUT.replace('G01 X30.0 Z0.0 (ROUGH)', 'G01 X30.0 F0.1 Z0.0')), null);
});
