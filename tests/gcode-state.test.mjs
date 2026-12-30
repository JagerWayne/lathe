// The G-code run texts: when Start is off, why, and the state line the screen shows.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { startWhy, stateLine } from '../js/ui/gcode-words.js';

const texts = JSON.parse(readFileSync(new URL('../config/gcode.json', import.meta.url), 'utf8')).texts;

test('every reason text the screen can show is in config', () => {
  for (const key of ['waiting', 'idle', 'alarm', 'stopped', 'running']) {
    assert.equal(typeof texts[key], 'string', `missing texts.${key}`);
    assert.ok(texts[key].length > 0);
  }
});

test('Start is on only when the program can run', () => {
  for (const state of ['ready', 'hold', 'done']) assert.equal(startWhy(state, texts), '', state);
  for (const state of ['idle', 'alarm', 'stopped', 'running']) assert.equal(startWhy(state, texts), texts[state], state);
});

test('a state line adds the engine message only when it says more than the name', () => {
  assert.equal(stateLine('Feed hold', 'Feed hold.'), 'Feed hold');
  assert.equal(stateLine('Finished', 'Program finished.'), 'Finished');
  assert.equal(stateLine('Stopped', 'E-stop pressed. Reset before running again.'), 'Stopped · E-stop pressed. Reset before running again.');
  assert.equal(stateLine('Ready', ''), 'Ready');
});
