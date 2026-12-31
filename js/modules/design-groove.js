// Part designer: grooves and necks. Pure: no DOM. Format: design-common.js.
// Outside grooves: G75 roughs with the parting blade (peck in X, step in Z), a G01 trace finishes the floor.
// The floor is at dia wherever the part is larger than dia, as shapeAt() draws it. Inside grooves are refused:
// the lathe has no internal grooving tool (the boring bar and internal thread cut with a point, not a width).
import { toolWord } from '../gcode/mill-program.js';
import { lengthOf, profilePoints, diaAt } from './design-common.js';

const EPS = 1e-6;
const n3 = (v) => v.toFixed(3);
const micro = (mm) => String(Math.round(mm * 1000));   // G75 P and Q: whole microns
const ENTRY = (cfg) => ({ tool: 'parting', size: cfg.bladeMm, offsetX: 0, offsetZ: cfg.bladeMm / 2, noseRadius: 0.1, tip: 3 });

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
    if (f.width < cfg.bladeMm - EPS) add(`${f.width} mm is narrower than the ${cfg.bladeMm} mm parting blade.`);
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

/** G-code blocks for design-program.js. ctx: see designProgram. failed: write no program at all. */
export function lines(design, ctx) {
  const list = grooves(design).map(({ f }) => f);
  if (!list.length) return { lines: [], warnings: [], failed: false };
  const cfg = ctx.cfg.groove;
  const blade = ctx.station('parting', cfg.bladeMm, ENTRY(cfg));
  if (blade === null) {
    return { lines: [], warnings: ['The tool table is full. Free a station for the parting blade.'], failed: true };
  }
  const pts = profilePoints(design);
  const h = cfg.bladeMm / 2;
  // Program Z is the blade's far edge (offsetZ of the tool): the cutting centre sits h before it
  const edge = (centre) => ctx.z(centre + h);
  const out = [toolWord(blade), `G97 S${cfg.rpm} M03`];
  for (const g of [...list].sort((p, q) => p.at - q.at)) {
    const a = g.at;
    const b = g.at + g.width;
    const dia = g.dia;
    const startX = maxDiaIn(pts, a, b) + 2 * cfg.clearanceMm;   // clear of the part, so the rapid is safe
    out.push(
      `G00 X${ctx.x(startX)} Z${edge(a + h)}`,
      `G75 R${n3(cfg.retractMm)}`,
      `G75 X${ctx.x(dia)} Z${edge(b - h)} P${micro(cfg.peckMm)} Q${micro(cfg.stepMm)} F${cfg.roughFeed}`,
      `G01 X${ctx.x(dia)} F${cfg.finishFeed}`,
      `G01 Z${edge(b - h)}`,
      `G00 X${ctx.x(startX)}`
    );
  }
  out.push(`G00 X${ctx.x(ctx.cfg.parkX)} Z${n3(ctx.cfg.parkZ)}`);
  return { lines: out, warnings: [], failed: false };
}

/** Extra bar (mm) these cuts need past the part's back face. */
export function overrunMm() {
  return 0;
}
