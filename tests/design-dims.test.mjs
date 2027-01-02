import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dimLines } from '../js/modules/design-common.js';

const sec = (len, r1, r2 = r1) => ({ len, r1, r2, shape: 'line' });
const design = {
  sections: [sec(20, 8), sec(30, 10, 12)], bore: [sec(10, 3)],
  features: [{ type: 'groove', side: 'out', at: 5, width: 3, floorR: 6 }]
};
const keys = (kind, index = 0) => dimLines(design, { kind, index }).map((d) => d.key);

test('dimension lines are keyed by the fields of the card', () => {
  assert.deepEqual(keys('section', 1), ['len', 'r1', 'r2']);
  assert.deepEqual(keys('bore'), ['len', 'r1']);                // a straight hole has one diameter
  assert.deepEqual(keys('feature'), ['at', 'width', 'floorR']);
  assert.deepEqual(keys('section', 5), []);
  assert.deepEqual(dimLines(design, { kind: 'section', index: 1 })[2].from, { z: 50, r: 12 });
});

test('a slot and a side hole on the thinner section: length along the part, depth down from that bar', () => {
  const stepped = {
    sections: [sec(30, 8), sec(20, 12)], bore: [],
    features: [{ type: 'slot', at: 4, len: 15, width: 3, depth: 2, count: 1 }, { type: 'crossHole', at: 10, holeR: 2, depth: 5, count: 1 }]
  };
  const of = (index) => Object.fromEntries(dimLines(stepped, { kind: 'feature', index }).map((d) => [d.key, d]));
  assert.deepEqual(Object.keys(of(0)), ['at', 'len', 'depth']);
  assert.deepEqual([of(0).depth.from.r, of(0).depth.to.r], [8, 6]);
  assert.deepEqual(Object.keys(of(1)), ['at', 'holeR', 'depth']);
  assert.deepEqual([of(1).depth.from, of(1).depth.to], [{ z: 10, r: 8 }, { z: 10, r: 3 }]);
});
