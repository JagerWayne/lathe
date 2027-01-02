// Part designer: what the "+ Add" menu offers. Pure: no DOM. Format: design-common.js.
//
//   MENU = [{ group, items: [{ id, label, places: ['before','after','replace'] | ['on'] | ['edge'] }] }]
//     places: a shape goes before/after/replaces the selected section; a feature goes 'on' it;
//     chamfer/fillet go on one end of it ('edge').
//   fields(id, design, sel, limits) -> [{ key, label, type: 'number'|'select', value, step?, options?: [[value, label]] }]
//     already filled with values that work here.
//   build(id, values, design, sel, place, limits) -> { design, selection } | { error, fixes? }
//     place: 'before'|'after'|'replace'|'on'|'start'|'end' (start/end = which edge). fixes = [{label, design, selection}].
//     The screen shows the built design (new part selected) as the preview; Add keeps it as one undo step.
//   fixes(design, problem, limits) -> [{ label, design, selection }]   for a { section, feature, bore, message } problem
//   ownShape(design, sel) -> entry | null (plain JSON the screen stores, in diameters); entries also work as build() ids:
//     id 'own', values = entry
// Form values (d1, d2, dia) are diameters, as on screen; the design they build holds radii.
import { geometry, normalise, fromStored, toStored, spanOf } from './design-common.js';
import { SOCKET_SIZES, socketFor } from './design-face.js';
import { gearData } from '../sim/gearmath.js';
import { sectionOf, commit, addSections, splitSection, fixesFor, flip } from './design-edit.js';

// A run-out groove for the threading tool: down to the thread root (no thinner than the thread), about two pitches wide.
// Not a DIN 76 relief (no checked table); a standard entry may give its own.
const reliefOf = (t) => t.relief ?? { width: Math.ceil(2 * t.pitch), dia: coreDia(t.dia, t.pitch) };
import { THREADS, GROOVES, HEADS } from './design-standards.js';
import { coreDia } from './design-thread.js';

const LEN = 10;          // mm: default length of a new section
const EPS = 1e-6;
const r3 = (v) => Math.round(v * 1000) / 1000;
const fmt = (v) => String(+v.toFixed(2));
const copy = (v) => JSON.parse(JSON.stringify(v));
const near = (list, key, v) => list.reduce((a, b) => (Math.abs(b[key] - v) < Math.abs(a[key] - v) ? b : a));
const nearNum = (list, v) => list.reduce((a, b) => (Math.abs(b - v) < Math.abs(a - v) ? b : a));
const SHAPE_PLACES = ['before', 'after', 'replace'];
const EDGE_PLACES = ['start', 'end'];

// The selected section's context: index, geometry and a reference diameter (its largest; 20 mm if none)
function context(design, sel, limits) {
  const i = sectionOf(design, sel);
  const ok = i !== null && i >= 0;
  const secs = design.sections ?? [];
  return {
    design, sel, limits, i: ok ? i : null, s: ok ? secs[i] : null,
    g: ok ? geometry(secs)[i] : null, D: ok ? 2 * Math.max(secs[i].r1, secs[i].r2, ...(secs[i].midR ?? [])) : 20
  };
}

const num = (key, label, value, min = 0, step = 0.5, int = false) => ({ key, label, type: 'number', value: r3(value), min, step, int });
const pick = (key, label, value, options) => ({ key, label, type: 'select', value, options });
const lenOf = (c) => c.s?.len ?? LEN;
const sizes = (limits, key) => limits.live?.[key]?.sizes ?? [2];

// The selected section is a head at the far end from the open face (as "Hex head" builds one)
const headAtChuck = (c) => c.i > 0 && c.s.r1 > c.design.sections[0].r1 + EPS;

// A socket wanted on such a head: turn the part so the head is at the open end, or put it in this end after all
function socketChoices(c, f) {
  const fixes = [];
  const turned = flip(c.design, c.limits);
  if (!turned.error) {
    const feats = turned.design.features ?? [];
    const r = commit(turned.design, { ...turned.design, features: [...feats, f] }, { kind: 'feature', index: feats.length }, c.limits, '');
    if (!r.error) fixes.push({ label: 'Turn the part round', design: r.design, selection: r.selection });
  }
  const across = Math.min(f.across, socketFor(2 * c.design.sections[0].r1));
  const stay = onFeatures(c, c.design, [{ ...f, across }], 0, '');
  if (!stay.error) fixes.push({ label: 'Put it in this end', design: stay.design, selection: stay.selection });
  return { error: 'The socket goes in the open end, and this head is at the held end.', fixes };
}

// The form of each menu item: the fields and their starting values, from the context c
const FORM = {
  cylinder: (c) => [num('len', 'Length', LEN, 0.1), num('d1', 'Start Ø', c.D, 0.1), num('d2', 'End Ø', c.D, 0.1)],
  taper: (c) => [num('len', 'Length', LEN, 0.1), num('d1', 'Start Ø', c.D, 0.1), num('d2', 'End Ø', Math.max(1, c.D - 4), 0.1)],
  rounded: (c) => [
    num('len', 'Length', 8, 0.1), num('d1', 'Start Ø', c.D, 0.1), num('d2', 'End Ø', Math.max(1, c.D - 4), 0.1),
    pick('shape', 'Curve', 'convex', [['convex', 'Bulges out'], ['concave', 'Hollow']])
  ],
  ball: (c) => [num('dia', 'Diameter', c.D, 0.1)],
  neck: (c) => [num('len', 'Length', LEN, 0.1), num('dia', 'Neck Ø', Math.max(1, c.D - 6), 0.1)],
  thread: (c) => {
    const t = THREADS.length ? near(THREADS, 'dia', c.D) : null;
    return [
      pick('size', 'Thread', t?.id ?? null, THREADS.map((x) => [x.id, x.label])),
      num('len', 'Thread length', Math.max(0, lenOf(c) - (t ? reliefOf(t).width : 0)), 0.1)
    ];
  },
  groove: (c) => {
    const p = GROOVES.length ? near(GROOVES, 'forDia', c.D) : null;
    const w = p?.width ?? 3;
    return [
      pick('preset', 'Groove', p?.id ?? 'custom', [['custom', 'Custom'], ...GROOVES.map((x) => [x.id, x.label])]),
      num('offset', 'From section start', Math.max(0, (lenOf(c) - w) / 2), 0),
      num('width', 'Width', w, 0.1), num('dia', 'Floor Ø', p?.dia ?? c.D / 2, 0.1)
    ];
  },
  knurl: (c) => [
    pick('pattern', 'Pattern', 'diamond', [['diamond', 'Diamond'], ['straight', 'Straight'], ['diagonal', 'Diagonal']]),
    pick('pitch', 'Pitch', '1.6', (c.limits.knurl?.pitchesMm ?? []).map((p) => [String(p), `${p} mm`])),
    num('offset', 'From section start', 0, 0), num('len', 'Length', lenOf(c), 0.1)
  ],
  flats: (c) => {
    const h = HEADS.length ? (HEADS.filter((x) => x.across < c.D).sort((a, b) => b.across - a.across)[0] ?? HEADS[0]) : null;
    return [
      pick('head', 'Head', h?.id ?? null, HEADS.map((x) => [x.id, x.label])),
      num('offset', 'From section start', 0, 0), num('len', 'Length', lenOf(c), 0.1)
    ];
  },
  // A head for the shank at the chuck end (the last section), whatever is selected
  hexHead: (c) => {
    const last = c.design.sections?.at(-1);
    const h = HEADS.length ? near(HEADS, 'dia', last ? 2 * last.r2 : c.D) : null;
    return [
      pick('head', 'For bolt size', h?.id ?? null, HEADS.map((x) => [x.id, x.label])),
      num('len', 'Head height', Math.max(3, Math.round(0.7 * (h?.dia ?? 10))), 0.1)
    ];
  },
  slot: () => [num('width', 'Slot width', 3, 0.1), num('depth', 'Depth', 2, 0.1), num('count', 'Count', 1, 1, 1, true)],
  crossHole: (c) => [
    num('dia', 'Hole Ø', nearNum(sizes(c.limits, 'drillRadial'), c.D / 4), 0.1), num('depth', 'Depth', c.D / 4, 0.1),
    num('count', 'Count', 1, 1, 1, true), num('pos', 'From section start', lenOf(c) / 2, 0)
  ],
  gear: (c) => {
    const mods = c.limits.live?.gear?.modules ?? [1];
    // The tooth count whose outside diameter is nearest the blank
    let teeth = 12;
    for (let t = 12; t <= 120; t++) if (Math.abs(gearData(mods[0], t).outsideDia - c.D) < Math.abs(gearData(mods[0], teeth).outsideDia - c.D)) teeth = t;
    return [pick('module', 'Module', mods[0], mods.map((m) => [m, `Module ${m}`])), num('teeth', 'Teeth', teeth, 12, 1, true)];
  },
  // Face work: on the open end whatever is selected
  socket: (c) => {
    const first = headAtChuck(c) ? c.s : c.design.sections?.[0];
    const across = socketFor(2 * (first?.r1 ?? 0));
    const len = c.design.sections?.reduce((t, s) => t + s.len, 0) ?? LEN;
    return [
      pick('sides', 'Shape', 6, [[6, 'Hex (Allen key)'], [4, 'Square']]),
      pick('across', 'Key size, across flats mm', across, SOCKET_SIZES.map((v) => [v, `${v} mm`])),
      num('depth', 'Depth', Math.max(1, Math.min(Math.round(across * 1.6) / 2, Math.floor(Math.min(first?.len ?? LEN, len - 4)))), 0.1)
    ];
  },
  screwSlot: (c) => {
    const d = 2 * (c.design.sections?.[0]?.r1 ?? 5);
    return [
      pick('arms', 'Shape', 2, [[2, 'Straight (flat blade)'], [4, 'Cross']]),
      pick('width', 'Width mm', nearNum(sizes(c.limits, 'endAxial'), d / 6), sizes(c.limits, 'endAxial').map((v) => [v, `${v} mm`])),
      num('depth', 'Depth', Math.max(1, Math.round(d / 4) / 1), 0.1)
    ];
  },
  holeCircle: (c) => {
    const d = 2 * (c.design.sections?.[0]?.r1 ?? 10);
    const dia = nearNum(sizes(c.limits, 'drillAxial'), d / 8);
    return [
      pick('dia', 'Hole Ø mm', dia, sizes(c.limits, 'drillAxial').map((v) => [v, `${v} mm`])),
      num('count', 'Number of holes', 4, 1, 1, true), num('circle', 'Circle Ø (through the hole centres)', Math.round(d * 0.6), 0.1),
      num('depth', 'Depth', Math.min(6, Math.max(1, Math.round(d / 4))), 0.1)
    ];
  },
  repeat: () => [num('count', 'Total count', 3, 2, 1, true), num('pitch', 'Spacing', 5, 0.1)],
  chamfer: () => [num('size', 'Size', 1, 0.1)],
  fillet: () => [num('radius', 'Radius', 1.5, 0.1)]
};

// Checks the values against the form; returns { values } or { error }
function validate(form, values) {
  const out = {};
  for (const f of form) {
    const v = values?.[f.key];
    if (f.type === 'select') {
      if (!f.options.some(([o]) => o === v)) return { error: `${f.label}: pick one of the options.` };
      out[f.key] = v;
      continue;
    }
    const x = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
    if (typeof x !== 'number' || !Number.isFinite(x)) return { error: `${f.label} must be a number.` };
    if (f.int && !Number.isInteger(x)) return { error: `${f.label} must be a whole number.` };
    if (x < f.min) return { error: `${f.label} must be at least ${f.min}.` };
    out[f.key] = x;
  }
  return { values: out };
}

// A feature put on the selected section, or appended to the design `base`. main = which of feats is selected.
function onFeatures(c, base, feats, main, what) {
  const k = (c.design.features ?? []).length;
  const next = { ...base, features: [...(c.design.features ?? []), ...feats] };
  return commit(c.design, next, { kind: 'feature', index: k + main }, c.limits, what);
}

// A straight section is split at one end: the piece at the edge and the rest keep their diameters.
const straight = (c) => (c.s.shape === 'line' ? null : 'A chamfer or fillet needs a straight section; this one is curved.');
const rest = (c, k) => ({ len: r3(c.s.len - k), r1: c.s.r1, r2: c.s.r2, shape: 'line' });
// A chamfer or fillet of size k at an edge brings the end's diameter down by 2k. Where the section stands on a shoulder
// (its neighbour there is narrower), the end may not go below the neighbour: that would undercut the shoulder.
function undercut(c, place, k, what) {
  const start = place === 'start';
  const j = c.i + (start ? -1 : 1);
  const nb = c.design.sections[j];
  if (!nb) return null;
  const D0 = 2 * (start ? c.s.r1 : c.s.r2);
  const N = 2 * (start ? nb.r2 : nb.r1);
  const E = D0 - 2 * k;
  if (!(N < D0 - EPS && E < N - EPS)) return null;
  return { error: `${what} (${fmt(k)} mm) is deeper than the step beside it: section ${j + 1} is ${fmt(N)} mm across there, so the ${what} can be at most ${fmt((D0 - N) / 2)} mm.` };
}

// Items: place is how it goes in (see the header); make(v, c, place) returns { design, selection } or { error, fixes }
const ITEMS = {
  cylinder: {
    label: 'Cylinder', places: SHAPE_PLACES, fields: FORM.cylinder,
    make: (v, c, place) => addSections(c.design, c.sel, place, [{ len: v.len, r1: v.d1 / 2, r2: v.d2 / 2, shape: 'line' }], [], c.limits, 'Cannot add a cylinder')
  },
  taper: {
    label: 'Taper', places: SHAPE_PLACES, fields: FORM.taper,
    make: (v, c, place) => addSections(c.design, c.sel, place, [{ len: v.len, r1: v.d1 / 2, r2: v.d2 / 2, shape: 'line' }], [], c.limits, 'Cannot add a taper')
  },
  rounded: {
    label: 'Rounded end', places: SHAPE_PLACES, fields: FORM.rounded,
    make: (v, c, place) => addSections(c.design, c.sel, place, [{ len: v.len, r1: v.d1 / 2, r2: v.d2 / 2, shape: v.shape }], [], c.limits, 'Cannot add a rounded end')
  },
  ball: {
    label: 'Ball', places: SHAPE_PLACES, fields: FORM.ball,
    // Two quarter arcs from a point to the full diameter and back: a sphere on the bar
    make: (v, c, place) => {
      const R = v.dia / 2;
      return addSections(c.design, c.sel, place, [{ len: R, r1: 0, r2: R, shape: 'convex' }, { len: R, r1: R, r2: 0, shape: 'convex' }], [], c.limits, 'Cannot add a ball');
    }
  },
  neck: {
    label: 'Neck', places: SHAPE_PLACES, fields: FORM.neck,
    make: (v, c, place) => addSections(c.design, c.sel, place, [{ len: v.len, r1: v.dia / 2, r2: v.dia / 2, shape: 'line' }], [], c.limits, 'Cannot add a neck')
  },
  thread: {
    label: 'Thread', places: ['on'], fields: FORM.thread,
    make: (v, c) => {
      const t = THREADS.find((x) => x.id === v.size);
      if (!t) return { error: 'Pick a thread size.' };
      if (!(v.len > 0)) return { error: 'The thread length must be above zero.' };
      const relief = reliefOf(t);
      const rw = relief.width;
      if (v.len + rw > c.s.len + EPS) return { error: `Section ${c.i + 1} is ${fmt(c.s.len)} mm long; the thread and its relief groove need ${fmt(v.len + rw)} mm.` };
      // The section takes the thread's diameter; the thread runs from its start, the relief groove follows it
      const sections = c.design.sections.map((x, k) => (k === c.i ? { len: x.len, r1: t.dia / 2, r2: t.dia / 2, shape: 'line' } : x));
      const at = c.g.s0;
      const feats = [
        { type: 'thread', side: 'out', at: r3(at), len: r3(v.len), pitch: t.pitch },
        { type: 'groove', side: 'out', at: r3(at + v.len), width: rw, floorR: relief.dia / 2, relief: true }
      ];
      return onFeatures(c, { ...c.design, sections }, feats, 0, `Cannot add the ${t.label} thread`);
    }
  },
  groove: {
    label: 'Groove', places: ['on'], fields: FORM.groove,
    make: (v, c) => onFeatures(c, c.design, [{ type: 'groove', side: 'out', at: r3(c.g.s0 + v.offset), width: v.width, floorR: v.dia / 2 }], 0, 'Cannot add the groove')
  },
  knurl: {
    label: 'Knurl', places: ['on'], fields: FORM.knurl,
    // The pattern code is the first digit of the tool size (config/tools.json knurl): 1 diamond, 3 straight, 4 diagonal
    make: (v, c) => {
      const pattern = { diamond: 1, straight: 3, diagonal: 4 }[v.pattern];
      if (!pattern) return { error: 'Pick a knurl pattern.' };
      const len = Number(v.len);
      if (!(len > 0)) return { error: 'The knurl length must be above zero.' };
      const at = r3(c.g.s0 + Number(v.offset));
      if (at + len > c.g.s1 + EPS) return { error: `Section ${c.i + 1} is ${fmt(c.s.len)} mm long; the knurl must fit inside it.` };
      return onFeatures(c, c.design, [{ type: 'knurl', at, len: r3(len), pitch: Number(v.pitch), pattern }], 0, 'Cannot add the knurl');
    }
  },
  // A new end section across the corners of the spanner size (less where the widest end mill could not span the flat), and its flats
  hexHead: {
    label: 'Hex head', places: ['on'], fields: FORM.hexHead,
    make: (v, c) => {
      const h = HEADS.find((x) => x.id === v.head);
      if (!h) return { error: 'Pick a bolt size.' };
      if (!(v.len > 0)) return { error: 'The head height must be above zero.' };
      const corners = h.across / Math.cos(Math.PI / h.sides);
      const R = Math.floor(10 * Math.min(corners, Math.hypot(h.across, Math.max(...c.limits.live.endRadial.sizes)))) / 20;
      const last = { kind: 'section', index: c.design.sections.length - 1 };
      return addSections(c.design, last, 'after', [{ len: v.len, r1: R, r2: R, shape: 'line' }],
        [{ type: 'flats', at: 0, len: v.len, sides: h.sides, across: h.across }], c.limits, 'Cannot add the hex head');
    }
  },
  flats: {
    label: 'Flats', places: ['on'], fields: FORM.flats,
    make: (v, c) => {
      const h = HEADS.find((x) => x.id === v.head);
      if (!h) return { error: 'Pick a head size.' };
      return onFeatures(c, c.design, [{ type: 'flats', at: r3(c.g.s0 + v.offset), len: r3(v.len), sides: h.sides, across: h.across }], 0, `Cannot add the ${h.label}`);
    }
  },
  slot: {
    label: 'Slot', places: ['on'], fields: FORM.slot,
    make: (v, c) => onFeatures(c, c.design, [{ type: 'slot', at: r3(c.g.s0), len: r3(c.s.len), width: v.width, depth: v.depth, count: v.count }], 0, 'Cannot add a slot')
  },
  crossHole: {
    label: 'Side hole', places: ['on'], fields: FORM.crossHole,
    make: (v, c) => onFeatures(c, c.design, [{ type: 'crossHole', at: r3(c.g.s0 + v.pos), holeR: v.dia / 2, depth: v.depth, count: v.count }], 0, 'Cannot add a side hole')
  },
  gear: {
    label: 'Gear', places: ['on'], fields: FORM.gear,
    make: (v, c) => (c.g.s0 > 0 ? { error: 'A gear can only be cut at the open end. Select section 1 first.' } : onFeatures(c, c.design, [{ type: 'gear', at: r3(c.g.s0), width: r3(c.s.len), module: v.module, teeth: v.teeth }], 0, 'Cannot add a gear'))
  },
  socket: {
    label: 'Socket', places: ['on'], fields: FORM.socket,
    make: (v, c) => {
      const f = { type: 'socket', at: 0, sides: v.sides, across: v.across, depth: v.depth };
      return headAtChuck(c) ? socketChoices(c, f) : onFeatures(c, c.design, [f], 0, 'Cannot add the socket');
    }
  },
  screwSlot: {
    label: 'Screw slot', places: ['on'], fields: FORM.screwSlot,
    make: (v, c) => onFeatures(c, c.design, [{ type: 'screwSlot', at: 0, arms: v.arms, width: v.width, depth: v.depth }], 0, 'Cannot add the screw slot')
  },
  holeCircle: {
    label: 'Hole circle', places: ['on'], fields: FORM.holeCircle,
    make: (v, c) => onFeatures(c, c.design, [{ type: 'holeCircle', at: 0, count: v.count, holeR: v.dia / 2, circleR: v.circle / 2, depth: v.depth }], 0, 'Cannot add the hole circle')
  },
  repeat: {
    label: 'Repeat', places: ['on'], fields: FORM.repeat,
    // Copies of the selected groove or cross hole, evenly spaced along the part, as one step
    make: (v, c) => {
      const f = c.sel?.kind === 'feature' ? c.design.features[c.sel.index] : null;
      if (!f || (f.type !== 'groove' && f.type !== 'crossHole')) return { error: 'Select a groove or side hole to repeat.' };
      const copies = [];
      for (let k = 1; k < v.count; k++) copies.push({ ...f, at: r3(f.at + k * v.pitch) });
      return commit(c.design, { ...c.design, features: [...c.design.features, ...copies] }, c.sel, c.limits, `Cannot repeat the ${f.type}`);
    }
  },
  chamfer: {
    label: 'Chamfer', places: ['edge'], fields: FORM.chamfer,
    make: (v, c, place) => {
      const bad = straight(c);
      if (bad) return { error: bad };
      if (!(v.size < c.s.len)) return { error: `The chamfer (${fmt(v.size)} mm) must be shorter than section ${c.i + 1} (${fmt(c.s.len)} mm).` };
      const deep = undercut(c, place, v.size, 'chamfer');
      if (deep) return deep;
      const k = v.size;
      const cut = { len: k, r1: 0, r2: 0, shape: 'line' };
      if (place === 'start') {
        return splitSection(c.design, c.sel, [{ ...cut, r1: c.s.r1 - k, r2: c.s.r1 }, rest(c, k)], 0, c.limits, 'Cannot chamfer');
      }
      return splitSection(c.design, c.sel, [rest(c, k), { ...cut, r1: c.s.r2, r2: c.s.r2 - k }], 1, c.limits, 'Cannot chamfer');
    }
  },
  fillet: {
    label: 'Fillet', places: ['edge'], fields: FORM.fillet,
    // The fillet is a quarter arc of radius r at the edge: convex, so it bulges out
    make: (v, c, place) => {
      const bad = straight(c);
      if (bad) return { error: bad };
      if (!(v.radius < c.s.len)) return { error: `The fillet (${fmt(v.radius)} mm) must be shorter than section ${c.i + 1} (${fmt(c.s.len)} mm).` };
      const deep = undercut(c, place, v.radius, 'fillet');
      if (deep) return deep;
      const r = v.radius;
      if (place === 'start') {
        return splitSection(c.design, c.sel, [{ len: r, r1: c.s.r1 - r, r2: c.s.r1, shape: 'convex' }, rest(c, r)], 0, c.limits, 'Cannot fillet');
      }
      return splitSection(c.design, c.sel, [rest(c, r), { len: r, r1: c.s.r2, r2: c.s.r2 - r, shape: 'convex' }], 1, c.limits, 'Cannot fillet');
    }
  }
};

// The menu: thread and head items show only once the standards table has sizes for them
const item = (id) => ({ id, label: ITEMS[id].label, places: ITEMS[id].places });
export const MENU = [
  { group: 'Shapes', items: ['cylinder', 'taper', 'rounded', 'ball', 'neck'].map(item) },
  {
    group: 'Features',
    items: [...(THREADS.length ? ['thread'] : []), 'groove', 'knurl', ...(HEADS.length ? ['hexHead', 'flats'] : []), 'slot', 'crossHole', 'gear', 'socket', 'screwSlot', 'holeCircle', 'repeat'].map(item)
  },
  { group: 'Edges', items: ['chamfer', 'fillet'].map(item) }
];

/** The dialog's fields for menu item id at the selection, already filled with values that work there. */
export function fields(id, design, sel, limits) {
  const it = ITEMS[id];
  return it ? it.fields(context(design, sel, limits)) : [];
}

/** Builds menu item id (or 'own', with a saved entry as values) at the selection, placed as `place`. */
export function build(id, values, design, sel, place, limits) {
  const c = context(design, sel, limits);
  if (c.i === null) return { error: 'Select a section or feature first.' };
  if (id === 'own') return buildOwn(values, c, place);
  const it = ITEMS[id];
  if (!it) return { error: `There is no ${id} on the menu.` };
  const edge = it.places.includes('edge') && EDGE_PLACES.includes(place);
  if (!edge && !it.places.includes(place)) return { error: `${it.label} cannot go ${place}.` };
  const v = validate(it.fields(c), values);
  if (v.error) return { error: v.error };
  return it.make(v.values, c, place);
}

// A saved shape: its sections and features go in before, after or in place of the selected section
function buildOwn(entry, c, place) {
  if (!SHAPE_PLACES.includes(place)) return { error: 'A saved shape goes before, after or in place of a section.' };
  const n = normalise(fromStored({ sections: entry?.sections, features: entry?.features ?? [] }), { materials: [], defaultMaterial: '' });
  if (!n) return { error: 'That saved shape is not valid.' };
  return addSections(c.design, c.sel, place, n.sections, n.features, c.limits, 'Cannot add the saved shape');
}

/** Ways out of one checkDesign problem. */
export function fixes(design, problem, limits) {
  return fixesFor(design, problem, limits);
}


/** The selected section as a plain entry: its one section, and the features wholly inside it (at from its start). */
export function ownShape(design, sel) {
  const i = sectionOf(design, sel);
  if (i === null || i < 0) return null;
  const g = geometry(design.sections)[i];
  const features = (design.features ?? [])
    .filter((f) => {
      const [a, b] = spanOf(f);
      return a >= g.s0 - EPS && b <= g.s1 + EPS;
    })
    .map((f) => ({ ...copy(f), at: r3(f.at - g.s0) }));
  const s = design.sections[i];
  return toStored({ label: `Section ${i + 1}`, sections: [{ len: s.len, r1: s.r1, r2: s.r2, shape: s.shape, ...(s.midR && { midR: [...s.midR] }) }], features });
}
