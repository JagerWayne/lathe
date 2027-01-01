// Part designer: grooves, necks and dips, all cut with the parting blade. Pure: no DOM. Format: design-common.js.
// Each cut uses the widest blade (config designProgram.groove.bladesMm) that fits its width. G75 roughs it (peck in X,
// step in Z) down to a floor just above what is left, then a G01 trace finishes the floor.
// A groove has a flat floor at dia. A dip (the outside under its running maximum, see envelopeOf) has the floor
// the part has: the blade at each centre goes down to the highest point of the part across its width, so it
// never cuts material that should stay. Inside grooves are refused: the lathe has no internal grooving tool.
import { toolWord } from '../gcode/mill-program.js';
import { lengthOf, profilePoints, diaAt } from './design-common.js';

const EPS = 1e-6;
const n3 = (v) => v.toFixed(3);
const micro = (mm) => String(Math.round(mm * 1000));   // G75 P and Q: whole microns
const TRACE_MM = 0.2;                                  // trace points along z (the G01 path is straight between them)
const edgeOf = (ctx, centre, size) => ctx.z(centre + size / 2);   // program Z is the blade's far edge
const entry = (size) => ({ tool: 'parting', size, offsetX: 0, offsetZ: size / 2, noseRadius: 0.1, tip: 3 });

/** The widest blade that fits a cut this wide, or null if none does. */
export function bladeFor(width, cfg) {
  const fit = cfg.bladesMm.filter((b) => b <= width + EPS);
  return fit.length ? Math.max(...fit) : null;
}

// Largest outside diameter between a and b (mm): the ends and every corner in between
function maxDiaIn(pts, a, b) {
  const ds = [diaAt(pts, a), diaAt(pts, b), ...pts.filter((p) => p.z >= a && p.z <= b).map((p) => p.d)];
  return Math.max(...ds.filter((d) => d !== null));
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
    if (!(f.dia > 0) && f.at > EPS) add('a floor of 0 mm would cut the part off. Give it a diameter.');
    const maxD = maxDiaIn(pts, f.at, f.at + f.width);
    if (f.dia >= maxD - EPS) add('the floor is not below the part here, so there is nothing to cut.');
    else if ((maxD - f.dia) / 2 > cfg.reachMm + EPS) add(`it is deeper than the parting blade reaches (${cfg.reachMm} mm).`);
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
  const safeX = maxDiaIn(pts, 0, lengthOf(design.sections)) + 2 * cfg.clearanceMm;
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
    const startX = maxDiaIn(pts, a, b) + 2 * cfg.clearanceMm;   // clear of the part, so the rapid is safe
    out.push(
      `G00 X${ctx.x(safeX)}`,
      `G00 Z${edgeOf(ctx, a + h, size)}`,
      `G00 X${ctx.x(startX)}`,
      `G75 R${n3(cfg.retractMm)}`,
      `G75 X${ctx.x(g.dia)} Z${edgeOf(ctx, b - h, size)} P${micro(cfg.peckMm)} Q${micro(Math.min(cfg.stepMm, size))} F${cfg.roughFeed}`,
      `G01 X${ctx.x(g.dia)} F${cfg.finishFeed}`,
      `G01 Z${edgeOf(ctx, b - h, size)}`,
      `G00 X${ctx.x(startX)} Z${edgeOf(ctx, b - h, size)}`   // Z stated: the retract's wall check needs the exact Z
      , `G00 X${ctx.x(safeX)}`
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
    const { a, b, top } = dip;
    // The rough floor stays above the part inside the dip, and below the running maximum it starts from
    const roughD = Math.min(top, maxDiaIn(pts, a, b) + 2 * cfg.roughAllowMm);
    const startX = top + 2 * cfg.clearanceMm;
    out.push(
      `G00 X${ctx.x(startX)}`,   // out first, then along: the start diameter only grows from dip to dip
      `G00 Z${edgeOf(ctx, a + h, size)}`,
      `G75 R${n3(cfg.retractMm)}`,
      `G75 X${ctx.x(roughD)} Z${edgeOf(ctx, b - h, size)} P${micro(cfg.peckMm)} Q${micro(Math.min(cfg.stepMm, size))} F${cfg.roughFeed}`,
      `G00 X${ctx.x(startX)}`
    );
    // The centres run past both ends, so the floor is exact wherever the part is monotone under the blade
    const lo = Math.max(0, a - h);
    const hi = Math.min(T, b + h);
    const centres = [];
    for (let c = lo; c < hi; c += TRACE_MM) centres.push(c);
    centres.push(hi);
    const floors = centres.map((c) => maxDiaIn(pts, Math.max(0, c - h), Math.min(T, c + h)));
    // The trace takes at most layerMm of radius a pass: one deep bite stalls the motor
    const lowest = Math.min(...floors);
    let level = roughD;
    do {
      level = Math.max(lowest, level - 2 * cfg.layerMm);
      const ds = floors.map((d) => Math.max(d, level));
      out.push(`G00 Z${edgeOf(ctx, centres[0], size)}`);
      centres.forEach((c, j) => {
        if (j > 0 && j < ds.length - 1 && ds[j] === ds[j - 1] && ds[j] === ds[j + 1]) return;   // mid-flat
        out.push(`G01 X${ctx.x(ds[j])} Z${edgeOf(ctx, c, size)} F${cfg.finishFeed}`);
      });
      // The trace can end over a bigger section past the dip: retract outwards from there, never in
      out.push(`G00 X${ctx.x(Math.max(top, ds[ds.length - 1]) + 2 * cfg.clearanceMm)}`);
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
