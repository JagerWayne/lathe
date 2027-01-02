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
