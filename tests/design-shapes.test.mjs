// The part designer's "+ Add" menu: every item on every starter, placed every way, gives a valid part or a plain error.
// Items marked MERGE below depend on checkDesign accepting diameters that shrink towards the chuck (the writer's work).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as S from '../js/modules/design-shapes.js';
import * as STD from '../js/modules/design-standards.js';
import { STARTERS as STORED } from '../js/modules/design-edit.js';
import { checkDesign } from '../js/modules/design-program.js';
import { profilePoints, arcOf, lengthOf, fromStored, toStored } from '../js/modules/design-common.js';

const gcode = JSON.parse(readFileSync(new URL('../config/gcode.json', import.meta.url)));
const tools = JSON.parse(readFileSync(new URL('../config/tools.json', import.meta.url)));
const cfg = gcode.designProgram;
const limits = { maxDiaMm: cfg.maxBarDiaMm, maxLenMm: 250, bore: cfg.bore, groove: cfg.groove, mill: cfg.mill, live: tools.liveTools };
const SHRINK = /gets smaller towards the chuck/;
const sel = (kind, index) => ({ kind, index });
const STARTERS = STORED.map((s) => ({ ...s, design: fromStored(s.design) }));   // opened as the app does
const values = (id, design, s) => Object.fromEntries(S.fields(id, design, s, limits).map((f) => [f.key, f.value]));

// Standard sizes for the tests only: put in when the standards table is still empty, and taken out again after
const FIXTURE = {
  THREADS: [{ id: 'M10', label: 'M10', dia: 10, pitch: 1.5, sides: ['out', 'in'], relief: { width: 3, dia: 7.5 }, bore: 8.5 }],
  GROOVES: [{ id: 'circlip-10', label: 'Circlip 10', kind: 'circlip', forDia: 10, width: 3, dia: 8 }],
  HEADS: [{ id: 'hex17', label: '17 mm hex', dia: 10, sides: 6, across: 17 }]
};
function withStandards(fn) {
  // Swap the real lists for fixed ones, so the tests do not move when a size is added
  const real = Object.fromEntries(Object.keys(FIXTURE).map((k) => [k, STD[k].splice(0, STD[k].length, ...FIXTURE[k])]));
  try {
    fn();
  } finally {
    for (const k of Object.keys(FIXTURE)) STD[k].splice(0, STD[k].length, ...real[k]);
  }
}

// Ids of every item the menu can show, plus the ones that appear once the standards have sizes
const ALL = [
  ...S.MENU.flatMap((g) => g.items),
  { id: 'thread', places: ['on'] }, { id: 'flats', places: ['on'] }
];
const placesOf = (it) => (it.places.includes('edge') ? ['start', 'end'] : it.places);
// Problems of the result, or the shrink message (MERGE): such a result is acceptable until the writer lands
const shrinkOnly = (r) => r.error !== undefined && SHRINK.test(r.error);

test('the menu groups its items; every item has a form and a label', () => {
  assert.deepEqual(S.MENU.map((g) => g.group), ['Shapes', 'Features', 'Edges']);
  for (const it of S.MENU.flatMap((g) => g.items)) {
    assert.ok(it.label, it.id);
    assert.ok(it.places.length, it.id);
  }
  assert.deepEqual(S.MENU[0].items.map((i) => i.id), ['cylinder', 'taper', 'rounded', 'ball', 'neck']);
});

test('every menu item on every starter, every selection and every place: a valid part or a plain error', () => {
  withStandards(() => {
    const tally = {};
    for (const { id: sid, design } of STARTERS) {
      const base = checkDesign(design, limits).length;
      assert.equal(base, 0, sid);
      const sels = [...design.sections.map((_, i) => sel('section', i)), ...design.features.map((_, k) => sel('feature', k))];
      for (const it of ALL) {
        for (const s of sels) {
          for (const place of placesOf(it)) {
            const r = S.build(it.id, values(it.id, design, s), design, s, place, limits);
            const key = `${it.id} ${place}`;
            tally[key] ??= { ok: 0, error: 0 };
            if (r.error !== undefined) {
              assert.equal(typeof r.error, 'string', `${sid} ${key} ${JSON.stringify(s)}`);
              assert.ok(r.error.length > 0);
              assert.ok(r.fixes === undefined || Array.isArray(r.fixes));
              tally[key].error += 1;
            } else {
              assert.deepEqual(checkDesign(r.design, limits), [], `${sid} ${key} ${JSON.stringify(s)}`);
              tally[key].ok += 1;
            }
          }
        }
      }
    }
    // Something must work on every starter for the main shapes and features, not just fail safely
    // (end edges step down towards the chuck: MERGE, see the test below)
    for (const key of ['cylinder before', 'cylinder after', 'cylinder replace', 'groove on', 'thread on', 'flats on', 'slot on', 'crossHole on', 'gear on', 'chamfer start', 'fillet start']) {
      assert.ok(tally[key]?.ok > 0, `${key} never works: ${JSON.stringify(tally[key])}`);
    }
  });
});

test('MERGE: taper, ball and neck build a valid part, or are refused only for shrinking', () => {
  const d = STARTERS.find((s) => s.id === 'shaft').design;
  const s = sel('section', 0);
  for (const id of ['taper', 'ball', 'neck', 'rounded']) {
    const r = S.build(id, values(id, d, s), d, s, 'after', limits);
    assert.ok(r.design ? checkDesign(r.design, limits).length === 0 : shrinkOnly(r), `${id}: ${r.error}`);
  }
});

test('a cylinder after a section moves the features on the chuck side, and selects the new section', () => {
  const d = fromStored({ material: 'al6061', partOff: false, bore: [], sections: [{ len: 10, d1: 12, d2: 12, shape: 'line' }, { len: 10, d1: 16, d2: 16, shape: 'line' }],
    features: [{ type: 'groove', side: 'out', at: 12, width: 4, dia: 10 }] });
  const r = S.build('cylinder', { len: 6, d1: 16, d2: 16 }, d, sel('section', 0), 'after', limits);
  assert.equal(r.error, undefined);
  assert.equal(r.design.sections.length, 3);
  assert.deepEqual(r.selection, sel('section', 1));
  assert.equal(r.design.features[0].at, 18);
});

test('a chamfer splits the end off: the length stays, the diameters step 45 degrees', () => {
  const d = fromStored({ material: 'al6061', partOff: false, bore: [], features: [], sections: [{ len: 10, d1: 20, d2: 20, shape: 'line' }] });
  const start = S.build('chamfer', { size: 1 }, d, sel('section', 0), 'start', limits);
  assert.equal(start.error, undefined);
  assert.deepEqual(toStored(start.design).sections.map((s) => [s.len, s.d1, s.d2]), [[1, 18, 20], [9, 20, 20]]);
  assert.deepEqual(start.selection, sel('section', 0));
  assert.match(S.build('chamfer', { size: 10 }, d, sel('section', 0), 'end', limits).error, /shorter than/);
  // MERGE: an end chamfer steps the diameter down towards the chuck, which main's checkDesign refuses
  const end = S.build('chamfer', { size: 2 }, d, sel('section', 0), 'end', limits);
  if (end.design) assert.deepEqual(toStored(end.design).sections.map((s) => [s.len, s.d1, s.d2]), [[8, 20, 20], [2, 20, 16]]);
  else assert.match(end.error, SHRINK);
});

test('a fillet is a quarter arc of its radius at the edge, and the profile runs through it', () => {
  const d = fromStored({ material: 'al6061', partOff: false, bore: [], features: [], sections: [{ len: 12, d1: 20, d2: 20, shape: 'line' }] });
  const r = S.build('fillet', { radius: 2 }, d, sel('section', 0), 'start', limits);
  assert.equal(r.error, undefined);
  const arc = r.design.sections[0];
  assert.equal(arc.shape, 'convex');
  const a = arcOf({ ...arc, s0: 0, s1: 2 });
  assert.ok(Math.abs(a.R - 2) < 1e-9, 'radius');
  assert.ok(Math.abs(a.c.s - 2) < 1e-9 && Math.abs(a.c.r - 8) < 1e-9, 'centre at (2, 8): the corner is rounded off');
  const pts = profilePoints(r.design);
  assert.ok(pts.every((p, i) => i === 0 || p.z >= pts[i - 1].z - 1e-9), 'monotonic along the part');
  assert.equal(lengthOf(r.design.sections), 12);
});

test('a repeat copies the groove evenly along the part, one step', () => {
  const d = fromStored({ material: 'al6061', partOff: false, bore: [], sections: [{ len: 40, d1: 20, d2: 20, shape: 'line' }],
    features: [{ type: 'groove', side: 'out', at: 4, width: 3, dia: 14 }] });
  const r = S.build('repeat', { count: 4, pitch: 8 }, d, sel('feature', 0), 'on', limits);
  assert.equal(r.error, undefined);
  assert.deepEqual(r.design.features.map((f) => f.at), [4, 12, 20, 28]);
  assert.deepEqual(r.selection, sel('feature', 0));
  assert.match(S.build('repeat', { count: 3, pitch: 5 }, d, sel('section', 0), 'on', limits).error, /groove or side hole/);
});

test('a slot or cross hole with a count is evenly spaced by the program, and a gear goes on the blank', () => {
  const d = fromStored({ material: 'al6061', partOff: false, bore: [], sections: [{ len: 20, d1: 30, d2: 30, shape: 'line' }], features: [] });
  const hole = S.build('crossHole', values('crossHole', d, sel('section', 0)), d, sel('section', 0), 'on', limits);
  assert.equal(hole.error, undefined);
  assert.equal(hole.design.features[0].type, 'crossHole');
  assert.equal(hole.design.features[0].at, 10);
});

test('a saved shape goes back in with its features at the right place', () => {
  const d = fromStored({ material: 'al6061', partOff: false, bore: [], sections: [{ len: 10, d1: 12, d2: 12, shape: 'line' }, { len: 10, d1: 16, d2: 16, shape: 'line' }],
    features: [{ type: 'groove', side: 'out', at: 12, width: 4, dia: 10 }] });
  const entry = S.ownShape(d, sel('section', 1));
  assert.deepEqual(entry.sections, [{ len: 10, d1: 16, d2: 16, shape: 'line' }]);
  assert.deepEqual(entry.features, [{ type: 'groove', side: 'out', at: 2, width: 4, dia: 10 }]);
  const r = S.build('own', entry, d, sel('section', 0), 'after', limits);
  assert.equal(r.error, undefined);
  assert.equal(r.design.sections.length, 3);
  assert.equal(r.design.features[0].at, 22);   // the groove on the chuck side moved with the section
  assert.deepEqual(toStored(r.design).features[1], { type: 'groove', side: 'out', at: 12, width: 4, dia: 10 });
  assert.equal(S.ownShape(d, sel('bore', 0)), null);
  assert.match(S.build('own', { sections: [{ len: -1, d1: 1, d2: 1, shape: 'line' }] }, d, sel('section', 0), 'after', limits).error, /not valid/);
});

test('a refused edit offers fixes that check', () => {
  const d = fromStored({ material: 'al6061', partOff: false, bore: [], sections: [{ len: 20, d1: 20, d2: 20, shape: 'line' }], features: [] });
  const r = S.build('groove', { preset: 'custom', offset: 2, width: 3, dia: 25 }, d, sel('section', 0), 'on', limits);
  assert.match(r.error, /nothing to cut/);
  assert.equal(r.fixes.length, 1);
  assert.equal(r.fixes[0].label, 'Remove the groove');
  const bad = { ...d, features: fromStored({ features: [{ type: 'groove', side: 'out', at: 2, width: 0.5, dia: 10 }] }).features };
  const f = S.fixes(bad, { feature: 0, message: 'Groove 1: 0.5 mm is narrower' }, limits);
  assert.equal(f[0].label, 'Remove the groove');
  assert.equal(checkDesign(f[0].design, limits).length, 0);
});

test('the thread menu item: the section takes the size, and the thread and relief groove go in', () => {
  withStandards(() => {
    const d = fromStored({ material: 'al6061', partOff: false, bore: [], sections: [{ len: 20, d1: 16, d2: 16, shape: 'line' }], features: [] });
    const r = S.build('thread', { size: 'M10', len: 12 }, d, sel('section', 0), 'on', limits);
    assert.equal(r.error, undefined, r.error);
    assert.deepEqual(toStored(r.design).sections[0], { len: 20, d1: 10, d2: 10, shape: 'line' });
    assert.deepEqual(r.design.features.map((f) => f.type), ['thread', 'groove']);
    assert.equal(r.design.features[1].at, 12);
    assert.match(S.build('thread', { size: 'M10', len: 19 }, d, sel('section', 0), 'on', limits).error, /need 22/);
  });
});

test('the groove and flats menu items use the standards and check sizes', () => {
  withStandards(() => {
    const d = fromStored({ material: 'al6061', partOff: false, bore: [], sections: [{ len: 20, d1: 24, d2: 24, shape: 'line' }], features: [] });
    const g = S.fields('groove', d, sel('section', 0), limits);
    assert.equal(g.find((f) => f.key === 'preset').value, 'circlip-10');
    const r = S.build('flats', { head: 'hex17', offset: 0, len: 20 }, d, sel('section', 0), 'on', limits);
    assert.equal(r.error, undefined, r.error);
    assert.deepEqual(r.design.features[0], { type: 'flats', at: 0, len: 20, sides: 6, across: 17 });
  });
});

test('a shrinking edit offers the neck with a groove as its fix', () => {
  const d = fromStored({ material: 'al6061', partOff: false, bore: [], features: [], sections: [{ len: 10, d1: 20, d2: 20, shape: 'line' }, { len: 10, d1: 20, d2: 20, shape: 'line' }] });
  const r = S.build('cylinder', { len: 10, d1: 12, d2: 12 }, d, sel('section', 0), 'after', limits);
  if (!r.error) return;   // on a merged checkDesign that shrink is fine and needs no fix
  assert.match(r.error, SHRINK);
  const neck = r.fixes.find((f) => /neck with a groove/.test(f.label));
  assert.ok(neck, JSON.stringify(r.fixes.map((f) => f.label)));
  assert.deepEqual(checkDesign(neck.design, limits), []);
});

test('a menu item refused by its place or by a bad value says why', () => {
  const d = STARTERS[0].design;
  assert.match(S.build('thread', {}, d, sel('section', 0), 'before', limits).error, /cannot go before/);
  assert.match(S.build('cylinder', { len: -2, d1: 4, d2: 4 }, d, sel('section', 0), 'after', limits).error, /at least/);
  assert.match(S.build('cylinder', { len: 'x', d1: 4, d2: 4 }, d, sel('section', 0), 'after', limits).error, /number/);
  assert.match(S.build('cylinder', { len: 4, d1: 4, d2: 4 }, d, sel('bore', 0), 'after', limits).error, /Select a section/);
});

test("a chamfer or fillet may not cut below the shoulder beside it", () => {
  const part = (sections) => fromStored({ material: "al6061", partOff: false, sections, bore: [], features: [] });
  const shoulder = part([{ len: 10, d1: 20, d2: 20, shape: "line" }, { len: 10, d1: 10, d2: 10, shape: "line" }]);
  const flush = part([{ len: 10, d1: 20, d2: 20, shape: "line" }, { len: 10, d1: 20, d2: 20, shape: "line" }]);
  for (const [id, key] of [["chamfer", "size"], ["fillet", "radius"]]) {
    const ok = S.build(id, { [key]: 5 }, shoulder, sel("section", 0), "end", limits);
    assert.equal(ok.error, undefined, id);
    assert.equal(checkDesign(ok.design, limits).length, 0, id);
    const deep = S.build(id, { [key]: 6 }, shoulder, sel("section", 0), "end", limits);
    assert.match(deep.error, new RegExp(id + " \\(6 mm\\) is deeper than the step beside it: section 2 is 10 mm across there, so the " + id + " can be at most 5 mm"));
    assert.equal(S.build(id, { [key]: 6 }, flush, sel("section", 0), "end", limits).error, undefined, id + " with no shoulder");
  }
});
