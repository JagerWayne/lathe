// "Make your first part": steps tick in order, and a done step stays done.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { progress } from '../js/modules/lesson.js';

const steps = ['spindle', 'move', 'cut', 'retract', 'stop', 'save'].map((id) => ({ id }));
const none = { powerOn: false, moved: false, cutMm: 0, cutTargetMm: 20, clear: false, saved: false };
const cut = { cutMm: 20, cutTargetMm: 20 };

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

test('a scrape is not a cut: the target length must be reached', () => {
  const short = progress(steps, ['spindle', 'move'], { ...none, powerOn: true, moved: true, cutMm: 5, cutTargetMm: 20 });
  assert.deepEqual(short, ['spindle', 'move']);
  const done = progress(steps, short, { ...none, powerOn: true, moved: true, ...cut });
  assert.deepEqual(done, ['spindle', 'move', 'cut']);
});

test('the tool must be clear of the part before the spindle stops', () => {
  const base = ['spindle', 'move', 'cut'];
  assert.deepEqual(progress(steps, base, { ...none, ...cut, powerOn: false, clear: false }), base);
  assert.deepEqual(progress(steps, base, { ...none, ...cut, powerOn: false, clear: true }), [...base, 'retract', 'stop']);
});

test('the whole list completes once the spindle is off and the tool is clear', () => {
  // With the spindle still running, stop cannot tick yet, so save waits too
  let done = progress(steps, [], { ...none, powerOn: true, moved: true, ...cut, clear: true, saved: true });
  assert.deepEqual(done, ['spindle', 'move', 'cut', 'retract']);
  done = progress(steps, done, { ...none, powerOn: false, moved: true, ...cut, clear: true, saved: true });
  assert.deepEqual(done, ['spindle', 'move', 'cut', 'retract', 'stop', 'save']);
});

test('an unknown step id stops the list', () => {
  assert.deepEqual(progress([{ id: 'nope' }, { id: 'spindle' }], [], { powerOn: true }), []);
});
