// Part designer: knurling, a grip texture pressed into a plain outside cylinder by the knurl wheel. Pure: no DOM.
// Format: design-common.js. The widest wheel (config/gcode.json knurl.wheels: 8, 4 or 2 mm) that fits the length is used;
// its centre runs from the feature's start + half its width to its end - half its width, so the grip covers exactly at..at+len. The wheel sinks pressMm into the bar (the simulator
// refuses more than 1.5 mm). Tool size = pattern + pitch / 10, the knurl sizes in config/tools.json.
import { lengthOf, profilePoints, radiusAt } from './design-common.js';
import { toolWord } from '../gcode/mill-program.js';

const EPS = 1e-6;
const STEP = 0.05;
const n3 = (v) => v.toFixed(3);
const PATTERN_NAME = { 1: 'DIAMOND', 3: 'STRAIGHT', 4: 'DIAGONAL' };

const knurls = (design) => (design.features ?? []).flatMap((f, i) => (f.type === 'knurl' ? [{ f, i }] : []));
// Distance range a feature covers along the part (mm)
const spanOf = (f) => (f.type === 'crossHole' ? [f.at - f.holeR, f.at + f.holeR] : [f.at, f.at + (f.len ?? f.width ?? 0)]);
const onOutside = (f) => f.side !== 'in';   // inside grooves and threads are in the bore, not on the wheel's cylinder

/** The tool size of a knurl feature: pattern + pitch / 10 (1.16 = diamond 1.6 mm). */
export const sizeOf = (f) => Math.round((f.pattern + f.pitch / 10) * 100) / 100;

/** Problems with the knurls, as [{section, feature, message}]. limits.knurl: config.designProgram.knurl. */
export function check(design, limits) {
  const list = knurls(design);
  if (!list.length) return [];
  const cfg = limits.knurl;
  const total = lengthOf(design.sections);
  const pts = profilePoints({ sections: design.sections });
  const out = [];
  list.forEach(({ f, i }, k) => {
    const add = (message) => out.push({ section: null, feature: i, message: `Knurl ${k + 1}: ${message}` });
    if (!cfg.pitchesMm.includes(f.pitch)) return add(`pitch ${f.pitch} mm has no wheel. Use ${cfg.pitchesMm.join(', ')} mm.`);
    if (!cfg.patterns.includes(f.pattern)) return add('the pattern must be diamond, straight or diagonal.');
    if (!(f.len >= cfg.wheelMm - EPS)) return add(`it is ${f.len} mm long; a knurl needs at least ${cfg.wheelMm} mm, the wheel's width.`);
    if (f.at < -EPS || f.at + f.len > total + EPS) return add('the knurl runs past the end of the part.');
    const R = radiusAt(pts, f.at + f.len / 2);
    if (!(R !== null && 2 * R >= cfg.minDiaMm - EPS)) return add(`the diameter is ${R === null ? R : 2 * R} mm; a knurl needs at least ${cfg.minDiaMm} mm.`);
    for (let s = f.at + STEP; s < f.at + f.len - EPS; s += STEP) {
      const r = radiusAt(pts, s);
      if (r === null || Math.abs(r - R) > EPS / 2) {
        return add(`it needs a plain cylinder from ${f.at} to ${f.at + f.len} mm; the diameter changes there.`);
      }
    }
    // A bigger diameter just beside the knurl is in the wheel's reach and the simulator refuses the press there
    for (let s = Math.max(0, f.at - cfg.clearMm); s <= Math.min(total, f.at + f.len + cfg.clearMm); s += STEP) {
      const r = radiusAt(pts, s);
      if (r !== null && r > R + EPS / 2) return add(`a bigger diameter is within ${cfg.clearMm} mm of it; the wheel needs clear room beside it.`);
    }
    (design.features ?? []).forEach((g, j) => {
      if (j === i || !onOutside(g)) return;
      const [a, b] = spanOf(g);
      if (Math.min(b, f.at + f.len) - Math.max(a, f.at) > EPS) add(`it overlaps ${g.type === 'knurl' ? 'another knurl' : g.type} ${j + 1}.`);
    });
  });
  return out;
}

/** G-code blocks for the knurls (design-program.js). ctx: see designProgram. failed: write no program at all. */
export function lines(design, ctx) {
  const cfg = ctx.cfg.knurl;
  const pts = profilePoints(design);
  const out = [];
  const clear = ctx.barDia + 2 * cfg.clearanceMm;   // outside the bar: every move to and from here is clear
  for (const { f } of knurls(design)) {
    const wheel = cfg.wheels.find((w) => w.widthMm <= f.len + EPS);
    const h = wheel.widthMm / 2;
    const size = sizeOf(f);
    const station = ctx.station(wheel.tool, size, { tool: wheel.tool, size, offsetX: 0, offsetZ: 0, noseRadius: 0, tip: 0 });
    if (station === null) {
      return { lines: [], warnings: ['The tool table is full. Free a station for the knurling wheel.'], failed: true };
    }
    const R = radiusAt(pts, f.at + f.len / 2);
    out.push(
      `(KNURL ${PATTERN_NAME[f.pattern]} ${f.pitch} MM PITCH)`,
      toolWord(station),
      `G97 S${cfg.rpm} M03`,
      `G00 X${ctx.x(clear)} Z${ctx.z(f.at + h)}`,
      `G01 X${ctx.xr(R - cfg.pressMm)} F${cfg.plungeMmRev}`,          // pressed in, fed
      `G01 Z${ctx.z(f.at + f.len - h)} F${cfg.feedMmRev}`,
      `G01 X${ctx.x(clear)} F${cfg.plungeMmRev}`                           // out, fed: no rapid beside the wheel
    );
  }
  // Park: the next tool rapids from here in a straight line, which would cross the part
  if (out.length) out.push(`G00 X${ctx.x(ctx.cfg.parkX)} Z${ctx.cfg.parkZ.toFixed(3)}`);
  return { lines: out, warnings: [], failed: false };
}

/** Extra bar (mm) the knurls need past the part's back face. */
export function overrunMm() {
  return 0;
}
