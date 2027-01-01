// G71 / G72 type II (pockets) and G70, replayed over the stock. The checks: no rapid through stock, no feed into the
// finished part, no layer deeper than the depth of cut, and after G70 the stock is at the finished profile.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { compile } from '../js/gcode/interpreter.js';

const config = JSON.parse(readFileSync(new URL('../config/gcode.json', import.meta.url)));
const base = {
  dialect: 'fanuc-a', tools: config.tools, workOffsets: { G54: { x: 0, z: 0 } }, start: { x: 100, z: 50 },
  rapidMmMin: 3000, maxRpm: 3000, blockDelete: false
};
const HEAD = 'G97 S800 M03\nG99\n';
const STEP = 0.01;

/** Replays the moves over the stock. cut / level: the cut and stepped axes; stockLevel: the stock on the level axis. */
function replay(steps, { cut, level, stockLevel, depth, contour, from }) {
  const unit = level === 'x' ? 2 : 1;
  const stepDir = Math.sign(contour[0][level] - from[level]);
  const depthOf = (v) => (v - from[level]) * stepDir;       // how far below the start point, in the level's units
  const pts = contour.map((q) => ({ c: q[cut], h: depthOf(q[level]) }));
  // The stock runs from A to the profile: between A and the first point the profile is flat at the first point.
  const lo = Math.min(from[cut], ...pts.map((p) => p.c));
  const hi = Math.max(from[cut], ...pts.map((p) => p.c));
  const n = Math.round((hi - lo) / STEP) + 1;
  const stock = new Float64Array(n).fill(depthOf(stockLevel));   // shallowest depth still uncut, per cut sample
  const finished = (c) => {
    const toA = Math.sign(from[cut] - pts[0].c);
    if (toA && (c - pts[0].c) * toA >= -1e-9 && (from[cut] - c) * toA >= -1e-9) return pts[0].h;
    for (let i = 1; i < pts.length; i++) {
      const p0 = pts[i - 1];
      const p1 = pts[i];
      if (Math.abs(p1.c - p0.c) < 1e-9) continue;
      if (c >= Math.min(p0.c, p1.c) - 1e-9 && c <= Math.max(p0.c, p1.c) + 1e-9) {
        return p0.h + (p1.h - p0.h) * (c - p0.c) / (p1.c - p0.c);
      }
    }
    return null;
  };
  const violations = [];
  let at = { c: from[cut], h: depthOf(from[level]) };
  for (const s of steps) {
    if (s.type !== 'rapid' && s.type !== 'feed') continue;
    const to = { c: s.to[cut], h: depthOf(s.to[level]) };
    const count = Math.max(1, Math.ceil(Math.max(Math.abs(to.c - at.c), Math.abs(to.h - at.h)) / STEP));
    for (let j = 1; j <= count; j++) {
      const c = at.c + (to.c - at.c) * j / count;
      const h = at.h + (to.h - at.h) * j / count;
      const i = Math.round((c - lo) / STEP);
      const part = finished(c);
      if (i < 0 || i >= n || part === null) continue;          // outside the profile: not modelled
      const where = `${cut}=${c.toFixed(3)} depth=${h.toFixed(3)}`;
      if (h > part + 1e-3) violations.push(`${s.type} into the finished part at ${where}`);
      else if (s.type === 'rapid') {
        // The face at A (the plane through the start point) is the stock's edge: a move along it is not through stock.
        if (Math.abs(c - from[cut]) > 0.005 && h > stock[i] + 1e-3 && h < part - 1e-3) violations.push(`rapid through stock at ${where}`);
      } else if (h > stock[i]) {
        const layer = (h - stock[i]) / unit;
        if (layer > depth + 2e-3) violations.push(`layer ${layer.toFixed(3)} is deeper than ${depth} at ${where}`);
        stock[i] = h;
      }
    }
    at = to;
  }
  // Left over after G70: stock deeper than the finished profile (in the level's units).
  let left = 0;
  for (let i = 1; i < n - 1; i++) {                 // the two end samples are where a move starts or stops
    const part = finished(lo + i * STEP);
    if (part !== null) left = Math.max(left, part - stock[i]);
  }
  return { violations, left };
}

/** A program: the start move, the cycle line(s), the profile (G01 lines after a first G00 line), then G70. */
function program({ start, cycle, profile }) {
  const lines = profile.map((p, i) => `N${100 + i} ${p}`);
  const last = 100 + profile.length - 1;
  return `${HEAD}G00 X${start.x} Z${start.z}\n${cycle.replace('Q200', `Q${last}`)}\n${lines.join('\n')}\nG70 P100 Q${last}\nG00 X${start.x} Z${start.z}`;
}

/** Compiles, replays and returns the alarms and the replay result. */
function check(src, { cut, level, stockLevel, depth, contour, from }) {
  const r = compile(src, base);
  const moves = replay(r.steps, { cut, level, stockLevel, depth, contour, from });
  return { alarms: r.alarms.map((a) => a.code), warnings: r.warnings.map((w) => w.message), ...moves };
}

const G71 = 'G71 U2.0 R0.5\nG71 P100 Q200 U0.4 W0.1 F0.2';
const A71 = { x: 62, z: 0 };   // level with the profile's first point: no face to cut before it
const cut71 = (profile) => {
  const pts = profile.map(([x, z]) => ({ x, z }));
  return (src) => check(src, { cut: 'z', level: 'x', stockLevel: 60, depth: 2, contour: pts, from: A71 });
};

test('G71 type II: 40-52-44-58 is accepted and cut to shape', () => {
  const profile = ['G00 X40.0 Z0.0', 'G01 Z-10.0', 'G01 X52.0 Z-14.0', 'G01 Z-20.0', 'G01 X44.0 Z-26.0', 'G01 Z-30.0',
    'G01 X58.0 Z-34.0', 'G01 Z-40.0'];
  const src = program({ start: A71, cycle: G71, profile });
  const r = cut71([[40, 0], [40, -10], [52, -14], [52, -20], [44, -26], [44, -30], [58, -34], [58, -40]])(src);
  assert.deepEqual(r.alarms, []);
  assert.deepEqual(r.violations, []);
  assert.ok(r.left < 0.02, `stock left after G70: ${r.left}`);
  assert.ok(r.warnings.some((w) => w.includes('W is not used')));
});

test('G71 type I: 40-50-46 is rejected with 064', () => {
  const src = `${HEAD}G00 X62.0 Z2.0\nG71 U2.0 R0.5\nG71 P100 Q200 U0.4 W0.1 F0.2\nN100 G00 X40.0\nG01 Z-10.0\nN120 X50.0 Z-20.0\nN130 X46.0 Z-30.0\nN200 Z-40.0`;
  assert.equal(compile(src, base).alarms[0].code, '064');
});

test('G71 type II: the first block needs the level axis', () => {
  const src = `${HEAD}G00 X62.0 Z2.0\nG71 U2.0 R0.5\nG71 P100 Q200 U0.4 W0.1 F0.2\nN100 G00 Z1.0\nG01 X40.0\nN200 Z-10.0`;
  assert.equal(compile(src, base).alarms[0].code, '065');
});

test('G71 type II: a pocket deeper than the first point, and a profile that ends below a ridge', () => {
  const deep = [[40, 0], [40, -10], [30, -14], [30, -20], [44, -24], [44, -30]];
  const deepLines = ['G00 X40.0 Z0.0', 'G01 Z-10.0', 'G01 X30.0 Z-14.0', 'G01 Z-20.0', 'G01 X44.0 Z-24.0', 'G01 Z-30.0'];
  const a = cut71(deep)(program({ start: A71, cycle: G71, profile: deepLines }));
  assert.deepEqual(a.alarms, []);
  assert.deepEqual(a.violations, []);
  assert.ok(a.left < 0.02, `deep pocket left ${a.left}`);

  const ridge = [[40, 0], [52, -10], [52, -16], [44, -22], [44, -30]];
  const ridgeLines = ['G00 X40.0 Z0.0', 'G01 X52.0 Z-10.0', 'G01 Z-16.0', 'G01 X44.0 Z-22.0', 'G01 Z-30.0'];
  const b = cut71(ridge)(program({ start: A71, cycle: G71, profile: ridgeLines }));
  assert.deepEqual(b.alarms, []);
  assert.deepEqual(b.violations, []);
  assert.ok(b.left < 0.02, `ridge left ${b.left}`);
});

test('G71 type II: two pockets', () => {
  const pts = [[40, 0], [50, -8], [44, -12], [54, -16], [42, -22], [56, -26], [56, -32]];
  const lines = ['G00 X40.0 Z0.0', 'G01 X50.0 Z-8.0', 'G01 X44.0 Z-12.0', 'G01 X54.0 Z-16.0', 'G01 X42.0 Z-22.0',
    'G01 X56.0 Z-26.0', 'G01 Z-32.0'];
  const r = cut71(pts)(program({ start: A71, cycle: G71, profile: lines }));
  assert.deepEqual(r.alarms, []);
  assert.deepEqual(r.violations, []);
  assert.ok(r.left < 0.02, `two pockets left ${r.left}`);
});

test('G71 boring: type II with negative U', () => {
  const start = { x: 18, z: 0 };
  const cycle = 'G71 U1.0 R0.5\nG71 P100 Q200 U-0.4 W0.1 F0.2';
  const lines = ['G00 X26.0 Z0.0', 'G01 Z-10.0', 'G01 X20.0 Z-12.0', 'G01 Z-16.0', 'G01 X24.0 Z-20.0', 'G01 Z-24.0'];
  const pts = [[26, 0], [26, -10], [20, -12], [20, -16], [24, -20], [24, -24]];
  const r = check(program({ start, cycle, profile: lines }), {
    cut: 'z', level: 'x', stockLevel: 18, depth: 1, contour: pts.map(([x, z]) => ({ x, z })), from: start
  });
  assert.deepEqual(r.alarms, []);
  assert.deepEqual(r.violations, []);
});

test('G72 type II: a pocket in Z', () => {
  const start = { x: 42, z: 2 };
  const cycle = 'G72 W2.0 R0.5\nG72 P100 Q200 U0.2 W0.1 F0.2';
  const lines = ['G00 X40.0 Z0.0', 'G01 X30.0 Z-10.0', 'G01 X25.0 Z-4.0', 'G01 X20.0 Z-14.0'];
  const pts = [[40, 0], [30, -10], [25, -4], [20, -14]];
  const r = check(program({ start, cycle, profile: lines }), {
    cut: 'x', level: 'z', stockLevel: 0, depth: 2, contour: pts.map(([x, z]) => ({ x, z })), from: start
  });
  assert.deepEqual(r.alarms, []);
  assert.deepEqual(r.violations, []);
});
