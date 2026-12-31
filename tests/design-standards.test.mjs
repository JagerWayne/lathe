// Part designer standard sizes: every entry must be something the cutters and the thread check can make.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { THREADS, GROOVES, HEADS } from '../js/modules/design-standards.js';
import { PITCHES } from '../js/modules/design-thread.js';

test('every thread has a cutter, a metric major and sides that match its bore', () => {
  for (const t of THREADS) {
    assert.ok(PITCHES.includes(t.pitch), `${t.id} pitch`);
    assert.match(t.id, new RegExp(`^M${t.dia}$`));
    if (t.sides.includes('in')) assert.ok(t.bore >= 9, `${t.id} inside needs bore >= 9`);
    else assert.ok(t.bore < 9, `${t.id} outside only`);
  }
});

test('circlip grooves are the DIN 471 values (d2 = groove dia, m = width)', () => {
  const c = Object.fromEntries(GROOVES.map((g) => [g.forDia, [g.dia, g.width]]));
  assert.deepEqual(c[8], [7.6, 0.9]);
  assert.deepEqual(c[10], [9.6, 1.1]);
  assert.deepEqual(c[20], [19, 1.3]);
  assert.deepEqual(c[25], [23.9, 1.3]);
});

test('hex heads are the ISO 272 spanner sizes for the metric size in the id', () => {
  const across = Object.fromEntries(HEADS.map((h) => [h.id, h.across]));
  assert.equal(across.hex8, 13);
  assert.equal(across.hex10, 16);
  assert.equal(across.hex12, 18);
  assert.equal(across.hex20, 30);
});
