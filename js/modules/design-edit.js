// Part designer: editing actions on a design (format: design-common.js). Pure: no DOM.
//
// selection = null | { kind: 'section'|'bore'|'feature', index }
// Every action returns { design, selection } (a new design; the input is not changed) or { error }. A refusal of
// commit also has problem (design-text.js) and fixes.
// limits = the dialog's LIMITS (maxDiaMm, maxLenMm, groove, bore, mill, live).
//
//   insert(design, sel, 'before'|'after', limits)   before = the free-end side
//   duplicate(design, sel, limits)      remove(design, sel, limits)
//   resize(design, sel, patch, limits, keep = false)  patch = { len?, r1?, r2?, shape?, midR? } (section or bore); keep: a checkDesign problem stays
//   move(design, sel, dir, limits)      dir -1 = towards the free end, +1 = towards the chuck
//   setFeature(design, index, patch, limits)
//   addFeature(design, sel, type, limits)   on the selected section; type may be 'groove', 'thread', ...
//   addHole(design, limits)             toNeck(design, sel, limits)        flip(design, limits)
//   createHistory(design) -> { current(), push(design), undo(), redo(), canUndo(), canRedo() }
//   STARTERS = [{ id, label, design }]     design in the stored form (diameters): fromStored before use
//   selectionAt(design, z, radius) -> selection   z mm from the free end, radius mm of the point tapped
//   commit(before, next, selection, limits, what) -> { design, selection } | { error, fixes }   the check every action ends with
//   fixesFor(design, problem, limits) -> [{ label, design, selection }]   obvious fixes for one checkDesign problem
//   addSections(design, sel, 'before'|'after'|'replace', sections, features, limits, what)   features: at from the block start
//   splitSection(design, sel, sections, pick, limits, what)   same length, features stay; pick = section to select
//   neckDesign(design, index, limits) -> { design, selection } | { error }   unchecked: toNeck with the check left out
import { checkDesign, flankProblem, BLANK } from './design-program.js';
import { problem, say } from './design-text.js';
import { FEATURES, lengthOf, geometry, profilePoints, radiusAt, spanOf, isFace, faceReach } from './design-common.js';
import { PITCHES, reliefThread } from './design-thread.js';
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
const typeName = (f) => say(`type.${f.type}`);
const refuse = (code, vars) => ({ error: say(code, vars), code });
const cannot = (what, code, vars) => ({ error: `${what}. ${say(code, vars)}`, code });
export { spanOf };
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
const shrinks = (prev, s) => s.r2 < s.r1 - EPS / 2 || (prev !== null && s.r1 < prev.r2 - EPS / 2);

// Ends every action: the edit stands only if it adds no checkDesign problem. An input that already has
// some may keep them, but the edit may not add more.
// A refused edit names its first new problem, and offers the fixes that are obvious for it (see fixesFor).
export function commit(before, next, selection, limits, what) {
  const was = checkDesign(before, limits);
  const now = checkDesign(next, limits);
  if (now.length && (!was.length || now.length > was.length)) {
    const p = now.find((q) => !was.some((w) => w.code === q.code && w.section === q.section && w.feature === q.feature)) ?? now[0];
    return { error: `${what}. ${p.message}`, code: p.code, problem: p, fixes: fixesFor(next, p, limits) };
  }
  return { design: next, selection };
}

/** The item a problem is about: a section, a feature or a hole section; null for the whole part. */
export function problemSel(p) {
  if (p.section != null) return { kind: 'section', index: p.section };
  if (p.feature != null) return { kind: 'feature', index: p.feature };
  if (p.bore != null) return { kind: 'bore', index: p.bore };
  return null;
}

const LISTS = { section: 'sections', bore: 'bore', feature: 'features' };
const IN_DIA = /^(r1|r2|floorR|holeR|circleR|mid\d)$/;   // fields held as radii and shown as diameters
// The design with the problem's field set to the value that cures it (a cylinder's two ends move together)
function withUse(design, { field, use }, sel) {
  const list = design[LISTS[sel.kind]];
  const item = list?.[sel.index];
  if (!item) return null;
  let next;
  if (field.startsWith('mid')) next = { ...item, midR: item.midR.map((m, k) => (`mid${k}` === field ? use : m)) };
  else if ((field === 'r1' || field === 'r2') && item.r1 === item.r2) next = { ...item, r1: use, r2: use };
  else next = { ...item, [field]: use };
  return { ...design, [LISTS[sel.kind]]: list.map((x, k) => (k === sel.index ? next : x)) };
}
const shownValue = (field, use) => (typeof use === 'number' ? fmt(IN_DIA.test(field) ? 2 * use : use) : say(`side.${use}`));
// The features without number i, and without the relief grooves of a thread that goes
const without = (features, i) => features.filter((f, k) => k !== i && reliefThread(features, f) !== i);

// Ways out of one checkDesign problem, each a whole design that checks with fewer problems than `design`.
export function fixesFor(design, problem, limits) {
  const out = [];
  const feats = design.features ?? [];
  const sel = problemSel(problem ?? {});
  const code = problem?.code;
  if (code === 'sectionTooWide') {   // every diameter of the section at once
    const n = problem.section;
    const capR = (limits.maxDiaMm - BLANK.allowMm) / 2;
    const sections = design.sections.map((s, k) => (k === n ? { ...s, r1: Math.min(s.r1, capR), r2: Math.min(s.r2, capR), ...(s.midR && { midR: s.midR.map((m) => Math.min(m, capR)) }) } : s));
    out.push({ label: say('fixUse', { v: fmt(2 * capR) }), design: { ...design, sections }, selection: sel });
  } else if (sel && problem.field && problem.use !== undefined) {
    const next = withUse(design, problem, sel);
    if (next) out.push({ label: say('fixUse', { v: shownValue(problem.field, problem.use) }), design: next, selection: sel });
  }
  // A section too far under the one before it: a neck, or the part turned round
  if (code === 'dipDeep' || code === 'dipNarrow') {
    const neck = neckDesign(design, problem.section, limits);
    if (!neck.error) out.push({ label: say('fixNeck'), design: neck.design, selection: neck.selection });
    const turned = flip(design, limits);
    if (!turned.error) out.push({ label: say('fixFlip'), design: turned.design, selection: null });
  }
  const f = feats[problem?.feature];
  // Face work that does not fit may belong on the other end (a head at the chuck end)
  if (f && isFace(f) && (code === 'faceTooWide' || code === 'faceTooDeep')) {
    const turned = flip(design, limits);
    if (!turned.error) out.push({ label: say('fixFlip'), design: turned.design, selection: null });
  }
  if (f) out.push({ label: say('fixRemove', { name: say(`type.${f.type}`) }), design: { ...design, features: without(feats, problem.feature) }, selection: null });
  const was = checkDesign(design, limits).length;
  return out.filter((c) => checkDesign(c.design, limits).length < was);
}

/**
 * The value nearest `typed` that ok() takes, on the step grid from `typed` towards `good` (a value known to be taken),
 * or null. For a refused size: "Use X".
 */
export function closestOk(good, typed, ok, step) {
  const dir = Math.sign(good - typed);
  if (!dir) return null;
  const grid = (v) => +(dir > 0 ? Math.ceil(v / step) * step : Math.floor(v / step) * step).toFixed(3);
  let bad = grid(typed);
  let hit = null;
  let far = Math.abs(good - bad);
  for (let k = 0; k < 20 && far > step / 2; k++) {   // halve the gap between the last refusal and a value taken
    const mid = grid(bad + dir * far / 2);
    if (mid === bad) break;
    if (ok(mid)) hit = mid;
    else bad = mid;
    far = Math.abs((hit ?? good) - bad);
  }
  return hit ?? (ok(good) ? good : null);
}

/** Flats too wide for their cylinder: the section wide enough to take `across`, as a fix, or null. */
export function widenForAcross(design, index, across, limits) {
  const i = sectionOf(design, { kind: 'feature', index });
  const s = design.sections[i];
  if (design.features[index]?.type !== 'flats' || !s || s.r1 !== s.r2) return null;
  const features = design.features.map((f, k) => (k === index ? { ...f, across } : f));
  for (let d = Math.ceil((across + 0.5) * 2) / 2; d <= Math.min(sectionMax(limits), across * 1.5); d += 0.5) {
    if (d <= 2 * s.r1) continue;
    const sections = design.sections.map((x, k) => (k === i ? { ...x, r1: d / 2, r2: d / 2 } : x));
    const r = commit(design, { ...design, sections, features }, { kind: 'feature', index }, limits, '');
    if (!r.error) return { label: say('fixWiden', { v: fmt(d) }), design: r.design, selection: r.selection };
  }
  return null;
}

/**
 * The longer section that brings its slope within the tool's reach (a flankProblem), or null. Where features would
 * move, the extra length comes out of a plain cylinder beside it instead, so the part stays as long.
 */
export function slopeFix(design, flank, tools, limits) {
  const i = flank?.section;
  const s = design.sections[i];
  if (!s || !(flank.limit > 0)) return null;
  const len = Math.ceil(Math.abs(s.r2 - s.r1) / Math.tan(flank.limit * Math.PI / 180) * 10 + 1e-3) / 10;
  if (!(len > s.len)) return null;
  const sel = { kind: 'section', index: i };
  const borrow = (j) => {
    const n = design.sections[j];
    if (!n || n.r1 !== n.r2 || !(n.len - (len - s.len) > EPS)) return null;
    const sections = design.sections.map((x, k) => (k === i ? { ...x, len } : k === j ? { ...x, len: r3(n.len - (len - s.len)) } : x));
    return commit(design, { ...design, sections }, sel, limits, '');
  };
  for (const make of [() => resize(design, sel, { len }, limits), () => borrow(i + 1), () => borrow(i - 1)]) {
    const r = make();
    if (r && !r.error && flankProblem(r.design, tools)?.section !== i) return { label: say('fixSlope', { v: Math.floor(flank.limit) }), design: r.design, selection: sel };
  }
  return null;
}

// Puts sections before, after or in place of section sel (features on the chuck side move by the new length).
// feats: features with `at` from the start of the new block. Replacing drops the features wholly inside.
export function addSections(design, sel, how, news, feats, limits, what) {
  const secs = design.sections;
  const i = sectionOf(design, sel);
  if (i === null) return refuse('selectSection');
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
  if (moved.error) return { error: `${what}. ${moved.error}` };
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
  if (i === null) return refuse('selectSection');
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
    if (edge !== undefined) return refuse('featureInWay', { type: typeName(f), at: fmt(a), edge: fmt(edge) });
    out.push(a >= z0 - EPS && !isFace(f) ? { ...f, at: f.at + dz } : f);   // face work stays on the face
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
  if (i === null) return refuse('selectItem');
  const secs = design.sections;
  const s = secs[i];
  const before = side === 'before';
  const k = before ? i : i + 1;
  let r1;
  let r2;
  // Between the neighbours; at the free end a little smaller, at the chuck end a little bigger
  if (before && i > 0) [r1, r2] = [secs[i - 1].r2, s.r1];
  else if (before) [r1, r2] = [Math.min(s.r1, Math.max(0.5, s.r1 - 1)), s.r1];
  else if (i < secs.length - 1) [r1, r2] = [s.r2, secs[i + 1].r1];
  else [r1, r2] = [s.r2, Math.min(s.r2 + 1, sectionMax(limits) / 2)];
  const g = geometry(secs)[i];
  const moved = reflow(design.features ?? [], before ? g.s0 : g.s1, LEN);
  if (moved.error) return { error: `${say('cannotInsert')}. ${moved.error}` };
  const sections = [...secs.slice(0, k), { len: LEN, r1, r2, shape: 'line' }, ...secs.slice(k)];
  const next = followLength({ ...design, sections, features: moved.features }, design);
  return commit(design, next, { kind: 'section', index: k }, limits, say('cannotInsert'));
}

function insertBore(design, j, side, limits) {
  const bore = design.bore ?? [];
  if (!bore[j]) return refuse('selectItem');
  const k = side === 'before' ? j : j + 1;
  let r1;
  let r2;
  if (side === 'before') [r1, r2] = j > 0 ? [bore[j - 1].r2, bore[j].r1] : [bore[0].r1, bore[0].r1];
  else if (j < bore.length - 1) [r1, r2] = [bore[j].r2, bore[j + 1].r1];
  else [r1, r2] = [bore[j].r2, bore[j].r2];
  const nb = [...bore.slice(0, k), { len: LEN, r1, r2, shape: 'line' }, ...bore.slice(k)];
  return commit(design, { ...design, bore: nb }, { kind: 'bore', index: k }, limits, say('cannotInsert'));
}

/** A copy of the selected section (or bore section) right after it, as a cylinder at its end radius. */
export function duplicate(design, sel, limits) {
  const secs = design.sections;
  if (sel?.kind === 'bore') {
    const bore = design.bore ?? [];
    const j = sel.index;
    if (!bore[j]) return refuse('selectItem');
    const dup = { len: bore[j].len, r1: bore[j].r2, r2: bore[j].r2, shape: 'line' };
    const nb = [...bore.slice(0, j + 1), dup, ...bore.slice(j + 1)];
    return commit(design, { ...design, bore: nb }, { kind: 'bore', index: j + 1 }, limits, say('cannotDuplicate'));
  }
  if (sel?.kind !== 'section' || !secs[sel.index]) return refuse('selectItem');
  const i = sel.index;
  const s = secs[i];
  const g = geometry(secs)[i];
  const moved = reflow(design.features ?? [], g.s1, s.len);
  if (moved.error) return { error: `${say('cannotDuplicate')}. ${moved.error}` };
  const sections = [...secs.slice(0, i + 1), { len: s.len, r1: s.r2, r2: s.r2, shape: 'line' }, ...secs.slice(i + 1)];
  const next = followLength({ ...design, sections, features: moved.features }, design);
  return commit(design, next, { kind: 'section', index: i + 1 }, limits, say('cannotDuplicate'));
}

/** Removes the selected section (or bore section). Features wholly inside a removed section go with it. */
export function remove(design, sel, limits) {
  const secs = design.sections;
  if (sel?.kind === 'bore') {
    const bore = design.bore ?? [];
    const j = sel.index;
    if (!bore[j]) return refuse('selectItem');
    const nb = bore.filter((_, k) => k !== j);
    const selection = nb.length ? { kind: 'bore', index: Math.min(j, nb.length - 1) } : null;
    return commit(design, { ...design, bore: nb }, selection, limits, say('cannotRemove'));
  }
  if (sel?.kind === 'feature' && design.features?.[sel.index]) {
    const drop = (features) => commit(design, { ...design, features }, null, limits, say('cannotRemove'));
    const both = drop(without(design.features, sel.index));
    // A groove another thread needs stays
    return both.error ? drop(design.features.filter((_, k) => k !== sel.index)) : both;
  }
  if (sel?.kind !== 'section' || !secs[sel.index]) return refuse('selectItem');
  if (secs.length < 2) return refuse('minSection');
  const i = sel.index;
  const g = geometry(secs)[i];
  const moved = reflow(design.features ?? [], g.s1, -(g.s1 - g.s0), [g.s0, g.s1]);
  if (moved.error) return { error: `${say('cannotRemove')}. ${moved.error}` };
  const sections = secs.filter((_, k) => k !== i);
  const next = followLength({ ...design, sections, features: moved.features }, design);
  return commit(design, next, { kind: 'section', index: Math.min(i, sections.length - 1) }, limits, say('cannotRemove'));
}

// keep: the edit stands even with checkDesign problems (the card shows them); a length must stay above 0
function settle(before, next, selection, limits, what, keep, len) {
  if (!keep) return commit(before, next, selection, limits, what);
  if (!(len > EPS)) return refuse('lengthPositive');
  return { design: next, selection };
}

/** Changes a section's or bore section's length, diameters or shape. Length changes move the features on the chuck side. */
export function resize(design, sel, patch, limits, keep = false) {
  const pick = (src) => Object.fromEntries(Object.entries(src ?? {}).filter(([k]) => ['len', 'r1', 'r2', 'shape', 'midR'].includes(k)));
  if (sel?.kind === 'bore') {
    const bore = design.bore ?? [];
    const j = sel.index;
    if (!bore[j]) return refuse('selectItem');
    const nb = bore.map((s, k) => (k === j ? { ...s, ...pick(patch) } : s));
    return settle(design, { ...design, bore: nb }, sel, limits, say('cannotResize'), keep, nb[j].len);
  }
  const secs = design.sections;
  if (sel?.kind !== 'section' || !secs[sel.index]) return refuse('selectItem');
  const i = sel.index;
  const s = { ...secs[i], ...pick(patch) };
  if (s.shape !== 'spline') delete s.midR;                           // only a smooth section keeps middle radii
  const dz = s.len - secs[i].len;
  let features = design.features ?? [];
  if (keep && dz < -EPS && s.len > 0) {                              // a kept size must not strand a feature past the section's end
    const g = geometry(secs)[i];
    const cut = features.find((f) => {
      const [a, b] = spanOf(f);
      return a >= g.s0 - EPS && b <= g.s1 + EPS && b > g.s0 + s.len + EPS;
    });
    if (cut) return refuse('featureNoFit', { type: typeName(cut), len: fmt(s.len) });
  }
  if (Math.abs(dz) > EPS) {
    const moved = reflow(features, geometry(secs)[i].s1, dz);
    if (moved.error) return { error: moved.error };
    features = moved.features;
  }
  const sections = secs.map((x, k) => (k === i ? s : x));
  const next = followLength({ ...design, sections, features }, design);
  return settle(design, next, sel, limits, say('cannotResize'), keep, s.len);
}

/** Moves a section (or bore section) one place: dir -1 towards the free end, +1 towards the chuck. */
export function move(design, sel, dir, limits) {
  if (sel?.kind !== 'section' && sel?.kind !== 'bore') return refuse('selectItem');
  const list = sel.kind === 'bore' ? design.bore ?? [] : design.sections;
  const i = sel.index;
  if (!list[i]) return refuse('selectItem');
  const j = i + (dir < 0 ? -1 : 1);
  if (!list[j]) return refuse(dir < 0 ? 'atFreeEnd' : 'atChuckEnd');
  const swapped = [...list];
  [swapped[i], swapped[j]] = [list[j], list[i]];
  if (sel.kind === 'bore') return commit(design, { ...design, bore: swapped }, { kind: 'bore', index: j }, limits, say('cannotMove'));
  // The two sections trade places; a feature wholly inside one of them goes with it, one across their edge blocks the move
  const [a, b] = [Math.min(i, j), Math.max(i, j)];
  const g = geometry(design.sections);
  const z0 = g[a].s0;
  const z1 = g[b].s1;
  const features = [];
  for (const f of design.features ?? []) {
    const [p, q] = spanOf(f);
    const inside = (k) => p >= g[k].s0 - EPS && q <= g[k].s1 + EPS;
    if (isFace(f)) features.push(f);
    else if (inside(a)) features.push({ ...f, at: r3(f.at + design.sections[b].len) });
    else if (inside(b)) features.push({ ...f, at: r3(f.at - design.sections[a].len) });
    else if (q > z0 + EPS && p < z1 - EPS) return cannot(say('cannotMove'), 'featureInWay', { type: typeName(f), at: fmt(p), edge: fmt(p < g[a].s1 ? g[a].s1 : z1) });
    else features.push(f);
  }
  // No commit: a move that adds a checkDesign problem is still made, and the card shows it
  return { design: { ...design, sections: swapped, features }, selection: { kind: 'section', index: j } };
}

/** Changes settings of one feature (not its type). Values are numbers; side is 'in' or 'out'. */
export function setFeature(design, index, patch, limits) {
  const list = design.features ?? [];
  const f = list[index];
  if (!f) return refuse('featureGone');
  const keys = [...(FEATURES[f.type] ?? []), ...(f.side !== undefined ? ['side'] : [])];
  for (const [k, v] of Object.entries(patch ?? {})) {
    if (!keys.includes(k)) return refuse('noSetting', { type: typeName(f), key: k });
    const ok = k === 'side' ? v === 'in' || v === 'out' : typeof v === 'number' && Number.isFinite(v);
    if (!ok) return refuse(k === 'side' ? 'notSide' : 'notNumber');
  }
  const next = { ...f, ...patch };
  // A thread takes its relief groove along: it stays at the end of the thread it was on
  let blocked = false;
  const features = list.map((x, k) => {
    if (k === index) return next;
    if (f.type !== 'thread' || reliefThread(list, x) !== index) return x;
    const at = r3(Math.abs(f.at + f.len - x.at) < 0.01 ? next.at + next.len : next.at - x.width);
    // It must not move out of its section, say into a head: the checks alone let it cut there
    const g = geometry(design.sections).find((s) => x.at >= s.s0 - EPS && x.at + x.width <= s.s1 + EPS);
    if (g && (at < g.s0 - EPS || at + x.width > g.s1 + EPS)) blocked = true;
    return { ...x, at };
  });
  if (blocked) return { error: say('reliefLeaves') };
  return commit(design, { ...design, features }, { kind: 'feature', index }, limits, say('cannotChange', { type: typeName(f) }));
}

// Feature candidates for the selected section, most natural first. Each is { feats, main }: the new
// features and which of them is the one the user asked for. Sizes come from the real cutters in limits.
const groove = (at, width, dia) => ({ type: 'groove', side: 'out', at: r3(at), width: r3(width), floorR: r3(dia) / 2 });   // rounded as a diameter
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
          out.push({ feats: [{ type: 'crossHole', at: r3(s0 + L / 2), holeR: dia / 2, depth: r3(depth), count }], main: 0 });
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
  if (i === null) return refuse('selectSection');
  if (!CANDIDATES[type]) return refuse('noSuchFeature', { type });
  const g = geometry(design.sections)[i];
  const s = design.sections[i];
  const ctx = { s0: g.s0, s1: g.s1, L: s.len, D0: 2 * Math.min(s.r1, s.r2), limits };   // D0: a diameter, as cutter sizes are
  const was = checkDesign(design, limits).length;
  const base = (design.features ?? []).length;
  let why = null;
  for (const c of viable(CANDIDATES[type](ctx, limits))) {
    const next = { ...design, features: [...(design.features ?? []), ...c.feats] };
    const probs = checkDesign(next, limits);
    if (probs.length <= was) return { design: next, selection: { kind: 'feature', index: base + c.main } };
    why ??= probs[0];
  }
  const what = say('cannotFeature', { type: say(`type.${type}`), n: i + 1 });
  return why ? { error: `${what}. ${why.message}`, code: why.code } : cannot(what, 'noSizeFits', { len: fmt(ctx.L) });
}

/** Adds a bore from the free end: the largest diameter (near half the smallest outside) that passes checkDesign. */
export function addBore(design, limits) {
  if (design.bore?.length) return refuse('hasHole');
  const cfg = limits.bore;
  const T = lengthOf(design.sections);
  const secs = geometry(design.sections);
  const depths = [...new Set([10, T / 2, 5, 3, T].filter((d) => d > 0 && d <= T + EPS))];
  let why = null;
  for (const depth of depths) {
    // The wall only has to hold where the hole is: the narrowest outside within its depth
    const dMin = Math.min(...secs.filter((s) => s.s0 < depth - EPS).flatMap((s) => [s.r1, s.r2])) * 2;
    const top = dMin - 2 * cfg.minWallMm + EPS;
    const dias = [...(limits.live?.drillAxial?.sizes ?? [])];   // drilled only; wider ones are bored
    for (let d = Math.ceil(cfg.minDiaMm); d <= top; d++) dias.push(d);
    for (const d of dias.filter((x) => x <= top).sort((a, b) => Math.abs(a - dMin / 2) - Math.abs(b - dMin / 2))) {
      const next = { ...design, bore: [{ len: depth, r1: d / 2, r2: d / 2, shape: 'line' }] };
      const probs = checkDesign(next, limits);
      if (!probs.length) return { design: next, selection: { kind: 'bore', index: 0 } };
      why ??= probs[0];
    }
  }
  return why ? { error: `${say('cannotHole')}. ${why.message}`, code: why.code } : cannot(say('cannotHole'), 'tooThinForHole');
}

/** "+ Hole": the first hole, or a narrower step deeper inside the one there is. */
export function addHole(design, limits) {
  const bore = design.bore ?? [];
  if (!bore.length) return addBore(design, limits);
  const last = bore[bore.length - 1];
  const left = lengthOf(design.sections) - lengthOf(bore);
  for (let d = Math.floor(2 * last.r2 - 1); d >= limits.bore.minDiaMm; d--) {
    for (const len of [5, 3, 2].filter((l) => l <= left + EPS)) {
      const next = { ...design, bore: [...bore, { len, r1: d / 2, r2: d / 2, shape: 'line' }] };
      if (!checkDesign(next, limits).length) return { design: next, selection: { kind: 'bore', index: bore.length } };
    }
  }
  return refuse('noHoleStep');
}

// A neck for section s after prev: a plain cylinder at the radius it may keep, and the groove that cuts it
function neckOf(s, prev) {
  const ref = prev && s.r1 < prev.r2 - EPS / 2 ? prev.r2 : s.r1;
  return { section: { len: s.len, r1: ref, r2: ref, shape: 'line' }, floorR: Math.min(s.r1, s.r2) };
}

/** Turns a section that shrinks towards the chuck into the previous diameter plus a groove (a neck). */
export function toNeck(design, sel, limits) {
  const i = sectionOf(design, sel);
  if (i === null) return refuse('selectSection');
  const r = neckDesign(design, i, limits);
  if (r.error) return r;
  return commit(design, r.design, r.selection, limits, say('cannotNeck'));
}

// The neck as a design, not yet checked: section i keeps the radius it had before the step, and a groove cuts it down.
export function neckDesign(design, i, limits) {
  const secs = design.sections;
  const prev = i > 0 ? secs[i - 1] : null;
  if (!secs[i]) return refuse('selectSection');
  if (!shrinks(prev, secs[i])) return refuse('noNeckNeeded', { n: i + 1 });
  const s = secs[i];
  const blade = limits.groove.bladeMm;
  if (s.len < blade - EPS) return refuse('neckTooShort', { n: i + 1, len: fmt(s.len), min: blade });
  const n = neckOf(s, prev);
  const at = geometry(secs)[i].s0;
  const sections = secs.map((x, k) => (k === i ? n.section : x));
  const features = [...(design.features ?? []), { type: 'groove', side: 'out', at: r3(at), width: s.len, floorR: n.floorR }];
  return { design: { ...design, sections, features }, selection: { kind: 'section', index: i } };
}

/** Turns the part round: the free end becomes the chuck end. Features and bore mirror with it. */
export function flip(design, limits) {
  const T = lengthOf(design.sections);
  const bore = design.bore ?? [];
  if (bore.length && Math.abs(lengthOf(bore) - T) > EPS) {
    return refuse('flipBlind');
  }
  const sections = [...design.sections].reverse().map((s) => ({ ...s, r1: s.r2, r2: s.r1, ...(s.midR && { midR: [...s.midR].reverse() }) }));
  // Face work stays on the open end, now the other one
  const moved = (design.features ?? []).map((f) => (isFace(f) ? f : { ...f, at: r3(T - (f.type === 'crossHole' ? f.at : f.at + (f.len ?? f.width ?? 0))) }));
  const next = { ...design, sections, bore: [...bore].reverse().map((s) => ({ ...s, r1: s.r2, r2: s.r1 })), features: moved };
  return commit(design, next, null, limits, say('cannotFlip'));
}

/** Undo and redo for a design. One entry per push; a push identical to the current design is ignored. */
/**
 * The card to open after Undo or Redo. current: the open one; from, to: the one open after and before the step being
 * undone (redo: the other way round). The user still on `from` goes to `to`; else the open card stays. A card that is
 * gone gives its neighbour of the same kind, then the section it was on. old: the design before the step.
 */
export function keepSelection(old, design, current, from, to) {
  const list = (s) => design[{ section: 'sections', bore: 'bore', feature: 'features' }[s.kind]];
  const same = (a, b) => a?.kind === b?.kind && a?.index === b?.index;
  const want = to && same(current, from) ? to : current;
  if (!want) return null;
  if (list(want)[want.index]) return want;
  if (list(want).length) return { kind: want.kind, index: list(want).length - 1 };
  const last = design.sections.length - 1;
  return last < 0 ? null : { kind: 'section', index: Math.min(sectionOf(old, want) ?? last, last) };
}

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
      { type: 'groove', side: 'out', at: 8, width: 4, dia: 8, relief: true }
    ])
  },
  {
    id: 'bolt', label: 'Bolt with hex head',
    design: part([sec(20, 10), sec(6, 16)], [
      { type: 'thread', side: 'out', at: 0, len: 14, pitch: 1.5 },
      { type: 'groove', side: 'out', at: 14, width: 6, dia: 8, relief: true },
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
    if (isFace(f)) return z <= f.at + f.depth + EPS && radius <= faceReach(f) + EPS;
    const [a, b] = spanOf(f);
    return z >= a - EPS && z <= b + EPS;
  });
  if (hit >= 0) return { kind: 'feature', index: hit };
  const bore = design.bore ?? [];
  if (bore.length && z <= lengthOf(bore) + EPS) {
    const rb = radiusAt(profilePoints({ sections: bore }), z) ?? 0;
    if (radius < rb - EPS) return { kind: 'bore', index: indexAt(bore, z) };
  }
  return { kind: 'section', index: indexAt(secs, z) };
}
