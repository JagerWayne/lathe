// Hand tools: where a press may cut, and the depth limit of one stroke.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pressOnWork, strokeRoom } from '../js/sim/path-geom.js';

test('a press past the spindle axis or the end of the stock does not cut', () => {
  assert.ok(pressOnWork(10, 0, 20));
  assert.ok(pressOnWork(20, 4, 20));
  assert.ok(!pressOnWork(10, -0.1, 20));
  assert.ok(!pressOnWork(20.1, 2, 20));
});

test('one stroke goes no deeper than the max depth; a new stroke goes on', () => {
  assert.equal(strokeRoom(4, 4, 0.5), 0.5);
  assert.equal(strokeRoom(3.75, 4, 0.5), 0.25);
  assert.equal(strokeRoom(3.5, 4, 0.5), 0);
  assert.equal(strokeRoom(3, 4, 0.5), 0);           // already below, e.g. after the slider was lowered
  assert.equal(strokeRoom(3.5, 3.5, 0.5), 0.5);     // next stroke
});
