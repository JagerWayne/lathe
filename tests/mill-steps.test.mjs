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

import { machineDone } from '../js/modules/mill-steps.js';

const facts = (over = {}) => ({
  barOk: false, cutterOk: false, divideOk: false, locked: false, on: false, atDepth: false, xOut: false,
  sideCut: [false, false, false, false, false, false], tooth: 1, ...over
});

test('the machine ticks the flat steps in order, and the next one is the first not done', () => {
  assert.deepEqual(machineDone('flat', facts(), true), [false, false, false, false, false, false]);
  assert.deepEqual(machineDone('flat', facts({ barOk: true, cutterOk: true, divideOk: true, locked: true, on: true, atDepth: true }), true),
    [true, true, true, true, false, false]);
  // Feeding: X at depth, the side not in the part yet
  const feeding = facts({ barOk: true, cutterOk: true, divideOk: true, locked: true, on: true, atDepth: true });
  assert.deepEqual(machineDone('flat', feeding, true).findIndex((d) => !d), 4);
  // Side 1 cut, X still at depth: pull X out is next
  const cutDeep = facts({ barOk: true, cutterOk: true, divideOk: true, locked: true, on: true, atDepth: true, sideCut: [true, false, false, false, false, false], tooth: 1 });
  assert.deepEqual(machineDone('flat', cutDeep, true), [true, true, true, true, false, false]);
  // Side 1 cut and X pulled out, divide not tapped: Tap Divide is next, not "Set X"
  const cutOut = facts({ barOk: true, cutterOk: true, divideOk: true, locked: true, on: true, xOut: true, sideCut: [true, false, false, false, false, false], tooth: 1 });
  assert.deepEqual(machineDone('flat', cutOut, true), [true, true, true, true, true, false]);
  // Divided to side 2: side 1 is no longer the one now, so the steps for side 2 are open again
  const second = facts({ barOk: true, cutterOk: true, divideOk: true, locked: true, on: true, xOut: true, sideCut: [true, false, false, false, false, false], tooth: 2 });
  assert.deepEqual(machineDone('flat', second, true), [true, true, true, false, false, false]);
  const all = facts({ barOk: true, cutterOk: true, divideOk: true, locked: true, on: false, sideCut: [true, true, true, true, true, true], tooth: 1 });
  assert.deepEqual(machineDone('flat', all, true), [true, true, true, true, true, true]);
});

test('a single flat has no divide step, and a gear has six', () => {
  assert.equal(machineDone('flat', facts({ sideCut: [false] }), false).length, 5);
  assert.equal(machineDone('gear', facts(), true).length, 6);
  assert.deepEqual(machineDone('flat', facts({ cutterOk: true, sideCut: [false] }), false), [false, true, false, false, false]);
  assert.deepEqual(machineDone('flat', facts({ cutterOk: true, sideCut: [true], xOut: true }), false), [true, true, true, true, true]);
});

test('gear steps need the gear cutter and the divide for the teeth', () => {
  const gear = machineDone('gear', facts({ barOk: true, cutterOk: true, divideOk: false, sideCut: [false] }), true);
  assert.equal(gear[1], false);
  assert.equal(machineDone('gear', facts({ cutterOk: true, divideOk: true }), true)[1], true);
});
