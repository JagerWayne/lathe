// Acceptance 16: every station of the default tool table shows a tool name, live tools included.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (file) => JSON.parse(readFileSync(new URL(`../config/${file}`, import.meta.url), 'utf8'));
const gcode = read('gcode.json');
const ui = read('ui.json');
const tools = read('tools.json');

test('stations 1 to 18 each name a tool that the picker can offer', () => {
  assert.deepEqual(Object.keys(gcode.tools).map(Number), Array.from({ length: 18 }, (_, i) => i + 1));
  for (const [station, entry] of Object.entries(gcode.tools)) {
    const mounted = ui.mountedTools.find((t) => t.key === entry.tool);
    const live = tools.liveTools[entry.tool];
    const name = mounted?.name ?? live?.name;
    assert.ok(name, `station ${station}: ${entry.tool} has no name`);
    assert.ok(mounted || live.kind, `station ${station}: ${entry.tool} is not offered in the list`);
  }
});
