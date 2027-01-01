// Stored designs keep diameters, the model keeps radii: old drafts, saved parts and own shapes load and save unchanged.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalise, fromStored, toStored } from '../js/modules/design-common.js';
import { build, ownShape } from '../js/modules/design-shapes.js';

const ctx = { materials: ['al6061'], defaultMaterial: 'al6061' };
const load = (text) => normalise(fromStored(JSON.parse(text)), ctx);
// As the app wrote it before the model used radii
const DRAFT = '{"material":"al6061","partOff":true,"sections":[{"len":10,"d1":11.111,"d2":17.3,"shape":"convex"},'
  + '{"len":20,"d1":17.3,"d2":24,"shape":"spline","mids":[12.345,30.1]}],"bore":[{"len":8,"d1":9,"d2":9,"shape":"line"}],'
  + '"features":[{"type":"groove","side":"out","at":12,"width":3,"dia":10.5},{"type":"crossHole","at":25,"dia":3,"depth":4,"count":2},'
  + '{"type":"flats","at":0,"len":5,"sides":6,"across":9}]}';

test('an old draft or saved part loads into radii and saves to the same JSON', () => {
  const d = load(DRAFT);
  assert.equal(d.sections[0].r1, 11.111 / 2);
  assert.deepEqual(d.sections[1].midR, [12.345 / 2, 30.1 / 2]);
  assert.equal(d.features[0].floorR, 5.25);
  assert.equal(d.features[1].holeR, 1.5);
  assert.equal(d.features[2].across, 9);                 // a width across flats, not a diameter
  assert.ok(!/"(d1|d2|mids|dia)"/.test(JSON.stringify(d)), 'no diameter keys in the model');
  assert.equal(JSON.stringify(toStored(d)), DRAFT);
});

test('an own shape is stored in diameters and goes back in', () => {
  const d = load(DRAFT);
  const entry = ownShape(d, { kind: 'section', index: 1 });
  assert.deepEqual(entry.sections, [{ len: 20, d1: 17.3, d2: 24, shape: 'spline', mids: [12.345, 30.1] }]);
  assert.equal(entry.features[0].dia, 10.5);
  assert.equal(JSON.stringify(toStored(fromStored(entry))), JSON.stringify(entry));
  const r = build('own', entry, { ...d, features: [] }, { kind: 'section', index: 1 }, 'replace',
    { maxDiaMm: 65, maxLenMm: 250, groove: { bladesMm: [1, 2, 3], reachMm: 10 }, bore: { minDiaMm: 9, minFloorMm: 2, minWallMm: 1, maxReachMm: 60, reachPerDia: 4, fluteMaxMm: 60, fluteMinMm: 20, fluteDias: 8, drillMarginMm: 1 } });
  assert.ok(!/is not valid/.test(r.error ?? ''), r.error);
});

test('stored values that are not numbers are still refused, and radius keys are not accepted from storage', () => {
  for (const bad of ['"10"', 'null', '-1']) {
    assert.equal(load(`{"sections":[{"len":5,"d1":${bad},"d2":4,"shape":"line"}]}`), null, bad);
  }
  assert.equal(load('{"sections":[{"len":5,"r1":2,"r2":2,"shape":"line"}]}'), null);
});
