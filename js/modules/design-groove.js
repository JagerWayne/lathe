// Part designer: grooves, necks and dips, all cut with the parting blade. Pure: no DOM. Format: design-common.js.
// Each cut uses the widest blade (config designProgram.groove.bladesMm) that fits its width. G75 roughs it (peck in X,
// step in Z) down to a floor just above what is left, then a G01 trace finishes the floor.
// A groove has a flat floor at floorR. A dip (the outside under its running maximum, see envelopeOf) has the floor
// the part has: the blade at each centre goes down to the highest point of the part across its width, so it
// never cuts material that should stay. Inside grooves are refused: the lathe has no internal grooving tool.
import { toolWord } from '../gcode/mill-program.js';
import { lengthOf, profilePoints, radiusAt } from './design-common.js';

const EPS = 1e-6;
const n3 = (v) => v.toFixed(3);
const micro = (mm) => String(Math.round(mm * 1000));   // G75 P and Q: whole microns
const TRACE_MM = 0.2;                                  // trace points along z (the G01 path is straight between them)
const SIDE_MM = 1e-4;                                  // how far to each side of a centre the floor is read
const edgeOf = (ctx, centre, size) => ctx.z(centre + size / 2);   // program Z is the blade's far edge
const entry = (size) => ({ tool: 'parting', size, offsetX: 0, offsetZ: size / 2, noseRadius: 0.1, tip: 3 });

/** The widest blade that fits a cut this wide, or null if none does. */
export function bladeFor(width, cfg) {
  const fit = cfg.bladesMm.filter((b) => b <= width + EPS);
  return fit.length ? Math.max(...fit) : null;
}

// Largest outside radius between a and b (mm): the ends and every corner in between
function maxRadiusIn(pts, a, b) {
  const rs = [radiusAt(pts, a), radiusAt(pts, b), ...pts.filter((p) => p.z >= a && p.z <= b).map((p) => p.r)];
  return Math.max(...rs.filter((r) => r !== null));
}

const grooves = (design) => (design.features ?? []).flatMap((f, i) => (f.type === 'groove' ? [{ f, i }] : []));

/** Problems with the grooves, as [{section, feature, message}]. limits.groove: config.designProgram.groove. */
export function check(design, limits) {
  const list = grooves(design);
  if (!list.length) return [];
  const cfg = limits.groove;
  const total = lengthOf(design.sections);
  const pts = profilePoints({ sections: design.sections });
  const out = [];
  list.forEach(({ f, i }, k) => {
    const add = (message) => out.push({ section: null, feature: i, message: `Groove ${k + 1}: ${message}` });
    if (f.side === 'in') {
      add('inside grooves need an internal grooving tool, and this lathe has none.');
      return;
    }
    const narrow = Math.min(...cfg.bladesMm);
    if (f.width < narrow - EPS) add(`${f.width} mm is narrower than the ${narrow} mm parting blade.`);
    if (f.at < -EPS || f.at + f.width > total + EPS) add('the groove is outside the part.');
    if (!(f.floorR > 0) && f.at > EPS) add('a floor of 0 mm would cut the part off. Give it a diameter.');
    const maxR = maxRadiusIn(pts, f.at, f.at + f.width);
    if (f.floorR >= maxR - EPS / 2) add('the floor is not below the part here, so there is nothing to cut.');
    else if (maxR - f.floorR > cfg.reachMm + EPS) add(`it is deeper than the parting blade reaches (${cfg.reachMm} mm).`);
    for (const { f: g, i: j } of list.slice(0, k)) {
      if (g.side === f.side && f.at < g.at + g.width - EPS && g.at < f.at + f.width - EPS) {
        add(`it overlaps groove ${list.findIndex((x) => x.i === j) + 1}.`);
      }
    }
  });
  return out;
}

/** G-code blocks for the grooves (design-program.js). ctx: see designProgram. failed: write no program at all. */
export function lines(design, ctx) {
  const list = grooves(design).map(({ f }) => f);
  if (!list.length) return { lines: [], warnings: [], failed: false };
  const cfg = ctx.cfg.groove;
  const pts = profilePoints(design);
  const out = [];
  let current = null;
  // Rapids along Z run clear of the whole part, then drop straight in: a diagonal rapid can clip a ball or a shoulder
  const safeR = maxRadiusIn(pts, 0, lengthOf(design.sections)) + cfg.clearanceMm;
  for (const g of [...list].sort((p, q) => p.at - q.at)) {
    const size = bladeFor(g.width, cfg);
    if (size === null) return { lines: [], warnings: ["A groove is narrower than the parting blade."], failed: true };
    const blade = ctx.station('parting', size, entry(size));
    if (blade === null) {
      return { lines: [], warnings: ['The tool table is full. Free a station for the parting blade.'], failed: true };
    }
    if (blade !== current) out.push(toolWord(blade), `G97 S${cfg.rpm} M03`);
    current = blade;
    const a = g.at;
    const b = g.at + g.width;
    const h = size / 2;
    const startR = maxRadiusIn(pts, a, b) + cfg.clearanceMm;   // clear of the part, so the rapid is safe
    out.push(
      `G00 X${ctx.xr(safeR)}`,
      `G00 Z${edgeOf(ctx, a + h, size)}`,
      `G00 X${ctx.xr(startR)}`,
      `G75 R${n3(cfg.retractMm)}`,
      `G75 X${ctx.xr(g.floorR)} Z${edgeOf(ctx, b - h, size)} P${micro(cfg.peckMm)} Q${micro(Math.min(cfg.stepMm, size))} F${cfg.roughFeed}`,
      `G01 X${ctx.xr(g.floorR)} F${cfg.finishFeed}`,
      `G01 Z${edgeOf(ctx, b - h, size)}`,
      `G00 X${ctx.xr(startR)} Z${edgeOf(ctx, b - h, size)}`   // Z stated: the retract's wall check needs the exact Z
      , `G00 X${ctx.xr(safeR)}`
    );
  }
  out.push(`G00 X${ctx.x(ctx.cfg.parkX)} Z${n3(ctx.cfg.parkZ)}`);
  return { lines: out, warnings: [], failed: false };
}

/**
 * G-code blocks for the dips (envelopeOf). Each is cut with the widest blade that fits: G75 roughs it to just above
 * the part under it, then a G01 trace follows the highest point of the part across the blade at each centre.
 * Returns the same shape as lines().
 */
export function dipLines(dips, design, ctx) {
  const cfg = ctx.cfg.groove;
  const pts = profilePoints(design);
  const T = lengthOf(design.sections);
  const out = [];
  let current = null;
  for (const dip of dips) {
    const size = Math.min(...cfg.bladesMm);   // the narrowest blade: the floor follows the outside more closely
    const blade = ctx.station('parting', size, entry(size));
    if (blade === null) {
      return { lines: [], warnings: ['The tool table is full. Free a station for the parting blade.'], failed: true };
    }
    if (blade !== current) out.push(toolWord(blade), `G97 S${cfg.rpm} M03`);
    current = blade;
    const h = size / 2;
    const { a, b, topR } = dip;
    // The rough floor stays above the part inside the dip, and below the running maximum it starts from
    const roughR = Math.min(topR, maxRadiusIn(pts, a, b) + cfg.roughAllowMm);
    const startR = topR + cfg.clearanceMm;
    out.push(
      `G00 X${ctx.xr(startR)}`,   // out first, then along: the start diameter only grows from dip to dip
      `G00 Z${edgeOf(ctx, a + h, size)}`,
      `G75 R${n3(cfg.retractMm)}`,
      `G75 X${ctx.xr(roughR)} Z${edgeOf(ctx, b - h, size)} P${micro(cfg.peckMm)} Q${micro(Math.min(cfg.stepMm, size))} F${cfg.roughFeed}`,
      `G00 X${ctx.xr(startR)}`
    );
    // The centres run past both ends, so the floor is exact wherever the part is monotone under the blade
    const lo = Math.max(0, a - h);
    const hi = Math.min(T, b + h);
    // Also a centre where a blade edge meets each corner of the part. At a step the floor differs on the two sides
    // of that centre, so both go in at the same Z: a slanted move there leaves a thin fin beside a groove
    const at = [hi];
    for (let c = lo; c < hi; c += TRACE_MM) at.push(c);
    for (const p of pts) at.push(...[p.z - h, p.z + h].filter((c) => c > lo && c < hi));
    const floorAt = (c) => maxRadiusIn(pts, Math.max(0, c - h), Math.min(T, c + h));
    const centres = [];
    const floors = [];
    for (const c of at.sort((p, q) => p - q)) {
      if (centres.length && c - centres[centres.length - 1] < 1e-3) continue;
      for (const r of [floorAt(Math.max(lo, c - SIDE_MM)), floorAt(Math.min(hi, c + SIDE_MM))]) {
        if (centres[centres.length - 1] === c && Math.abs(floors[floors.length - 1] - r) < 1e-3) continue;
        centres.push(c);
        floors.push(r);
      }
    }
    // The trace takes at most layerMm of radius a pass: one deep bite stalls the motor
    const lowest = Math.min(...floors);
    let level = roughR;
    do {
      level = Math.max(lowest, level - cfg.layerMm);
      const rs = floors.map((r) => Math.max(r, level));
      out.push(`G00 Z${edgeOf(ctx, centres[0], size)}`);
      centres.forEach((c, j) => {
        if (j > 0 && j < rs.length - 1 && rs[j] === rs[j - 1] && rs[j] === rs[j + 1]) return;   // mid-flat
        out.push(`G01 X${ctx.xr(rs[j])} Z${edgeOf(ctx, c, size)} F${cfg.finishFeed}`);
      });
      // The trace can end over a bigger section past the dip: retract outwards from there, never in
      out.push(`G00 X${ctx.xr(Math.max(topR, rs[rs.length - 1]) + cfg.clearanceMm)}`);
    } while (level > lowest);
  }
  // Park: the next tool rapids from here in a straight line, which would cross the part
  if (out.length) out.push(`G00 X${ctx.x(ctx.cfg.parkX)} Z${n3(ctx.cfg.parkZ)}`);
  return { lines: out, warnings: [], failed: false };
}

/** Extra bar (mm) these cuts need past the part's back face. */
export function overrunMm() {
  return 0;
}
