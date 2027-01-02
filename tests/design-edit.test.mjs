// The part designer's editing actions: every action on every starter keeps the part valid or says why not.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './texts.mjs';
import { readFileSync } from 'node:fs';
import * as E from '../js/modules/design-edit.js';
import { fromStored, toStored } from '../js/modules/design-common.js';
import { checkDesign } from '../js/modules/design-program.js';

const gcode = JSON.parse(readFileSync(new URL('../config/gcode.json', import.meta.url)));
const tools = JSON.parse(readFileSync(new URL('../config/tools.json', import.meta.url)));
const cfg = gcode.designProgram;
const limits = { maxDiaMm: cfg.maxBarDiaMm, maxLenMm: 250, bore: cfg.bore, groove: cfg.groove, mill: cfg.mill, live: tools.liveTools };
const sec = (len, d1, d2 = d1, shape = 'line') => ({ len, d1, d2, shape });
const design = (sections, features = [], bore = []) => fromStored({ material: 'al6061', partOff: false, sections, bore, features });
const STARTERS = E.STARTERS.map((s) => ({ ...s, design: fromStored(s.design) }));   // opened as the app does
const sel = (kind, index) => ({ kind, index });

// Result of an action: either an error string, or a design that passes checkDesign
function outcome(r, label) {
  if (r.error !== undefined) {
    assert.equal(typeof r.error, 'string', label);
    assert.ok(r.error.length > 0, label);
    return 'error';
  }
  assert.ok(r.design, label);
  assert.deepEqual(checkDesign(r.design, limits), [], `${label} left problems`);
  return 'ok';
}

test('the starters pass checkDesign and each has a plain id and label', () => {
  assert.deepEqual(STARTERS.map((s) => s.id), ['shaft', 'pin', 'bolt', 'nut', 'pulley', 'gear']);
  for (const s of STARTERS) {
    assert.ok(s.label);
    assert.deepEqual(checkDesign(s.design, limits), [], s.id);
  }
});

test('every action on every starter gives a valid part or an error', () => {
  const tally = {};
  const run = (name, r, label) => {
    const k = outcome(r, label);
    tally[name] ??= { ok: 0, error: 0 };
    tally[name][k] += 1;
  };
  for (const { id, design: d } of STARTERS) {
    const T = d.sections.reduce((t, s) => t + s.len, 0);
    d.sections.forEach((s, i) => {
      for (const side of ['before', 'after']) run('insert', E.insert(d, sel('section', i), side, limits), `${id} insert ${side} ${i}`);
      run('duplicate', E.duplicate(d, sel('section', i), limits), `${id} duplicate ${i}`);
      run('remove', E.remove(d, sel('section', i), limits), `${id} remove ${i}`);
      run('resize len', E.resize(d, sel('section', i), { len: s.len + 2 }, limits), `${id} resize len ${i}`);
      run('resize d2', E.resize(d, sel('section', i), { r2: s.r2 + 0.5 }, limits), `${id} resize d2 ${i}`);
      run('toNeck', E.toNeck(d, sel('section', i), limits), `${id} toNeck ${i}`);
      for (const type of ['groove', 'thread', 'flats', 'slot', 'crossHole', 'gear']) {
        run(`add ${type}`, E.addFeature(d, sel('section', i), type, limits), `${id} add ${type} to ${i}`);
      }
    });
    (d.bore ?? []).forEach((b, j) => {
      for (const side of ['before', 'after']) run('bore insert', E.insert(d, sel('bore', j), side, limits), `${id} bore insert ${side} ${j}`);
      run('bore duplicate', E.duplicate(d, sel('bore', j), limits), `${id} bore duplicate ${j}`);
      run('bore remove', E.remove(d, sel('bore', j), limits), `${id} bore remove ${j}`);
      run('bore resize', E.resize(d, sel('bore', j), { r1: b.r1 - 0.5, r2: b.r2 - 0.5 }, limits), `${id} bore resize ${j}`);
    });
    (d.features ?? []).forEach((f, k) => {
      run('setFeature', E.setFeature(d, k, { at: f.at + 1 }, limits), `${id} setFeature ${k}`);
    });
    run('flip', E.flip(d, limits), `${id} flip`);
    run('addBore', E.addBore(d, limits), `${id} addBore`);
    assert.ok(T > 0);
  }
  // Something must work on every starter, not just fail safely
  assert.ok(tally.insert.ok > 0 && tally.duplicate.ok > 0 && tally.remove.ok > 0 && tally['add thread'].ok > 0, JSON.stringify(tally));
});

test('an insert takes the neighbouring diameters, and at the ends a little more or less', () => {
  const d = design([sec(10, 12), sec(10, 20)]);
  const mid = E.insert(d, sel('section', 1), 'before', limits).design;
  assert.deepEqual(toStored(mid).sections[1], { len: 10, d1: 12, d2: 20, shape: 'line' });
  const free = E.insert(d, sel('section', 0), 'before', limits);
  assert.deepEqual(toStored(free.design).sections[0], { len: 10, d1: 10, d2: 12, shape: 'line' });
  assert.deepEqual(free.selection, sel('section', 0));
  const chuck = E.insert(d, sel('section', 1), 'after', limits).design;
  assert.deepEqual(toStored(chuck).sections[2], { len: 10, d1: 20, d2: 22, shape: 'line' });
});

test('features on the chuck side move with the section; a feature across the edit blocks it', () => {
  const d = design([sec(10, 12), sec(10, 20)], [{ type: 'groove', side: 'out', at: 12, width: 4, dia: 14 }]);
  const r = E.insert(d, sel('section', 0), 'before', limits);
  assert.equal(r.design.features[0].at, 22);
  const cross = design([sec(10, 12), sec(10, 20)], [{ type: 'groove', side: 'out', at: 8, width: 4, dia: 10 }]);
  assert.match(E.insert(cross, sel('section', 1), 'before', limits).error, /crosses the section edge at 10 mm/);
});

test('removing a section takes the features wholly inside it, and moves the rest', () => {
  const d = design(
    [sec(10, 12), sec(10, 16), sec(10, 20)],
    [{ type: 'groove', side: 'out', at: 11, width: 3, dia: 10 }, { type: 'groove', side: 'out', at: 22, width: 3, dia: 16 }]
  );
  const r = E.remove(d, sel('section', 1), limits);
  assert.equal(r.error, undefined);
  assert.deepEqual(toStored(r.design).features, [{ type: 'groove', side: 'out', at: 12, width: 3, dia: 16 }]);
  assert.deepEqual(r.selection, sel('section', 1));
  assert.match(E.remove(design([sec(10, 12)]), sel('section', 0), limits).error, /needs one section/);
});

test('a through bore stays through when the length changes', () => {
  const nut = STARTERS.find((s) => s.id === 'nut').design;
  // The nut's flats end at 13 mm, so a longer nut is refused until the flats are moved (that is the clash check)
  assert.match(E.resize(nut, sel('section', 0), { len: 16 }, limits).error, /flats|Flats|cutter/);
  const short = design([sec(4, 28)], [], [sec(4, 14)]);
  const longer = E.resize(short, sel('section', 0), { len: 8 }, limits);
  assert.equal(longer.error, undefined);
  assert.equal(longer.design.bore.reduce((t, s) => t + s.len, 0), 8);
  // A 20 mm bore is past the 8 mm drill's flutes, so that is refused rather than made
  assert.match(E.resize(design([sec(4, 28)], [], [sec(4, 14)]), sel('section', 0), { len: 20 }, limits).error, /drill reaches/);
  const added = E.insert(short, sel('section', 0), 'after', limits);
  assert.equal(added.design.bore.reduce((t, s) => t + s.len, 0), 14);
  assert.equal(added.design.sections.reduce((t, s) => t + s.len, 0), 14);
});

test('a blind bore keeps its depth when the part changes length', () => {
  const d = design([sec(30, 20)], [], [sec(10, 12)]);
  const r = E.resize(d, sel('section', 0), { len: 40 }, limits);
  assert.equal(r.design.bore[0].len, 10);
});

test('toNeck turns a too-small section into the previous diameter and a groove', () => {
  const d = design([sec(10, 20), sec(10, 12)]);
  const r = E.toNeck(d, sel('section', 1), limits);
  assert.equal(r.error, undefined);
  assert.deepEqual(toStored(r.design).sections[1], { len: 10, d1: 20, d2: 20, shape: 'line' });
  assert.deepEqual(toStored(r.design).features, [{ type: 'groove', side: 'out', at: 10, width: 10, dia: 12 }]);
  assert.match(E.toNeck(design([sec(10, 12), sec(10, 20)]), sel('section', 1), limits).error, /needs no neck/);
  assert.match(E.toNeck(design([sec(2, 20), sec(2, 12)]), sel('section', 1), limits).error, /grooving blade/);
});

test('flip turns the part round: features mirror, and a pulley stays valid', () => {
  const pulley = STARTERS.find((s) => s.id === 'pulley').design;
  const r = E.flip(pulley, limits);
  assert.equal(r.error, undefined);
  assert.equal(r.design.features[0].at, 4);
  assert.deepEqual(toStored(r.design).bore, [sec(16, 12)]);
  // Depends on the writer's merge: the flipped shaft shrinks towards the chuck, which main's checkDesign refuses
  const shaft = E.flip(STARTERS.find((s) => s.id === 'shaft').design, limits);
  if (shaft.error) assert.match(shaft.error, /gets smaller towards the chuck/);
  else assert.deepEqual(toStored(shaft.design).sections.map((s) => s.d1), [20, 16, 12]);
});

test('a refused edit offers the obvious fix, and only fixes that check', () => {
  const d = design([sec(10, 20)], [{ type: 'groove', side: 'out', at: 2, width: 4, dia: 10 }]);
  const cap = E.resize(d, sel('section', 0), { r1: 100, r2: 100 }, limits);
  assert.match(cap.error, /too wide/);
  assert.equal(cap.fixes.length, 1);
  assert.match(cap.fixes[0].label, /^Use 100$/);
  assert.deepEqual(checkDesign(cap.fixes[0].design, limits), []);
});

test('flip refuses a blind bore, with the reason', () => {
  const d = design([sec(20, 30)], [], [sec(10, 12)]);
  assert.match(E.flip(d, limits).error, /stops inside/);
});

test('addFeature: a thread fills the section and gets a run-out groove when it needs one', () => {
  const d = design([sec(15, 12), sec(30, 16)]);
  const r = E.addFeature(d, sel('section', 0), 'thread', limits);
  assert.equal(r.error, undefined);
  assert.equal(r.selection.kind, 'feature');
  assert.equal(r.design.features[r.selection.index].type, 'thread');
  assert.ok(r.design.features.some((f) => f.type === 'groove'));
  assert.match(E.addFeature(design([sec(2, 10), sec(10, 12)]), sel('section', 0), 'thread', limits).error, /Cannot add a thread to section 1/);
});

test('addFeature: a gear needs the section to be the gear blank', () => {
  const r = E.addFeature(design([sec(10, 14)]), sel('section', 0), 'gear', limits);
  assert.equal(r.error, undefined);
  assert.equal(r.design.features[0].type, 'gear');
  assert.match(E.addFeature(design([sec(10, 20.3)]), sel('section', 0), 'gear', limits).error, /Cannot add a gear/);
});

test('addBore: a bore that passes the checks, and only one bore per part', () => {
  const pulley = design([sec(16, 30)]);
  const r = E.addBore(pulley, limits);
  assert.equal(r.error, undefined);
  assert.deepEqual(r.selection, sel('bore', 0));
  assert.match(E.addBore(r.design, limits).error, /already has a hole/);
});

test('insert and remove work on bore sections too; a bore grown past the part is refused', () => {
  const tight = design([sec(10, 30)], [], [sec(4, 16)]);
  assert.match(E.insert(tight, sel('bore', 0), 'after', limits).error, /deep/);
  const grown = E.insert(design([sec(30, 30)], [], [sec(4, 16)]), sel('bore', 0), 'after', limits);
  assert.equal(grown.error, undefined);
  assert.equal(grown.design.bore.length, 2);
  assert.equal(grown.design.bore[1].r1, 8);
  const d = design([sec(20, 30)], [], [sec(6, 16), sec(6, 12)]);
  const removed = E.remove(d, sel('bore', 1), limits);
  assert.deepEqual(toStored(removed.design).bore, [sec(6, 16)]);
});

test('selectionAt: feature first, then bore inside its wall, then section', () => {
  const d = design([sec(20, 20)], [{ type: 'groove', side: 'out', at: 15, width: 3, dia: 14 }], [sec(20, 10)]);
  assert.deepEqual(E.selectionAt(d, 5, 3), sel('bore', 0));
  assert.deepEqual(E.selectionAt(d, 5, 8), sel('section', 0));
  assert.deepEqual(E.selectionAt(d, 16, 3), sel('feature', 0));
  assert.equal(E.selectionAt(d, 25, 0), null);
});

test('createHistory: one entry per push, identical pushes ignored, capped at 100', () => {
  const a = design([sec(10, 10)]);
  const b = design([sec(11, 10)]);
  const h = E.createHistory(a);
  assert.equal(h.canUndo(), false);
  h.push(a);
  assert.equal(h.canUndo(), false);
  h.push(b);
  assert.deepEqual(h.current(), b);
  assert.deepEqual(h.undo(), a);
  assert.equal(h.canRedo(), true);
  assert.deepEqual(h.redo(), b);
  for (let i = 0; i < 150; i++) h.push(design([sec(10 + i, 10)]));
  let steps = 0;
  while (h.canUndo()) { h.undo(); steps++; }
  assert.equal(steps, 99);
});

test('a bore message names its bore section', () => {
  const messages = checkDesign(design([sec(30, 20)], [], [sec(10, 12), sec(10, 14)]), limits)
    .filter((p) => p.bore !== undefined);
  assert.deepEqual(messages.map((p) => p.bore), [1]);
  assert.match(messages[0].message, /^Hole section 2 gets wider/);
});

test('move swaps a section with its neighbour; a feature goes with the section it is in', () => {
  const d = design([sec(10, 12), sec(10, 16)], [
    { type: 'groove', side: 'out', at: 2, width: 3, dia: 10 },
    { type: 'groove', side: 'out', at: 12, width: 3, dia: 12 }
  ]);
  const r = E.move(d, sel('section', 1), -1, limits);
  assert.equal(r.error, undefined);
  assert.deepEqual(toStored(r.design).sections, [sec(10, 16), sec(10, 12)]);
  assert.deepEqual(r.design.features.map((f) => f.at), [12, 2]);
  assert.deepEqual(r.selection, sel('section', 0));
});

test('move refuses a feature across the two sections, and the ends of the list', () => {
  const d = design([sec(10, 12), sec(10, 16)], [{ type: 'groove', side: 'out', at: 8, width: 4, dia: 10 }]);
  assert.match(E.move(d, sel('section', 1), -1, limits).error, /crosses the section edge/);
  assert.match(E.move(d, sel('section', 0), -1, limits).error, /free end/);
  assert.match(E.move(d, sel('section', 1), 1, limits).error, /chuck end/);
});

test('a move that adds a checkDesign problem is still made', () => {
  // The 13 mm section moved to the free end puts the 12 mm bore's wall under 1.5 mm
  const d = design([sec(10, 20), sec(10, 13)], [], [sec(8, 12)]);
  const r = E.move(d, sel('section', 1), -1, limits);
  assert.equal(r.error, undefined);
  assert.deepEqual(toStored(r.design).sections[0], sec(10, 13));
  assert.ok(checkDesign(r.design, limits).length > 0);
  assert.deepEqual(r.selection, sel('section', 0));
});

test('move works on bore sections; a bore move that breaks a rule is refused', () => {
  const same = design([sec(30, 20)], [], [sec(10, 12), sec(6, 12)]);
  const r = E.move(same, sel('bore', 0), 1, limits);
  assert.equal(outcome(r, 'bore move'), 'ok');
  assert.deepEqual(toStored(r.design).bore, [sec(6, 12), sec(10, 12)]);
  assert.deepEqual(r.selection, sel('bore', 1));
  const wider = design([sec(30, 20)], [], [sec(6, 14), sec(6, 12)]);
  assert.match(E.move(wider, sel('bore', 1), -1, limits).error, /^Cannot move\. /);
});

test('resize with keep: a checkDesign problem stays on the card; a feature crossing still refuses', () => {
  const d = design([sec(10, 20)], [{ type: 'groove', side: 'out', at: 2, width: 4, dia: 10 }]);
  const kept = E.resize(d, sel('section', 0), { r1: 100, r2: 100 }, limits, true);
  assert.equal(kept.error, undefined);
  assert.equal(kept.design.sections[0].r1, 100);
  assert.deepEqual(kept.selection, sel('section', 0));
  assert.match(E.resize(d, sel('section', 0), { len: 0 }, limits, true).error, /more than 0/);
  const cross = design([sec(10, 20), sec(10, 20)], [{ type: 'groove', side: 'out', at: 8, width: 4, dia: 10 }]);
  assert.match(E.resize(cross, sel('section', 0), { len: 20 }, limits, true).error, /crosses/);
});

test('a part added behind a through hole too deep to follow leaves the hole as it was', () => {
  const pulley = STARTERS.find((s) => s.id === 'pulley').design;
  const r = E.addSections(pulley, { kind: 'section', index: 0 }, 'after', [{ len: 10, r1: 17, r2: 17, shape: 'line' }], [], limits, 'Cannot add');
  assert.equal(r.error, undefined);
  assert.equal(r.design.sections.length, 2);
  assert.deepEqual(toStored(r.design).bore, toStored(pulley).bore);
});

test('a kept length never strands a feature past the end of its section', () => {
  const bolt = STARTERS.find((s) => s.id === 'bolt').design;
  const sel = { kind: 'section', index: 0 };
  assert.match(E.resize(bolt, sel, { len: 2 }, limits, true).error, /does not fit in 2 mm/);
  const r = E.resize(bolt, sel, { len: 25 }, limits, true);
  assert.equal(r.design.features.find((f) => f.type === 'flats').at, 25);
});

test('addHole: a hole on the default two-step part, a narrower step inside a wide one', () => {
  const d = design([sec(20, 10), sec(30, 16)]);
  const r = E.addHole(d, limits);
  assert.equal(r.error, undefined);
  assert.equal(r.selection.kind, 'bore');
  const wide = E.addHole(design([sec(30, 30)]), limits);
  assert.equal(wide.error, undefined);
  const two = E.addHole(wide.design, limits);
  assert.equal(two.design.bore.length, 2);
  assert.ok(two.design.bore[1].r1 < two.design.bore[0].r1);
});

test('Delete on a feature card removes that feature only', async () => {
  const { remove } = await import('../js/modules/design-edit.js');
  const design = { material: 'al6061', partOff: false, sections: [{ len: 30, r1: 10, r2: 10, shape: 'line' }], bore: [],
    features: [{ type: 'groove', at: 5, width: 2, floorR: 8, side: 'out' }, { type: 'groove', at: 15, width: 2, floorR: 8, side: 'out' }] };
  const r = remove(design, { kind: 'feature', index: 0 }, limits);
  assert.equal(r.error, undefined);
  assert.deepEqual(r.design.features.map((f) => f.at), [15]);
});

test('after undo a card stays open', () => {
  const sec = (n) => ({ sections: Array(n).fill({ len: 10, r1: 5, r2: 5 }), bore: [], features: [] });
  const s = (index) => ({ kind: 'section', index });
  // undo of an add (card 2 was added while card 1 was open): back to card 1
  assert.deepEqual(E.keepSelection(sec(3), sec(2), s(2), s(2), s(0)), s(0));
  // the user has since opened another card: it stays
  assert.deepEqual(E.keepSelection(sec(3), sec(2), s(1), s(2), s(0)), s(1));
  // nothing was open before the change, and the added card is gone: its neighbour
  assert.deepEqual(E.keepSelection(sec(3), sec(2), s(2), s(2), null), s(1));
  // a feature that is gone: the section it was on
  const withF = { ...sec(2), features: [{ type: 'groove', at: 12, width: 2 }] };
  assert.deepEqual(E.keepSelection(withF, sec(2), { kind: 'feature', index: 0 }, undefined, undefined), s(1));
  // the card was closed by a delete: undo opens the one that was open before
  assert.deepEqual(E.keepSelection(sec(2), sec(3), null, null, s(0)), s(0));
});
