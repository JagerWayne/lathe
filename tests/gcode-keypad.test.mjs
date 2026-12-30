// The G-code keypad: two pages of seven-key rows, and every key the editor had before.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const config = JSON.parse(readFileSync(new URL('../config/gcode.json', import.meta.url), 'utf8'));

test('keypad has named pages of rows with at most seven keys', () => {
  assert.ok(config.keypad.length >= 2);
  for (const page of config.keypad) {
    assert.equal(typeof page.name, 'string');
    for (const row of page.rows) assert.ok(row.length <= 7, `${page.name} row has ${row.length} keys`);
  }
});

test('keypad keeps every letter, digit and symbol', () => {
  const keys = new Set(config.keypad.flatMap((page) => page.rows.flat()));
  const wanted = 'GMTSFXZUWRIKPQN0123456789()/;,%-.';
  for (const key of wanted) assert.ok(keys.has(key), `missing ${key}`);
});
