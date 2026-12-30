// Saved setups are checked before use: only known choices and sizes in range are kept.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkSetups, SETUP_MAX } from '../js/project/keep.js';

const LIMITS = { materialIds: ['maple', 'brass'], shapeIds: ['round', 'hex'], chuckIds: ['faceplate', '3jaw'],
  dia: { min: 2, max: 15 }, len: { min: 5, max: 25 } };
const good = { name: 'Brass Ø28 × 60', material: 'brass', shape: 'round', chuck: '3jaw', dia: 2.8, len: 6 };

test('keeps a valid setup', () => {
  assert.deepEqual(checkSetups([good], LIMITS), [good]);
});

test('drops setups with unknown choices, sizes out of range, or no name', () => {
  const bad = [
    { ...good, material: 'gold' }, { ...good, shape: 'star' }, { ...good, chuck: 'vice' },
    { ...good, dia: 16 }, { ...good, len: 4 }, { ...good, dia: '2.8' }, { ...good, name: '   ' }, null, 'brass'
  ];
  assert.deepEqual(checkSetups(bad, LIMITS), []);
});

test('non-array storage gives no setups, and duplicate names are kept once', () => {
  assert.deepEqual(checkSetups({ 0: good }, LIMITS), []);
  assert.deepEqual(checkSetups([good, { ...good, dia: 3 }], LIMITS), [good]);
});

test('the list is capped', () => {
  const many = Array.from({ length: SETUP_MAX + 5 }, (_, i) => ({ ...good, name: `S${i}` }));
  assert.equal(checkSetups(many, LIMITS).length, SETUP_MAX);
});
