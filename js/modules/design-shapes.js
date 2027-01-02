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
// Texts: config/ui.json "designer.problems" (item. group. label. menu. cannot.), through say().
import { say } from './design-text.js';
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
    if (!r.error) fixes.push({ label: say('fixFlip'), design: r.design, selection: r.selection });
  }
  const across = Math.min(f.across, socketFor(2 * c.design.sections[0].r1));
  const stay = onFeatures(c, c.design, [{ ...f, across }], 0, '');
  if (!stay.error) fixes.push({ label: say('menu.thisEnd'), design: stay.design, selection: stay.selection });
  return { error: say('menu.socketHeld'), fixes };
}

// The form of each menu item: the fields and their starting values, from the context c
const FORM = {
  cylinder: (c) => [num('len', say('label.len'), LEN, 0.1), num('d1', say('label.d1'), c.D, 0.1), num('d2', say('label.d2'), c.D, 0.1)],
  taper: (c) => [num('len', say('label.len'), LEN, 0.1), num('d1', say('label.d1'), c.D, 0.1), num('d2', say('label.d2'), Math.max(1, c.D - 4), 0.1)],
  rounded: (c) => [
    num('len', say('label.len'), 8, 0.1), num('d1', say('label.d1'), c.D, 0.1), num('d2', say('label.d2'), Math.max(1, c.D - 4), 0.1),
    pick('shape', say('label.curve'), 'convex', [['convex', say('menu.bulges')], ['concave', say('menu.hollow')]])
  ],
  ball: (c) => [num('dia', say('label.dia'), c.D, 0.1)],
  neck: (c) => [num('len', say('label.len'), LEN, 0.1), num('dia', say('label.neckDia'), Math.max(1, c.D - 6), 0.1)],
  thread: (c) => {
    const t = THREADS.length ? near(THREADS, 'dia', c.D) : null;
    return [
      pick('size', say('label.thread'), t?.id ?? null, THREADS.map((x) => [x.id, x.label])),
      num('len', say('label.threadLen'), Math.max(0, lenOf(c) - (t ? reliefOf(t).width : 0)), 0.1)
    ];
  },
  groove: (c) => {
    const p = GROOVES.length ? near(GROOVES, 'forDia', c.D) : null;
    const w = p?.width ?? 3;
    return [
      pick('preset', say('label.groove'), p?.id ?? 'custom', [['custom', say('menu.custom')], ...GROOVES.map((x) => [x.id, x.label])]),
      num('offset', say('label.offset'), Math.max(0, (lenOf(c) - w) / 2), 0),
      num('width', say('label.width'), w, 0.1), num('dia', say('label.floorDia'), p?.dia ?? c.D / 2, 0.1)
    ];
  },
  knurl: (c) => [
    pick('pattern', say('label.pattern'), 'diamond', [['diamond', say('menu.diamond')], ['straight', say('menu.straight')], ['diagonal', say('menu.diagonal')]]),
    pick('pitch', say('label.pitch'), '1.6', (c.limits.knurl?.pitchesMm ?? []).map((p) => [String(p), say('menu.mm', { v: p })])),
    num('offset', say('label.offset'), 0, 0), num('len', say('label.len'), lenOf(c), 0.1)
  ],
  flats: (c) => {
    const h = HEADS.length ? (HEADS.filter((x) => x.across < c.D).sort((a, b) => b.across - a.across)[0] ?? HEADS[0]) : null;
    return [
      pick('head', say('label.head'), h?.id ?? null, HEADS.map((x) => [x.id, x.label])),
      num('offset', say('label.offset'), 0, 0), num('len', say('label.len'), lenOf(c), 0.1)
    ];
  },
  // A head for the shank at the chuck end (the last section), whatever is selected
  hexHead: (c) => {
    const last = c.design.sections?.at(-1);
    const h = HEADS.length ? near(HEADS, 'dia', last ? 2 * last.r2 : c.D) : null;
    return [
      pick('head', say('label.boltSize'), h?.id ?? null, HEADS.map((x) => [x.id, x.label])),
      num('len', say('label.headHeight'), Math.max(3, Math.round(0.7 * (h?.dia ?? 10))), 0.1)
    ];
  },
  slot: () => [num('width', say('label.slotWidth'), 3, 0.1), num('depth', say('label.depth'), 2, 0.1), num('count', say('label.count'), 1, 1, 1, true)],
  crossHole: (c) => [
    num('dia', say('label.holeDia'), nearNum(sizes(c.limits, 'drillRadial'), c.D / 4), 0.1), num('depth', say('label.depth'), c.D / 4, 0.1),
    num('count', say('label.count'), 1, 1, 1, true), num('pos', say('label.offset'), lenOf(c) / 2, 0)
  ],
  gear: (c) => {
    const mods = c.limits.live?.gear?.modules ?? [1];
    // The tooth count whose outside diameter is nearest the blank
    let teeth = 12;
    for (let t = 12; t <= 120; t++) if (Math.abs(gearData(mods[0], t).outsideDia - c.D) < Math.abs(gearData(mods[0], teeth).outsideDia - c.D)) teeth = t;
    return [pick('module', say('label.module'), mods[0], mods.map((m) => [m, say('menu.moduleN', { m })])), num('teeth', say('label.teeth'), teeth, 12, 1, true)];
  },
  // Face work: on the open end whatever is selected
  socket: (c) => {
    const first = headAtChuck(c) ? c.s : c.design.sections?.[0];
    const across = socketFor(2 * (first?.r1 ?? 0));
    const len = c.design.sections?.reduce((t, s) => t + s.len, 0) ?? LEN;
    return [
      pick('sides', say('label.shape'), 6, [[6, say('menu.hex')], [4, say('menu.square')]]),
      pick('across', say('label.key'), across, SOCKET_SIZES.map((v) => [v, say('menu.mm', { v })])),
      num('depth', say('label.depth'), Math.max(1, Math.min(Math.round(across * 1.6) / 2, Math.floor(Math.min(first?.len ?? LEN, len - 4)))), 0.1)
    ];
  },
  screwSlot: (c) => {
    const d = 2 * (c.design.sections?.[0]?.r1 ?? 5);
    return [
      pick('arms', say('label.shape'), 2, [[2, say('menu.flatBlade')], [4, say('menu.cross')]]),
      pick('width', say('label.widthMm'), nearNum(sizes(c.limits, 'endAxial'), d / 6), sizes(c.limits, 'endAxial').map((v) => [v, say('menu.mm', { v })])),
      num('depth', say('label.depth'), Math.max(1, Math.round(d / 4) / 1), 0.1)
    ];
  },
  holeCircle: (c) => {
    const d = 2 * (c.design.sections?.[0]?.r1 ?? 10);
    const dia = nearNum(sizes(c.limits, 'drillAxial'), d / 8);
    return [
      pick('dia', say('label.holeDiaMm'), dia, sizes(c.limits, 'drillAxial').map((v) => [v, say('menu.mm', { v })])),
      num('count', say('label.holes'), 4, 1, 1, true), num('circle', say('label.circle'), Math.round(d * 0.6), 0.1),
      num('depth', say('label.depth'), Math.min(6, Math.max(1, Math.round(d / 4))), 0.1)
    ];
  },
  repeat: () => [num('count', say('label.total'), 3, 2, 1, true), num('pitch', say('label.spacing'), 5, 0.1)],
  chamfer: () => [num('size', say('label.size'), 1, 0.1)],
  fillet: () => [num('radius', say('label.radius'), 1.5, 0.1)]
};

// Checks the values against the form; returns { values } or { error }
function validate(form, values) {
  const out = {};
  for (const f of form) {
    const v = values?.[f.key];
    if (f.type === 'select') {
      if (!f.options.some(([o]) => o === v)) return { error: say('menu.pickOption', { label: f.label }) };
      out[f.key] = v;
      continue;
    }
    const x = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
    if (typeof x !== 'number' || !Number.isFinite(x)) return { error: say('menu.mustNumber', { label: f.label }) };
    if (f.int && !Number.isInteger(x)) return { error: say('menu.mustWhole', { label: f.label }) };
    if (x < f.min) return { error: say('menu.mustAtLeast', { label: f.label, min: f.min }) };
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
const straight = (c) => (c.s.shape === 'line' ? null : say('menu.curved'));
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
  return { error: say('menu.undercut', { what, size: fmt(k), n: j + 1, across: fmt(N), max: fmt((D0 - N) / 2) }) };
}

// Items: place is how it goes in (see the header); make(v, c, place) returns { design, selection } or { error, fixes }
const ITEMS = {
  cylinder: {
    places: SHAPE_PLACES, fields: FORM.cylinder,
    make: (v, c, place) => addSections(c.design, c.sel, place, [{ len: v.len, r1: v.d1 / 2, r2: v.d2 / 2, shape: 'line' }], [], c.limits, say('cannot.cylinder'))
  },
  taper: {
    places: SHAPE_PLACES, fields: FORM.taper,
    make: (v, c, place) => addSections(c.design, c.sel, place, [{ len: v.len, r1: v.d1 / 2, r2: v.d2 / 2, shape: 'line' }], [], c.limits, say('cannot.taper'))
  },
  rounded: {
    places: SHAPE_PLACES, fields: FORM.rounded,
    make: (v, c, place) => addSections(c.design, c.sel, place, [{ len: v.len, r1: v.d1 / 2, r2: v.d2 / 2, shape: v.shape }], [], c.limits, say('cannot.rounded'))
  },
  ball: {
    places: SHAPE_PLACES, fields: FORM.ball,
    // Two quarter arcs from a point to the full diameter and back: a sphere on the bar
    make: (v, c, place) => {
      const R = v.dia / 2;
      return addSections(c.design, c.sel, place, [{ len: R, r1: 0, r2: R, shape: 'convex' }, { len: R, r1: R, r2: 0, shape: 'convex' }], [], c.limits, say('cannot.ball'));
    }
  },
  neck: {
    places: SHAPE_PLACES, fields: FORM.neck,
    make: (v, c, place) => addSections(c.design, c.sel, place, [{ len: v.len, r1: v.dia / 2, r2: v.dia / 2, shape: 'line' }], [], c.limits, say('cannot.neck'))
  },
  thread: {
    places: ['on'], fields: FORM.thread,
    make: (v, c) => {
      const t = THREADS.find((x) => x.id === v.size);
      if (!t) return { error: say('menu.pickThread') };
      if (!(v.len > 0)) return { error: say('menu.threadZero') };
      const relief = reliefOf(t);
      const rw = relief.width;
      if (v.len + rw > c.s.len + EPS) return { error: say('menu.threadLong', { n: c.i + 1, len: fmt(c.s.len), need: fmt(v.len + rw) }) };
      // The section takes the thread's diameter; the thread runs from its start, the relief groove follows it
      const sections = c.design.sections.map((x, k) => (k === c.i ? { len: x.len, r1: t.dia / 2, r2: t.dia / 2, shape: 'line' } : x));
      const at = c.g.s0;
      const feats = [
        { type: 'thread', side: 'out', at: r3(at), len: r3(v.len), pitch: t.pitch },
        { type: 'groove', side: 'out', at: r3(at + v.len), width: rw, floorR: relief.dia / 2, relief: true }
      ];
      return onFeatures(c, { ...c.design, sections }, feats, 0, say('cannot.thread', { label: t.label }));
    }
  },
  groove: {
    places: ['on'], fields: FORM.groove,
    make: (v, c) => onFeatures(c, c.design, [{ type: 'groove', side: 'out', at: r3(c.g.s0 + v.offset), width: v.width, floorR: v.dia / 2 }], 0, say('cannot.groove'))
  },
  knurl: {
    places: ['on'], fields: FORM.knurl,
    // The pattern code is the first digit of the tool size (config/tools.json knurl): 1 diamond, 3 straight, 4 diagonal
    make: (v, c) => {
      const pattern = { diamond: 1, straight: 3, diagonal: 4 }[v.pattern];
      if (!pattern) return { error: say('menu.pickPattern') };
      const len = Number(v.len);
      if (!(len > 0)) return { error: say('menu.knurlZero') };
      const at = r3(c.g.s0 + Number(v.offset));
      if (at + len > c.g.s1 + EPS) return { error: say('menu.knurlLong', { n: c.i + 1, len: fmt(c.s.len) }) };
      return onFeatures(c, c.design, [{ type: 'knurl', at, len: r3(len), pitch: Number(v.pitch), pattern }], 0, say('cannot.knurl'));
    }
  },
  // A new end section across the corners of the spanner size (less where the widest end mill could not span the flat), and its flats
  hexHead: {
    places: ['on'], fields: FORM.hexHead,
    make: (v, c) => {
      const h = HEADS.find((x) => x.id === v.head);
      if (!h) return { error: say('menu.pickBolt') };
      if (!(v.len > 0)) return { error: say('menu.headZero') };
      const corners = h.across / Math.cos(Math.PI / h.sides);
      const R = Math.floor(10 * Math.min(corners, Math.hypot(h.across, Math.max(...c.limits.live.endRadial.sizes)))) / 20;
      const last = { kind: 'section', index: c.design.sections.length - 1 };
      return addSections(c.design, last, 'after', [{ len: v.len, r1: R, r2: R, shape: 'line' }],
        [{ type: 'flats', at: 0, len: v.len, sides: h.sides, across: h.across }], c.limits, say('cannot.hexHead'));
    }
  },
  flats: {
    places: ['on'], fields: FORM.flats,
    make: (v, c) => {
      const h = HEADS.find((x) => x.id === v.head);
      if (!h) return { error: say('menu.pickHead') };
      return onFeatures(c, c.design, [{ type: 'flats', at: r3(c.g.s0 + v.offset), len: r3(v.len), sides: h.sides, across: h.across }], 0, say('cannot.flats', { label: h.label }));
    }
  },
  slot: {
    places: ['on'], fields: FORM.slot,
    make: (v, c) => onFeatures(c, c.design, [{ type: 'slot', at: r3(c.g.s0), len: r3(c.s.len), width: v.width, depth: v.depth, count: v.count }], 0, say('cannot.slot'))
  },
  crossHole: {
    places: ['on'], fields: FORM.crossHole,
    make: (v, c) => onFeatures(c, c.design, [{ type: 'crossHole', at: r3(c.g.s0 + v.pos), holeR: v.dia / 2, depth: v.depth, count: v.count }], 0, say('cannot.crossHole'))
  },
  gear: {
    places: ['on'], fields: FORM.gear,
    make: (v, c) => (c.g.s0 > 0 ? { error: say('menu.gearEnd') } : onFeatures(c, c.design, [{ type: 'gear', at: r3(c.g.s0), width: r3(c.s.len), module: v.module, teeth: v.teeth }], 0, say('cannot.gear')))
  },
  socket: {
    places: ['on'], fields: FORM.socket,
    make: (v, c) => {
      const f = { type: 'socket', at: 0, sides: v.sides, across: v.across, depth: v.depth };
      return headAtChuck(c) ? socketChoices(c, f) : onFeatures(c, c.design, [f], 0, say('cannot.socket'));
    }
  },
  screwSlot: {
    places: ['on'], fields: FORM.screwSlot,
    make: (v, c) => onFeatures(c, c.design, [{ type: 'screwSlot', at: 0, arms: v.arms, width: v.width, depth: v.depth }], 0, say('cannot.screwSlot'))
  },
  holeCircle: {
    places: ['on'], fields: FORM.holeCircle,
    make: (v, c) => onFeatures(c, c.design, [{ type: 'holeCircle', at: 0, count: v.count, holeR: v.dia / 2, circleR: v.circle / 2, depth: v.depth }], 0, say('cannot.holeCircle'))
  },
  repeat: {
    places: ['on'], fields: FORM.repeat,
    // Copies of the selected groove or cross hole, evenly spaced along the part, as one step
    make: (v, c) => {
      const f = c.sel?.kind === 'feature' ? c.design.features[c.sel.index] : null;
      if (!f || (f.type !== 'groove' && f.type !== 'crossHole')) return { error: say('menu.pickRepeat') };
      const copies = [];
      for (let k = 1; k < v.count; k++) copies.push({ ...f, at: r3(f.at + k * v.pitch) });
      return commit(c.design, { ...c.design, features: [...c.design.features, ...copies] }, c.sel, c.limits, say('cannot.repeat', { type: f.type }));
    }
  },
  chamfer: {
    places: ['edge'], fields: FORM.chamfer,
    make: (v, c, place) => {
      const bad = straight(c);
      if (bad) return { error: bad };
      if (!(v.size < c.s.len)) return { error: say('menu.chamferLong', { size: fmt(v.size), n: c.i + 1, len: fmt(c.s.len) }) };
      const deep = undercut(c, place, v.size, say('menu.chamferWord'));
      if (deep) return deep;
      const k = v.size;
      const cut = { len: k, r1: 0, r2: 0, shape: 'line' };
      if (place === 'start') {
        return splitSection(c.design, c.sel, [{ ...cut, r1: c.s.r1 - k, r2: c.s.r1 }, rest(c, k)], 0, c.limits, say('cannot.chamfer'));
      }
      return splitSection(c.design, c.sel, [rest(c, k), { ...cut, r1: c.s.r2, r2: c.s.r2 - k }], 1, c.limits, say('cannot.chamfer'));
    }
  },
  fillet: {
    places: ['edge'], fields: FORM.fillet,
    // The fillet is a quarter arc of radius r at the edge: convex, so it bulges out
    make: (v, c, place) => {
      const bad = straight(c);
      if (bad) return { error: bad };
      if (!(v.radius < c.s.len)) return { error: say('menu.filletLong', { size: fmt(v.radius), n: c.i + 1, len: fmt(c.s.len) }) };
      const deep = undercut(c, place, v.radius, say('menu.filletWord'));
      if (deep) return deep;
      const r = v.radius;
      if (place === 'start') {
        return splitSection(c.design, c.sel, [{ len: r, r1: c.s.r1 - r, r2: c.s.r1, shape: 'convex' }, rest(c, r)], 0, c.limits, say('cannot.fillet'));
      }
      return splitSection(c.design, c.sel, [rest(c, r), { len: r, r1: c.s.r2, r2: c.s.r2 - r, shape: 'convex' }], 1, c.limits, say('cannot.fillet'));
    }
  }
};

// The menu: thread and head items show only once the standards table has sizes for them
const item = (id) => ({ id, get label() { return say(`item.${id}`); }, places: ITEMS[id].places });
const group = (id, ids) => ({ get group() { return say(`group.${id}`); }, items: ids.map(item) });
export const MENU = [
  group('shapes', ['cylinder', 'taper', 'rounded', 'ball', 'neck']),
  group('features', [...(THREADS.length ? ['thread'] : []), 'groove', 'knurl', ...(HEADS.length ? ['hexHead', 'flats'] : []), 'slot', 'crossHole', 'gear', 'socket', 'screwSlot', 'holeCircle', 'repeat']),
  group('edges', ['chamfer', 'fillet'])
];

/** The dialog's fields for menu item id at the selection, already filled with values that work there. */
export function fields(id, design, sel, limits) {
  const it = ITEMS[id];
  return it ? it.fields(context(design, sel, limits)) : [];
}

/** Builds menu item id (or 'own', with a saved entry as values) at the selection, placed as `place`. */
export function build(id, values, design, sel, place, limits) {
  const c = context(design, sel, limits);
  if (c.i === null) return { error: say('menu.selectFirst') };
  if (id === 'own') return buildOwn(values, c, place);
  const it = ITEMS[id];
  if (!it) return { error: say('menu.notOnMenu', { id }) };
  const edge = it.places.includes('edge') && EDGE_PLACES.includes(place);
  if (!edge && !it.places.includes(place)) return { error: say('menu.cannotGo', { label: say(`item.${id}`), place }) };
  const v = validate(it.fields(c), values);
  if (v.error) return { error: v.error };
  return it.make(v.values, c, place);
}

// A saved shape: its sections and features go in before, after or in place of the selected section
function buildOwn(entry, c, place) {
  if (!SHAPE_PLACES.includes(place)) return { error: say('menu.ownPlace') };
  const n = normalise(fromStored({ sections: entry?.sections, features: entry?.features ?? [] }), { materials: [], defaultMaterial: '' });
  if (!n) return { error: say('menu.ownInvalid') };
  return addSections(c.design, c.sel, place, n.sections, n.features, c.limits, say('cannot.own'));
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
