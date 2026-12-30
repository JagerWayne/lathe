import test from 'node:test';
import assert from 'node:assert/strict';
import { gearData, flatData, cutterProfile, cutterNumber } from '../js/sim/gearmath.js';

const near = (a, b, tol = 1e-3) => assert.ok(Math.abs(a - b) <= tol, `${a} != ${b}`);

test('module 1, 20 teeth', () => {
  const g = gearData(1, 20);
  near(g.outsideDia, 22);
  near(g.rootDia, 17.5);
  near(g.wholeDepth, 2.25);
  near(g.chordalThickness, 1.569);
  near(g.chordalHeight, 1.031);
  near(g.overtravel, 10.37, 0.01);
  assert.equal(g.cutterNumber, 3);
  assert.equal(g.indexDeg, 18);
});

test('cutter numbers', () => {
  assert.deepEqual([12, 13, 14, 17, 20, 21, 34, 35, 55, 134, 135].map(cutterNumber), [1, 1, 2, 3, 3, 4, 5, 6, 7, 7, 8]);
});

test('form cutter: space width equals tooth thickness on the pitch circle', () => {
  const p = cutterProfile(1, 3);                 // shaped for 17 teeth
  const half = Math.PI / 34;
  near(p.halfWidth(8.5 * Math.cos(half) - 7.25), 8.5 * Math.sin(half), 0.002);
  assert.ok(p.halfWidth(2.25) > p.halfWidth(0.5));
});

test('flats', () => {
  const one = flatData(1, 16, 20);
  near(one.depth, 2);
  near(one.width, 12);
  const hex = flatData(6, 17, 20);
  near(hex.depth, 1.5);
  near(hex.sideLength, 9.815);
  assert.equal(hex.sharpCorners, true);
  assert.equal(hex.cStep, 60);
  near(flatData(4, 14, 20).sideLength, 14);
});
