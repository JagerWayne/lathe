import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { nextGrit, isPrepared, sandSlice, sandRadius, level, progress, advice } from '../js/sim/sanding.js';
import { serializeProject, parseProject } from '../js/modules/export.js';

const cfg = JSON.parse(readFileSync(new URL('../config/physics.json', import.meta.url))).sanding;
const [G80, G180, G400, G1200, WAX] = cfg.grits.map((_, k) => k);

const run = (k, rough, mark = 0) => {
  let s = { rough, mark };
  for (let n = 0; n < 200; n++) s = sandSlice(cfg, k, s.rough, s.mark, 0.05);
  return s;
};

test('in order, each grit reaches its finish and wax shines', () => {
  let s = { rough: 0.85, mark: 0 };
  for (const k of [G80, G180, G400, G1200, WAX]) {
    assert.equal(nextGrit(cfg, s.rough), k);
    s = run(k, s.rough, s.mark);
    assert.equal(s.mark, k + 1);
  }
  assert.ok(s.rough < 0.01);
  assert.equal(nextGrit(cfg, s.rough), -1);
});

test('a skipped grit stops short and does not count', () => {
  for (const k of [G180, G400, G1200]) {
    const s = run(k, 0.85);
    assert.equal(nextGrit(cfg, s.rough), G80);   // it cannot stand in for the coarse grit
    assert.equal(s.mark, 0);
    assert.ok(!isPrepared(cfg, k, s.rough));
  }
  assert.equal(run(WAX, 0.22).rough, 0.22);
});

test('never roughens when too fine; a coarser grit does scratch', () => {
  assert.equal(run(G180, 0.75).rough, 0.75);
  const s = run(G80, 0.08, 4);
  assert.ok(s.rough > 0.6);
  assert.equal(level(cfg, s.rough, s.mark), 1);
  assert.equal(level(cfg, 0.85, 4), 0);   // re-cut
});

test('total removal is capped and the radius never grows', () => {
  const cap = cfg.maxRemovalMm / 20;
  assert.ok(cfg.maxRemovalMm >= 0.1 && cfg.maxRemovalMm <= 0.2);
  let r = 4, off = 0;
  for (let n = 0; n < 1000; n++) {
    const next = sandRadius(cfg, r, r - 0.01, off);
    off += r - next;
    r = next;
  }
  assert.ok(Math.abs(4 - r - cap) < 1e-9);
  assert.equal(sandRadius(cfg, 4, 4.5, 0), 4);
});

test('progress names the finest grit and its share', () => {
  assert.deepEqual(progress(cfg, [0, 0]), { top: -1, percent: 0 });
  assert.deepEqual(progress(cfg, [3, 3, 3, 1, 0]), { top: G400, percent: 60 });
});

test('sanding state is saved, and old saves still load', () => {
  const base = { outer: [1, 1], inner: [0, 0], length: 2 };
  const p = parseProject(serializeProject({ ...base, sandGrit: [3, 0], sandOff: [0.005, 0] }));
  assert.equal(p.sandGrit[0], 3);
  assert.ok(Math.abs(p.sandOff[0] - 0.005) < 1e-7);
  assert.equal(parseProject(serializeProject(base)).sandGrit, undefined);
});

test('the advice sends you back to the coarse grit the rest still needs', () => {
  assert.deepEqual(advice(cfg, G180, 18, 0.85), { next: G80 });
  assert.deepEqual(advice(cfg, G180, 18, 0.7), { keep: G180 });
  assert.deepEqual(advice(cfg, G180, 95, 0.85), { next: G400 });
  assert.deepEqual(advice(cfg, WAX, 100, 0), { next: null });
});
