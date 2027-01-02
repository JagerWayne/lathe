// Rules for message length, the what's-new note and Reset all settings (js/modules/prefs.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RESET_KEYS, messageMs, whatsNewFor, guideStep } from '../js/modules/prefs.js';

const msg = { baseMs: 2600, freeChars: 60, msPerChar: 45, maxMs: 9000 };

test('short messages keep the old 2.6 seconds; long ones stay longer, up to a cap', () => {
  assert.equal(messageMs('Interlock: spindle stopped', msg), 2600);
  assert.equal(messageMs('x'.repeat(60), msg), 2600);
  assert.equal(messageMs('x'.repeat(80), msg), 2600 + 20 * 45);
  assert.equal(messageMs('x'.repeat(1000), msg), 9000);
  assert.equal(messageMs(undefined, msg), 2600);
});

test('the update note shows once, after an update, and never on a first visit', () => {
  const notes = { '0.17': { title: 'New', items: ['a'] } };
  assert.equal(whatsNewFor({ previous: null, current: '0.17', notes, firstVisit: true }), null);
  assert.equal(whatsNewFor({ previous: '0.17', current: '0.17', notes, firstVisit: false }), null);
  assert.deepEqual(whatsNewFor({ previous: '0.16', current: '0.17', notes, firstVisit: false }), notes['0.17']);
  // An existing user with no stored version yet (tips seen before this release) is updating
  assert.deepEqual(whatsNewFor({ previous: null, current: '0.17', notes, firstVisit: false }), notes['0.17']);
  assert.equal(whatsNewFor({ previous: '0.16', current: '0.18', notes, firstVisit: false }), null);
  assert.equal(whatsNewFor({ previous: '0.16', current: '0.17', notes: undefined, firstVisit: false }), null);
});

test('Reset all settings never touches the part, the G-code program or the tool table', () => {
  const kept = ['lathe-gcode', 'lathe-gcode-program', 'lathe-gcode-previous', 'lathe-gcode-from-sample',
    'lathe-tips-seen', 'lathe-version-seen', 'lathe-stl-name'];
  for (const key of kept) assert.equal(RESET_KEYS.includes(key), false, key);
  assert.ok(RESET_KEYS.includes('lathe-settings'));
  assert.ok(RESET_KEYS.includes('latheSim.view'));
  assert.equal(new Set(RESET_KEYS).size, RESET_KEYS.length);
});

test('the designer first-run strip: add, tap numbers, write; Skip or G-code ends it', () => {
  assert.equal(guideStep(0, { sections: 0 }), 0);
  assert.equal(guideStep(0, { sections: 1 }), 1);
  assert.equal(guideStep(1, { sections: 1 }), 1);
  assert.equal(guideStep(1, { sections: 1, sized: true }), 2);
  assert.equal(guideStep(0, { over: true }), 3);
  assert.equal(guideStep(3, { sections: 0 }), 3);
});
