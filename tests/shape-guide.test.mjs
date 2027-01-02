// Shape guide: fitting a target on the blank and comparing the work with it (js/modules/shape-guide.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fromStored, profilePoints } from '../js/modules/design-common.js';
import { WOOD_SHAPES, fitTarget, compare, NONE, PROUD, ON, DEEP } from '../js/modules/shape-guide.js';

const points = (sections) => profilePoints(fromStored({ sections, bore: [], features: [] }));
const blank = { radius: 4, length: 30, reach: 2, slices: 300 };
// 10 mm at 10 mm across from the free end, then 30 mm at 20 mm across
const step = points([{ len: 10, d1: 10, d2: 10, shape: 'line' }, { len: 30, d1: 20, d2: 20, shape: 'line' }]);

test('the outline is scaled evenly, its free end at the free end of the blank', () => {
  const fit = fitTarget(step, blank);
  assert.equal(fit.scale, 4);                         // the diameter limits it: 10 mm radius on 40 mm
  assert.equal(fit.lengthCm, 16);
  assert.equal(fit.target[300], 2);                   // free end: the small step
  assert.equal(fit.target[200], 4);
  assert.ok(Number.isNaN(fit.target[100]));           // 20 cm from the free end: past the shape
});

test('a long shape is scaled to stay clear of the chuck', () => {
  const fit = fitTarget(step, { ...blank, length: 10 });
  assert.ok(Math.abs(fit.lengthCm - 7.9) < 1e-9);
  assert.ok(Number.isNaN(fit.target[50]));            // 1.5 cm from the chuck face
});

test('it refuses what cannot be carved', () => {
  assert.equal(fitTarget(step, { ...blank, length: 4 }).error, 'small');
  assert.equal(fitTarget(step, { ...blank, bore: 3 }).error, 'hollow');
  const neck = points([{ len: 20, d1: 40, d2: 40, shape: 'line' }, { len: 10, d1: 0.5, d2: 0.5, shape: 'line' },
    { len: 20, d1: 40, d2: 40, shape: 'line' }]);
  assert.equal(fitTarget(neck, blank).error, 'thin');
});

test('the wood shapes fit the default blank', () => {
  for (const [name, sections] of Object.entries(WOOD_SHAPES)) {
    assert.equal(fitTarget(points(sections), blank).error, undefined, name);
  }
});

test('proud, on target, too deep, and whole percentages', () => {
  const target = Float32Array.of(NaN, 2, 2, 2, 2, 3, 3);
  const r = compare(target, [9, 2.5, 2.05, 1.5, 2, 2.4, 3], 6, 0.1);
  assert.deepEqual([...r.states], [NONE, PROUD, ON, DEEP, ON, ON, ON]);   // slice 5: beside the step
  assert.deepEqual([r.match, r.proud, r.deep], [66, 16, 16]);
  assert.equal(compare(target, [9, 2, 2, 2, 2, 3, 3], 5, 0.1).states[6], DEEP);   // faced off
});
