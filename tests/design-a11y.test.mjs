import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('no designer text under 14 px', () => {
  const small = [...(read('css/design.css') + read('js/modules/design-view.js')).matchAll(/font(?:-size)?\s*:[^;}]*?\b(\d+(?:\.\d+)?)px/g)].filter((m) => +m[1] < 14);
  assert.deepEqual(small.map((m) => m[0]), []);
});

test('saved things have two names: My parts and My shapes', () => {
  assert.equal(read('config/ui.json').match(/Saved designs|Save design|saved designs/i)?.[0], undefined);
});
