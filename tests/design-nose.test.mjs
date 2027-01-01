// Part designer: nose compensation (G42 outside, G41 bore) on the finish passes. Every program must compile
// with no alarm, and the compensated centre path must stay clear of the part: its distance from the finished
// solid (the outside's running maximum, the bore, and the bar beyond the back face) is never below the nose radius.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './texts.mjs';
import { readFileSync } from 'node:fs';
import { compile } from '../js/gcode/interpreter.js';
import { designProgram, blankFor, BLANK } from '../js/modules/design-program.js';
import { profilePoints, radiusAt, lengthOf, fromStored } from '../js/modules/design-common.js';
import { STARTERS } from '../js/modules/design-edit.js';

const config = JSON.parse(readFileSync(new URL('../config/gcode.json', import.meta.url)));
const tools = JSON.parse(readFileSync(new URL('../config/tools.json', import.meta.url)));
const cfg = config.designProgram;
const limits = { maxDiaMm: cfg.maxBarDiaMm, maxLenMm: 200, groove: cfg.groove, bore: cfg.bore };
const R = 0.4;                     // the finish and boring tools' nose radius (config/gcode.json tools)
const TOL = 0.005;                 // mm: an arc is offset as chords (nose-comp.js), so its corners run up to the arc tolerance (0.002) off
const STEP = 0.02;                 // mm: grid of the solid and of the centre samples
const sec = (len, d1, d2, shape = 'line') => ({ len, d1, d2, shape });
const smooth = (len, d1, d2, mids) => ({ len, d1, d2, shape: 'spline', mids });
const design = (sections, bore = [], extra = {}) => fromStored({ material: 'al6061', partOff: false, sections, bore, features: [], ...extra });
const live = tools.liveTools;

/** The finished solid in (s, r): s mm from the free end, r radius. Returns an inside test and the boundary points. */
function solidOf(d) {
  const T = lengthOf(d.sections);
  const out = profilePoints({ sections: d.sections });
  const maxR = Math.max(...out.map((p) => p.r));                // a smooth section can be widest in the middle
  const Rb = maxR + BLANK.allowMm / 2;                         // the bar beyond the back face
  const bore = d.bore?.length ? profilePoints({ sections: d.bore }) : null;
  const depth = bore ? lengthOf(d.bore) : 0;
  const Smax = T + 30;
  const N = Math.round(Smax / STEP);
  const Ro = [];
  const Ri = [];
  let run = 0;
  for (let i = 0; i <= N; i++) {
    const s = i * STEP;
    if (s <= T + 1e-9) {
      run = Math.max(run, radiusAt(out, s) ?? 0);          // the finish leaves the running maximum (G70 / dips later)
      Ro.push(run);
    } else Ro.push(Rb);
    Ri.push(bore && s <= depth + 1e-9 ? radiusAt(bore, s) ?? 0 : 0);
  }
  // The outline as a polyline, cut into pieces of at most 0.02 mm so that a steep stretch is not sampled thinly
  const B = [];
  const densify = (poly) => poly.forEach((p, i) => {
    const q = poly[i + 1];
    if (!q) return B.push(p);
    const n = Math.max(1, Math.ceil(Math.hypot(q[0] - p[0], q[1] - p[1]) / 0.01));
    for (let j = 0; j < n; j++) B.push([p[0] + (q[0] - p[0]) * j / n, p[1] + (q[1] - p[1]) * j / n]);
  });
  densify(Ro.map((r, i) => [i * STEP, r]));
  densify(Ri.map((r, i) => [i * STEP, r]).filter((p, i) => Ri[i] > 0));
  for (let r = Ri[0]; r <= Ro[0] + 1e-9; r += STEP) B.push([0, r]);              // free-end face
  if (depth > 0 && depth < Smax) for (let r = 0; r <= Ri[Math.round(depth / STEP)] + 1e-9; r += STEP) B.push([depth, r]);
  const iT = Math.round(T / STEP);
  for (let r = Ro[iT]; r <= Rb + 1e-9; r += STEP) B.push([T, r]);                // back face
  const inside = (s, r) => {
    const i = Math.round(s / STEP);
    if (s < 0 || i > N) return false;
    return r >= Ri[i] - 1e-9 && r <= Ro[i] + 1e-9;
  };
  return { inside, B };
}

/** Gouge problems of the compensated centre paths: [{s, r, why}], empty when the nose stays clear. */
function gouges(steps, d) {
  const { inside, B } = solidOf(d);
  const found = [];
  for (const step of steps) {
    if (!step.centre?.length) continue;
    const pts = step.centre;
    for (let k = 0; k < pts.length; k++) {
      const a = pts[k];
      const b = pts[k + 1] ?? pts[k];
      const sa = { s: -a.z, r: a.x / 2 };
      const sb = { s: -b.z, r: b.x / 2 };
      const n = Math.max(1, Math.ceil(Math.hypot(sb.s - sa.s, sb.r - sa.r) / STEP));
      for (let j = 0; j <= n; j++) {
        const s = sa.s + (sb.s - sa.s) * j / n;
        const r = sa.r + (sb.r - sa.r) * j / n;
        if (inside(s, r)) {
          found.push({ s: +s.toFixed(3), r: +r.toFixed(3), why: 'inside the part', line: step.line });
          continue;
        }
        let best = Infinity;
        for (const [bs, br] of B) best = Math.min(best, Math.hypot(s - bs, r - br));
        if (best < R - TOL) found.push({ s: +s.toFixed(3), r: +r.toFixed(3), why: `${best.toFixed(3)} mm from the part`, line: step.line });
      }
    }
  }
  return found;
}

/** Compile the design's program as the app does: its own bar, the machine's toolpost. */
function build(d, toolpost = 'front') {
  const p = designProgram(d, { tools: config.tools, cfg, faceZ: config.facingAllowanceMm, live, toolpost });
  const b = blankFor(d, limits);
  const r = compile(p.text, { ...config, tools: { ...config.tools, ...p.toolsToAdd }, workOffsets: { G54: { x: 0, z: b.lenMm - config.facingAllowanceMm } }, start: { x: 150, z: 50 }, toolpost });
  return { p, r };
}

const CASES = {
  steppedShaft: design([sec(10, 16, 16), sec(15, 24, 24), sec(10, 30, 30)]),
  taper: design([sec(20, 12, 24)]),
  convexArc: design([sec(10, 4, 24, 'convex')]),
  concaveArc: design([sec(12, 10, 30, 'concave')]),
  roundNose: design([sec(6, 0, 16, 'convex'), sec(14, 16, 16)]),
  tinyPart: design([sec(3, 6, 6)]),
  ball: design([sec(6, 6, 6), sec(7, 6, 20, 'convex'), sec(7, 20, 6, 'convex'), sec(6, 6, 6)]),
  doubleTaper: design([sec(10, 10, 20), sec(10, 20, 10), sec(10, 10, 20)]),
  neck: design([sec(20, 20, 20), sec(10, 12, 12), sec(10, 20, 20)]),
  partOffSteps: design([sec(10, 16, 16), sec(15, 24, 24), sec(10, 30, 30)], [], { partOff: true }),
  boredStep: design([sec(30, 20, 20)], [sec(10, 12, 12), sec(6, 10, 10)]),
  boredThrough: design([sec(19, 19, 19)], [sec(19, 12, 12)]),
  boredConvex: design([sec(30, 20, 20)], [sec(10, 14, 12, 'convex')]),
  boredDrillOnly: design([sec(30, 20, 20)], [sec(12, 8, 8)]),
  threadedGrooved: design([sec(30, 24, 24)], [], { features: [{ type: 'thread', side: 'out', at: 0, len: 20, pitch: 2 }, { type: 'groove', side: 'out', at: 20, width: 3, dia: 20.5 }] }),
  boredPartOff: design([sec(30, 20, 20)], [sec(10, 12, 12), sec(6, 10, 10)], { partOff: true }),
  smoothBulge1: design([sec(6, 12, 12), smooth(20, 12, 12, [24]), sec(8, 24, 24)]),
  smoothBulge2: design([sec(6, 12, 12), smooth(24, 12, 16, [24, 22]), sec(8, 24, 24)]),
  smoothWaist1: design([sec(6, 22, 22), smooth(20, 22, 22, [12]), sec(8, 24, 24)]),
  smoothWaist2: design([sec(6, 22, 22), smooth(24, 22, 22, [14, 13]), sec(8, 24, 24)]),
};

for (const [name, d] of Object.entries(CASES)) {
  test(`${name}: compensated program compiles with no alarm, and its centre path clears the part`, () => {
    const { p, r } = build(d);
    assert.deepEqual(r.alarms, [], JSON.stringify(r.alarms));
    assert.ok(!p.warnings.some((w) => /Nose radius correction is off/.test(w)), p.warnings.join(' | '));
    assert.ok(p.text.includes('G42') || p.text.includes('G41'), 'the program uses nose compensation');
    assert.deepEqual(gouges(r.steps, d).slice(0, 5), []);
  });
}

for (const s of STARTERS.map((x) => ({ id: x.id, design: fromStored(x.design) }))) {
  test(`starter ${s.id}: compiles with no alarm and no gouge`, () => {
    const { p, r } = build(s.design);
    assert.deepEqual(r.alarms, [], JSON.stringify(r.alarms));
    assert.ok(!p.warnings.some((w) => /Nose radius correction is off/.test(w)), p.warnings.join(' | '));
    assert.deepEqual(gouges(r.steps, s.design).slice(0, 5), []);
  });
}

test('rear toolpost: the same finish passes use the other code, and still clear the part', () => {
  const { p, r } = build(CASES.boredStep, 'rear');
  assert.deepEqual(r.alarms, []);
  assert.match(p.text, /G41 G00 X[\d.-]+ Z2\.000\n/);     // outside on G41 at the rear
  assert.match(p.text, /G42 G00 X[\d.-]+ Z2\.000\n/);     // bore on G42 at the rear
  assert.deepEqual(gouges(r.steps, CASES.boredStep).slice(0, 5), []);
});

/** The program with a tool table of the caller's choosing: its warnings and its interpreter alarms. */
function buildWith(d, toolTable) {
  const p = designProgram(d, { tools: toolTable, cfg, faceZ: config.facingAllowanceMm, live, toolpost: 'front' });
  const b = blankFor(d, limits);
  const r = compile(p.text, { ...config, tools: { ...toolTable, ...p.toolsToAdd }, workOffsets: { G54: { x: 0, z: b.lenMm - config.facingAllowanceMm } }, start: { x: 150, z: 50 } });
  return { p, r };
}

test('a path the nose cannot cut is written without compensation, with a warning, and still runs', () => {
  // A tool tip outside 0 to 9 is an alarm only under compensation: the outside (finish, station 2) falls back
  const bad = { ...config.tools, 2: { ...config.tools[2], tip: 12 } };
  const { p, r } = buildWith(CASES.boredStep, bad);
  assert.deepEqual(r.alarms, []);
  assert.ok(p.text.length > 0, 'a program is still written');
  assert.ok(p.warnings.includes('Nose radius correction is off for the outside: Tool tip 12 must be 0 to 9. Check small curves and slopes.'), p.warnings.join(' | '));
  assert.ok(!/G42 G00/.test(p.text), 'no outside approach on G42');
  assert.ok(/G41 G00/.test(p.text), 'the bore keeps its compensation');
  assert.deepEqual(gouges(r.steps, CASES.boredStep).slice(0, 5), []);
});

test('when both the outside and the bore fail, both fall back and the warning names both', () => {
  const bad = { ...config.tools, 2: { ...config.tools[2], tip: 12 }, 6: { ...config.tools[6], tip: 12 } };
  const { p, r } = buildWith(CASES.boredStep, bad);
  assert.deepEqual(r.alarms, []);
  assert.ok(p.warnings.some((w) => /^Nose radius correction is off for the outside and the hole: /.test(w)), p.warnings.join(' | '));
  assert.ok(!/G4[12] G00/.test(p.text));
});
