// Part designer grooves: the checks, and the G-code the app's own interpreter must run.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './texts.mjs';
import { readFileSync } from 'node:fs';
import { compile } from '../js/gcode/interpreter.js';
import { checkDesign, blankFor, designProgram } from '../js/modules/design-program.js';
import { shapeAt, fromStored, toStored } from '../js/modules/design-common.js';

const config = JSON.parse(readFileSync(new URL('../config/gcode.json', import.meta.url)));
const cfg = config.designProgram;
const limits = { maxDiaMm: cfg.maxBarDiaMm, maxLenMm: 200, groove: cfg.groove };
const sec = (len, d1, d2, shape = 'line') => ({ len, d1, d2, shape });
const design = (sections, features = []) => fromStored({ material: 'maple', partOff: false, sections, features });
const groove = (at, width, dia, side = 'out') => ({ type: 'groove', side, at, width, dia });
const messages = (d, lim = limits) => checkDesign(d, lim).map((p) => p.message);

function compileDesign(d) {
  const p = designProgram(d, { tools: config.tools, cfg, faceZ: config.facingAllowanceMm });
  const b = blankFor(d, limits);
  const r = compile(p.text, { ...config, tools: { ...config.tools, ...p.toolsToAdd }, workOffsets: { G54: { x: 0, z: b.lenMm - config.facingAllowanceMm } }, start: { x: 150, z: 50 } });
  return { p, r };
}

const shaft = [sec(20, 30, 30), sec(20, 30, 30)];   // 40 mm long, 30 mm dia (the test bar is 32 mm across)

test('a groove as wide as the blade and wider passes the checks', () => {
  assert.deepEqual(messages(design(shaft, [groove(5, 3, 20)])), []);
  assert.deepEqual(messages(design(shaft, [groove(5, 12, 20)])), []);
  assert.deepEqual(messages(design(shaft, [groove(0, 3, 0)])), []);   // a groove from the free end, to the axis
});

test('grooves narrower than the smallest parting blade, outside the part, or with nothing to cut are refused', () => {
  assert.deepEqual(messages(design(shaft, [groove(5, 1, 20)])), []);   // a 1 mm groove takes the 1 mm blade
  assert.match(messages(design(shaft, [groove(5, 0.5, 20)]))[0], /0\.5 mm wide, narrower than the grooving blade\. Make it 1 mm/);
  assert.match(messages(design(shaft, [groove(-1, 3, 20)]))[0], /runs off the part/);
  assert.match(messages(design(shaft, [groove(38, 3, 20)]))[0], /runs off the part/);
  assert.match(messages(design(shaft, [groove(5, 3, 30)]))[0], /not deeper than the part/);
});

test('deeper than the blade reaches is refused', () => {
  const short = { ...limits, groove: { ...cfg.groove, reachMm: 10 } };
  assert.match(messages(design(shaft, [groove(5, 3, 8)]), short)[0], /deeper than the grooving blade reaches \(10 mm\)/);
  assert.deepEqual(messages(design(shaft, [groove(5, 3, 20)]), short), []);   // 5 mm deep is fine
});

test('overlapping grooves are refused; separate ones are not', () => {
  assert.match(messages(design(shaft, [groove(5, 6, 20), groove(10, 3, 20)]))[0], /overlaps groove 1/);
  assert.deepEqual(messages(design(shaft, [groove(5, 3, 20), groove(8, 3, 20)])), []);
});

test('inside grooves are refused: the lathe has no internal grooving tool', () => {
  assert.match(messages(design(shaft, [groove(5, 3, 20, 'in')]))[0], /this lathe cannot cut that/);
});

test('a groove in a taper cuts its floor at dia and leaves the taper outside it', () => {
  const taper = design([sec(40, 20, 40)], [groove(10, 4, 22)]);
  assert.deepEqual(messages(taper), []);
  const { p, r } = compileDesign(taper);
  assert.deepEqual(r.alarms ?? [], []);
  assert.match(p.text, /G75 X22\.000 Z-14\.000 P1500 Q2000 F0\.06/);
  // Measured on the text form of the design: floor is the smaller of the taper and dia everywhere in the groove
  for (const z of [10.5, 12, 13.5]) assert.equal(shapeAt(taper, z).outer * 2, 22);
  assert.ok(Math.abs(shapeAt(taper, 9.5).outer * 2 - (20 + 20 * 9.5 / 40)) < 1e-9);
});

test('the program for grooves compiles in the interpreter', () => {
  const d = design(shaft, [groove(5, 3, 20), groove(12, 6, 18)]);
  const { p, r } = compileDesign(d);
  assert.deepEqual(r.alarms ?? [], []);
  assert.equal(p.text.match(/G75 X/g).length, 2);
  assert.match(p.text, /G75 X18\.000 Z-18\.000 P1500 Q2000 F0\.06/);   // 6 mm groove: Z steps of 2; the blade edge ends at the groove's far wall
});

test('a full tool table with no parting blade writes no program', () => {
  const tools = {};
  for (let n = 1; n <= 99; n++) tools[n] = { tool: 'facing', size: null, offsetX: 0, offsetZ: 0, noseRadius: 0.8, tip: 3 };
  tools[1] = config.tools[1];
  const p = designProgram(design(shaft, [groove(5, 3, 20)]), { tools, cfg, faceZ: config.facingAllowanceMm });
  assert.equal(p.text, '');
  assert.match(p.warnings.join(' '), /Free a station for the grooving blade/);
});

test('no rapid move of the blade enters the part (balls, several dips, a groove beside them)', async () => {
  const { designProgram } = await import('../js/modules/design-program.js');
  const { profilePoints, radiusAt } = await import('../js/modules/design-common.js');
  const diaAt = (pts, z) => { const r = radiusAt(pts, z); return r === null ? null : 2 * r; };   // the model holds radii
  const tools = JSON.parse(readFileSync(new URL('../config/tools.json', import.meta.url)));
  const s = (len, d1, d2 = d1, shape = 'line') => ({ len, d1, d2, shape });
  const parts = [
    design([s(4, 6), s(7, 6, 20, 'convex'), s(7, 20, 6, 'convex'), s(4, 6)], [groove(19, 2, 4)]),
    design([s(8, 20), s(8, 12), s(8, 26), s(8, 14), s(8, 30)], [groove(34, 3, 10)]),
  ];
  for (const d of parts) {
    const pts = profilePoints(d);
    const { text } = designProgram(d, { tools: tools.tools ?? tools, cfg, faceZ: 1, live: tools.liveTools });
    let blade = false, x = null, z = null, checked = 0;
    for (const line of text.split('\n')) {
      if (/^T\d{4}$/.test(line)) blade = false;
      if (/^G75/.test(line)) blade = true;
      const nx = /\bX(-?[\d.]+)/.exec(line), nz = /\bZ(-?[\d.]+)/.exec(line);
      if (/^G75 R/.test(line) || (!nx && !nz)) continue;
      const to = [nx ? +nx[1] : x, nz ? +nz[1] : z];
      if (/^G00/.test(line) && blade && x !== null && z !== null) {
        for (let k = 0; k <= 200; k++) {
          const px = x + ((to[0] - x) * k) / 200, pz = z + ((to[1] - z) * k) / 200;
          // program Z is the blade's far edge: the blade (1 mm here) covers part z from -pz - 1 to -pz
          for (let q = -pz - 1 + 0.01; q < -pz; q += 0.1) {
            const g = d.features.find((f) => q > f.at && q < f.at + f.width);   // already cut by the groove
            const dia = g ? 2 * g.floorR : diaAt(pts, q);
            if (dia !== null) assert.ok(px >= dia - 0.01, `${line}: X${px.toFixed(2)} is inside ${dia.toFixed(2)} at z ${q.toFixed(2)}`);
          }
        }
        checked++;
      }
      [x, z] = to;
    }
    assert.ok(checked > 3, `only ${checked} rapids checked`);
  }
});

test('the dip trace takes at most layerMm of radius a pass (one deep bite stalls the motor)', async () => {
  const { designProgram } = await import('../js/modules/design-program.js');
  const tools = JSON.parse(readFileSync(new URL('../config/tools.json', import.meta.url)));
  const d = design([{ len: 10, d1: 24, d2: 12, shape: 'line' }], []);   // a cone narrowing to the chuck: all dip
  const { text } = designProgram(d, { tools: tools.tools ?? tools, cfg, faceZ: 1, live: tools.liveTools });
  const stock = new Map();   // Z step -> diameter left, starting from the turned 24
  let from = null;
  for (const line of text.split(/\r?\n/)) {
    if (!line.startsWith('G01')) { from = null; continue; }
    const to = [+/X([\d.]+)/.exec(line)?.[1], +/Z(-?[\d.]+)/.exec(line)?.[1]];
    if (to.some(Number.isNaN)) continue;
    const [x0, z0] = from ?? to, n = Math.max(1, Math.round(Math.abs(to[1] - z0) * 10));
    for (let k = from ? 1 : 0; k <= n; k++) {
      const key = Math.round((z0 + ((to[1] - z0) * k) / n) * 10), x = x0 + ((to[0] - x0) * k) / n;
      const was = stock.get(key) ?? 24;
      assert.ok(was - x <= 2 * cfg.groove.layerMm + 0.5, `${line} takes ${(was - x).toFixed(2)} off the diameter`);
      stock.set(key, Math.min(was, x));
    }
    from = to;
  }
  assert.ok(Math.min(...stock.values()) < 13);
});

test('a dip parks the blade, so the next tool never rapids through the part', () => {
  const d = design([sec(13, 28, 22), sec(10, 30, 30)], [{ type: 'knurl', at: 14, len: 8, pitch: 1.6, pattern: 1 }]);
  const { p } = compileDesign(d);
  const lines = p.text.split('\n');
  const knurl = lines.findIndex((l) => l.startsWith('(KNURL'));
  assert.ok(knurl > 0, p.warnings.join(' '));
  assert.equal(lines[knurl - 1], `G00 X${cfg.parkX.toFixed(3)} Z${cfg.parkZ.toFixed(3)}`);
});

test('a groove ending where a narrower section starts leaves no fin between them', () => {
  // The reported part: M10 thread, a 3 mm relief groove 17..20 and an 8 mm neck 20..24 before the head
  const d = design([sec(20, 10, 10), sec(4, 8, 8), sec(7, 16, 16)], [groove(17, 3, 7.9)]);
  const { p, r } = compileDesign(d);
  assert.deepEqual(r.alarms ?? [], []);
  // Every feed move of the 1 mm blade, which covers s..s+1 where Z = -(s + 1)
  const moves = [];
  let blade = false, x = null, z = null;
  for (const line of p.text.split('\n')) {
    if (/^T/.test(line)) blade = p.toolsToAdd[Number(line.slice(1, 3))]?.size === 1;
    const g = /^G0([01])\b/.exec(line);
    if (!g) continue;
    const nx = /X(-?[\d.]+)/.exec(line), nz = /Z(-?[\d.]+)/.exec(line);
    const to = [nx ? Number(nx[1]) : x, nz ? Number(nz[1]) : z];
    if (blade && g[1] === '1' && x !== null && z !== null) moves.push([[x, z], to]);
    [x, z] = to;
  }
  assert.ok(moves.length, 'the dip is cut with the 1 mm blade');
  const cutAt = (s) => {
    let dia = Infinity;
    for (const [a, b] of moves) for (let i = 0; i <= 400; i++) {
      const mx = a[0] + (b[0] - a[0]) * i / 400, far = -(a[1] + (b[1] - a[1]) * i / 400);
      if (s >= far - 1 - 1e-9 && s <= far + 1e-9) dia = Math.min(dia, mx);
    }
    return dia;
  };
  for (const s of [20.01, 20.05, 20.1, 20.2, 22, 23.95]) assert.ok(cutAt(s) <= 8.001, `neck is ${cutAt(s)} mm across at ${s}`);
  for (const s of [24.02, 24.1, 24.2]) assert.ok(cutAt(s) >= 15.999, `the head is gouged at ${s}: ${cutAt(s)}`);
});
