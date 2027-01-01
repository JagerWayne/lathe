// Part designer: editing actions on a design (format: design-common.js). Pure: no DOM.
//
// selection = null | { kind: 'section'|'bore'|'feature', index }
// Every action returns { design, selection } (a new design; the input is not changed) or { error }.
// limits = the dialog's LIMITS (maxDiaMm, maxLenMm, groove, bore, mill, live).
//
//   insert(design, sel, 'before'|'after', limits)   before = the free-end side
//   duplicate(design, sel, limits)      remove(design, sel, limits)
//   resize(design, sel, patch, limits, keep = false)  patch = { len?, d1?, d2?, shape? } (section or bore); keep: a checkDesign problem stays
//   move(design, sel, dir, limits)      dir -1 = towards the free end, +1 = towards the chuck
//   setCut(design, sel, on, limits)     on: section cut out of the stock as a bore segment; off: bore segment back to a section
//   setFeature(design, index, patch, limits)
//   addFeature(design, sel, type, limits)   on the selected section; type may be 'groove', 'thread', ...
//   addBore(design, limits)             toNeck(design, sel, limits)        flip(design, limits)
//   createHistory(design) -> { current(), push(design), undo(), redo(), canUndo(), canRedo() }
//   STARTERS = [{ id, label, design }]
//   selectionAt(design, z, radius) -> selection   z mm from the free end, radius mm of the point tapped
//   commit(before, next, selection, limits, what) -> { design, selection } | { error, fixes }   the check every action ends with
//   fixesFor(design, problem, limits) -> [{ label, design, selection }]   obvious fixes for one checkDesign problem
//   addSections(design, sel, 'before'|'after'|'replace', sections, features, limits, what)   features: at from the block start
//   splitSection(design, sel, sections, pick, limits, what)   same length, features stay; pick = section to select
//   neckDesign(design, index, limits) -> { design, selection } | { error }   unchecked: toNeck with the check left out
import { checkDesign, BLANK } from './design-program.js';
import { FEATURES, lengthOf, geometry, profilePoints, diaAt } from './design-common.js';
import { PITCHES } from './design-thread.js';
import { gearData } from '../sim/gearmath.js';

const EPS = 1e-6;
const LEN = 10;          // mm: the length of a new section or bore section
const HISTORY = 100;     // steps kept for undo
const r3 = (v) => Math.round(v * 1000) / 1000;
const fmt = (v) => String(+v.toFixed(2));
const copy = (v) => JSON.parse(JSON.stringify(v));
const stable = (v) => JSON.stringify(v, (k, x) => (x && typeof x === 'object' && !Array.isArray(x)
  ? Object.fromEntries(Object.keys(x).sort().map((key) => [key, x[key]])) : x));
const sectionMax = (limits) => limits.maxDiaMm - BLANK.allowMm;
// Where a feature starts and ends from the free end (a hole's at is its centre)
const spanOf = (f) => (f.type === 'crossHole' ? [f.at - f.dia / 2, f.at + f.dia / 2] : [f.at, f.at + (f.len ?? f.width ?? 0)]);
// Index of the section or bore section holding z (the last one at or past its end)
const indexAt = (list, z) => {
  const i = geometry(list).findIndex((s) => z < s.s1 - EPS);
  return i < 0 ? list.length - 1 : i;
};
export const sectionOf = (design, sel) => {
  if (sel?.kind === 'section') return design.sections[sel.index] ? sel.index : null;
  if (sel?.kind === 'feature') {
    const f = (design.features ?? [])[sel.index];
    return f ? indexAt(design.sections, f.at) : null;
  }
  return null;
};
// A section that starts below the one before it, or tapers down: it shrinks towards the chuck
const shrinks = (prev, s) => s.d2 < s.d1 - EPS || (prev !== null && s.d1 < prev.d2 - EPS);

// Ends every action: the edit stands only if it adds no checkDesign problem. An input that already has
// some may keep them, but the edit may not add more.
// A refused edit also offers the fixes that are obvious for its first problem (see fixesFor).
export function commit(before, next, selection, limits, what) {
  const was = checkDesign(before, limits);
  const now = checkDesign(next, limits);
  if (now.length && (!was.length || now.length > was.length)) {
    return { error: `${what}: ${now[0].message}`, fixes: fixesFor(next, now[0], limits) };
  }
  return { design: next, selection };
}

// Ways out of one checkDesign problem, each a whole design that checks with fewer problems than `design`.
export function fixesFor(design, problem, limits) {
  const out = [];
  const feats = design.features ?? [];
  const f = feats[problem?.feature];
  if (f) out.push({ label: `Remove the ${f.type}`, design: { ...design, features: feats.filter((_, k) => k !== problem.feature) }, selection: null });
  const n = problem?.section;
  if (Number.isInteger(n) && design.sections[n]) {
    if (/is more than/.test(problem.message)) {
      const cap = limits.maxDiaMm - BLANK.allowMm;
      const sections = design.sections.map((s, k) => (k === n ? { ...s, d1: Math.min(s.d1, cap), d2: Math.min(s.d2, cap) } : s));
      out.push({ label: `Cap section ${n + 1} at ${fmt(cap)} mm`, design: { ...design, sections }, selection: { kind: 'section', index: n } });
    }
    if (/gets smaller towards the chuck/.test(problem.message)) {
      const r = neckDesign(design, n, limits);
      if (!r.error) out.push({ label: `Make section ${n + 1} a neck with a groove`, design: r.design, selection: r.selection });
    }
  }
  const was = checkDesign(design, limits).length;
  return out.filter((c) => checkDesign(c.design, limits).length < was);
}

// Puts sections before, after or in place of section sel (features on the chuck side move by the new length).
// feats: features with `at` from the start of the new block. Replacing drops the features wholly inside.
export function addSections(design, sel, how, news, feats, limits, what) {
  const secs = design.sections;
  const i = sectionOf(design, sel);
  if (i === null) return { error: 'Select a section first.' };
  const g = geometry(secs)[i];
  const dl = lengthOf(news);
  let moved;
  let sections;
  let selection;
  let z0;
  if (how === 'replace') {
    moved = reflow(design.features ?? [], g.s1, dl - secs[i].len, [g.s0, g.s1]);
    sections = [...secs.slice(0, i), ...news, ...secs.slice(i + 1)];
    selection = { kind: 'section', index: i };
    z0 = g.s0;
  } else {
    const k = how === 'before' ? i : i + 1;
    z0 = how === 'before' ? g.s0 : g.s1;
    moved = reflow(design.features ?? [], z0, dl);
    sections = [...secs.slice(0, k), ...news, ...secs.slice(k)];
    selection = { kind: 'section', index: k };
  }
  if (moved.error) return { error: `${what}: ${moved.error}` };
  const added = (feats ?? []).map((f) => ({ ...f, at: r3(z0 + f.at) }));
  const kept = { ...design, sections, features: [...moved.features, ...added] };
  const r = commit(design, followLength(kept, design), selection, limits, what);
  // A hole too deep to stay through keeps its depth; a refusal then names what is really in the way
  return r.error ? commit(design, kept, selection, limits, what) : r;
}

// Replaces section sel with news of the same total length: the features stay where they are. pick = the new
// section to select.
export function splitSection(design, sel, news, pick, limits, what) {
  const i = sectionOf(design, sel);
  if (i === null) return { error: 'Select a section first.' };
  const sections = [...design.sections.slice(0, i), ...news, ...design.sections.slice(i + 1)];
  return commit(design, { ...design, sections }, { kind: 'section', index: i + pick }, limits, what);
}

// Features at or past z0 move by dz. One that crosses z0 (or the start of `gone`) blocks the edit;
// features wholly inside `gone` are removed with the section.
function reflow(features, z0, dz, gone = null) {
  const out = [];
  for (const f of features) {
    const [a, b] = spanOf(f);
    if (gone && a >= gone[0] - EPS && b <= gone[1] + EPS) continue;
    const across = (z) => a < z - EPS && b > z + EPS;
    const edge = [z0, ...(gone ? [gone[0]] : [])].find(across);
    if (edge !== undefined) return { error: `a ${f.type} at ${fmt(a)} mm crosses ${fmt(edge)} mm; move it first` };
    out.push(a >= z0 - EPS ? { ...f, at: f.at + dz } : f);
  }
  return { features: out };
}

// A through bore stays through: when the part's length changes, the bore's last section takes the change.
function followLength(next, before) {
  const T = lengthOf(next.sections);
  const oldT = lengthOf(before.sections);
  const bore = (next.bore ?? []).map((s) => ({ ...s }));
  if (!bore.length || Math.abs(lengthOf(bore) - oldT) > EPS || Math.abs(T - oldT) < EPS) return next;
  let r = lengthOf(bore) - T;                          // mm to take off (negative: to add)
  while (r > EPS && bore.length) {
    const last = bore[bore.length - 1];
    if (last.len <= r + EPS) {
      r -= last.len;
      bore.pop();
    } else {
      last.len -= r;
      r = 0;
    }
  }
  if (r < -EPS && bore.length) bore[bore.length - 1].len -= r;
  return { ...next, bore };
}

/** Inserts a section before or after the selected one (or next to a bore section); features on the chuck side move. */
export function insert(design, sel, side, limits) {
  if (sel?.kind === 'bore') return insertBore(design, sel.index, side, limits);
  const i = sectionOf(design, sel);
  if (i === null) return { error: 'Select a section or bore first.' };
  const secs = design.sections;
  const s = secs[i];
  const before = side === 'before';
  const k = before ? i : i + 1;
  let d1;
  let d2;
  // Between the neighbours; at the free end a little smaller, at the chuck end a little bigger
  if (before && i > 0) [d1, d2] = [secs[i - 1].d2, s.d1];
  else if (before) [d1, d2] = [Math.min(s.d1, Math.max(1, s.d1 - 2)), s.d1];
  else if (i < secs.length - 1) [d1, d2] = [s.d2, secs[i + 1].d1];
  else [d1, d2] = [s.d2, Math.min(s.d2 + 2, sectionMax(limits))];
  const g = geometry(secs)[i];
  const moved = reflow(design.features ?? [], before ? g.s0 : g.s1, LEN);
  if (moved.error) return { error: `Cannot insert: ${moved.error}` };
  const sections = [...secs.slice(0, k), { len: LEN, d1, d2, shape: 'line' }, ...secs.slice(k)];
  const next = followLength({ ...design, sections, features: moved.features }, design);
  return commit(design, next, { kind: 'section', index: k }, limits, 'Cannot insert');
}

function insertBore(design, j, side, limits) {
  const bore = design.bore ?? [];
  if (!bore[j]) return { error: 'Select a bore section first.' };
  const k = side === 'before' ? j : j + 1;
  let d1;
  let d2;
  if (side === 'before') [d1, d2] = j > 0 ? [bore[j - 1].d2, bore[j].d1] : [bore[0].d1, bore[0].d1];
  else if (j < bore.length - 1) [d1, d2] = [bore[j].d2, bore[j + 1].d1];
  else [d1, d2] = [bore[j].d2, bore[j].d2];
  const nb = [...bore.slice(0, k), { len: LEN, d1, d2, shape: 'line' }, ...bore.slice(k)];
  return commit(design, { ...design, bore: nb }, { kind: 'bore', index: k }, limits, 'Cannot insert');
}

/** A copy of the selected section (or bore section) right after it, as a cylinder at its end diameter. */
export function duplicate(design, sel, limits) {
  const secs = design.sections;
  if (sel?.kind === 'bore') {
    const bore = design.bore ?? [];
    const j = sel.index;
    if (!bore[j]) return { error: 'Select a section or bore first.' };
    const dup = { len: bore[j].len, d1: bore[j].d2, d2: bore[j].d2, shape: 'line' };
    const nb = [...bore.slice(0, j + 1), dup, ...bore.slice(j + 1)];
    return commit(design, { ...design, bore: nb }, { kind: 'bore', index: j + 1 }, limits, 'Cannot duplicate');
  }
  if (sel?.kind !== 'section' || !secs[sel.index]) return { error: 'Select a section or bore first.' };
  const i = sel.index;
  const s = secs[i];
  const g = geometry(secs)[i];
  const moved = reflow(design.features ?? [], g.s1, s.len);
  if (moved.error) return { error: `Cannot duplicate: ${moved.error}` };
  const sections = [...secs.slice(0, i + 1), { len: s.len, d1: s.d2, d2: s.d2, shape: 'line' }, ...secs.slice(i + 1)];
  const next = followLength({ ...design, sections, features: moved.features }, design);
  return commit(design, next, { kind: 'section', index: i + 1 }, limits, 'Cannot duplicate');
}

/** Removes the selected section (or bore section). Features wholly inside a removed section go with it. */
export function remove(design, sel, limits) {
  const secs = design.sections;
  if (sel?.kind === 'bore') {
    const bore = design.bore ?? [];
    const j = sel.index;
    if (!bore[j]) return { error: 'Select a section or bore first.' };
    const nb = bore.filter((_, k) => k !== j);
    const selection = nb.length ? { kind: 'bore', index: Math.min(j, nb.length - 1) } : null;
    return commit(design, { ...design, bore: nb }, selection, limits, 'Cannot remove');
  }
  if (sel?.kind !== 'section' || !secs[sel.index]) return { error: 'Select a section or bore first.' };
  if (secs.length < 2) return { error: 'Cannot remove: a part needs at least one section.' };
  const i = sel.index;
  const g = geometry(secs)[i];
  const moved = reflow(design.features ?? [], g.s1, -(g.s1 - g.s0), [g.s0, g.s1]);
  if (moved.error) return { error: `Cannot remove: ${moved.error}` };
  const sections = secs.filter((_, k) => k !== i);
  const next = followLength({ ...design, sections, features: moved.features }, design);
  return commit(design, next, { kind: 'section', index: Math.min(i, sections.length - 1) }, limits, 'Cannot remove');
}

// keep: the edit stands even with checkDesign problems (the card shows them); a length must stay above 0
function settle(before, next, selection, limits, what, keep, len) {
  if (!keep) return commit(before, next, selection, limits, what);
  if (!(len > EPS)) return { error: `${what}: a length must be more than 0 mm.` };
  return { design: next, selection };
}

/** Changes a section's or bore section's length, diameters or shape. Length changes move the features on the chuck side. */
export function resize(design, sel, patch, limits, keep = false) {
  const pick = (src) => Object.fromEntries(Object.entries(src ?? {}).filter(([k]) => ['len', 'd1', 'd2', 'shape'].includes(k)));
  if (sel?.kind === 'bore') {
    const bore = design.bore ?? [];
    const j = sel.index;
    if (!bore[j]) return { error: 'Select a section or bore first.' };
    const nb = bore.map((s, k) => (k === j ? { ...s, ...pick(patch) } : s));
    return settle(design, { ...design, bore: nb }, sel, limits, 'Cannot resize', keep, nb[j].len);
  }
  const secs = design.sections;
  if (sel?.kind !== 'section' || !secs[sel.index]) return { error: 'Select a section or bore first.' };
  const i = sel.index;
  const s = { ...secs[i], ...pick(patch) };
  const dz = s.len - secs[i].len;
  let features = design.features ?? [];
  if (keep && dz < -EPS && s.len > 0) {                              // a kept size must not strand a feature past the section's end
    const g = geometry(secs)[i];
    const cut = features.find((f) => {
      const [a, b] = spanOf(f);
      return a >= g.s0 - EPS && b <= g.s1 + EPS && b > g.s0 + s.len + EPS;
    });
    if (cut) return { error: `Cannot change the length: the ${cut.type} does not fit in ${fmt(s.len)} mm; shorten or move it first.` };
  }
  if (Math.abs(dz) > EPS) {
    const moved = reflow(features, geometry(secs)[i].s1, dz);
    if (moved.error) return { error: `Cannot change the length: ${moved.error}` };
    features = moved.features;
  }
  const sections = secs.map((x, k) => (k === i ? s : x));
  const next = followLength({ ...design, sections, features }, design);
  return settle(design, next, sel, limits, 'Cannot resize', keep, s.len);
}

/** Moves a section (or bore section) one place: dir -1 towards the free end, +1 towards the chuck. */
export function move(design, sel, dir, limits) {
  if (sel?.kind !== 'section' && sel?.kind !== 'bore') return { error: 'Select a section or bore first.' };
  const list = sel.kind === 'bore' ? design.bore ?? [] : design.sections;
  const i = sel.index;
  if (!list[i]) return { error: 'Select a section or bore first.' };
  const j = i + (dir < 0 ? -1 : 1);
  if (!list[j]) return { error: dir < 0 ? 'It is already at the free end.' : 'It is already at the chuck end.' };
  const swapped = [...list];
  [swapped[i], swapped[j]] = [list[j], list[i]];
  if (sel.kind === 'bore') return commit(design, { ...design, bore: swapped }, { kind: 'bore', index: j }, limits, 'Cannot move');
  // The two sections trade places; a feature wholly inside one of them goes with it, one across their edge blocks the move
  const [a, b] = [Math.min(i, j), Math.max(i, j)];
  const g = geometry(design.sections);
  const z0 = g[a].s0;
  const z1 = g[b].s1;
  const features = [];
  for (const f of design.features ?? []) {
    const [p, q] = spanOf(f);
    const inside = (k) => p >= g[k].s0 - EPS && q <= g[k].s1 + EPS;
    if (inside(a)) features.push({ ...f, at: r3(f.at + design.sections[b].len) });
    else if (inside(b)) features.push({ ...f, at: r3(f.at - design.sections[a].len) });
    else if (q > z0 + EPS && p < z1 - EPS) return { error: `Cannot move: a ${f.type} at ${fmt(p)} mm crosses a section edge; move it first` };
    else features.push(f);
  }
  // No commit: a move that adds a checkDesign problem is still made, and the card shows it
  return { design: { ...design, sections: swapped, features }, selection: { kind: 'section', index: j } };
}

/** on: cuts section sel out of the stock as a hole (a bore segment). off: turns bore segment sel back into a section at the chuck end. */
export function setCut(design, sel, on, limits) {
  const bore = design.bore ?? [];
  if (!on) {
    const j = sel?.kind === 'bore' ? sel.index : -1;
    if (!bore[j]) return { error: 'Select a bore section first.' };
    const end = design.sections[design.sections.length - 1];
    const s = { len: bore[j].len, d1: end.d2, d2: end.d2, shape: 'line' };
    const next = { ...design, sections: [...design.sections, s], bore: bore.filter((_, k) => k !== j) };
    return commit(design, next, { kind: 'section', index: design.sections.length }, limits, 'Cannot put it back');
  }
  const secs = design.sections;
  if (sel?.kind !== 'section' || !secs[sel.index]) return { error: 'Select a section first.' };
  if (secs.length < 2) return { error: 'Cannot cut it out: a part needs at least one section.' };
  const i = sel.index;
  const g = geometry(secs)[i];
  const moved = reflow(design.features ?? [], g.s1, -(g.s1 - g.s0), [g.s0, g.s1]);
  if (moved.error) return { error: `Cannot cut it out: ${moved.error}` };
  const rest = secs.filter((_, k) => k !== i);
  // The hole can be no longer than the part that is left after the holes already there
  const room = lengthOf(rest) - lengthOf(bore);
  if (room <= EPS) return { error: 'Cannot cut it out: the hole already goes the full length of the part.' };
  const cfg = limits.bore;
  const prevEnd = bore.length ? bore[bore.length - 1].d2 : Infinity;
  const top = Math.min(Math.floor(Math.min(...rest.flatMap((x) => [x.d1, x.d2])) - 2 * cfg.minWallMm + EPS), prevEnd);
  const fit = (d) => Math.max(cfg.minDiaMm, Math.min(d, top));
  const f1 = fit(secs[i].d1);
  const f2 = fit(secs[i].d2);
  // Like addBore: the fitted diameters first, then smaller ones; the longest depth first, then shallower
  const dias = [[f1, f2]];
  for (let c = Math.floor(Math.max(f1, f2)); c >= Math.ceil(cfg.minDiaMm); c--) dias.push([Math.min(f1, c), Math.min(f2, c)]);
  const L = Math.min(secs[i].len, room);
  const lens = [...new Set([L, L - 4, L / 2, 15, 10])].filter((d) => d > EPS && d <= room + EPS);
  const base = { ...design, sections: rest, features: moved.features };
  const was = checkDesign(design, limits).length;
  let why = null;
  for (const [d1, d2] of dias) {
    for (const len of lens) {
      const next = { ...base, bore: [...bore, { len, d1, d2, shape: 'line' }] };
      const probs = checkDesign(next, limits);
      if (probs.length <= was) return { design: next, selection: { kind: 'bore', index: bore.length } };
      why ??= probs[0].message;
    }
  }
  return { error: `Cannot cut it out: ${why ?? 'no hole size fits'}` };
}

/** Changes settings of one feature (not its type). Values are numbers; side is 'in' or 'out'. */
export function setFeature(design, index, patch, limits) {
  const list = design.features ?? [];
  const f = list[index];
  if (!f) return { error: 'That feature is gone.' };
  const keys = [...(FEATURES[f.type] ?? []), ...(f.side !== undefined ? ['side'] : [])];
  for (const [k, v] of Object.entries(patch ?? {})) {
    if (!keys.includes(k)) return { error: `A ${f.type} has no ${k} setting.` };
    const ok = k === 'side' ? v === 'in' || v === 'out' : typeof v === 'number' && Number.isFinite(v);
    if (!ok) return { error: `${k} must be ${k === 'side' ? 'in or out' : 'a number'}.` };
  }
  const features = list.map((x, k) => (k === index ? { ...f, ...patch } : x));
  return commit(design, { ...design, features }, { kind: 'feature', index }, limits, `Cannot change the ${f.type}`);
}

// Feature candidates for the selected section, most natural first. Each is { feats, main }: the new
// features and which of them is the one the user asked for. Sizes come from the real cutters in limits.
const groove = (at, width, dia) => ({ type: 'groove', side: 'out', at: r3(at), width: r3(width), dia: r3(dia) });
const thread = (at, len, pitch) => ({ type: 'thread', side: 'out', at: r3(at), len: r3(len), pitch });
const viable = (cands) => cands.filter((c) => c.feats.every((f) => (f.len ?? f.width ?? 1) > 0));

const CANDIDATES = {
  groove({ s0, s1, L, D0 }, limits) {
    const blade = limits.groove.bladeMm;
    const out = [];
    for (const w of [blade, 2 * blade]) {
      if (w > L + EPS) continue;
      for (const d of [D0 - 4, D0 - 2, D0 - 1, D0 / 2]) {
        for (const at of [s0 + (L - w) / 2, s0, s1 - w]) if (d > 0) out.push({ feats: [groove(at, w, d)], main: 0 });
      }
    }
    return out;
  },
  // Fills the section, with a run-out groove at each end the cutter needs (its run-in and run-out)
  thread({ s0, s1, L, D0 }, limits) {
    const blade = limits.groove.bladeMm;
    const out = [];
    for (const P of [...PITCHES].sort((a, b) => Math.abs(a - D0 / 10) - Math.abs(b - D0 / 10))) {
      const g = Math.max(blade, 2 * P);
      const floor = D0 - 2 * P;                     // under the thread root, so the tool is clear there
      out.push({ feats: [thread(s0, L, P)], main: 0 });
      if (floor > 0) {
        out.push({ feats: [thread(s0, L - g, P), groove(s1 - g, g, floor)], main: 0 });
        out.push({ feats: [groove(s0, g, floor), thread(s0 + g, L - 2 * g, P), groove(s1 - g, g, floor)], main: 1 });
      }
    }
    return out;
  },
  flats({ s0, L, D0 }) {
    const out = [];
    for (const sides of [6, 4, 2]) {
      for (const f of [0.85, 0.7]) out.push({ feats: [{ type: 'flats', at: s0, len: L, sides, across: r3(D0 * f) }], main: 0 });
    }
    return out;
  },
  slot({ s0, L, D0 }, limits) {
    const widths = limits.live.endRadial.sizes.filter((w) => w < D0 * 0.6)
      .sort((a, b) => Math.abs(a - D0 / 5) - Math.abs(b - D0 / 5));
    const out = [];
    for (const width of widths) {
      for (const depth of [2, 1.5, 3]) {
        for (const count of [1, 2]) out.push({ feats: [{ type: 'slot', at: s0, len: L, width, depth, count }], main: 0 });
      }
    }
    return out;
  },
  crossHole({ s0, L, D0 }, limits) {
    const R = D0 / 2;
    const sizes = [...limits.live.drillRadial.sizes].sort((a, b) => Math.abs(a - D0 / 4) - Math.abs(b - D0 / 4));
    const out = [];
    for (const dia of sizes) {
      for (const depth of [R / 2, R - 1, R * 0.3]) {
        for (const count of [1, 2]) {
          out.push({ feats: [{ type: 'crossHole', at: r3(s0 + L / 2), dia, depth: r3(depth), count }], main: 0 });
        }
      }
    }
    return out;
  },
  gear({ s0, L, D0 }, limits) {
    const out = [];
    for (const module of limits.live.gear.modules) {
      const N = Math.round(D0 / module - 2);
      for (let teeth = N - 1; teeth <= N + 1; teeth++) {
        if (teeth < 12 || teeth > 120) continue;
        if (Math.abs(gearData(module, teeth).outsideDia - D0) <= 0.1) {
          out.push({ feats: [{ type: 'gear', at: s0, width: L, module, teeth }], main: 0 });
        }
      }
    }
    return out;
  }
};

/** Adds a feature of `type` to the selected section, at the first size that passes checkDesign. */
export function addFeature(design, sel, type, limits) {
  const i = sectionOf(design, sel);
  if (i === null) return { error: 'Select a section first.' };
  if (!CANDIDATES[type]) return { error: `There is no ${type} feature.` };
  const g = geometry(design.sections)[i];
  const s = design.sections[i];
  const ctx = { s0: g.s0, s1: g.s1, L: s.len, D0: Math.min(s.d1, s.d2), limits };
  const was = checkDesign(design, limits).length;
  const base = (design.features ?? []).length;
  let why = null;
  for (const c of viable(CANDIDATES[type](ctx, limits))) {
    const next = { ...design, features: [...(design.features ?? []), ...c.feats] };
    const probs = checkDesign(next, limits);
    if (probs.length <= was) return { design: next, selection: { kind: 'feature', index: base + c.main } };
    why ??= probs[0].message;
  }
  return { error: `Cannot add a ${type} to section ${i + 1}: ${why ?? `no size fits the ${fmt(ctx.L)} mm section`}` };
}

/** Adds a bore from the free end: the largest diameter (near half the smallest outside) that passes checkDesign. */
export function addBore(design, limits) {
  if (design.bore?.length) return { error: 'This part already has a bore. Edit it instead.' };
  const cfg = limits.bore;
  const T = lengthOf(design.sections);
  const dMin = Math.min(...design.sections.flatMap((s) => [s.d1, s.d2]));
  const top = Math.floor(dMin - 2 * cfg.minWallMm + EPS);
  const dias = [];
  for (let d = Math.ceil(cfg.minDiaMm); d <= top; d++) dias.push(d);
  dias.sort((a, b) => Math.abs(a - dMin / 2) - Math.abs(b - dMin / 2));
  const depths = [...new Set([T, T - 4, T / 2, 15, 10].filter((d) => d > 0 && d <= T + EPS))];
  let why = null;
  for (const d of dias) {
    for (const depth of depths) {
      const next = { ...design, bore: [{ len: depth, d1: d, d2: d, shape: 'line' }] };
      const probs = checkDesign(next, limits);
      if (!probs.length) return { design: next, selection: { kind: 'bore', index: 0 } };
      why ??= probs[0].message;
    }
  }
  return { error: `Cannot add a bore: ${why ?? `the part is too thin; the boring bar cuts from ${cfg.minDiaMm} mm`}` };
}

// A neck for section s after prev: a plain cylinder at the diameter it may keep, and the groove that cuts it
function neckOf(s, prev) {
  const ref = prev && s.d1 < prev.d2 - EPS ? prev.d2 : s.d1;
  return { section: { len: s.len, d1: ref, d2: ref, shape: 'line' }, dia: Math.min(s.d1, s.d2) };
}

/** Turns a section that shrinks towards the chuck into the previous diameter plus a groove (a neck). */
export function toNeck(design, sel, limits) {
  const i = sectionOf(design, sel);
  if (i === null) return { error: 'Select a section first.' };
  const r = neckDesign(design, i, limits);
  if (r.error) return r;
  return commit(design, r.design, r.selection, limits, 'Cannot make a neck');
}

// The neck as a design, not yet checked: section i keeps the diameter it had before the step, and a groove cuts it down.
export function neckDesign(design, i, limits) {
  const secs = design.sections;
  const prev = i > 0 ? secs[i - 1] : null;
  if (!secs[i]) return { error: 'Select a section first.' };
  if (!shrinks(prev, secs[i])) return { error: `Section ${i + 1} does not shrink towards the chuck, so it needs no neck.` };
  const s = secs[i];
  const blade = limits.groove.bladeMm;
  if (s.len < blade - EPS) return { error: `Cannot make a neck: section ${i + 1} is ${fmt(s.len)} mm long; the parting blade needs ${blade} mm.` };
  const n = neckOf(s, prev);
  const at = geometry(secs)[i].s0;
  const sections = secs.map((x, k) => (k === i ? n.section : x));
  const features = [...(design.features ?? []), { type: 'groove', side: 'out', at: r3(at), width: s.len, dia: n.dia }];
  return { design: { ...design, sections, features }, selection: { kind: 'section', index: i } };
}

/** Turns the part round: the free end becomes the chuck end. Features and bore mirror with it. */
export function flip(design, limits) {
  const T = lengthOf(design.sections);
  const bore = design.bore ?? [];
  if (bore.length && Math.abs(lengthOf(bore) - T) > EPS) {
    return { error: 'Cannot flip: the bore is blind, so it opens only at the free end. Make it go through, or remove it, first.' };
  }
  const sections = [...design.sections].reverse().map((s) => ({ ...s, d1: s.d2, d2: s.d1 }));
  const moved = (design.features ?? []).map((f) => ({ ...f, at: r3(T - (f.type === 'crossHole' ? f.at : f.at + (f.len ?? f.width ?? 0))) }));
  const next = { ...design, sections, bore: [...bore].reverse().map((s) => ({ ...s, d1: s.d2, d2: s.d1 })), features: moved };
  return commit(design, next, null, limits, 'Cannot flip');
}

/** Undo and redo for a design. One entry per push; a push identical to the current design is ignored. */
export function createHistory(design) {
  let list = [copy(design)];
  let at = 0;
  const step = (n) => {
    at = Math.min(list.length - 1, Math.max(0, at + n));
    return list[at];
  };
  return {
    current: () => list[at],
    push(d) {
      if (stable(d) === stable(list[at])) return;
      list = [...list.slice(0, at + 1), copy(d)];
      if (list.length > HISTORY) list.shift();
      at = list.length - 1;
    },
    undo: () => step(-1),
    redo: () => step(1),
    canUndo: () => at > 0,
    canRedo: () => at < list.length - 1
  };
}

const sec = (len, d1, d2 = d1, shape = 'line') => ({ len, d1, d2, shape });
const part = (sections, features = [], bore = [], extra = {}) => ({ material: 'al6061', partOff: false, sections, bore, features, ...extra });

// Each starter passes checkDesign; the nut and the gear are the designs the simulator ran (scratchpad CASES)
export const STARTERS = [
  { id: 'shaft', label: 'Shaft', design: part([sec(15, 12), sec(30, 16), sec(20, 20)]) },
  {
    id: 'pin', label: 'Pin with thread',
    design: part([sec(12, 10), sec(10, 14)], [
      { type: 'thread', side: 'out', at: 0, len: 8, pitch: 1.5 },
      { type: 'groove', side: 'out', at: 8, width: 4, dia: 8 }
    ])
  },
  {
    id: 'bolt', label: 'Bolt with hex head',
    design: part([sec(20, 10), sec(6, 16)], [
      { type: 'thread', side: 'out', at: 0, len: 14, pitch: 1.5 },
      { type: 'groove', side: 'out', at: 14, width: 6, dia: 8 },
      { type: 'flats', at: 20, len: 6, sides: 6, across: 14 }
    ])
  },
  {
    id: 'nut', label: 'Nut',
    design: part([sec(13, 28)], [
      { type: 'flats', at: 0, len: 13, sides: 6, across: 24 },
      { type: 'thread', side: 'in', at: 0, len: 13, pitch: 2 }
    ], [sec(13, 14)], { partOff: true })
  },
  {
    id: 'pulley', label: 'Pulley with neck',
    design: part([sec(16, 30)], [{ type: 'groove', side: 'out', at: 8, width: 4, dia: 24 }], [sec(16, 12)])
  },
  { id: 'gear', label: 'Gear', design: part([sec(10, 14)], [{ type: 'gear', at: 0, width: 10, module: 1, teeth: 12 }]) }
];

/** What is under the tapped point: a feature (its span holds z), else a bore (inside its wall), else a section. */
export function selectionAt(design, z, radius) {
  const secs = design.sections ?? [];
  const T = lengthOf(secs);
  if (!secs.length || z < -EPS || z > T + EPS) return null;
  const hit = (design.features ?? []).findIndex((f) => {
    const [a, b] = spanOf(f);
    return z >= a - EPS && z <= b + EPS;
  });
  if (hit >= 0) return { kind: 'feature', index: hit };
  const bore = design.bore ?? [];
  if (bore.length && z <= lengthOf(bore) + EPS) {
    const rb = (diaAt(profilePoints({ sections: bore }), z) ?? 0) / 2;
    if (radius < rb - EPS) return { kind: 'bore', index: indexAt(bore, z) };
  }
  return { kind: 'section', index: indexAt(secs, z) };
}
