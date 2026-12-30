// "Make your first part": steps tick in order, and a done step stays done.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { progress } from '../js/modules/lesson.js';

const steps = ['spindle', 'move', 'cut', 'stop', 'save'].map((id) => ({ id }));
const none = { powerOn: false, moved: false, cut: false, saved: false };

test('nothing is done at the start', () => {
  assert.deepEqual(progress(steps, [], none), []);
});

test('steps tick in order and stay ticked', () => {
  let done = progress(steps, [], { ...none, powerOn: true });
  assert.deepEqual(done, ['spindle']);
  done = progress(steps, done, { ...none, powerOn: false });   // turning the spindle off early does not undo it
  assert.deepEqual(done, ['spindle']);
});

test('a later step waits for the earlier ones', () => {
  // Moving the tool before starting the spindle ticks nothing yet; starting it then ticks both
  let done = progress(steps, [], { ...none, moved: true });
  assert.deepEqual(done, []);
  done = progress(steps, done, { ...none, powerOn: true, moved: true });
  assert.deepEqual(done, ['spindle', 'move']);
});

test('stop needs the cut first', () => {
  const done = progress(steps, ['spindle', 'move'], { ...none, powerOn: false });
  assert.deepEqual(done, ['spindle', 'move']);
});

test('the whole list completes once the spindle is off', () => {
  // With the spindle still running, stop cannot tick yet, so save waits too
  let done = progress(steps, [], { powerOn: true, moved: true, cut: true, saved: true });
  assert.deepEqual(done, ['spindle', 'move', 'cut']);
  done = progress(steps, done, { powerOn: false, moved: true, cut: true, saved: true });
  assert.deepEqual(done, ['spindle', 'move', 'cut', 'stop', 'save']);
});

test('an unknown step id stops the list', () => {
  assert.deepEqual(progress([{ id: 'nope' }, { id: 'spindle' }], [], { powerOn: true }), []);
});
