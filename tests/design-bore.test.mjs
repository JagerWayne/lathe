// The part designer's bores: the checks, the drill's overrun, and the program the app's interpreter runs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { compile } from '../js/gcode/interpreter.js';
import { check, overrunMm, DRILL_SIZES } from '../js/modules/design-bore.js';
import { designProgram, blankFor } from '../js/modules/design-program.js';
import { radiusAt, profilePoints, fromStored } from '../js/modules/design-common.js';

const config = JSON.parse(readFileSync(new URL('../config/gcode.json', import.meta.url)));
const tools = JSON.parse(readFileSync(new URL('../config/tools.json', import.meta.url)));
const cfg = config.designProgram;
const limits = { maxDiaMm: cfg.maxBarDiaMm, maxLenMm: 200, bore: cfg.bore };
const sec = (len, d1, d2, shape = 'line') => ({ len, d1, d2, shape });
const design = (sections, bore, extra = {}) => fromStored({ material: 'brass', partOff: false, sections, bore, ...extra });
const points = (sections) => profilePoints(fromStored({ sections })).map((p) => ({ z: p.z, d: 2 * p.r }));
const messages = (d) => check(d, limits).map((p) => p.message);

test('a blind bore and a through bore pass the checks', () => {
  assert.deepEqual(messages(design([sec(30, 20, 20)], [sec(10, 12, 12), sec(6, 10, 10)])), []);   // blind, stepped
  assert.deepEqual(messages(design([sec(19, 19, 19)], [sec(19, 12, 12)])), []);                    // through
  assert.deepEqual(messages(design([sec(30, 20, 20)], [sec(10, 14, 12, 'convex')])), []);
  assert.deepEqual(check(design([sec(30, 20, 20)], []), limits), []);
  assert.deepEqual(check(design([sec(30, 20, 20)], undefined), limits), []);
});

test('the checks name the rule that fails, each as {section, feature, message} starting "Bore:"', () => {
  const wider = check(design([sec(30, 20, 20)], [sec(10, 12, 12), sec(5, 14, 14)]), limits);
  assert.deepEqual(wider, [{ section: null, feature: null, bore: 1, message: wider[0].message }]);
  assert.match(wider[0].message, /^Bore: section 2: the bore gets wider going in/);
  assert.match(messages(design([sec(30, 20, 20)], [sec(10, 10, 12)]))[0], /gets wider going in/);
  assert.match(messages(design([sec(30, 20, 20)], [sec(10, 4.5, 4.5)]))[0], /^Bore: the smallest bore is 4\.5 mm; the boring bar cuts from 9 mm/);
  assert.match(messages(design([sec(30, 20, 20)], [sec(35, 12, 12)]))[0], /^Bore: the bore is 35 mm deep; the part is 30 mm long/);
  assert.match(messages(design([sec(50, 20, 20)], [sec(42, 10, 10)]))[0], /boring bar reaches 40 mm at 10 mm across/);
  assert.match(messages(design([sec(30, 20, 20)], [sec(29, 12, 12)]))[0], /leaves 1 mm at the back face/);
  assert.match(messages(design([sec(30, 20, 20)], [sec(20, 18, 18)]))[0], /the wall is 1 mm thick at 0 mm.*keep at least 1.5 mm/);
  assert.match(messages(design([sec(30, 20, 20)], [sec(10, 0, 0)]))[0], /^Bore: section 1: give it a diameter/);
});

test('the drill flutes limit the depth: 8 mm drill, 24 mm of flute, 2 mm kept to spare', () => {
  assert.deepEqual(messages(design([sec(40, 20, 20)], [sec(19, 12, 12)])), []);            // hole 21.4 mm
  assert.match(messages(design([sec(40, 20, 20)], [sec(20, 12, 12)]))[0],
    /the 8 mm drill's flutes allow a bore at most 19\.6 mm deep/);
});

test('a blind bore keeps its floor after the drill point, not before it', () => {
  // 2 mm of floor, but the 8 mm drill point takes 2.4 mm of it
  assert.match(messages(design([sec(20, 20, 20)], [sec(18, 12, 12)]))[0], /the drill point takes 2\.4 mm of it/);
  // 4 mm of floor leaves 1.6 mm after the point: enough
  assert.deepEqual(messages(design([sec(20, 20, 20)], [sec(16, 12, 12)])), []);
});

test('convex and concave bores bulge to the side their shape says (checked from the sampled points, not arcOf)', () => {
  const mid = (shape) => points([sec(14, 12, 8, shape)]).find((p) => Math.abs(p.z - 7) < 0.3).d;
  // The chord's middle is at diameter 10 at z 7
  assert.ok(mid('convex') > 10.05, `convex middle ${mid('convex')}`);
  assert.ok(mid('concave') < 9.95, `concave middle ${mid('concave')}`);
});

test('a wall of exactly the minimum passes; the wall is checked against the outside profile', () => {
  // outside radius 10, bore radius 8.5: 1.5 mm wall, the minimum
  assert.deepEqual(messages(design([sec(30, 20, 20)], [sec(19, 17, 17)])), []);
  // the outside tapers from 12 mm at the free end, so the wall is thinnest there: 1 mm
  assert.match(messages(design([sec(30, 12, 30)], [sec(30, 10, 10)]))[0], /the wall is 1 mm thick at 0 mm/);
});

test('overrunMm: the drill point beyond the back face; nothing for a bore that stops inside the part', () => {
  // through: the 8 mm drill point is 2.40 mm long and runs past the back face
  assert.ok(Math.abs(overrunMm(design([sec(20, 20, 20)], [sec(20, 12, 12)])) - 2.40) < 0.01);
  // blind: the point stays inside the part
  assert.equal(overrunMm(design([sec(30, 20, 20)], [sec(20, 12, 12)])), 0);
  assert.equal(overrunMm(design([sec(30, 20, 20)], [])), 0);
});

// Blocks of the program run in the interpreter: no alarm, and the finish (G70) moves lie on the bore profile.
const CASES = {
  blindStepped: design([sec(30, 20, 20)], [sec(10, 12, 12), sec(6, 10, 10)], { material: 'al6061' }),
  throughArc: design([sec(19, 20, 20)], [sec(19, 14, 12, 'convex')]),
  concaveBlind: design([sec(40, 24, 24)], [sec(14, 12, 10, 'concave')], { partOff: true }),
  smallBore: design([sec(20, 14, 14)], [sec(10, 10, 10)]),
  throughPartOff: design([sec(19, 20, 20)], [sec(19, 14, 12, 'convex')], { partOff: true }),
  wideBore: design([sec(60, 60, 60)], [sec(19, 40, 40)]),
};

for (const [name, d] of Object.entries(CASES)) {
  test(`the bore program runs clean and the finish follows the bore: ${name}`, () => {
    assert.deepEqual(check(d, limits), [], 'the case must pass the checks');
    const tools = { ...config.tools };
    const p = designProgram(d, { tools, cfg, faceZ: config.facingAllowanceMm });
    assert.deepEqual(p.warnings, []);
    const table = { ...tools, ...p.toolsToAdd };
    const b = blankFor(d, limits);
    const r = compile(p.text, { ...config, tools: table, workOffsets: { G54: { x: 0, z: b.lenMm - config.facingAllowanceMm } }, start: { x: 150, z: 50 } });
    assert.deepEqual(r.alarms, [], name);
    // The finish (G70) moves are the feeds made by the bore's profile lines (N9000 up)
    const profile = new Set(p.text.split('\n').flatMap((l, i) => (/^N90\d\d /.test(l) ? [i + 1] : [])));
    const finish = r.steps.filter((s) => s.type === 'feed' && profile.has(s.line));
    assert.ok(finish.length >= d.bore.length, 'the finish visits the bore');
    const inner = profilePoints({ sections: d.bore });
    let worst = 0;
    for (const s of finish) {
      // At a shoulder the point may sit on either side of the step
      const s0 = -s.to.z;
      const wants = [s0 - 1e-3, s0 + 1e-3].map((z) => radiusAt(inner, Math.max(0, z))).filter((w) => w !== null);
      worst = Math.max(worst, Math.min(...wants.map((w) => Math.abs(s.to.x - 2 * w))));
    }
    assert.ok(worst < 0.02, `${name}: finish is ${worst.toFixed(3)} mm off the bore`);
  });
}

test('a straight hole of a drill size is drilled only, from 1 mm up', () => {
  for (const d of [1, 1.5, 8]) assert.deepEqual(messages(design([sec(30, 20, 20)], [sec(10, d, d)])), []);
  assert.match(messages(design([sec(30, 20, 20)], [sec(10, 4.5, 4.5)]))[0], /drilled only, at one of these sizes: 1, 1\.5, 2, 3, 4, 5, 6, 8 mm/);
  assert.deepEqual(DRILL_SIZES, tools.liveTools.drillAxial.sizes);
});

test('a drilled-only hole has no boring bar, no turning, and runs with no alarm', () => {
  for (const d of [design([sec(30, 20, 20)], [sec(10, 1, 1)]), design([sec(19, 19, 19)], [sec(19, 1.5, 1.5)]), design([sec(30, 20, 20)], [sec(20, 8, 8)])]) {
    const tools0 = { ...config.tools };
    const p = designProgram(d, { tools: tools0, cfg, faceZ: config.facingAllowanceMm });
    assert.deepEqual(p.warnings, []);
    assert.ok(!Object.values(p.toolsToAdd).some((t) => t.tool === 'boring'), 'no boring bar');
    assert.match(p.text, /\(HOLE: DRILL /);
    assert.doesNotMatch(p.text, /\(BORE: /);
    const b = blankFor(d, limits);
    const r = compile(p.text, { ...config, tools: { ...tools0, ...p.toolsToAdd }, workOffsets: { G54: { x: 0, z: b.lenMm - config.facingAllowanceMm } }, start: { x: 150, z: 50 } });
    assert.deepEqual(r.alarms, []);
  }
});
