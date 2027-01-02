// Saved settings are checked before use, and a program the user wrote is told apart from samples.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SETTINGS_KEY, checkSettings, isOwnProgram, keepSetting, readSettings } from '../js/project/keep.js';

const MATERIALS = ['maple', 'brass'];

test('keeps valid settings and drops the rest', () => {
  const kept = checkSettings({ material: 'brass', pipMode: 'split', muted: true, workLight: false, droDiameterMode: 'yes' }, MATERIALS);
  assert.deepEqual(kept, { material: 'brass', pipMode: 'split', muted: true, workLight: false });
});

test('keeps the text size only when it is normal or large', () => {
  assert.deepEqual(checkSettings({ textSize: 'large' }, MATERIALS), { textSize: 'large' });
  assert.deepEqual(checkSettings({ textSize: 'huge' }, MATERIALS), {});
});

test('rejects unknown materials, modes and non-object storage', () => {
  assert.deepEqual(checkSettings({ material: 'gold', pipMode: 'huge' }, MATERIALS), {});
  assert.deepEqual(checkSettings(null, MATERIALS), {});
  assert.deepEqual(checkSettings(['brass'], MATERIALS), {});
  assert.deepEqual(checkSettings('brass', MATERIALS), {});
});

test('a sample or the New template is not the user\'s own program', () => {
  const sample = 'O0001\nG21\nM30';
  assert.equal(isOwnProgram(sample, [sample]), false);
  assert.equal(isOwnProgram('O0002\nG21\nM30\n', [sample]), true);
  assert.equal(isOwnProgram('   \n', [sample]), false);
  assert.equal(isOwnProgram('O0001\r\nG21\r\nM30', [sample]), false);
});

test('unreadable saved settings do not block later writes', () => {
  const store = new Map();
  globalThis.localStorage = {
    getItem: (k) => store.get(k) ?? null,
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k)
  };
  try {
    store.set(SETTINGS_KEY, '{not json');
    keepSetting('muted', true);
    assert.deepEqual(JSON.parse(store.get(SETTINGS_KEY)), { muted: true });
    keepSetting('pipMode', 'split');
    assert.deepEqual(readSettings(MATERIALS), { muted: true, pipMode: 'split' });
  } finally {
    delete globalThis.localStorage;
  }
});

test('keeps the vibration choice as a yes or no', () => {
  assert.deepEqual(checkSettings({ vibrate: false }, MATERIALS), { vibrate: false });
  assert.deepEqual(checkSettings({ vibrate: 'no' }, MATERIALS), {});
});

test('program file names carry the title from the O line', async () => {
  const { programFileName, titleSlug } = await import('../js/project/keep.js');
  assert.equal(programFileName('%\nO0007 (HEX NUT M16)\nG21\n%'), 'O0007-hex-nut-m16');
  assert.equal(programFileName('O0007\nG21'), 'O0007');
  assert.equal(programFileName('O0007 (***)\nG21'), 'O0007');   // only symbols: no trailing dash
  assert.equal(programFileName('G21 M30'), 'program');
  assert.equal(programFileName(`O1 (${'A'.repeat(90)})`), `O1-${'a'.repeat(60)}`);
  assert.equal(titleSlug('Ø28 × 60 Brass!'), 'ø28-60-brass');
});

test('finger control settings are kept only with the right type', () => {
  const good = { fingerOffset: false, fingerGapPx: 90, fineMove: true, straightLock: true, stopDiaMm: 12.5 };
  assert.deepEqual(checkSettings(good, []), good);
  assert.deepEqual(checkSettings({ fingerOffset: 1, fingerGapPx: '90', stopDiaMm: -1 }, []), {});
});

test('hand tool choices are kept only when they still exist and are in range', () => {
  const hand = { tools: ['skew'], grits: ['180'], width: { min: 2, max: 15 }, depth: { min: 0.5, max: 5 } };
  assert.deepEqual(checkSettings({ chisel: 'skew', grit: '180', handCut: false, chiselDepthMm: 2, chiselSize: { skew: 12, gone: 4 } }, MATERIALS, hand),
    { chisel: 'skew', grit: '180', handCut: false, chiselDepthMm: 2, chiselSize: { skew: 12 } });
  assert.deepEqual(checkSettings({ chisel: 'gone', grit: '9', handCut: 'no', chiselDepthMm: 99, chiselSize: 3 }, MATERIALS, hand), {});
});
