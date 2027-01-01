// Part names in the designer: cleaning, the name kept with the draft, and when a save replaces another part.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanName, draftPart, needsOverwrite, partLabel, NAME_MAX } from '../js/modules/part-names.js';

test('a typed name is trimmed and kept to 40 characters', () => {
  assert.equal(cleanName('  Pin 10 × 50  '), 'Pin 10 × 50');
  assert.equal(cleanName('x'.repeat(60)).length, NAME_MAX);
  assert.equal(cleanName('   '), '');
  assert.equal(cleanName(undefined), '');
  assert.equal(cleanName(42), '');
});

test('the draft keeps the name and the saved name; bad values become empty', () => {
  assert.deepEqual(draftPart({ name: 'Pin', savedAs: 'Pin' }), { name: 'Pin', savedAs: 'Pin' });
  assert.deepEqual(draftPart({ name: 'y'.repeat(50) }), { name: 'y'.repeat(NAME_MAX), savedAs: null });
  assert.deepEqual(draftPart(null), { name: '', savedAs: null });
  assert.deepEqual(draftPart({ name: 7, savedAs: {} }), { name: '', savedAs: null });
});

test('a save asks only when another saved part has the name', () => {
  const list = [{ name: 'Pin', design: {} }, { name: 'Bush', design: {} }];
  assert.equal(needsOverwrite(list, 'Pin', null), true);      // a new part named like a saved one
  assert.equal(needsOverwrite(list, 'Pin', 'Pin'), false);    // the same part saved again
  assert.equal(needsOverwrite(list, 'Cap', null), false);     // a free name
  assert.equal(needsOverwrite(list, 'Bush', 'Pin'), true);    // a saved part renamed to another's name
});

test('an unnamed part is shown with the untitled word', () => {
  assert.equal(partLabel('', 'Untitled part'), 'Untitled part');
  assert.equal(partLabel('  Cap ', 'Untitled part'), 'Cap');
});
