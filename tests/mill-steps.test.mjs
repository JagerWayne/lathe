// The milling card's step list: the current step and the position line.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { currentStep, positionLine } from '../js/modules/mill-steps.js';

test('the current step is the first one not ticked', () => {
  assert.equal(currentStep(4, new Set()), 0);
  assert.equal(currentStep(4, new Set([0, 1])), 2);
  assert.equal(currentStep(4, new Set([0, 2])), 1);   // a step ticked out of order
  assert.equal(currentStep(4, new Set([0, 1, 2, 3])), -1);
  assert.equal(currentStep(0, new Set()), -1);
});

test('the position line counts sides or teeth once the divide is set for this job', () => {
  assert.equal(positionLine('Side', { divide: 6, tooth: 3 }, 6), 'Side 3 of 6');
  assert.equal(positionLine('Tooth', { divide: 20, tooth: 20 }, 20), 'Tooth 20 of 20');
  assert.equal(positionLine('Side', { divide: 0, tooth: 0 }, 6), '');        // no divide set
  assert.equal(positionLine('Side', { divide: 8, tooth: 2 }, 6), '');        // divide set for another job
  assert.equal(positionLine('Side', { divide: 1, tooth: 1 }, 1), '');        // a single flat has no divide
});
