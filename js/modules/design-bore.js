// Part designer: bores. Pure: no DOM. Format: design-common.js.
// A bore is drilled with the axial drill, then turned with the boring bar: G71 with a negative U
// (the sample cycles, as in the "nut" sample), then G70. It runs before the outside. A single straight hole whose
// diameter is a drill size is drilled only (drillOnly), so holes under 9 mm are possible.
import { toolWord } from '../gcode/mill-program.js';
import { SHAPES, lengthOf, geometry, arcOf, profilePoints, radiusAt } from './design-common.js';

// Constants of the cutter set and the drill, not machine settings: the drill sizes are the axial
// drills in config/tools.json (liveTools.drillAxial), and a twist drill's point is 118 degrees.
export const DRILL_SIZES = [1, 1.5, 2, 3, 4, 5, 6, 8];
const DRILL_UNDER = 1;           // mm: the drill stays this far under the smallest bore (finish stock is 0.8)
const TIP_DEG = 118;
const EPS = 1e-6;
const BORE_LABEL = 9000;         // N labels of the bore profile; the outside uses N100 upwards
const n3 = (v) => v.toFixed(3);
const fmt = (v) => String(+v.toFixed(2));
const pointLen = (dia) => (dia / 2) / Math.tan((TIP_DEG / 2) * Math.PI / 180);

/** The drill, depth and tip of a design's bore, or null without a bore. */
function planOf(design) {
  const bore = design.bore ?? [];
  if (!bore.length) return null;
  const dMin = 2 * Math.min(...bore.flatMap((s) => [s.r1, s.r2]));   // a diameter: drills and reach go by it
  const s0 = bore[0];
  const drillOnly = bore.length === 1 && s0.shape === 'line' && s0.r1 === s0.r2 && DRILL_SIZES.includes(2 * s0.r1);
  const drill = drillOnly ? 2 * s0.r1 : DRILL_SIZES.filter((s) => s <= dMin - DRILL_UNDER + EPS).pop() ?? null;
  const depth = lengthOf(bore);
  // The drill goes one drill point past the bore's end (a real drilled hole has that cone). Without
  // it the simulator's turret hits the solid floor on the way out of a blind bore.
  return { dMin, depth, drill, drillOnly, tipMm: drill !== null ? pointLen(drill) : 0 };
}

/** Problems with the bore, as [{section, feature, message}]. limits.bore: the "bore" block of config. */
export function check(design, limits) {
  const bore = design.bore ?? [];
  if (!bore.length) return [];
  const out = [];
  const add = (message) => out.push({ section: null, feature: null, message: `Bore: ${message}` });
  const cfg = limits.bore;
  if (!cfg) return [{ section: null, feature: null, message: 'Bore: its settings are missing from config/gcode.json.' }];
  let prev = null;
  bore.forEach((s, i) => {
    const n = i + 1;
    const addSection = (message) => out.push({ section: null, feature: null, bore: i, message: `Bore: ${message}` });
    if (!(s.len > 0)) addSection(`section ${n}: length must be above zero.`);
    else if (!(s.r1 >= 0 && s.r2 >= 0)) addSection(`section ${n}: diameter cannot be negative.`);
    else if (!(Math.max(s.r1, s.r2) > 0)) addSection(`section ${n}: give it a diameter.`);
    else if (s.r2 > s.r1 + EPS / 2 || (prev !== null && s.r1 > prev + EPS / 2)) {
      addSection(`section ${n}: the bore gets wider going in. Bores get smaller towards the back.`);
    }
    if (!SHAPES.includes(s.shape)) addSection(`section ${n}: shape must be line, convex or concave.`);
    prev = s.r2;
  });
  if (out.length) return out;

  const p = planOf(design);
  const T = lengthOf(design.sections);
  if (!p.drillOnly && p.dMin < cfg.minDiaMm - EPS) {
    add(`the smallest bore is ${fmt(p.dMin)} mm; the boring bar cuts from ${cfg.minDiaMm} mm. A hole under ${cfg.minDiaMm} mm is drilled only, at one of these sizes: ${DRILL_SIZES.join(', ')} mm.`);
  }
  if (p.drill === null) add(`no drill fits the smallest bore (${fmt(p.dMin)} mm).`);
  if (p.depth > T + EPS) add(`the bore is ${fmt(p.depth)} mm deep; the part is ${fmt(T)} mm long.`);
  const reach = Math.min(cfg.maxReachMm, cfg.reachPerDia * p.dMin);
  if (!p.drillOnly && p.depth > reach + EPS) {
    add(`the bore is ${fmt(p.depth)} mm deep; the boring bar reaches ${fmt(reach)} mm at ${fmt(p.dMin)} mm across (${cfg.reachPerDia} times its diameter, at most ${cfg.maxReachMm} mm).`);
  }
  // A blind bore's drill point goes past its end, so that is what is left of the floor after drilling
  const floor = T - p.depth - p.tipMm;
  if (p.depth < T - EPS && floor < cfg.minFloorMm - EPS) {
    add(`a blind bore leaves ${fmt(T - p.depth)} mm at the back face, and the drill point takes ${fmt(p.tipMm)} mm of it. Leave ${cfg.minFloorMm} mm of floor after the drill point, or make the bore go through.`);
  }
  if (p.depth <= T + EPS) {
    // Wall = outside radius less bore radius. Both are straight between their points, so checking
    // each point (a hair either side of a step) finds the least wall.
    const outside = profilePoints({ sections: design.sections });
    const inside = profilePoints({ sections: bore });
    const zs = [...outside, ...inside].map((q) => q.z).filter((z) => z <= p.depth + EPS);
    let least = Infinity;
    let at = 0;
    for (const z0 of zs) {
      for (const dz of [-1e-4, 0, 1e-4]) {
        const z = Math.min(p.depth, Math.max(0, z0 + dz));
        const o = radiusAt(outside, z);
        const i = radiusAt(inside, z);
        if (o === null || i === null) continue;
        const w = o - i;
        if (w < least) {
          least = w;
          at = z;
        }
      }
    }
    if (least < cfg.minWallMm - EPS) {
      add(`the wall is ${fmt(least)} mm thick at ${fmt(at)} mm from the free end; keep at least ${cfg.minWallMm} mm.`);
    }
  }
  // The drill's flutes limit its depth: past them the turret hits the bar (found in the simulator)
  if (p.drill !== null) {
    const flute = Math.min(cfg.fluteMaxMm, Math.max(cfg.fluteMinMm, p.drill * cfg.fluteDias));
    const hole = p.depth + p.tipMm;
    if (hole > flute - cfg.drillMarginMm + EPS) {
      const deepest = flute - cfg.drillMarginMm - p.tipMm;
      add(`the ${p.drill} mm drill's flutes allow a bore at most ${fmt(deepest)} mm deep (flute ${fmt(flute)} mm, less the drill point and a ${cfg.drillMarginMm} mm margin). This bore is ${fmt(p.depth)} mm.`);
    }
  }
  return out;
}

/** G-code blocks for design-program.js. ctx: see designProgram. failed: write no program at all. */
export function lines(design, ctx) {
  const p = planOf(design);
  if (!p) return { lines: [], warnings: [], failed: false };
  const cfg = ctx.cfg.bore;
  const none = (message) => ({ lines: [], warnings: [message], failed: true });
  if (p.drill === null) return none('Bore: no drill fits the smallest bore. Make the bore wider.');
  const drillSt = ctx.station('drillAxial', p.drill, { tool: 'drillAxial', size: p.drill, offsetX: 0, offsetZ: 0, noseRadius: 0, tip: 0 });
  const barSt = p.drillOnly ? null : ctx.station('boring', null, { tool: 'boring', size: null, offsetX: 0, offsetZ: 0, noseRadius: 0.4, tip: 2 });
  if (drillSt === null || (!p.drillOnly && barSt === null)) return none('Bore: the tool table is full. Free a station for the drill and the boring bar.');

  const { x, xr, z } = ctx;
  const startZ = ctx.cfg.startZ;
  const aX = p.drill;                                   // start point A: the drilled hole's diameter
  const drillEnd = p.depth + p.tipMm;
  const out = [
    p.drillOnly ? `(HOLE: DRILL ${n3(p.drill)} MM)` : `(BORE: DRILL ${n3(p.drill)} MM, THEN BORING BAR)`,
    `G00 X${x(ctx.cfg.parkX)} Z${n3(ctx.cfg.parkZ)}`,   // clear the face before the turret moves in
    'G97',                                              // live tools need constant rpm, not G96
    'M09',
    'M05',
    toolWord(drillSt),
    'M154',
    `M133 P${cfg.drillRpm}`,
    'G98',
    `G00 X0.000 Z${n3(startZ)} C0.000`,
    `G83 Z${z(drillEnd)} Q${Math.round(cfg.peckMm * 1000)} F${cfg.drillFeedMmMin}`,
    'G80',
    'M135',
    'M155',
    'G99',
    `G00 X${x(ctx.cfg.parkX)} Z${n3(ctx.cfg.parkZ)}`
  ];
  if (p.drillOnly) return { lines: out, warnings: [], failed: false };

  // Profile from the free end inwards: diameter never grows, so G71 (internal) cuts outwards from A
  const profile = [];
  let label = BORE_LABEL;
  const put = (code) => {
    profile.push(`N${label} ${code}`);
    label += 10;
  };
  const secs = geometry(design.bore);
  put(`G00 X${xr(secs[0].r1)}`);
  put(`G01 Z${z(0)} F${cfg.finishFeed}`);
  secs.forEach((sec, i) => {
    if (i && Math.abs(sec.r1 - secs[i - 1].r2) > EPS / 2) put(`G01 X${xr(sec.r1)}`);
    const arc = arcOf(sec);
    if (!arc) put(`G01 X${xr(sec.r2)} Z${z(sec.s1)}`);
    else put(`${arc.convex ? 'G03' : 'G02'} X${xr(sec.r2)} Z${z(sec.s1)} R${n3(arc.R)}`);
  });
  const first = BORE_LABEL;
  const last = label - 10;

  out.push(
    toolWord(barSt),
    `G96 S${cfg.roughCss} M03`,
    'M08',
    `G00 X${x(aX)} Z${n3(startZ)}`,
    `G71 U${n3(cfg.roughDepthMm)} R${n3(cfg.roughRetractMm)}`,
    `G71 P${first} Q${last} U${n3(cfg.finishUMm)} W${n3(cfg.finishWMm)} F${cfg.roughFeed}`,
    ...profile,
    `G96 S${cfg.finishCss} M03`,
    // The nose's G00 start and, on the first retract, G40. The roughing cycle has no nose (G71 refuses it).
    ...(ctx.nose ? [`${ctx.nose} G00 X${x(aX)} Z${n3(startZ)}`] : []),
    `G70 P${first} Q${last}`,
    // Back off from the wall to a radius inside the bore, then out: the tip never rubs the wall
    `${ctx.nose ? 'G40 ' : ''}G00 X${xr((secs.at(-1).r2 + aX / 2) / 2)}`,
    `G00 Z${n3(startZ)}`,
    `G00 X${x(ctx.cfg.parkX)} Z${n3(ctx.cfg.parkZ)}`
  );
  return { lines: out, warnings: [], failed: false };
}

/** Extra bar (mm) the drill point needs past the part's back face (only a bore that runs out of the back). */
export function overrunMm(design) {
  const p = planOf(design);
  return p ? Math.max(0, p.depth + p.tipMm - lengthOf(design.sections)) : 0;
}
