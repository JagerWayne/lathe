// Saved settings are checked before use, and a program the user wrote is told apart from samples.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkSettings, isOwnProgram } from '../js/project/keep.js';

const MATERIALS = ['maple', 'brass'];

test('keeps valid settings and drops the rest', () => {
  const kept = checkSettings({ material: 'brass', pipMode: 'split', muted: true, workLight: false, droDiameterMode: 'yes' }, MATERIALS);
  assert.deepEqual(kept, { material: 'brass', pipMode: 'split', muted: true, workLight: false });
});

test('rejects unknown materials, modes and non-object storage', () => {
  assert.deepEqual(checkSettings({ material: 'gold', pipMode: 'huge' }, MATERIALS), {});
  assert.deepEqual(checkSettings(null, MATERIALS), {});
  assert.deepEqual(checkSettings(['brass'], MATERIALS), {});
  assert.deepEqual(checkSettings('brass', MATERIALS), {});
});

test('a sample or the New template is not the user\'s own program', () => {
  const sample = 'O0001\nG21\nM30';
  assert.equal(isOwnProgram(sample, [sample]), false);
  assert.equal(isOwnProgram('O0002\nG21\nM30\n', [sample]), true);
  assert.equal(isOwnProgram('   \n', [sample]), false);
  assert.equal(isOwnProgram('O0001\r\nG21\r\nM30', [sample]), false);
});
