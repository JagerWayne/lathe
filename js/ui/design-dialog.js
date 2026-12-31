// Part designer screen. The part is picked by tapping the 3D view or a chip; the bottom bar, the sheets and the
// Edit sheet change it, and every change goes through js/modules/design-edit.js. The side profile (corner drag)
// can replace the 3D view. Draft autosave, saved designs, From STL and Write G-code are as before.
// The design is kept as a draft on this phone and can be saved under a name. Writing the G-code follows the
// milling card (js/ui/milling.js): tools go to the tool table, then the program opens on the G-code tab.
// Texts: config/ui.json "designer". Design rules: js/modules/design-program.js.
import { CONFIG } from '../config.js';
import { lock } from '../sim/machine-control.js';
import { getSettings, setSettings } from '../sim/executor.js';
import { loadWrittenProgram } from './gcode-tab.js';
import { checkDesign, profilePoints, designProgram } from '../modules/design-program.js';
import { normalise, FEATURES } from '../modules/design-common.js';
import * as thread from '../modules/design-thread.js';
import { designFromStl } from '../modules/design-from-stl.js';
import { insert, remove, duplicate, resize, setFeature, addFeature, addBore, toNeck, flip, createHistory, STARTERS, selectionAt } from '../modules/design-edit.js';
import { createView } from '../modules/design-view.js';
import { ask } from './ask.js';

const t = CONFIG.ui.designer;
const $ = (id) => document.getElementById(id);
const dialog = $('design-dialog');
const svg = $('design-svg');
const SVG = 'http://www.w3.org/2000/svg';
const PAD = 26;                                   // px round the profile: room for the corner handles
const HIT = 30;                                   // px: a touch this close to a corner picks it
const MIN_LEN = 0.5;                              // mm
const MIN_D = 0;                                  // mm; 0 = a pointed or rounded nose
const LIMITS = { maxDiaMm: CONFIG.gcode.designProgram.maxBarDiaMm, maxLenMm: CONFIG.machine.stock.length.max * 10, bore: CONFIG.gcode.designProgram.bore, groove: CONFIG.gcode.designProgram.groove, live: CONFIG.tools.liveTools, mill: CONFIG.gcode.designProgram.mill };
const SHAPES = Object.keys(t.shapes);
const TYPES = Object.keys(FEATURES);
const SIDED = ['groove', 'thread'];               // features with a side: out or in
const INTS = ['sides', 'count', 'teeth'];         // typed as whole numbers
const PITCHES = thread.PITCHES ?? [1, 1.5, 2, 3, 4, 6];
const LIVE = CONFIG.tools.liveTools;               // cutter sizes: the end mills, drills and gear cutters on the post
const STEP = { len: 1, at: 1, width: 0.5, dia: 0.5, d1: 0.5, d2: 0.5, depth: 0.5, across: 0.5, module: 0.25 };
const FIXABLE = /smaller|give it a diameter/;      // a problem a neck or a flip can cure
const SIZE_LISTS = {                              // the typed size of a feature that must be a cutter size
  slot: { width: LIVE.endRadial.sizes },
  crossHole: { dia: LIVE.drillRadial.sizes },
  gear: { module: LIVE.gear.modules }
};
const LIST = { section: 'sections', bore: 'bore', feature: 'features' };
const DRAFT = 'lathe-design-draft';               // kept while the page is open and after a reload
const SAVED = 'lathe-designs';                    // named designs on this phone

const clone = (v) => JSON.parse(JSON.stringify(v));
const snap = (v) => Math.round(v * 2) / 2;
const clampD = (v) => Math.min(LIMITS.maxDiaMm, Math.max(MIN_D, snap(v)));
const fmt = (v) => (Number.isFinite(v) ? String(+v.toFixed(2)) : '');   // a value may be missing after a rebuild
const read = (key) => { try { return JSON.parse(localStorage.getItem(key)); } catch { return null; } };
const div = (cls) => Object.assign(document.createElement('div'), { className: cls });
const btn = (label, onClick, cls = 'btn') => {
  const b = Object.assign(document.createElement('button'), { type: 'button', className: cls, textContent: label });
  b.addEventListener('click', onClick);
  return b;
};

const readDesign = (raw) => normalise(raw, {
  materials: CONFIG.materials.materials.map((m) => m.id), defaultMaterial: CONFIG.materials.defaultMaterial
});

const DEFAULT = {                                  // a two-step shaft: 10 mm, then 16 mm
  material: CONFIG.materials.defaultMaterial,
  partOff: false,
  sections: [{ len: 20, d1: 10, d2: 10, shape: 'line' }, { len: 30, d1: 16, d2: 16, shape: 'line' }],
  bore: [],
  features: []
};
let design = readDesign(read(DRAFT)) ?? clone(DEFAULT);
const history = createHistory(design);

let selection = null;                             // null | { kind, index }
let problems = [];                                // checkDesign result for the design on screen
let note = { text: '', err: false, fix: null };   // a message for the status line; fix: { index, design } when a neck or flip can cure it
let panelMode = null;                             // null (the bar) | 'edit' (the Edit sheet) | 'sheet'
let editSyncs = [];                               // the Edit sheet's boxes: refreshed after each change
let viewMode = '3d';                              // '3d' or 'side': one at a time
let view = null;                                  // the 3D view, made when the screen opens
let drag = null;                                  // a corner moved in the side view
let tap = null;                                   // a touch in the side view that may pick a section
let geo = null;                                   // the side view's frame last drawn
let name = '';                                    // the name typed for a saved design

const keepDraft = () => {
  try { localStorage.setItem(DRAFT, JSON.stringify(design)); } catch { /* storage blocked: the draft is lost at reload */ }
};

function savedList() {
  const list = read(SAVED);
  if (!Array.isArray(list)) return [];
  return list.flatMap((e) => {
    const n = typeof e?.name === 'string' ? e.name.trim().slice(0, 40) : '';
    const saved = readDesign(e?.design);
    return n && saved ? [{ name: n, design: saved }] : [];
  });
}
function storeSaved(list) {
  try { localStorage.setItem(SAVED, JSON.stringify(list)); return true; } catch { return false; }
}
/** True when the design on screen is the same as a saved one. */
const isKept = () => savedList().some((e) => JSON.stringify(e.design) === JSON.stringify(design));

// ---- Selection and names ----------------------------------------------------------------------
const cumulative = () => {
  const Z = [0];
  for (const s of design.sections) Z.push(Z[Z.length - 1] + s.len);
  return Z;
};
const maxDia = () => Math.max(...design.sections.flatMap((s) => [s.d1, s.d2]));
const itemAt = (sel) => design[LIST[sel.kind]][sel.index];
const validSel = (sel) => (sel && itemAt(sel) ? sel : null);
const sameSel = (a, b) => !!a && !!b && a.kind === b.kind && a.index === b.index;

function itemName(sel) {
  if (sel.kind === 'section') return `${t.sectionChip} ${sel.index + 1}`;
  if (sel.kind === 'bore') return `${t.boreChip} ${sel.index + 1}`;
  return `${t.types[design.features[sel.index].type]} ${sel.index + 1}`;
}
function summary(sel) {
  const item = itemAt(sel);
  if (sel.kind !== 'feature') return t.summary.replace('{start}', fmt(item.d1)).replace('{end}', fmt(item.d2)).replace('{len}', fmt(item.len));
  return t.featureSummary.replace('{type}', t.types[item.type]).replace('{at}', fmt(item.at));
}

// ---- Edits: every change goes through design-edit.js; an error is shown plainly -----------------
function flash(text, err = false, fix = null) {   // fix: { index, design } = the section, and the design with the refused edit in it
  note = { text, err, fix };
  renderHeader();
  renderMessages();
}
/** Takes a result of design-edit.js: { design, selection } or { error }. Returns true when it was applied. */
function apply(result) {
  if (result?.error) { flash(result.error, true); return false; }
  if (!result?.design) return false;
  design = result.design;
  if ('selection' in result) selection = validSel(result.selection);
  panelMode = null;
  editSyncs = [];
  commit();
  return true;
}
/** Keeps the design as a step in the undo history (only when it changed) and redraws. */
function commit() {
  note = { text: '', err: false, fix: null };
  if (JSON.stringify(design) !== JSON.stringify(history.current())) history.push(clone(design));
  renderAll();
}
function select(sel) {
  selection = validSel(sel);
  panelMode = null;
  editSyncs = [];
  renderAll();
}
function restoreFromHistory() {
  design = clone(history.current());
  selection = validSel(selection);
  panelMode = null;
  editSyncs = [];
  note = { text: '', err: false, fix: null };
  renderAll();
}

/** The design with a patch put on a section or bore as is, without checks: the input of a neck or flip. */
function withPatch(base, sel, patch) {
  const list = base[LIST[sel.kind]].map((x, k) => (k === sel.index ? { ...x, ...patch } : x));
  return { ...base, [LIST[sel.kind]]: list };
}

/** A cylinder (Start Ø = End Ø) changes as a whole: design-edit refuses one end alone, so both ends move. */
function coupled(base, sel, patch) {
  if (sel.kind === 'feature' || !('d1' in patch || 'd2' in patch)) return patch;
  const item = base[LIST[sel.kind]][sel.index];
  if (!item || item.d1 !== item.d2) return patch;
  const v = 'd1' in patch ? patch.d1 : patch.d2;
  return { ...patch, d1: v, d2: v };
}

function setField(sel, key, value, final) {
  const patch = sel.kind === 'feature' ? { [key]: value } : coupled(design, sel, { [key]: value });
  const r = sel.kind === 'feature' ? setFeature(design, sel.index, patch, LIMITS) : resize(design, sel, patch, LIMITS);
  if (r.error) {
    flash(r.error, true, sel.kind === 'section' && FIXABLE.test(r.error) ? { index: sel.index, design: withPatch(design, sel, patch) } : null);
    return false;
  }
  design = r.design;
  if (final) commit();
  else { note = { text: '', err: false, fix: null }; renderAll(); }
  return true;
}

/** Gives a cylinder two diameters: a smaller free end, or a bigger chuck end, whichever is allowed. */
function makeTaper(sel) {
  const d = itemAt(sel).d1;
  let r;
  for (const patch of [{ d1: Math.max(0, d - 2) }, { d2: d + 2 }, { d2: Math.max(0, d - 2) }, { d1: d + 2 }]) {
    r = resize(design, sel, patch, LIMITS);
    if (!r.error) break;
  }
  if (r.error) return flash(r.error, true);
  apply(r);
  openEdit();
}

function addSection() {
  apply(insert(design, { kind: 'section', index: design.sections.length - 1 }, 'after', LIMITS));
}
function addBoreSection() { apply(addBore(design, LIMITS)); }
function insertAt(sel, side) { apply(insert(design, sel, side, LIMITS)); }
function duplicateSel() { apply(duplicate(design, selection, LIMITS)); }
function deleteSel() { apply(remove(design, selection, LIMITS)); }

/** Corner handles in the side view. Each one knows which section patches move it (edits(v, z)). */
function handles() {
  const { sections } = design;
  const Z = cumulative();
  const n = sections.length;
  const sec = (i) => ({ kind: 'section', index: i });
  const out = [{ b: 0, z: 0, d: sections[0].d1, edits: (v) => [[sec(0), { d1: v }]] }];
  const lens = (b, z) => [[sec(b - 1), { len: z - Z[b - 1] }], [sec(b), { len: Z[b + 1] - z }]];
  for (let b = 1; b < n; b++) {
    const a = sections[b - 1];
    const c = sections[b];
    if (a.d2 === c.d1) out.push({ b, z: Z[b], d: a.d2, edits: (v, z) => [...lens(b, z), [sec(b - 1), { d2: v }], [sec(b), { d1: v }]] });
    else {
      out.push({ b, z: Z[b], d: a.d2, edits: (v, z) => [...lens(b, z), [sec(b - 1), { d2: v }]] });
      out.push({ b, z: Z[b], d: c.d1, edits: (v, z) => [...lens(b, z), [sec(b), { d1: v }]] });
    }
  }
  out.push({ b: n, z: Z[n], d: sections[n - 1].d2, edits: (v, z) => [[sec(n - 1), { len: z - Z[n - 1], d2: v }]] });
  return out;
}
/** Applies a list of [sel, patch] to a design in turn. Returns { design } or { error, index, design } (the section refused, and the design as it would be). */
function applyList(base, list) {
  let d = base;
  for (const [sel, patch] of list) {
    const r = resize(d, sel, coupled(d, sel, patch), LIMITS);
    if (r.error) return { ...r, index: sel.index, design: withPatch(d, sel, coupled(d, sel, patch)) };
    d = r.design;
  }
  return { design: d };
}
function clampZ(b, z) {
  const Z = cumulative();
  const n = design.sections.length;
  const lo = Z[b - 1] + MIN_LEN;
  const hi = b < n ? Z[b + 1] - MIN_LEN : Infinity;
  return Math.min(Math.max(z, lo), hi);
}

// ---- Side view (corner drag) -------------------------------------------------------------------
function frame(W, H, total, top) {
  const s = Math.min((W - 2 * PAD) / Math.max(total, 1), (H - 2 * PAD) / Math.max(top, 1));
  const cy = H / 2;
  const xOff = (W - total * s) / 2;
  return { W, H, s, total, x: (z) => xOff + (total - z) * s, y: (d) => cy - (d / 2) * s, cy };
}

function el(name, attrs, text) {
  const node = document.createElementNS(SVG, name);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  if (text !== undefined) node.textContent = text;
  return node;
}

// Points of a profile as "x,y" pairs for an svg polygon: top half, then the bottom half mirrored
const halfPoints = (g, pts) => pts.map((p) => `${g.x(p.z).toFixed(1)},${g.y(p.d).toFixed(1)}`);
const mirrorPoints = (g, pts) => pts.map((p) => `${g.x(p.z).toFixed(1)},${(2 * g.cy - g.y(p.d)).toFixed(1)}`).reverse();

function drawEditor() {
  const W = Math.round(svg.clientWidth);
  const H = Math.round(svg.clientHeight);
  if (W < 40 || H < 40) return;                  // hidden or not laid out yet
  const Z = cumulative();
  const total = Z.at(-1);
  const g = drag ? drag.g : frame(W, H, total, maxDia());
  geo = g;
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  const profile = profilePoints(design);
  const bottom = (d) => 2 * g.cy - g.y(d);
  const outer = maxDia();
  const nodes = [
    el('line', { x1: g.x(total) - 12, x2: g.x(0) + 12, y1: g.cy, y2: g.cy, class: 'dz-axis' }),
    el('polygon', { points: [...halfPoints(g, profile), ...mirrorPoints(g, profile)].join(' '), class: 'dz-body' })
  ];
  if (selection?.kind === 'section') {
    const i = selection.index;
    nodes.push(el('rect', { x: g.x(Z[i + 1]), y: g.y(outer) - 4, width: g.x(Z[i]) - g.x(Z[i + 1]), height: bottom(outer) - g.y(outer) + 8, class: 'dz-sel' }));
  }
  // Grooves: outside, the metal above the groove bottom is cut away; inside, the centre is hollowed out
  for (const f of design.features) {
    if (f.type !== 'groove') continue;
    const x0 = g.x(f.at + f.width);
    const w = g.x(f.at) - x0;
    if (f.side === 'in') {
      nodes.push(el('rect', { x: x0, y: g.y(f.dia), width: w, height: bottom(f.dia) - g.y(f.dia), class: 'dz-cut' }));
    } else {
      nodes.push(el('rect', { x: x0, y: g.y(outer), width: w, height: g.y(f.dia) - g.y(outer), class: 'dz-cut' }));
      nodes.push(el('rect', { x: x0, y: bottom(f.dia), width: w, height: bottom(outer) - bottom(f.dia), class: 'dz-cut' }));
    }
    nodes.push(el('line', { x1: x0, x2: x0 + w, y1: g.y(f.dia), y2: g.y(f.dia), class: 'dz-feat' }));
    nodes.push(el('line', { x1: x0, x2: x0 + w, y1: bottom(f.dia), y2: bottom(f.dia), class: 'dz-feat' }));
  }
  // The bore: empty space inside the outside, with its edges drawn
  if (design.bore.length) {
    const bore = profilePoints({ sections: design.bore });
    nodes.push(el('polygon', { points: [...halfPoints(g, bore), ...mirrorPoints(g, bore)].join(' '), class: 'dz-cut' }));
    nodes.push(el('polyline', { points: halfPoints(g, bore).join(' '), class: 'dz-edge' }));
    nodes.push(el('polyline', { points: mirrorPoints(g, bore).reverse().join(' '), class: 'dz-edge' }));
  }
  nodes.push(
    ...design.sections.map((s, i) => el('text', { x: g.x(Z[i] + s.len / 2), y: H - 6, class: 'dz-len' }, `${fmt(s.len)}`)),
    ...handles().map((h) => {
      const group = el('g', {});
      const x = g.x(h.z);
      const y = g.y(h.d);
      group.append(el('circle', { cx: x, cy: y, r: 22, class: 'dz-hit' }), el('circle', { cx: x, cy: y, r: 9, class: 'dz-handle' }));
      return group;
    })
  );
  svg.replaceChildren(...nodes);
}

// A corner is moved relative to where the touch started (no jump); a touch that does not move picks a section
svg.addEventListener('pointerdown', (e) => {
  if (!geo || drag) return;
  const r = svg.getBoundingClientRect();
  const x = e.clientX - r.left;
  const y = e.clientY - r.top;
  let best = null;
  let bestDist = HIT;
  for (const h of handles()) {
    const dist = Math.hypot(x - geo.x(h.z), y - geo.y(h.d));
    if (dist <= bestDist) { best = h; bestDist = dist; }
  }
  if (best) {
    svg.setPointerCapture(e.pointerId);
    drag = { h: best, g: geo, sx: e.clientX, sy: e.clientY, z0: best.z, d0: best.d, base: design };
    tap = null;
    e.preventDefault();
    return;
  }
  tap = { x, y, sx: e.clientX, sy: e.clientY };
});
svg.addEventListener('pointermove', (e) => {
  if (tap && Math.hypot(e.clientX - tap.sx, e.clientY - tap.sy) > 8) tap = null;
  if (!drag) return;
  const { h, g, base } = drag;
  const v = clampD(drag.d0 - ((e.clientY - drag.sy) * 2) / g.s);
  const z = h.b ? clampZ(h.b, snap(drag.z0 - (e.clientX - drag.sx) / g.s)) : drag.z0;
  const r = applyList(base, h.edits(v, z));
  if (r.error) { flash(r.error, true, FIXABLE.test(r.error) ? { index: r.index, design: r.design } : null); return; }
  design = r.design;
  note = { text: '', err: false, fix: null };
  renderAll();
});
function endPointer() {
  if (drag) {
    const { base } = drag;
    drag = null;
    if (JSON.stringify(design) !== JSON.stringify(base)) commit();
    else renderAll();                              // the view fits the part again now the finger is up
    return;
  }
  if (tap && geo) {
    const { x, y } = tap;
    tap = null;
    const z = geo.total - (x - geo.x(geo.total)) / geo.s;
    select(selectionAt(design, z, Math.abs(y - geo.cy) / geo.s));
  }
  tap = null;
}
svg.addEventListener('pointerup', endPointer);
svg.addEventListener('pointercancel', endPointer);

// ---- Chips, problems and the status line -----------------------------------------------------------
/** The item a problem is about: a section, a feature, the bore (its checks give no index), or null for the whole part. */
function problemSel(p) {
  if (p.section != null) return { kind: 'section', index: p.section };
  if (p.feature != null) return { kind: 'feature', index: p.feature };
  if (/^Bore/.test(p.message) && design.bore.length) return { kind: 'bore', index: 0 };
  return null;
}
function renderChips() {
  const bad = (sel) => problems.some((p) => sameSel(problemSel(p), sel));
  const list = [
    ...design.sections.map((_, i) => ({ kind: 'section', index: i })),
    ...design.bore.map((_, i) => ({ kind: 'bore', index: i })),
    ...design.features.map((_, i) => ({ kind: 'feature', index: i }))
  ];
  $('design-chips').replaceChildren(...list.map((sel) => {
    const on = sameSel(sel, selection);
    const b = btn(`${bad(sel) ? '! ' : ''}${itemName(sel)}`, () => select(on ? null : sel), 'dz-chip');
    b.setAttribute('aria-pressed', String(on));
    if (bad(sel)) { b.classList.add('bad'); b.setAttribute('aria-label', `${itemName(sel)}, needs a fix`); }
    return b;
  }));
}

/** The problems, each one tapped to pick the item at fault. A diameter problem also offers a neck or a flip. */
function renderMessages() {
  const nodes = [];
  for (const p of problems.slice(0, 3)) {
    const sel = problemSel(p);
    if (sel) nodes.push(btn(p.message, () => select(sel), 'dz-prob'));
    else nodes.push(Object.assign(document.createElement('p'), { textContent: p.message }));
  }
  if (problems.length > 3) nodes.push(Object.assign(document.createElement('p'), { textContent: t.moreProblems.replace('{n}', problems.length - 3) }));
  // A section that gets smaller towards the chuck: design-edit refuses it, so the neck and flip are offered here
  const fixAt = problems.find((p) => p.section != null && FIXABLE.test(p.message))
    ? { index: problems.find((p) => p.section != null && FIXABLE.test(p.message)).section, design }
    : note.fix;
  if (fixAt && design.sections[fixAt.index]) {
    const row = div('dz-fix');
    row.append(btn(t.neck, () => apply(toNeck(fixAt.design, { kind: 'section', index: fixAt.index }, LIMITS))),
      btn(t.flip, () => apply(flip(fixAt.design, LIMITS))));
    nodes.push(row);
  }
  $('design-messages').replaceChildren(...nodes);
}

function renderHeader() {
  $('design-undo').disabled = !history.canUndo();
  $('design-redo').disabled = !history.canRedo();
  $('design-write').disabled = problems.length > 0;
  $('design-status-text').textContent = note.text || (selection ? `${itemName(selection)}: ${summary(selection)}` : t.hint);
  $('design-status').classList.toggle('err', note.err);
  $('design-deselect').textContent = t.done;
  $('design-deselect').hidden = !selection;
}

// ---- The bottom bar and the sheets -------------------------------------------------------------------
function renderBar() {
  let list;
  let cols;
  if (!selection) {
    cols = 4;
    list = [
      [t.add, addSection],
      [t.addBore, addBoreSection],
      [t.startFrom, openStart],
      [t.fromStl, () => $('design-stl-input').click()],
      [`${t.material}: ${materialLabel()}`, openMaterial],
      [t.savedTitle, openSaved],
      [`${t.partOff}: ${design.partOff ? t.on : t.off}`, () => { design = { ...design, partOff: !design.partOff }; commit(); }]
    ];
  } else if (selection.kind === 'section') {
    cols = 3;
    list = [
      [t.addBefore, () => insertAt(selection, 'before')],
      [t.addAfter, () => insertAt(selection, 'after')],
      [t.edit, openEdit],
      [t.addFeature, openAddFeature],
      [t.duplicate, duplicateSel],
      [t.delete, deleteSel]
    ];
  } else {
    cols = 2;
    list = [[t.edit, openEdit], [t.delete, deleteSel]];
  }
  const grid = div(`dz-bar n${cols}`);
  grid.append(...list.map(([label, fn]) => btn(label, fn)));
  $('design-panel').replaceChildren(grid);
}
const materialLabel = () => CONFIG.materials.materials.find((m) => m.id === design.material)?.label ?? design.material;

/** A sheet in the bottom panel. Done goes back to the bar. */
function showSheet(title, body, mode = 'sheet') {
  panelMode = mode;
  const head = div('dz-sheet-head');
  head.append(Object.assign(document.createElement('h3'), { textContent: title }), btn(t.done, closeSheet));
  $('design-panel').replaceChildren(head, body);
}
function closeSheet() {
  panelMode = null;
  editSyncs = [];
  renderAll();
}

/** Options for a size that must be a cutter size; a saved value that is not in the list is kept as an option. */
function sizeOptions(list, current) {
  const values = list.includes(current) ? list : [...list, current].sort((a, b) => a - b);
  return values.map((v) => [String(v), String(v)]);
}

function fieldsFor(sel) {
  if (sel.kind !== 'feature') {
    return [
      { key: 'len', label: t.length, step: STEP.len },
      // A cylinder has one diameter; "Make it a taper" gives it two
      ...(itemAt(sel)?.d1 === itemAt(sel)?.d2 ? [{ key: 'd1', label: t.diameter, step: STEP.d1 }] : [
        { key: 'd1', label: t.start, step: STEP.d1 },
        { key: 'd2', label: t.end, step: STEP.d2 }
      ]),
      { key: 'shape', label: t.shape, options: SHAPES.map((id) => [id, t.shapes[id]]) }
    ];
  }
  const f = design.features[sel.index];
  const out = [];
  if (SIDED.includes(f.type)) out.push({ key: 'side', label: t.side, options: [['out', t.sideNames.out], ['in', t.sideNames.in]] });
  for (const k of FEATURES[f.type]) {
    const list = SIZE_LISTS[f.type]?.[k];
    if (k === 'pitch') out.push({ key: k, label: t.fields.pitch, options: sizeOptions(PITCHES, f.pitch), num: true });
    else if (list) out.push({ key: k, label: t.fields[k], options: sizeOptions(list, f[k]), num: true });
    else out.push({ key: k, label: t.fields[k], step: STEP[k] ?? 1, int: INTS.includes(k) });
  }
  return out;
}

/** One field of the Edit sheet: a select, or big − / + buttons with the typed value between them. */
function fieldRow(sel, fd) {
  const row = div('dz-field');
  const title = Object.assign(document.createElement('span'), { className: 'dz-label', textContent: fd.label });
  row.append(title);
  const current = () => itemAt(sel)?.[fd.key];
  if (fd.options) {
    const s = document.createElement('select');
    s.className = 'dz-select';
    s.setAttribute('aria-label', fd.label);
    for (const [v, l] of fd.options) s.append(new Option(l, v));
    s.addEventListener('change', () => setField(sel, fd.key, fd.num ? Number(s.value) : s.value, true));
    editSyncs.push(() => { s.value = String(current()); });
    row.append(s);
    return row;
  }
  const input = Object.assign(document.createElement('input'), { type: 'number', inputMode: 'decimal', step: fd.int ? '1' : '0.5', min: '0' });
  const bump = (dir) => {
    const v = Math.max(fd.int ? 1 : 0, +(Number(current()) + dir * fd.step).toFixed(2));
    setField(sel, fd.key, fd.int ? Math.round(v) : v, true);
    input.value = fmt(current());
  };
  const stepper = div('dz-stepper');
  const minus = btn('−', () => bump(-1), 'btn dz-step');
  const plus = btn('+', () => bump(1), 'btn dz-step');
  minus.setAttribute('aria-label', `${fd.label}: ${t.less}`);
  plus.setAttribute('aria-label', `${fd.label}: ${t.more}`);
  input.setAttribute('aria-label', fd.label);
  stepper.append(minus, input, plus);
  input.addEventListener('input', () => {
    const v = Number(input.value);
    if (input.value.trim() === '' || !Number.isFinite(v) || v < 0) return;   // never NaN: the old value stays
    setField(sel, fd.key, fd.int ? Math.round(v) : v, false);
  });
  input.addEventListener('blur', () => { input.value = fmt(current()); });
  // Leaving the box re-draws only when the value was taken: a refused value keeps its message and its buttons
  input.addEventListener('change', () => { if (JSON.stringify(design) !== JSON.stringify(history.current())) commit(); });
  editSyncs.push(() => { if (document.activeElement !== input) input.value = fmt(current()); });
  row.append(stepper);
  return row;
}

function openEdit() {
  if (!selection) return;
  const sel = selection;
  editSyncs = [];
  const body = div('dz-fields');
  body.append(...fieldsFor(sel).map((fd) => fieldRow(sel, fd)));
  if (sel.kind !== 'feature' && itemAt(sel)?.d1 === itemAt(sel)?.d2) body.append(btn(t.taper, () => makeTaper(sel)));
  showSheet(itemName(sel), body, 'edit');
  editSyncs.forEach((sync) => sync());
}

function openAddFeature() {
  const body = div('dz-bar n3');
  body.append(...TYPES.map((id) => btn(t.types[id], () => apply(addFeature(design, selection, id, LIMITS)))));
  showSheet(t.addFeature, body);
}

function openStart() {
  const body = div('dz-list');
  body.append(...STARTERS.map((s) => btn(s.label, () => replaceDesign(s.design, t.startAskText))));
  showSheet(t.startTitle, body);
}

/** Puts another design on screen, after asking when the one on screen is not saved. */
async function replaceDesign(next, askText) {
  if (!isKept() && (await ask(t.stlAskTitle, askText, [
    { label: t.keep, value: false, primary: true },
    { label: t.replace, value: true }
  ])) !== true) return;
  name = '';
  apply({ design: clone(next), selection: null });
}

function openMaterial() {
  const s = document.createElement('select');
  s.className = 'dz-select';
  s.append(...CONFIG.materials.materials.map((m) => new Option(m.label, m.id)));
  s.value = design.material;
  s.addEventListener('change', () => { design = { ...design, material: s.value }; commit(); });
  showSheet(t.material, s);
}

function openSaved() {
  const body = div('dz-saved');
  const input = Object.assign(document.createElement('input'), {
    type: 'text', maxLength: 40, autocomplete: 'off', autocapitalize: 'off', spellcheck: false,
    placeholder: t.namePlaceholder, value: name
  });
  input.setAttribute('aria-label', t.name);
  input.addEventListener('input', () => { name = input.value; });
  const list = div('dz-chips');
  const empty = Object.assign(document.createElement('p'), { className: 'design-hint', textContent: t.empty });
  const drawList = () => {
    const saved = savedList();
    empty.hidden = saved.length > 0;
    list.replaceChildren(...saved.map((e) => btn(e.name, () => openNamed(e.name), 'dz-chip')));
  };
  const save = () => {
    const n = input.value.trim().slice(0, 40);
    if (!n) return flash(t.nameFirst, true);
    const kept = savedList().filter((e) => e.name !== n);
    kept.push({ name: n, design: clone(design) });
    if (!storeSaved(kept)) return flash(t.saveFailed, true);
    name = n;
    flash(t.saved.replace('{name}', n));
    drawList();
  };
  const del = async () => {
    const n = input.value.trim();
    if (!n) return flash(t.nameFirst, true);
    if (!savedList().some((e) => e.name === n)) return;
    const answer = await ask(t.deleteTitle, t.deleteText.replace('{name}', n), [
      { label: t.keepIt, value: false, primary: true },
      { label: t.delete, value: true }
    ]);
    if (answer !== true) return;
    if (!storeSaved(savedList().filter((e) => e.name !== n))) return flash(t.saveFailed, true);
    input.value = '';
    name = '';
    flash(t.deleted.replace('{name}', n));
    drawList();
  };
  const openNamed = async (n) => {
    const entry = savedList().find((e) => e.name === n);
    if (!entry) return;
    if (!isKept() && (await ask(t.askTitle, t.askText.replace('{name}', n), [
      { label: t.keep, value: false, primary: true },
      { label: t.open, value: true }
    ])) !== true) return;
    name = n;
    apply({ design: clone(entry.design), selection: null });
  };
  const row = div('dz-row2');
  row.append(btn(t.save, save, 'btn primary'), btn(t.delete, del));
  body.append(input, row, list, empty);
  showSheet(t.savedTitle, body);
  drawList();
}

/** The Edit sheet's boxes are refreshed after each change, the bar is rebuilt after each action. */
function renderPanel() {
  if (panelMode === 'edit') editSyncs.forEach((sync) => sync());
  else if (!panelMode) renderBar();
}

// ---- Views -------------------------------------------------------------------------------------
function setViewMode(mode) {
  viewMode = mode;
  $('design-3d').hidden = mode !== '3d';
  $('design-side').hidden = mode !== 'side';
  $('design-view-3d').setAttribute('aria-pressed', String(mode === '3d'));
  $('design-view-side').setAttribute('aria-pressed', String(mode === 'side'));
  renderView();
}
function renderView() {
  if (!dialog.open) return;
  if (viewMode === '3d') view?.show(design, selection);
  else drawEditor();
}

/** Everything that shows the design: the status, chips, problems, the bar and the views. */
function renderAll() {
  problems = checkDesign(design, LIMITS);
  keepDraft();
  renderChips();
  renderMessages();
  renderHeader();
  renderPanel();
  renderView();
}

// ---- From an STL file ------------------------------------------------------------------------
// designFromStl(arrayBuffer, limits) -> { design, warnings } (js/modules/design-from-stl.js); throws Error with a plain message
const stlInput = $('design-stl-input');
stlInput.addEventListener('change', async () => {
  const file = stlInput.files[0];
  stlInput.value = '';                             // the same file can be picked again
  if (!file) return;
  if (!isKept() && (await ask(t.stlAskTitle, t.stlAskText, [
    { label: t.keep, value: false, primary: true },
    { label: t.replace, value: true }
  ])) !== true) return;
  let made;
  try {
    made = await designFromStl(await file.arrayBuffer(), LIMITS);
  } catch (err) {
    return flash(err.message || t.stlFailed, true);
  }
  const next = readDesign(made?.design);
  if (!next) return flash(t.stlFailed, true);
  name = '';
  apply({ design: next, selection: null });
  flash([t.stlDone, ...(made.warnings ?? [])].join(' '));
});

// ---- Write G-code ----------------------------------------------------------------------------
$('design-write').addEventListener('click', () => {
  if (lock.blocked()) return flash(t.locked, true);
  let out;
  try {
    out = designProgram(clone(design), { tools: getSettings().tools, cfg: CONFIG.gcode.designProgram, faceZ: CONFIG.gcode.facingAllowanceMm, live: CONFIG.tools.liveTools });
  } catch (err) {
    return flash(err.message || t.failed, true);
  }
  if (!out.text) return flash((out.warnings ?? []).join(' ') || t.failed, true);   // no free tool station
  const added = Object.keys(out.toolsToAdd ?? {});
  if (added.length) setSettings({ tools: out.toolsToAdd });
  dialog.close();
  const newNote = added.length ? t.toolAdded.replace('{station}', added.join(', ')) : '';
  const warnings = (out.warnings ?? []).join(' ');
  loadWrittenProgram(out.text, `${newNote}${t.written}${warnings ? `. ${warnings}` : ''}`);
  document.querySelector('.tab-btn[data-tab="gcode"]').click();   // after the text: the tab checks it
});

// ---- Header, views and the dialog --------------------------------------------------------------
$('design-title').textContent = t.title;
$('design-close').textContent = t.close;
$('design-undo').textContent = t.undo;
$('design-redo').textContent = t.redo;
$('design-write').textContent = t.write;
$('design-view-3d').textContent = t.view3d;
$('design-view-side').textContent = t.viewSide;
$('btn-design').textContent = t.button;

$('design-undo').addEventListener('click', () => { if (history.canUndo()) { history.undo(); restoreFromHistory(); } });
$('design-redo').addEventListener('click', () => { if (history.canRedo()) { history.redo(); restoreFromHistory(); } });
$('design-deselect').addEventListener('click', () => select(null));
$('design-view-3d').addEventListener('click', () => setViewMode('3d'));
$('design-view-side').addEventListener('click', () => setViewMode('side'));

$('btn-design').addEventListener('click', () => {
  if (dialog.open) return;
  dialog.showModal();
  view ??= createView($('design-3d'), {
    onSelect: (sel) => select(sel),
    onInsert: (index, side) => insertAt({ kind: 'section', index }, side)
  });
  setViewMode(viewMode);
  renderAll();
});
$('design-close').addEventListener('click', () => dialog.close());
dialog.addEventListener('close', () => {
  view?.dispose();
  view = null;
  selection = null;
  panelMode = null;
  editSyncs = [];
});
window.addEventListener('resize', () => { if (dialog.open) renderView(); });
