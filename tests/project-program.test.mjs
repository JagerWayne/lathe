// Project files keep the G-code program and tool table; bad values are refused.
import test from 'node:test';
import assert from 'node:assert/strict';
import { serializeProject, parseProject } from '../js/modules/export.js';

const base = { outer: [1, 1, 1], inner: [0, 0, 0], length: 3 };
const tools = { 1: { tool: 'turnRH', size: null, offsetX: 0, offsetZ: 0, noseRadius: 0.8, tip: 3 }, 10: { tool: 'gear', size: { module: 1, number: 3 } }, 2: { tip: 0 } };

test('program and tool table survive a save and load', () => {
  const p = parseProject(serializeProject({ ...base, program: 'O0001\nG1 X10 F0.2\nM30', tools }));
  assert.equal(p.program, 'O0001\nG1 X10 F0.2\nM30');
  assert.deepEqual(p.tools, tools);
});

test('a file without them has neither', () => {
  const p = parseProject(serializeProject(base));
  assert.equal(p.program, undefined);
  assert.equal(p.tools, undefined);
});

test('bad program or tool values are refused', () => {
  assert.throws(() => parseProject(serializeProject({ ...base, program: 'x'.repeat(200001) })), /too long/);
  assert.throws(() => serializeProject({ ...base, program: 5 }), /not text/);
  assert.throws(() => serializeProject({ ...base, tools: { abc: { tip: 1 } } }), /station/);
  assert.throws(() => serializeProject({ ...base, tools: { 1: { tool: 'a b' } } }), /tool name/);
  assert.throws(() => serializeProject({ ...base, tools: { 1: { offsetX: 'NaN' } } }), /not a number/);
  assert.throws(() => serializeProject({ ...base, tools: { 1: { size: { module: Infinity } } } }), /not a number/);
});

test('unknown fields in a tool entry are dropped', () => {
  const p = parseProject(serializeProject({ ...base, tools: { 1: { tool: 'turnRH', evil: '<x>' } } }));
  assert.deepEqual(p.tools, { 1: { tool: 'turnRH' } });
});
