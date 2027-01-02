// The part designer's format, shared by the screen, the program writer and the STL import. Pure.
//
// The model is in the ZX plane with radial coordinates (r >= 0, z). Diameters (2 * r) appear only on screen, in
// G-code, and in stored designs (see fromStored / toStored).
//
// design = {
//   material, partOff,
//   sections: [{ len, r1, r2, shape }]  outside, from the free end (z = 0) towards the chuck; may get smaller (balls, necks)
//   bore:     [{ len, r1, r2, shape }]  inside, from the free end inwards; never gets bigger
//   features: [
//     { type: 'groove', side: 'out'|'in', at, width, floorR }    necks too; floorR = bottom radius
//                                                   optional relief: true = a thread's run-out; it goes with the thread it touches
//     { type: 'thread', side: 'out'|'in', at, len, pitch }       on the diameter already there
//     { type: 'flats', at, len, sides, across }
//     { type: 'slot', at, len, width, depth, count }             along the part, count evenly spaced
//     { type: 'crossHole', at, holeR, depth, count }             radial; at = hole centre, holeR = hole radius
//     { type: 'gear', at, width, module, teeth }
//     { type: 'knurl', at, len, pitch, pattern }                 outside, on a plain cylinder; pattern 1 diamond, 3 straight, 4 diagonal
//   on the open end face (at is always 0):
//     { type: 'socket', at, sides, across, depth }               sides 6 (hex) or 4; a flat faces angle 0
//     { type: 'screwSlot', at, arms, width, depth }              arms 2 (straight) or 4 (cross)
//     { type: 'holeCircle', at, count, holeR, circleR, depth }   holes along the part, on a circle of radius circleR
//   ]
// }
// A section with shape 'spline' (smooth, outside only) also has midR: one or two middle radii, evenly spaced.
// All lengths in mm; "at" is the distance from the free end to the near edge (hole: its centre).
import { cutterProfile, gearData } from '../sim/gearmath.js';
export const SHAPES = ['line', 'convex', 'concave'];
const EPS = 1e-6;
export const FEATURES = {
  groove: ['at', 'width', 'floorR'], thread: ['at', 'len', 'pitch'], flats: ['at', 'len', 'sides', 'across'],
  slot: ['at', 'len', 'width', 'depth', 'count'], crossHole: ['at', 'holeR', 'depth', 'count'],
  gear: ['at', 'width', 'module', 'teeth'], knurl: ['at', 'len', 'pitch', 'pattern'],
  socket: ['at', 'sides', 'across', 'depth'], screwSlot: ['at', 'arms', 'width', 'depth'],
  holeCircle: ['at', 'count', 'holeR', 'circleR', 'depth']
};
export const isFace = (f) => f.type === 'socket' || f.type === 'screwSlot' || f.type === 'holeCircle';
// Where a feature starts and ends from the free end (a hole's at is its centre; face work sits on the face)
export const spanOf = (f) => (f.type === 'crossHole' ? [f.at - f.holeR, f.at + f.holeR]
  : [f.at, isFace(f) ? f.at : f.at + (f.len ?? f.width ?? 0)]);
/** How far from the axis a face cut reaches (for taps and drawing; a slot runs right across). */
export const faceReach = (f) => (f.type === 'socket' ? f.across / 2 / Math.cos(Math.PI / f.sides)
  : f.type === 'holeCircle' ? f.circleR + f.holeR : Math.max(f.width / 2, 2));
const SIDED = ['groove', 'thread'];
const num = (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0;

// Stored designs (drafts, saved parts, own shapes, samples, starters) keep diameters: every load goes through
// fromStored (before normalise), every save through toStored. Keys keep their order, so the saved JSON is unchanged.
const SECTION_KEYS = [['d1', 'r1'], ['d2', 'r2'], ['mids', 'midR']];          // [stored, model]
const FEATURE_KEYS = { groove: [['dia', 'floorR']], crossHole: [['dia', 'holeR']], holeCircle: [['dia', 'holeR'], ['circle', 'circleR']] };
function convert(design, from, to, scale) {
  if (!design || typeof design !== 'object') return design;
  const times = (v) => (typeof v === 'number' ? v * scale : v);     // anything else is left for normalise to refuse
  const rename = (item, keys) => (item && typeof item === 'object' ? Object.fromEntries(Object.entries(item).flatMap(([k, v]) => {
    const pair = keys.find((p) => p[from] === k);
    if (pair) return [[pair[to], Array.isArray(v) ? v.map(times) : times(v)]];
    return keys.some((p) => p[to] === k) ? [] : [[k, v]];
  })) : item);
  const out = { ...design };
  for (const list of ['sections', 'bore']) if (Array.isArray(out[list])) out[list] = out[list].map((s) => rename(s, SECTION_KEYS));
  if (Array.isArray(out.features)) out.features = out.features.map((f) => rename(f, FEATURE_KEYS[f?.type] ?? []));
  return out;
}
export const fromStored = (design) => convert(design, 0, 1, 0.5);
export const toStored = (design) => convert(design, 1, 0, 2);

/** A design in model form (storage goes through fromStored first), or null if it is not one. Values out of range are left for the checks. */
export function normalise(raw, { materials, defaultMaterial }) {
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.sections)) return null;   // no sections: a blank part
  const list = (v) => (Array.isArray(v) ? v : []);
  const section = (s) => {
    if (!(s && num(s.len) && num(s.r1) && num(s.r2))) return null;
    if (s.shape === 'spline') {
      const ok = Array.isArray(s.midR) && s.midR.length >= 1 && s.midR.length <= 2 && s.midR.every(num);
      return ok ? { len: s.len, r1: s.r1, r2: s.r2, shape: 'spline', midR: [...s.midR] } : null;
    }
    return SHAPES.includes(s.shape) ? { len: s.len, r1: s.r1, r2: s.r2, shape: s.shape } : null;
  };
  const feature = (f) => {
    const keys = FEATURES[f?.type];
    if (!keys || !keys.every((k) => num(f[k]))) return null;
    const out = { type: f.type };
    if (SIDED.includes(f.type)) out.side = f.side === 'in' ? 'in' : 'out';
    for (const k of keys) out[k] = f[k];
    if (f.type === 'groove' && f.relief === true) out.relief = true;
    return out;
  };
  const sections = raw.sections.map(section);
  const bore = list(raw.bore).map(section);
  const features = list(raw.features).map(feature);
  if ([...sections, ...bore, ...features].includes(null)) return null;
  return {
    material: materials.includes(raw.material) ? raw.material : defaultMaterial,
    partOff: raw.partOff === true, sections, bore, features
  };
}

export const lengthOf = (sections) => sections.reduce((t, s) => t + s.len, 0);

// A smooth section is a monotone cubic (PCHIP) through its start radius, middle radii (evenly spaced along the length)
// and end radius: smooth (first derivative continuous), and between two knots it never goes outside their radii,
// so it cannot overshoot into a dip nobody drew. Every outline sees it as short straight chords (expandSmooth),
// so the program, the views and the checks need no curve of their own. shortcut: chords, not arcs; 1 mm each,
// at most 250 per section.
const CHORD_MM = 1;
// Slopes at the knots of a monotone cubic through y (even spacing h). A knot where the curve turns is flat.
function pchipSlopes(y, h) {
  const d = Array.from({ length: y.length - 1 }, (_, k) => (y[k + 1] - y[k]) / h);
  const edge = (a, b) => {                          // a: the secant at the end, b: the next one in
    let m = (3 * a - b) / 2;
    if (Math.sign(m) !== Math.sign(a)) m = 0;
    else if (Math.sign(a) !== Math.sign(b) && Math.abs(m) > Math.abs(3 * a)) m = 3 * a;
    return m;
  };
  const inner = d.slice(0, -1).map((a, k) => (a * d[k + 1] <= 0 ? 0 : (2 * a * d[k + 1]) / (a + d[k + 1])));
  return [edge(d[0], d[1]), ...inner, edge(d[d.length - 1], d[d.length - 2])];
}

/** Straight sections (shape 'line') that make up a smooth section: its start and end radius are exact. */
export function smoothChords(sec) {
  const y = [sec.r1, ...sec.midR, sec.r2];
  const n = y.length - 1;
  const h = sec.len / n;
  const m = pchipSlopes(y, h);
  const radial = (z) => {
    const i = Math.min(n - 1, Math.floor(z / h));
    const u = (z - i * h) / h;
    const u2 = u * u;
    const u3 = u2 * u;
    return (2 * u3 - 3 * u2 + 1) * y[i] + (u3 - 2 * u2 + u) * h * m[i] + (3 * u2 - 2 * u3) * y[i + 1] + (u3 - u2) * h * m[i + 1];
  };
  const N = Math.min(250, Math.max(8, Math.ceil(sec.len / CHORD_MM)));
  const rs = Array.from({ length: N + 1 }, (_, j) => (j === 0 ? y[0] : j === N ? y[n] : radial(j * sec.len / N)));
  return rs.slice(1).map((r2, j) => ({ len: sec.len / N, r1: rs[j], r2, shape: 'line' }));
}

/** The sections with each smooth one replaced by its chords. Every piece carries its card index as card. */
export function expandSmooth(sections) {
  return sections.flatMap((s, card) => (s.shape === 'spline' ? smoothChords(s) : [s]).map((c) => ({ ...c, card })));
}

/** The middle radii for count (1 or 2): the ones the section has, evenly spaced for the rest (to 0.001 of diameter). */
export function midRFor(sec, count) {
  return Array.from({ length: count }, (_, k) => sec.midR?.[k]
    ?? Math.round(2 * (sec.r1 + (sec.r2 - sec.r1) * (k + 1) / (count + 1)) * 1000) / 1000 / 2);
}

// Sections with their start and end distance from the free end (mm).
export function geometry(sections) {
  let s = 0;
  return sections.map((sec) => {
    const s0 = s;
    s += sec.len;
    return { ...sec, s0, s1: s };
  });
}

/**
 * The dimension lines of one card: [{ key (its field), from, to, toward? }], points {z, r} in mm (r below 0: under the
 * axis). toward: a diameter line sits at an end face, and this is the z to nudge it towards.
 */
export function dimLines(design, sel) {
  const item = sel && design[{ section: 'sections', bore: 'bore', feature: 'features' }[sel.kind]]?.[sel.index];
  if (!item || !design.sections.length) return [];
  const across = (key, z, r, toward) => ({ key, from: { z, r }, to: { z, r: -r }, toward });
  const along = (key, z0, z1, r) => ({ key, from: { z: z0, r }, to: { z: z1, r } });
  if (sel.kind !== 'feature') {
    const g = geometry(design[sel.kind === 'bore' ? 'bore' : 'sections'])[sel.index];
    const mids = item.shape === 'spline' ? item.midR : [];
    const mid = (g.s0 + g.s1) / 2;
    const out = [along('len', g.s0, g.s1, Math.max(item.r1, item.r2, ...mids)), across('r1', g.s0, item.r1, mid)];
    if (sel.kind === 'section' || item.r1 !== item.r2) out.push(across('r2', g.s1, item.r2, mid));   // a straight hole has one Ø
    mids.forEach((r, k) => out.push(across(`mid${k}`, g.s0 + ((k + 1) * item.len) / (mids.length + 1), r, mid)));
    return out;
  }
  const top = Math.max(...profilePoints(design).map((p) => p.r));
  if (isFace(item)) {                               // depth along the part, sizes across the face
    const edge = radiusAt(profilePoints({ sections: design.sections }), 0) ?? top;
    const out = [along('depth', 0, item.depth, edge)];
    const size = item.type === 'socket' ? ['across', item.across / 2] : item.type === 'screwSlot' ? ['width', item.width / 2] : ['circleR', item.circleR];
    out.push(across(size[0], 0, size[1], item.depth));
    return out;
  }
  const width = item.len !== undefined ? 'len' : 'width';   // a slot's width is round the bar, not along it
  const len = item[width] ?? 0;
  const mid = item.at + len / 2;                    // a side hole's "at" is its centre
  const out = [];
  if (item.at > 0) out.push(along('at', 0, item.at, top));
  if (len > 0) out.push(along(width, item.at, item.at + len, top));
  if (item.holeR > 0) out.push(along('holeR', item.at - item.holeR, item.at + item.holeR, top));
  if (item.floorR > 0) out.push(across('floorR', mid, item.floorR));
  if (item.across > 0) out.push(across('across', mid, item.across / 2));
  if (item.depth > 0) {                             // down from the bar there, as shapeAt cuts it
    const z = item.holeR > 0 ? item.at : mid;
    const outline = profilePoints({ sections: design.sections });
    const bar = item.holeR > 0 ? radiusAt(outline, z) ?? top : topIn(outline, item.at, item.at + len);
    out.push({ key: 'depth', from: { z, r: bar }, to: { z, r: bar - item.depth } });
  }
  return out;
}

// One-way arc through both ends: a quarter circle or less, or it would turn back on itself and G71
// could not rough it. The longer of the two sides (length, radius step) decides where the centre is.
// A narrowing section (a bore: r2 < r1) gets its centre from the chord instead. "Convex" means the arc
// lies at a larger radius than the chord, the same as on the outside.
export function arcOf(sec) {
  const ds = sec.len;
  const dr = sec.r2 - sec.r1;
  if (sec.shape === 'line' || !(Math.abs(dr) > EPS)) return null;
  const convex = sec.shape === 'convex';
  const h = Math.abs(dr);
  const R = (ds * ds + h * h) / (2 * Math.min(ds, h));
  if (dr < 0) {
    const L = Math.hypot(ds, dr);                       // chord length
    const t = Math.sqrt(R * R - L * L / 4);             // centre's distance from the chord's middle
    const sigma = convex ? -1 : 1;                      // convex: centre on the smaller-radius side
    const ms = (sec.s0 + sec.s1) / 2, mr = (sec.r1 + sec.r2) / 2;
    return { convex, R, c: { s: ms + sigma * t * (-dr / L), r: mr + sigma * t * (ds / L) } };
  }
  let c;
  if (convex) c = dr >= ds ? { s: sec.s0 + R, r: sec.r1 } : { s: sec.s1, r: sec.r2 - R };
  else c = ds >= dr ? { s: sec.s0, r: sec.r1 + R } : { s: sec.s1 - R, r: sec.r2 };
  return { convex, R, c };
}

// An arc's start angle and sweep (radians) about its centre, from the section's ends.
function arcAngles(sec, arc) {
  const { c } = arc;
  const a1 = Math.atan2(sec.r1 - c.r, sec.s0 - c.s);
  let sweep = Math.atan2(sec.r2 - c.r, sec.s1 - c.s) - a1;
  if (sweep > Math.PI) sweep -= 2 * Math.PI;
  if (sweep < -Math.PI) sweep += 2 * Math.PI;
  return { a1, sweep };
}
const arcPoint = (arc, a) => ({ z: arc.c.s + arc.R * Math.cos(a), r: arc.c.r + arc.R * Math.sin(a) });

/**
 * What the roughing and finishing cycles cut: the running maximum of the outside, so it never gets smaller
 * towards the chuck. pieces: [{ s0, r0, s1, r1, arc }] in order; arc is arcOf's answer (null for a line) and a
 * split arc keeps its centre; a flat piece has r0 = r1. dips: where the outside sits under that maximum, which
 * the parting blade cuts: [{ a, b, topR, lowR, section }] (distances from the free end, radii; section = the
 * index where it starts; lowR = the smallest radius in it).
 */
export function envelopeOf(sections) {
  const pieces = [];
  const dips = [];
  let top = 0;
  const flat = (s0, s1, r) => pieces.push({ s0, r0: r, s1, r1: r, arc: null });
  const addDip = (a, b, lowR, section) => {
    const last = dips[dips.length - 1];
    if (last && Math.abs(last.b - a) < EPS && Math.abs(last.topR - top) < EPS / 2) {
      last.b = b;
      last.lowR = Math.min(last.lowR, lowR);
    } else dips.push({ a, b, topR: top, lowR, section });
  };
  geometry(expandSmooth(sections)).forEach((sec, k) => {
    const i = sec.card;
    const arc = arcOf(sec);
    if (sec.r2 < sec.r1 - EPS / 2) {                   // falling: the maximum holds, the outside dips under it
      top = Math.max(top, sec.r1);
      flat(sec.s0, sec.s1, top);
      addDip(sec.s0, sec.s1, sec.r2, i);
    } else if (sec.r1 >= top - EPS / 2) {              // starts at or above the maximum: cut as drawn
      pieces.push({ s0: sec.s0, r0: sec.r1, s1: sec.s1, r1: sec.r2, arc });
      top = Math.max(top, sec.r2);
    } else if (sec.r2 <= top + EPS / 2) {              // rising, still under the maximum all the way
      flat(sec.s0, sec.s1, top);
      addDip(sec.s0, sec.s1, sec.r1, i);
    } else {                                           // rising through the maximum: split where it crosses
      const x = crossing(sec, arc, top);
      flat(sec.s0, x.s, top);
      addDip(sec.s0, x.s, sec.r1, i);
      pieces.push({ s0: x.s, r0: top, s1: sec.s1, r1: sec.r2, arc });
      top = sec.r2;
    }
  });
  return { pieces, dips: dips.filter((d) => (d.topR - d.lowR) > EPS / 2) };
}

// Where a rising section's outside reaches radius r. Bisects along the arc's sweep (the radius is monotone on it).
function crossing(sec, arc, r) {
  if (!arc) return { s: sec.s0 + (r - sec.r1) / (sec.r2 - sec.r1) * sec.len };
  const { a1, sweep } = arcAngles(sec, arc);
  const sign = (t) => Math.sign(arcPoint(arc, a1 + sweep * t).r - r);
  const start = sign(0);
  let lo = 0, hi = 1;
  for (let k = 0; k < 60; k++) {
    const mid = (lo + hi) / 2;
    if (sign(mid) === start) lo = mid; else hi = mid;
  }
  return { s: arcPoint(arc, a1 + sweep * (lo + hi) / 2).z };
}

/** Polyline of the outside, [{z, r}] in mm; z = distance from the free end, r = radius. Arcs are sampled. */
export function profilePoints(design) {
  const pts = [];
  for (const sec of geometry(expandSmooth(design.sections))) {
    const last = pts[pts.length - 1];
    if (!last || last.z !== sec.s0 || last.r !== sec.r1) pts.push({ z: sec.s0, r: sec.r1 });
    const arc = arcOf(sec);
    if (arc) {
      const { a1, sweep } = arcAngles(sec, arc);
      const n = Math.max(2, Math.ceil(arc.R * Math.abs(sweep) / 0.2));
      for (let i = 1; i < n; i++) pts.push(arcPoint(arc, a1 + sweep * i / n));
    }
    pts.push({ z: sec.s1, r: sec.r2 });
  }
  return pts;
}

/** Radius of a polyline from profilePoints at z, or null outside it. */
export function radiusAt(points, z) {
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    if (z >= a.z && z <= b.z && b.z > a.z) return a.r + (b.r - a.r) * (z - a.z) / (b.z - a.z);
  }
  return null;
}

// Outermost metal at angle theta of a gear's teeth cut into a blank of radius R: the disc leaves the tooth
// spaces (cutterProfile's half width at each radius above the root), centred on each divide.
function gearTop(f, R, theta) {
  const g = gearData(f.module, f.teeth);
  const h = g.rootDia / 2;
  const prof = cutterProfile(f.module, g.cutterNumber);
  const P = (2 * Math.PI) / f.teeth;
  const lateral = Math.abs(Math.sin(theta - Math.round(theta / P) * P));   // from the nearest divide
  for (let r = R; r > h; r -= 0.02) {
    if (r * lateral >= prof.halfWidth(r - h)) return r;   // a tooth here, the outside of the blank
  }
  return h;
}

// Highest radius of the outside between two z (mm).
function topIn(points, z0, z1) {
  let r = radiusAt(points, z0) ?? 0;
  for (const p of points) if (p.z > z0 && p.z < z1) r = Math.max(r, p.r);
  return Math.max(r, radiusAt(points, z1) ?? 0);
}

/**
 * The finished part as radii (mm) at distance z from the free end and angle theta (radians):
 * { outer, inner }, plus gaps [[lo, hi]] where holes of a hole circle cross the ray. For the preview, the checks
 * and the tests. Milled features follow the cutters (design-mill.js, design-face.js).
 */
export function shapeAt(design, z, theta = 0, cache = {}) {
  cache.out ??= profilePoints({ sections: design.sections });
  cache.in ??= design.bore?.length ? profilePoints({ sections: design.bore }) : [];
  const r0 = radiusAt(cache.out, z);
  if (r0 === null) return { outer: 0, inner: 0 };
  let outer = r0;
  let inner = radiusAt(cache.in, z) ?? 0;
  let slotted = false;
  const gaps = [];
  const off = (a) => Math.atan2(Math.sin(theta - a), Math.cos(theta - a));   // theta from a, -PI..PI
  for (const f of design.features ?? []) {
    const inside = z >= f.at && z <= f.at + (f.len ?? f.width ?? 0);
    if (f.type === 'groove' && inside) {
      if (f.side === 'in') inner = Math.max(inner, f.floorR);
      else outer = Math.min(outer, f.floorR);
    } else if (f.type === 'flats' && inside) {
      for (let k = 0; k < f.sides; k++) {
        const c = Math.cos(off(2 * Math.PI * k / f.sides));
        if (c > 0) outer = Math.min(outer, f.across / 2 / c);
      }
    } else if (f.type === 'slot' && inside) {
      // The cutter's bottom is one radius along the whole slot: the highest point of the bar there, less the
      // depth. The ends are round (the cutter's edge), so the slot narrows over its last half width.
      const floor = topIn(cache.out, f.at, f.at + f.len) - f.depth;
      const rc = f.width / 2;
      const dz = Math.max(0, f.at + rc - z, z - (f.at + f.len - rc));
      const half = Math.sqrt(Math.max(0, rc * rc - dz * dz));   // half the slot's width at this z
      for (let k = 0; k < f.count; k++) {
        const a = off(2 * Math.PI * k / f.count);
        if (Math.cos(a) > 0 && outer * Math.abs(Math.sin(a)) <= half) outer = Math.min(outer, floor);
      }
    } else if (f.type === 'crossHole' && Math.abs(z - f.at) < f.holeR) {
      // Drill with a 118 degree point: the hole's rim is at the bar's diameter less the depth, the bottom a cone
      const Rb = (radiusAt(cache.out, f.at) ?? 0) - f.depth;
      const H = 1 / Math.tan(59 * Math.PI / 180);   // cone height per mm of radius
      const dz = z - f.at;
      const drills = Array.from({ length: f.count }, (_, k) => off(2 * Math.PI * k / f.count))
        .map((a) => ({ c: Math.cos(a), sn: Math.abs(Math.sin(a)) })).filter((h) => h.c > 0);
      const cut = (r) => drills.some(({ c, sn }) => {   // is this point of the ray drilled away?
        const rho = Math.hypot(dz, r * sn);
        return rho <= f.holeR && r * c >= Rb - (f.holeR - rho) * H;
      });
      const top = outer;
      outer = 0;
      for (let r = top; r > 0; r -= 0.02) if (!cut(r)) { outer = r; break; }   // the outermost metal left
    } else if (f.type === 'gear' && inside) {
      outer = Math.min(outer, gearTop(f, outer, theta));
    } else if (f.type === 'socket' && z >= f.at && z <= f.at + f.depth) {
      const c = Math.max(...Array.from({ length: f.sides }, (_, k) => Math.cos(off((2 * Math.PI * k) / f.sides))));
      inner = Math.max(inner, f.across / 2 / c);
    } else if (f.type === 'screwSlot' && z >= f.at && z <= f.at + f.depth) {
      // Each arm is a strip from the centre out; the cutter's round end covers the middle
      let reach = f.width / 2;
      for (let k = 0; k < f.arms; k++) {
        const a = off((2 * Math.PI * k) / f.arms);
        if (Math.cos(a) > 0) reach = Math.max(reach, f.width / 2 / Math.abs(Math.sin(a)));
      }
      inner = Math.max(inner, reach);
      slotted = true;
    } else if (f.type === 'holeCircle' && z >= f.at) {
      // A drill point below the full depth
      const rh = Math.min(f.holeR, (f.at + f.depth - z) * Math.tan(59 * Math.PI / 180) + f.holeR);
      if (!(rh > 0)) continue;
      for (let k = 0; k < f.count; k++) {
        const a = off((2 * Math.PI * k) / f.count);
        const q = rh * rh - (f.circleR * Math.sin(a)) ** 2;
        const mid = f.circleR * Math.cos(a);
        if (q > 0 && mid + Math.sqrt(q) > 0) gaps.push([Math.max(0, mid - Math.sqrt(q)), mid + Math.sqrt(q)]);
      }
    }
  }
  if (slotted && inner >= outer) return { outer: 0, inner: 0 };
  const out = { outer: Math.max(0, outer), inner: Math.max(0, Math.min(inner, outer)) };
  return gaps.length ? { ...out, gaps } : out;
}
