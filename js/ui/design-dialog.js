// Part designer screen. The part is a stack of cards, from the free end to the chuck: "+ Cylinder" and "+ Curve"
// add one at once, the open card holds its sizes, and it can be moved, copied, deleted or cut out (a hole).
// Every change goes through js/modules/design-edit.js. "More…" opens the picture menu (js/modules/design-shapes.js:
// MENU, fields, build, fixes, ownShape), whose form shows its build in the 3D view before Add keeps it. The side
// profile (corner drag) can replace the 3D view. Draft autosave, saved designs, From STL and Write G-code.
// Texts: config/ui.json "designer". Design rules: js/modules/design-program.js.
import { CONFIG } from '../config.js';
import { lock } from '../sim/machine-control.js';
import { getSettings, setSettings } from '../sim/executor.js';
import { loadWrittenProgram } from './gcode-tab.js';
import { checkDesign, profilePoints, designProgram, flankProblem } from '../modules/design-program.js';
import { say } from '../modules/design-text.js';
import { createFields } from './design-fields.js';
import { estimateDesign } from '../modules/design-estimate.js';
import { normalise, fromStored, toStored, FEATURES, midRFor, dimLines } from '../modules/design-common.js';
import * as thread from '../modules/design-thread.js';
import * as shapes from '../modules/design-shapes.js';
import { designFromStl } from '../modules/design-from-stl.js';
import { remove, duplicate, resize, setFeature, addSections, move, addHole, createHistory, STARTERS, selectionAt, problemSel, fixesFor, closestOk, widenForAcross, slopeFix } from '../modules/design-edit.js';
import { createView } from '../modules/design-view.js';
import { fitView, geoFor, zoomAt, panBy, pinchView, snapPoint, lockAxis } from '../modules/side-view.js';
import { ask } from './ask.js';
import { cleanName, draftPart, needsOverwrite } from '../modules/part-names.js';
import { guideStep } from '../modules/prefs.js';

const t = CONFIG.ui.designer;
const $ = (id) => document.getElementById(id);
const dialog = $('design-dialog');
const svg = $('design-svg');
const SVG = 'http://www.w3.org/2000/svg';
const PAD = 26;                                   // px round the profile: room for the corner handles
const HIT = 30;                                   // px: a touch this close to a corner picks it
const MIN_LEN = 0.5;                              // mm
const MIN_R = 0;                                  // mm; 0 = a pointed or rounded nose
const LIMITS = { maxDiaMm: CONFIG.gcode.designProgram.maxBarDiaMm, maxLenMm: CONFIG.machine.stock.length.max * 10, bore: CONFIG.gcode.designProgram.bore, groove: CONFIG.gcode.designProgram.groove, live: CONFIG.tools.liveTools, mill: CONFIG.gcode.designProgram.mill, knurl: CONFIG.gcode.designProgram.knurl };
const SIDED = ['groove', 'thread'];               // features with a side: out or in
const INTS = ['sides', 'count', 'teeth'];         // typed as whole numbers
const PITCHES = thread.PITCHES ?? [1, 1.5, 2, 3, 4, 6];
const LIVE = CONFIG.tools.liveTools;               // cutter sizes: the end mills, drills and gear cutters on the post
const STEP = { len: 1, at: 1, width: 0.5, dia: 0.5, depth: 0.5, across: 0.5, module: 0.25 };
const FEATURE_DIA = ['floorR', 'holeR'];          // radii in the model, shown and typed as the diameter "dia"
const SIZE_LISTS = {                              // the typed size of a feature that must be a cutter size
  slot: { width: LIVE.endRadial.sizes },
  crossHole: { dia: LIVE.drillRadial.sizes },
  gear: { module: LIVE.gear.modules }
};
const LIST = { section: 'sections', bore: 'bore', feature: 'features' };
const DRAFT = 'lathe-design-draft';               // kept while the page is open and after a reload
const SAVED = 'lathe-designs';                    // named designs on this phone
const DRAFT_PART = 'lathe-design-part';          // the part on screen: its name, and the saved design it came from
const MINE = 'lathe-my-shapes';                   // shapes the user saved from the designer on this phone
const GUIDE = 'lathe-design-guide';              // set: the first-run strip is not shown again
const PLACE_TEXT = { before: t.placeBefore, after: t.placeAfter, replace: t.placeReplace, start: t.placeFree, end: t.placeChuck };
// Picture menu icons: small SVG shapes, stroke only. An item's icon, else its id, picks one; the rest get the default.
const ICON = {
  cylinder: '<rect x="3" y="9" width="22" height="10" rx="2"/>',
  taper: '<path d="M3 9l22-3v16L3 19z"/>',
  round: '<path d="M3 9h16q6 0 6 5t-6 5H3z"/>',
  ball: '<path d="M3 12h7M18 8a6 6 0 1 1 0 12a6 6 0 1 1 0-12"/>',
  neck: '<path d="M3 8h7l3 4h2l3-4h7v12h-7l-3-4h-2l-3 4H3z"/>',
  thread: '<path d="M3 14l4-6 4 12 4-12 4 12 4-12 4 6"/>',
  chamfer: '<path d="M3 8h18l4 4v8H3z"/>',
  fillet: '<path d="M3 8h16q6 0 6 6v6H3z"/>',
  groove: '<path d="M3 8h7v6h8V8h7v12H3z"/>',
  knurl: '<path d="M4 8l5 6-5 6M10 8l5 6-5 6M16 8l5 6-5 6M22 8l3 6-3 6"/>',
  ring: '<circle cx="14" cy="14" r="9"/><circle cx="14" cy="14" r="5"/>',
  hex: '<path d="M14 4l9 5v10l-9 5-9-5V9z"/>',
  square: '<rect x="6" y="6" width="16" height="16"/>',
  repeat: '<circle cx="6" cy="14" r="2.5"/><circle cx="14" cy="14" r="2.5"/><circle cx="22" cy="14" r="2.5"/>',
  own: '<path d="M14 4l3 6.5 7 .8-5.2 4.7 1.5 7L14 19.6 7.7 23l1.5-7L4 11.3l7-.8z"/>',
  default: '<rect x="4" y="10" width="20" height="8" rx="2"/><path d="M4 14h20"/>'
};
const ICON_ALIAS = { oring: 'ring', circlip: 'ring', relief: 'groove', rounded: 'round', head: 'hex', hexHead: 'hex', flats: 'square' };
const iconSvg = (id) => `<svg viewBox="0 0 28 28" width="28" height="28" aria-hidden="true">${ICON[ICON_ALIAS[id] ?? id] ?? ICON.default}</svg>`;

const clone = (v) => JSON.parse(JSON.stringify(v));
const fmt = (v) => (Number.isFinite(v) ? String(+v.toFixed(2)) : '');   // a value may be missing after a rebuild
const read = (key) => { try { return JSON.parse(localStorage.getItem(key)); } catch { return null; } };
const div = (cls) => Object.assign(document.createElement('div'), { className: cls });
const para = (text, cls) => Object.assign(document.createElement('p'), { className: cls, textContent: text });
const heading = (text) => Object.assign(document.createElement('h4'), { className: 'dz-group', textContent: text });
const btn = (label, onClick, cls = 'btn') => {
  const b = Object.assign(document.createElement('button'), { type: 'button', className: cls, textContent: label });
  b.addEventListener('click', onClick);
  return b;
};
const { fieldRow, fixRows } = createFields({ t, btn, fmt, sync: (fn) => editSyncs.push(fn) });

const readDesign = (raw) => normalise(raw, {       // a design in model form (radii)
  materials: CONFIG.materials.materials.map((m) => m.id), defaultMaterial: CONFIG.materials.defaultMaterial
});
const loadDesign = (raw) => readDesign(fromStored(raw));   // from storage (diameters)

const DEFAULT = fromStored({                       // a two-step shaft: 10 mm, then 16 mm
  material: CONFIG.materials.defaultMaterial,
  partOff: false,
  sections: [{ len: 20, d1: 10, d2: 10, shape: 'line' }, { len: 30, d1: 16, d2: 16, shape: 'line' }],
  bore: [],
  features: []
});
let design = loadDesign(read(DRAFT)) ?? clone(DEFAULT);
let history = createHistory(design);              // undo steps of the part on screen: a new part starts again
const same = (a, b) => JSON.stringify(readDesign(a)) === JSON.stringify(readDesign(b));   // compared as saved: key order and extra keys ignored

let selection = null;                             // null | { kind, index }
let problems = [];                                // checkDesign result for the design shown
let flank = null;                                  // back-flank warning for the design shown (a warning, not a block)
let note = { text: '', err: false };              // a message for the status line
let bad = null;                                   // a refused entry: { sel, key, text, message, patch?, fixes }
let panelMode = null;                             // null (the stack) | 'add' (the Add form) | 'menu' | 'sheet'
let stack = { key: '', syncs: [] };               // the cards on screen: rebuilt only when their list changes
let editSyncs = [];                               // the Add form's boxes: refreshed after each change
let add = null;                                   // the Add form: { item, sel, place, fields, values, endTouched, preview, selection, error, fixes }
let viewMode = '3d';                              // '3d' or 'side': one at a time
let view = null;                                  // the 3D view, made when the screen opens
let sideView = null;                             // the side view's transform (null: fit the part on the next draw)
let sideFit = null;                               // the fit transform: zoom is limited against it
let geo = null;                                   // the side view's frame last drawn
let pointers = new Map();                         // side view: pointer id -> { x, y } in the svg, while down
let gesture = { kind: 'idle' };                   // side view: idle | pan | drag | pinch | spent (ended; wait for fingers up)
const part0 = draftPart(read(DRAFT_PART));
let name = part0.name;                            // the part's name, kept with the draft
let savedAs = part0.savedAs;                      // the saved design it was opened from or saved as
let untouched = same(design, DEFAULT);            // nothing the user has made: replacing it asks nothing
let guide = null;                                 // the first-run strip's step (prefs.js guideStep); null: not started
const guideDone = () => { try { return !!localStorage.getItem(GUIDE); } catch { return false; } };

/** Moves the first-run strip on. It is not shown again once Skipped or once its third step is reached. */
function advanceGuide(event = {}) {
  if (guide === null) return;
  guide = guideStep(guide, { sections: design.sections.length, ...event });
  if (guide >= 2) { try { localStorage.setItem(GUIDE, '1'); } catch { /* blocked: kept until reload */ } }
}
function renderGuide() {
  if (guide === null && !add && !design.sections.length && !guideDone()) guide = 0;
  if (guide === 1 && !add && !design.sections.length) guide = 0;   // back to a blank part: back to "add"
  advanceGuide();
  // "Add a cylinder" only on a blank part, the later steps only on a part with something on it
  const on = guide !== null && guide < 3 && (guide === 0) === !design.sections.length;
  dialog.classList.toggle('dz-guiding', on);
  $('design-guide').hidden = !on || !!add || panelMode === 'menu';
  if (on) $('design-guide-text').textContent = `${guide + 1}/3 · ${t.guide[guide]}`;
}

const shown = () => (add ? (add.preview ?? design) : design);   // the design the views and chips show
const shownSel = () => (add ? add.selection : selection);

const keepDraft = () => {
  try {
    localStorage.setItem(DRAFT, JSON.stringify(toStored(design)));
    localStorage.setItem(DRAFT_PART, JSON.stringify({ name, savedAs }));
  } catch { /* storage blocked: the draft is lost at reload */ }
};

function savedList() {
  const list = read(SAVED);
  if (!Array.isArray(list)) return [];
  return list.flatMap((e) => {
    const n = typeof e?.name === 'string' ? e.name.trim().slice(0, 40) : '';
    const saved = loadDesign(e?.design);
    return n && saved ? [{ name: n, design: saved }] : [];
  });
}
function storeSaved(list) {
  try { localStorage.setItem(SAVED, JSON.stringify(list.map((e) => ({ ...e, design: toStored(e.design) })))); return true; } catch { return false; }
}
/** True when the design on screen is the same as a saved one. */
const isKept = () => savedList().some((e) => same(e.design, design));

/** Shapes the user saved from the designer: [{ name, entry }]; entry is what shapes.ownShape returned. */
function myShapes() {
  const list = read(MINE);
  if (!Array.isArray(list)) return [];
  return list.flatMap((e) => (typeof e?.name === 'string' && e.entry && typeof e.entry === 'object'
    ? [{ name: e.name.trim().slice(0, 40), entry: e.entry }] : []));
}
function storeMine(list) {
  try { localStorage.setItem(MINE, JSON.stringify(list)); return true; } catch { return false; }
}

// ---- Selection and names ----------------------------------------------------------------------
const cumulative = () => {
  const Z = [0];
  for (const s of design.sections) Z.push(Z[Z.length - 1] + s.len);
  return Z;
};
const maxDia = () => 2 * Math.max(0, ...profilePoints(design).map((p) => p.r));
const itemAt = (sel, d = design) => d[LIST[sel.kind]][sel.index];
const validSel = (sel) => (sel && itemAt(sel) ? sel : null);
const sameSel = (a, b) => !!a && !!b && a.kind === b.kind && a.index === b.index;

function itemName(sel, d = design) {
  if (sel.kind === 'section') return `${t.sectionChip} ${sel.index + 1}`;
  if (sel.kind === 'bore') return `${t.boreChip} ${sel.index + 1}`;
  return `${t.types[d.features[sel.index].type]} ${sel.index + 1}`;
}

// ---- Edits: every change goes through design-edit.js; an error is shown plainly -----------------
function flash(text, err = false) {
  note = { text, err };
  renderHeader();
  renderMessages();
}
/** Takes a result of design-edit.js: { design, selection } or { error }. Returns true when it was applied. */
function apply(result) {
  add = null;
  bad = null;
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
  note = { text: '', err: false };
  untouched = false;
  const sizes = (d) => JSON.stringify(d.sections.map((s) => [s.len, s.r1, s.r2, s.midR]));
  const last = history.current();
  advanceGuide({ sized: last.sections.length === design.sections.length && sizes(last) !== sizes(design) });
  if (bad && sameSel(bad.sel, selection)) { if (bad.patch) retryBad(); }   // another size may have made room for it
  else bad = null;
  if (JSON.stringify(design) !== JSON.stringify(history.current())) history.push(clone(design));
  renderAll();
}
function select(sel) {
  add = null;
  bad = null;
  selection = validSel(sel);
  panelMode = null;
  editSyncs = [];
  renderAll();
}
function restoreFromHistory() {
  add = null;
  bad = null;
  design = clone(history.current());
  selection = validSel(selection);
  panelMode = null;
  editSyncs = [];
  note = { text: '', err: false };
  renderAll();
}

/** A cylinder (Start Ø = End Ø) changes as a whole: design-edit refuses one end alone, so both ends move. */
function coupled(base, sel, patch) {
  if (sel.kind === 'feature' || !('r1' in patch || 'r2' in patch)) return patch;
  const item = base[LIST[sel.kind]][sel.index];
  if (!item || item.r1 !== item.r2) return patch;
  const v = 'r1' in patch ? patch.r1 : patch.r2;
  return { ...patch, r1: v, r2: v };
}

/** Edit sheet: a cylinder's Start moves its End too; End alone changes End only (a taper). */
function followStart(base, sel, patch) {
  if (sel.kind === 'feature' || !('r1' in patch) || 'r2' in patch) return patch;
  const item = base[LIST[sel.kind]][sel.index];
  return item && item.r1 === item.r2 ? { ...patch, r2: patch.r1 } : patch;
}

/** An edit of one item by a patch, without keeping it: { design } or { error, problem? }. */
function tryPatch(base, sel, patch) {
  const p = sel.kind === 'feature' ? patch : followStart(base, sel, patch);
  return sel.kind === 'feature' ? setFeature(base, sel.index, p, LIMITS) : resize(base, sel, p, LIMITS, true);
}

/**
 * The fixes for a refused entry: the nearest size that is taken, and for flats a wider section. make(v): the patch
 * for the field's value v.
 */
function refusedFixes(base, sel, { fd, make, value: typed }) {
  if (fd.options) return [];
  const item = base[LIST[sel.kind]][sel.index];
  const out = [];
  const good = (fd.get ?? ((x) => x?.[fd.key]))(item);
  const best = closestOk(good, typed, (v) => !tryPatch(base, sel, make(v)).error, fd.int ? 1 : 0.5);
  if (best !== null) out.push({ label: say('fixUse', { v: fmt(best) }), run: () => setPatch(sel, make(best), true, { fd, make, value: best, text: fmt(best) }) });
  const wider = fd.key === 'across' ? widenForAcross(base, sel.index, typed, LIMITS) : null;
  if (wider) out.push({ label: wider.label, run: () => apply(wider) });
  return out;
}

/** Changes an item (from its card, or a drag in the view) by a patch. A size that leaves a problem is kept, so two
    sizes can be typed one after the other: the card shows the problem and Write stays off. A refused size typed in a
    field (entry: { fd, make, value, text }) stays in its box, with the reason under it. */
function setPatch(sel, patch, final, entry = null) {
  const base = final ? design : history.current();   // typing: every keystroke starts from the last kept part
  const r = tryPatch(base, sel, patch);
  if (r.error) {
    design = base;
    if (!entry) { renderAll(); flash(r.error, true); return false; }
    const { fd, make, value, text } = entry;
    bad = { sel, key: fd.key, text, patch, entry, message: r.problem?.message ?? r.error, fixes: refusedFixes(base, sel, entry) };
    note = { text: '', err: false };
    renderAll();
    return false;
  }
  // The refused box goes when it is answered, or when a drag or switch changes the same item
  if (sameSel(bad?.sel, sel) && (!entry || bad.key === entry.fd.key)) bad = null;
  design = r.design;
  if (final) commit();
  else { note = { text: '', err: false }; renderAll(); }
  return true;
}

/** After another size was taken: the refused one goes in if it now can, else its reason is brought up to date. */
function retryBad() {
  const r = tryPatch(design, bad.sel, bad.patch);
  if (r.error) { bad = { ...bad, message: r.problem?.message ?? r.error, fixes: refusedFixes(design, bad.sel, bad.entry) }; return; }
  design = r.design;
  bad = null;
}

/** A box that holds no usable number keeps it, and says so. */
function refuseText(sel, fd, text) {
  design = history.current();                    // a size half rubbed out (20, 2, nothing) is not the new size
  bad = { sel, key: fd.key, text, message: say('typeNumber'), fixes: [] };
  renderAll();
}

/** What the line under a field of the open card says: a refused entry, else a problem of that field. */
function fieldState(sel, key) {
  if (bad && bad.key === key && sameSel(bad.sel, sel)) return bad;
  const p = problems.find((q) => q.field === key && sameSel(problemSel(q), sel));
  if (p) return { message: p.message, fixes: fixesFor(design, p, LIMITS).slice(0, 2).map((f) => ({ label: f.label, run: () => apply(f) })) };
  if (flank?.field === key && sameSel(problemSel(flank), sel)) {
    const fix = slopeFix(design, flank, getSettings().tools, LIMITS);
    return { message: flank.message, warn: true, fixes: fix ? [{ label: fix.label, run: () => apply(fix) }] : [] };
  }
  return null;
}

const LEN = 10;                                   // mm: a new cylinder or curve
/** Stacks a cylinder or a curve after the open card, or at the chuck end, starting from the diameter there. */
function addPart(shape) {
  if (!design.sections.length) {                      // the first part on a blank canvas
    const first = { len: 20, r1: 8, r2: shape === 'line' ? 8 : 12, shape };
    return apply({ design: { ...design, sections: [first], bore: [], features: [] }, selection: { kind: 'section', index: 0 } });
  }
  const index = selection?.kind === 'section' ? selection.index : design.sections.length - 1;
  const prev = design.sections[index];
  const from = prev.r2 > 0 ? 2 * prev.r2 : Math.max(2 * prev.r1, LEN);   // diameters: the step is in diameter
  const other = from + 4 <= LIMITS.maxDiaMm - 2 ? from + 4 : from - 4;   // a step that can be seen
  const news = shape === 'line' ? { len: LEN, r1: other / 2, r2: other / 2, shape } : { len: LEN, r1: from / 2, r2: other / 2, shape };
  apply(addSections(design, { kind: 'section', index }, 'after', [news], [], LIMITS, t.addFailed));
}
function copySel() {
  if (selection.kind !== 'section') return apply(duplicate(design, selection, LIMITS));
  const entry = shapes.ownShape(design, selection);   // keeps the curve and its features
  apply(shapes.build('own', entry, design, selection, 'after', LIMITS));
}
function deleteSel() {
  if (selection.kind === 'section' && design.sections.length === 1) return apply(blank());
  apply(remove(design, selection, LIMITS));
}
const blank = () => ({ design: { ...design, sections: [], bore: [], features: [], partOff: false }, selection: null });

/** Corner handles in the side view. Each one knows which section patches move it (edits(v, z)). */
function handles() {
  const { sections } = design;
  const Z = cumulative();
  const n = sections.length;
  const sec = (i) => ({ kind: 'section', index: i });
  const out = [{ b: 0, z: 0, r: sections[0].r1, edits: (v) => [[sec(0), { r1: v }]] }];
  const lens = (b, z) => [[sec(b - 1), { len: z - Z[b - 1] }], [sec(b), { len: Z[b + 1] - z }]];
  for (let b = 1; b < n; b++) {
    const a = sections[b - 1];
    const c = sections[b];
    if (a.r2 === c.r1) out.push({ b, z: Z[b], r: a.r2, edits: (v, z) => [...lens(b, z), [sec(b - 1), { r2: v }], [sec(b), { r1: v }]] });
    else {
      out.push({ b, z: Z[b], r: a.r2, edits: (v, z) => [...lens(b, z), [sec(b - 1), { r2: v }]] });
      out.push({ b, z: Z[b], r: c.r1, edits: (v, z) => [...lens(b, z), [sec(b), { r1: v }]] });
    }
  }
  out.push({ b: n, z: Z[n], r: sections[n - 1].r2, edits: (v, z) => [[sec(n - 1), { len: z - Z[n - 1], r2: v }]] });
  return out;
}
/** Applies a list of [sel, patch] to a design in turn. Returns { design } or { error }. */
function applyList(base, list) {
  let d = base;
  for (const [sel, patch] of list) {
    const r = resize(d, sel, coupled(d, sel, patch), LIMITS);
    if (r.error) return r;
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

// ---- Side view (corner drag, pan, zoom) --------------------------------------------------------

function el(name, attrs, text) {
  const node = document.createElementNS(SVG, name);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  if (text !== undefined) node.textContent = text;
  return node;
}

// Points of a profile as "x,y" pairs for an svg polygon: top half, then the bottom half mirrored
const halfPoints = (g, pts) => pts.map((p) => `${g.x(p.z).toFixed(1)},${g.y(p.r).toFixed(1)}`);
const mirrorPoints = (g, pts) => pts.map((p) => `${g.x(p.z).toFixed(1)},${(2 * g.cy - g.y(p.r)).toFixed(1)}`).reverse();

function drawEditor() {
  if (!design.sections.length) return svg.replaceChildren();
  const W = Math.round(svg.clientWidth);
  const H = Math.round(svg.clientHeight);
  if (W < 40 || H < 40) return;                  // hidden or not laid out yet
  const Z = cumulative();
  const total = Z.at(-1);
  sideFit = fitView(W, H, total, maxDia(), PAD);
  sideView ??= sideFit;
  const g = geoFor(sideView, total);
  geo = g;
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  const profile = profilePoints(design);
  const bottom = (r) => 2 * g.cy - g.y(r);
  const outer = maxDia() / 2;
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
      nodes.push(el('rect', { x: x0, y: g.y(f.floorR), width: w, height: bottom(f.floorR) - g.y(f.floorR), class: 'dz-cut' }));
    } else {
      nodes.push(el('rect', { x: x0, y: g.y(outer), width: w, height: g.y(f.floorR) - g.y(outer), class: 'dz-cut' }));
      nodes.push(el('rect', { x: x0, y: bottom(f.floorR), width: w, height: bottom(outer) - bottom(f.floorR), class: 'dz-cut' }));
    }
    nodes.push(el('line', { x1: x0, x2: x0 + w, y1: g.y(f.floorR), y2: g.y(f.floorR), class: 'dz-feat' }));
    nodes.push(el('line', { x1: x0, x2: x0 + w, y1: bottom(f.floorR), y2: bottom(f.floorR), class: 'dz-feat' }));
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
    ...dimNodes(g),
    ...handles().map((h) => {
      const group = el('g', {});
      const x = g.x(h.z);
      const y = g.y(h.r);
      group.append(el('circle', { cx: x, cy: y, r: 22, class: 'dz-hit' }), el('circle', { cx: x, cy: y, r: 9, class: 'dz-handle' }));
      return group;
    })
  );
  svg.replaceChildren(...nodes);
}

/** The open card's dimension lines; the focused field's one is highlighted. */
function dimNodes(g) {
  if (add || panelMode) return [];
  const focus = focusedKey();
  const nodes = dimLines(design, selection).map((d) => {
    let x0 = g.x(d.from.z), x1 = g.x(d.to.z);
    let y0 = g.y(d.from.r), y1 = g.y(d.to.r);
    if (d.from.r === d.to.r) { y0 -= 10; y1 -= 10; }
    else if (d.toward !== undefined) { const dx = Math.sign(g.x(d.toward) - x0) * 5; x0 += dx; x1 += dx; }
    const ticks = y0 === y1 ? `M${x0} ${y0 - 6}v12M${x1} ${y1 - 6}v12` : `M${x0 - 6} ${y0}h12M${x1 - 6} ${y1}h12`;
    return el('path', { d: `M${x0} ${y0}L${x1} ${y1}${ticks}`, class: `dz-dim${d.key === focus ? ' on' : ''}`, 'data-key': d.key });
  });
  return nodes.sort((a) => (a.classList.contains('on') ? 1 : -1));   // the highlighted one on top
}
/** The field of the open card that has the focus (its box, list or − / + button). */
const focusedKey = () => document.activeElement?.closest?.('#design-panel .dz-card.open [data-key]')?.dataset.key ?? null;

// Side view gestures. One finger on a corner drags it (locked to the dominant axis once it moves LOCK_PX); one
// finger elsewhere pans, or picks a section if it does not move; two fingers pinch-zoom and pan; the wheel zooms at
// the cursor. A second finger during a corner drag cancels it: the design goes back to where the drag began.
const local = (e) => { const r = svg.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
const middle = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
const spread = (a, b) => Math.max(1, Math.hypot(a.x - b.x, a.y - b.y));
const bounded = (r) => Math.min(LIMITS.maxDiaMm / 2, Math.max(MIN_R, r));

/** The corner under a point in the side view (within HIT px), or null. */
function handleAt(p) {
  let best = null;
  let bestDist = HIT;
  for (const h of handles()) {
    const dist = Math.hypot(p.x - geo.x(h.z), p.y - geo.y(h.r));
    if (dist <= bestDist) { best = h; bestDist = dist; }
  }
  return best;
}

function startPinch() {
  if (gesture.kind === 'drag') { design = gesture.base; renderAll(); }   // cancel the corner drag cleanly
  const ids = [...pointers.keys()].slice(0, 2);
  const [a, b] = ids.map((id) => pointers.get(id));
  gesture = { kind: 'pinch', ids, start: sideView, m0: middle(a, b), d0: spread(a, b) };
}

svg.addEventListener('pointerdown', (e) => {
  if (!geo || add || !design.sections.length) return;
  const p = local(e);
  pointers.set(e.pointerId, p);
  svg.setPointerCapture(e.pointerId);
  if (pointers.size === 2) return startPinch();
  if (pointers.size !== 1) return;
  e.preventDefault();
  const h = handleAt(p);
  if (h) {
    const at = geo.toDesign(p.x, p.y);
    const verts = handles().filter((o) => o.z !== h.z || o.r !== h.r);
    gesture = { kind: 'drag', pid: e.pointerId, h, base: design, start: p, z0: h.z, r0: h.r, grab: { z: h.z - at.z, r: h.r - at.r }, lock: null, verts };
  } else gesture = { kind: 'pan', pid: e.pointerId, start: p, v0: sideView, moved: false };
});
svg.addEventListener('pointermove', (e) => {
  if (!pointers.has(e.pointerId)) return;
  const p = local(e);
  pointers.set(e.pointerId, p);
  if (gesture.kind === 'pinch' && gesture.ids.includes(e.pointerId)) {
    const [a, b] = gesture.ids.map((id) => pointers.get(id));
    sideView = pinchView(gesture.start, sideFit, gesture.m0, middle(a, b), spread(a, b) / gesture.d0);
    drawEditor();
  } else if (gesture.kind === 'pan' && e.pointerId === gesture.pid) {
    const dx = p.x - gesture.start.x;
    const dy = p.y - gesture.start.y;
    if (Math.hypot(dx, dy) > 8) gesture.moved = true;
    if (gesture.moved) { sideView = panBy(gesture.v0, dx, dy); drawEditor(); }
  } else if (gesture.kind === 'drag' && e.pointerId === gesture.pid) {
    const { h, base, start, grab, verts } = gesture;
    gesture.lock ??= lockAxis(p.x - start.x, p.y - start.y);
    const want = geo.toDesign(p.x, p.y);
    const at = snapPoint({ z: want.z + grab.z, r: want.r + grab.r }, verts, geo.s);
    const v = bounded(gesture.lock === 'z' ? gesture.r0 : at.r);
    const z = h.b ? clampZ(h.b, gesture.lock === 'r' ? gesture.z0 : at.z) : gesture.z0;
    const r = applyList(base, h.edits(v, z));
    if (r.error) { flash(r.error, true); return; }
    design = r.design;
    bad = null;
    note = { text: '', err: false };
    renderAll();
  }
});
function endPointer(e, cancelled = false) {
  if (!pointers.delete(e.pointerId)) return;
  if (gesture.kind === 'drag' && e.pointerId === gesture.pid) {
    const { base } = gesture;
    gesture = { kind: 'idle' };
    if (cancelled) { design = base; renderAll(); }
    else if (JSON.stringify(design) !== JSON.stringify(base)) commit();
    else renderAll();                              // the view keeps its zoom; the chips and status follow the part
  } else if (gesture.kind === 'pan' && e.pointerId === gesture.pid) {
    if (!gesture.moved && !cancelled) select(selectionAt(design, geo.toDesign(gesture.start.x, gesture.start.y).z, Math.abs(gesture.start.y - geo.cy) / geo.s));
    gesture = { kind: 'idle' };
  } else if (gesture.kind === 'pinch') gesture = { kind: 'spent' };
  if (pointers.size === 0) gesture = { kind: 'idle' };
}
svg.addEventListener('pointerup', (e) => endPointer(e));
svg.addEventListener('pointercancel', (e) => endPointer(e, true));
svg.addEventListener('wheel', (e) => {
  if (!geo) return;
  e.preventDefault();
  const dy = e.deltaY * (e.deltaMode === 1 ? 16 : 1);
  sideView = zoomAt(sideView, sideFit, local(e), Math.exp(-dy * 0.0015));
  drawEditor();
}, { passive: false });

// ---- Chips, problems and the status line -----------------------------------------------------------
/** The fields of the open card, by key: a problem of one of them is said under it, not at the top. */
const openKeys = () => (!add && !panelMode && selection ? fieldsFor(selection).map((fd) => fd.key) : []);

/** A warning, not a problem: a groove or neck thinner than the thread, with a button that widens it. */
function weakRows(d) {
  const w = d.sections.length ? thread.weakSpot(d) : null;
  if (!w) return [];
  const words = (text) => text.replace('{dia}', fmt(w.dia)).replace('{core}', fmt(w.core));
  const warn = { section: w.section, feature: w.feature, message: words(t.weakSpot) };
  const row = div('dz-fixrow dz-warn');
  row.append(btn(warn.message, () => select(problemSel(warn, d)), 'dz-warn-text'));   // tapped: picks the item at fault
  if (!add && checkDesign(w.design, LIMITS).length <= problems.length) row.append(btn(words(t.widen), () => apply({ design: w.design, selection }), 'btn primary'));
  return [row];
}

/** The Add form's error, and the problems with no field on screen (each one tapped to pick the item at fault) with
    their fixes. */
function renderMessages() {
  const d = shown();
  const keys = openKeys();
  const underField = (p) => keys.includes(p.field) && sameSel(problemSel(p), selection);
  const nodes = [];
  if (add?.error) nodes.push(para(add.error, 'dz-err'), ...fixRows(add.fixes ?? [], apply));
  const top = d.sections.length ? problems.filter((p) => !underField(p)) : [];   // a blank part has its own hint
  for (const p of top.slice(0, 3)) {
    const sel = problemSel(p);
    if (sel) nodes.push(btn(p.message, () => select(sel), 'dz-prob'));
    else nodes.push(para(p.message));
    nodes.push(...fixRows(shapes.fixes?.(d, p, LIMITS) ?? [], apply));
  }
  nodes.push(...weakRows(d));
  if (top.length > 3) nodes.push(para(t.moreProblems.replace('{n}', top.length - 3)));
  if (flank && d.sections.length && !underField(flank)) {
    const fix = add ? null : slopeFix(d, flank, getSettings().tools, LIMITS);
    const sel = problemSel(flank);
    nodes.push(sel ? btn(flank.message, () => select(sel), 'dz-warn') : para(flank.message, 'dz-warn'), ...fixRows(fix ? [fix] : [], apply));
  }
  $('design-messages').replaceChildren(...nodes);
}

function renderHeader() {
  $('design-undo').disabled = !history.canUndo() || !!add;
  $('design-redo').disabled = !history.canRedo() || !!add;
  $('design-write').disabled = !!add || !!bad || problems.length > 0;   // a refused entry: the box and the part differ
  $('design-status-text').textContent = note.text;
  $('design-status').classList.toggle('err', note.err);
  $('design-status').hidden = !note.text;
  renderEstimate();
}

// Cutting time and bar the program would need (js/modules/design-estimate.js); hidden while the design has problems
function renderEstimate() {
  const est = problems.length ? null : estimateDesign(design, { tools: getSettings().tools, cfg: CONFIG.gcode.designProgram, faceZ: CONFIG.gcode.facingAllowanceMm, live: CONFIG.tools.liveTools, limits: LIMITS, materialClass: classOf(), roundBar: getSettings().roundBar });
  const el = $('design-estimate');
  el.hidden = !est;
  if (!est) return;
  const secs = Math.round(est.seconds);
  el.textContent = t.estimate.replace('{min}', Math.floor(secs / 60)).replace('{sec}', secs % 60)
    .replace('{dia}', Math.ceil(est.bar.diaMm)).replace('{len}', Math.ceil(est.bar.lenMm));
}

// ---- The stack of cards ------------------------------------------------------------------------------
const cardName = (sel) => {
  const item = itemAt(sel);
  if (sel.kind === 'feature') {
    const of = thread.reliefThread(design.features, item);
    return of < 0 ? t.types[item.type] : t.reliefName.replace('{n}', of + 1);
  }
  const what = item.shape !== 'line' ? t.curve : item.r1 === item.r2 ? t.cylinder : t.taper;
  return sel.kind === 'bore' ? t.hole : what;
};

function tick(label, on, set, cls) {
  const box = Object.assign(document.createElement('input'), { type: 'checkbox', checked: on });
  box.addEventListener('change', () => { if (!set(box.checked)) box.checked = on; });
  const row = Object.assign(document.createElement('label'), { className: cls });
  row.append(box, Object.assign(document.createElement('span'), { textContent: label }));
  return row;
}

/** A curve bulges out, curves in, or is smooth through one or two middle diameters. */
function curveSwitch(sel) {
  const seg = div('dz-seg dz-curve');
  seg.setAttribute('role', 'group');
  const shapes = [['convex', t.shapes.convex], ['concave', t.shapes.concave], ...(sel.kind === 'section' ? [['spline', t.shapes.spline]] : [])];
  const picks = shapes.map(([id, label]) => {
    const b = btn(label, () => setPatch(sel, id === 'spline' ? { shape: id, midR: midRFor(itemAt(sel), itemAt(sel).midR?.length ?? 1) } : { shape: id }, true));
    editSyncs.push(() => b.setAttribute('aria-pressed', String(itemAt(sel)?.shape === id)));
    seg.append(b);
    return b;
  });
  return seg;
}

/** A smooth curve has one or two middle diameters. */
function midSwitch(sel) {
  const seg = div('dz-seg dz-curve');
  seg.setAttribute('role', 'group');
  [[1, t.oneMiddle], [2, t.twoMiddle]].forEach(([n, label]) => {
    const b = btn(label, () => setPatch(sel, { midR: midRFor(itemAt(sel), n) }, true));
    editSyncs.push(() => b.setAttribute('aria-pressed', String(itemAt(sel)?.midR?.length === n)));
    seg.append(b);
  });
  return seg;
}

/** "Ø = diameter", once per card or form: under its first Ø field. */
function diaHelp(fields) {
  const i = fields.findIndex((fd) => fd.label.includes('Ø'));
  return i < 0 ? fields : fields.map((fd, k) => (k === i ? { ...fd, help: t.diaHelp } : fd));
}

function cardBody(sel) {
  const body = div('dz-fields dz-card-body');
  const done = () => { if (JSON.stringify(design) !== JSON.stringify(history.current())) commit(); };
  body.append(...diaHelp(fieldsFor(sel)).map((fd) => {
    const make = (v) => (fd.patch ? fd.patch(v, itemAt(sel)) : { [fd.key]: v });
    return fieldRow(fd, () => (fd.get ?? ((x) => x?.[fd.key]))(itemAt(sel)),
      (v, final, text) => setPatch(sel, make(v), final, { fd, make, value: v, text }), done,
      () => fieldState(sel, fd.key), (text) => refuseText(sel, fd, text));
  }));
  if (sel.kind !== 'feature' && itemAt(sel).shape !== 'line') body.append(curveSwitch(sel));
  if (sel.kind === 'section' && itemAt(sel).shape === 'spline') body.append(midSwitch(sel));
  const actions = div('dz-actions');
  if (sel.kind === 'section') {
    const last = design[LIST[sel.kind]].length - 1;
    const up = btn(t.moveUp, () => apply(move(design, sel, -1, LIMITS)));
    const down = btn(t.moveDown, () => apply(move(design, sel, 1, LIMITS)));
    up.disabled = sel.index === 0;
    down.disabled = sel.index === last;
    actions.append(up, down, btn(t.copy, copySel));
  }
  actions.append(btn(t.delete, deleteSel));
  if (sel.kind === 'section') actions.append(btn(t.addFeature, () => openMenu()), btn(t.saveShape, openSaveShape));
  body.append(actions);
  return body;
}

function card(sel, number) {
  const open = sameSel(sel, selection);
  const box = div(`dz-card${open ? ' open' : ''}`);
  box.dataset.kind = sel.kind;
  box.dataset.index = sel.index;
  const head = btn('', () => select(open ? null : sel), 'dz-card-head');
  head.setAttribute('aria-expanded', String(open));
  const title = document.createElement('strong');
  const sizes = document.createElement('span');
  head.append(title, sizes);
  box.append(head);
  if (open) box.append(cardBody(sel));
  editSyncs.push(() => {
    const item = itemAt(sel);
    if (!item) return;
    title.textContent = `${number}. ${cardName(sel)}`;
    sizes.textContent = sel.kind === 'feature' ? t.cardAt.replace('{at}', fmt(item.at))
      : (sel.kind === 'bore' && item.r1 === item.r2 ? t.holeSize : t.cardSize)
        .replace('{len}', fmt(item.len)).replace('{start}', fmt(2 * item.r1)).replace('{end}', fmt(2 * item.r2));
    box.classList.toggle('bad', sameSel(bad?.sel, sel) || problems.some((p) => sameSel(problemSel(p), sel)));
  });
  return box;
}

/** The cards (free end first), holes, features, "cut off" and the add buttons. Rebuilt when the list changes;
    typing only refreshes the boxes, so the phone's keyboard stays open. */
function renderStack() {
  const panel = $('design-panel');
  const key = JSON.stringify([selection, design.sections.length, design.bore.length, design.features.map((f) => f.type), design.sections.map((s) => [s.shape, s.midR?.length ?? 0]), design.bore.map((s) => s.shape), design.partOff]);
  if (key !== stack.key || !panel.querySelector('.dz-stack')) {
    const scrolled = panel.querySelector('.dz-stack')?.scrollTop ?? 0;
    const newPick = !stack.key.startsWith(`[${JSON.stringify(selection)},`);
    editSyncs = [];
    const list = div('dz-stack');
    list.append(partBar());
    const cards = (kind) => design[LIST[kind]].map((_, index) => card({ kind, index }, index + 1));
    const blankNow = !design.sections.length;
    const top = div('dz-top');
    const fresh = btn(t.newBlank, newBlank);
    fresh.disabled = blankNow;
    top.append(para(blankNow ? '' : t.freeEnd, 'dz-end'), fresh);
    list.append(top);
    if (blankNow) list.append(para(t.blankHint, 'design-hint dz-blank'));
    else list.append(...cards('section'), para(t.chuckEnd, 'dz-end'));
    if (design.bore.length) list.append(heading(t.holes), ...cards('bore'));
    if (design.features.length) list.append(heading(t.features), ...cards('feature'));
    if (!blankNow) list.append(tick(t.partOff, design.partOff, (on) => { design = { ...design, partOff: on }; commit(); return true; }, 'dz-check dz-partoff'), para(t.partOffHelp, 'dz-help'));
    const row = div('dz-addrow');
    const hole = btn(t.addHole, () => apply(addHole(design, LIMITS)), 'btn primary');
    hole.disabled = blankNow;
    row.append(btn(t.addCylinder, () => addPart('line'), 'btn primary'), btn(t.addCurve, () => addPart('convex'), 'btn primary'), hole, btn(t.moreMenu, () => openMenu()));
    panel.replaceChildren(list, row);
    stack = { key, syncs: editSyncs };
    editSyncs = [];
    list.scrollTop = scrolled;
    stack.syncs.forEach((sync) => sync());
    if (newPick) list.querySelector('.dz-card.open')?.scrollIntoView({ block: 'start' });
    return;
  }
  stack.syncs.forEach((sync) => sync());
}
const materialLabel = () => CONFIG.materials.materials.find((m) => m.id === design.material)?.label ?? design.material;
const classOf = () => CONFIG.materials.materials.find((m) => m.id === design.material)?.materialClass;   // speeds: gcode.json designProgram.classes

/** A sheet in the bottom panel. Done goes back to the bar (or onDone, labelled doneText); extra is a button after it. */
function showSheet(title, body, mode = 'sheet', onDone = closeSheet, doneText = t.done, extra = null) {
  panelMode = mode;
  const head = div('dz-sheet-head');
  head.append(Object.assign(document.createElement('h3'), { textContent: title }), btn(doneText, onDone));
  if (extra) head.append(extra);
  $('design-panel').replaceChildren(head, body);
  renderChrome();
}
/** The 3D/Side bar steps aside for the Add form and the picture menu. */
function renderChrome() {
  const plain = !!add || panelMode === 'menu';
  document.querySelector('.design-viewbar').hidden = plain;
  $('design-panel').classList.toggle('stacked', !panelMode);
  dialog.classList.toggle('dz-tall', panelMode === 'menu');
  renderGuide();
}
function closeSheet() {
  panelMode = null;
  editSyncs = [];
  renderAll();
}

// ---- The picture menu and the Add form ---------------------------------------------------------
/** Where a shape goes, as the buttons of its form: before/after/replace, or free end and chuck end of an edge. */
function placeOptions(item) {
  const places = item.places ?? [];
  if (places.includes('edge')) return [['start', t.placeFree], ['end', t.placeChuck]];
  return places.filter((p) => p in PLACE_TEXT).map((p) => [p, PLACE_TEXT[p]]);
}
function defaultPlace(item) {
  const places = item.places ?? [];
  if (places.includes('edge')) return 'start';
  if (places.includes('after')) return 'after';
  return places[0] ?? null;
}

function tile(item, edge) {
  const b = btn('', () => openAdd(item, edge));
  b.className = 'btn dz-tile';
  const icon = document.createElement('span');
  icon.innerHTML = iconSvg(item.icon ?? item.id);   // the icon is one of ICON's own strings, never user text
  b.append(icon, Object.assign(document.createElement('span'), { textContent: item.label }));
  return b;
}
function ownTile(s) {
  const wrap = div('dz-tile-wrap');
  wrap.append(tile({ id: 'own', label: s.name, places: ['before', 'after', 'replace'], entry: s.entry }, null));
  const del = btn('×', () => deleteShape(s.name), 'btn dz-del');
  del.setAttribute('aria-label', `${t.delete} ${s.name}`);
  wrap.append(del);
  return wrap;
}
const tileGrid = (nodes) => {
  const grid = div('dz-tiles');
  grid.append(...nodes);
  return grid;
};

/** The picture menu: the shapes of design-shapes.js MENU, then the user's own shapes. edge = 'start'|'end' lists the
    edge items only (chamfer, fillet) for that end, the way onEdge asks for them. */
function openMenu(edge = null) {
  const body = div('dz-menu');
  for (const g of design.sections.length ? shapes.MENU ?? [] : []) {
    const items = g.items.filter((it) => !edge || it.places?.includes('edge'));
    if (!items.length) continue;
    body.append(heading(g.group), tileGrid(items.map((it) => tile(it, edge))));
  }
  const mine = edge || !design.sections.length ? [] : myShapes();
  if (mine.length) body.append(heading(t.myShapes), tileGrid(mine.map(ownTile)));
  if (!body.children.length) body.append(para(t.menuEmpty, 'design-hint'));
  if (!edge) {
    const grid = div('dz-bar n2');
    grid.append(btn(t.startFrom, openStart), btn(t.fromStl, () => $('design-stl-input').click()),
      btn(`${t.material}: ${materialLabel()}`, openMaterial), btn(t.savedTitle, openSaved));
    body.append(heading(t.wholePart), grid);
  }
  showSheet(edge ? t.edgeTitle : t.addTitle, body, 'menu');
}

/** Asks before a saved shape is removed from this phone; the menu is shown again after. */
async function deleteShape(n) {
  if ((await ask(t.shapeDeleteTitle, t.shapeDeleteText.replace('{name}', n), [
    { label: t.keepIt, value: false, primary: true },
    { label: t.delete, value: true }
  ])) !== true) return;
  if (!storeMine(myShapes().filter((s) => s.name !== n))) return flash(t.saveFailed, true);
  flash(t.shapeDeleted.replace('{name}', n));
  openMenu();
}

/** The Add form: the shape's fields and place, and its build shown in the 3D view as the preview. */
function openAdd(item, place = null) {
  const anchor = selection?.kind === 'section' ? selection : { kind: 'section', index: design.sections.length - 1 };
  const fields = item.id === 'own' ? [] : shapes.fields(item.id, design, anchor, LIMITS);   // a saved shape's values are its entry
  const values = Object.fromEntries(fields.map((f) => [f.key, f.value]));
  add = {
    item, sel: anchor, place: place ?? defaultPlace(item), fields, values,
    endTouched: values.d1 !== values.d2,
    preview: null, selection: null, error: null, fixes: []
  };
  editSyncs = [];
  const go = btn(t.addIt, commitAdd, 'btn primary dz-go');
  editSyncs.push(() => { go.disabled = !add?.preview; });
  if (viewMode !== '3d') setViewMode('3d');
  showSheet(item.label, addForm(), 'add', cancelAdd, t.cancel, go);
  rebuild();
}
function cancelAdd() {
  add = null;
  closeSheet();
}
/** Runs build() on the form's values and shows the result as the preview, or the error with its fixes. */
function rebuild() {
  if (!add) return;
  let r;
  try {
    r = shapes.build(add.item.id, add.item.id === 'own' ? { ...add.item.entry, ...add.values } : add.values, design, add.sel, add.place, LIMITS);
  } catch (err) {
    r = { error: err.message || t.addFailed };
  }
  if (!r || r.error) {
    add.preview = null;
    add.selection = null;
    add.error = r?.error || t.addFailed;
    add.fixes = r?.fixes ?? [];
  } else {
    add.preview = r.design;
    add.selection = r.selection ?? null;
    add.error = null;
    add.fixes = [];
  }
  renderAll();
}
/** A form value changed. The end follows the start until the end is typed in. */
function formSet(key, v) {
  if (key === 'd1' && !add.endTouched && 'd2' in add.values) add.values.d2 = v;
  if (key === 'd2') add.endTouched = true;
  add.values[key] = v;
  rebuild();
}
function addForm() {
  const body = div('dz-fields');
  if (t.notes[add.item.id]) body.append(para(t.notes[add.item.id], 'design-hint'));
  const places = placeOptions(add.item);
  if (places.length) {
    const seg = div('dz-seg');
    seg.setAttribute('role', 'group');
    const picks = places.map(([v, l]) => {
      const b = btn(l, () => { add.place = v; rebuild(); });
      b.setAttribute('aria-pressed', String(add.place === v));
      return b;
    });
    editSyncs.push(() => picks.forEach((b, i) => b.setAttribute('aria-pressed', String(add?.place === places[i][0]))));
    seg.append(...picks);
    body.append(seg);
  }
  // "offset" and "pos" are measured from the selected section's own open end
  const fields = add.fields.map((fd) => (fd.key === 'offset' || fd.key === 'pos' ? { ...fd, help: t.offsetHelp } : fd));
  for (const fd of diaHelp(fields)) {
    body.append(fieldRow({ step: STEP[fd.key] ?? 1, ...fd, int: fd.int ?? INTS.includes(fd.key) }, () => add.values[fd.key], (v) => formSet(fd.key, v), () => {}));
  }
  return body;
}
/** Add: the preview becomes the design, one undo step. */
function commitAdd() {
  if (!add?.preview) return;
  const next = { design: add.preview, selection: add.selection };
  apply(next);
}

// ---- Fields and the Edit sheet ---------------------------------------------------------------------
/** Options for a size that must be a cutter size; a saved value that is not in the list is kept as an option. */
function sizeOptions(list, current) {
  const values = list.includes(current) ? list : [...list, current].sort((a, b) => a - b);
  return values.map((v) => [String(v), String(v)]);
}

/** − / + on a hole go only to sizes that can be cut: the drills (a single-step hole), then the boring bar's range. */
function holeStep(v, dir) {
  const min = LIMITS.bore.minDiaMm;
  const sizes = design.bore.length === 1 ? [...LIMITS.live.drillAxial.sizes] : [];
  for (let d = min; d <= LIMITS.maxDiaMm; d += 0.5) sizes.push(d);
  return (dir > 0 ? sizes.find((s) => s > v) : sizes.filter((s) => s < v).pop()) ?? v;
}

/** A box for a model radius, shown, stepped and typed as the diameter. */
const diaField = (key, label, extra = {}) => ({
  key, label, step: STEP.dia, get: (x) => 2 * x?.[key], patch: (v) => ({ [key]: v / 2 }), ...extra
});

function fieldsFor(sel) {
  if (sel.kind === 'bore' && itemAt(sel).r1 === itemAt(sel).r2) {
    return [diaField('r1', t.diameter, { patch: (v) => ({ r1: v / 2, r2: v / 2 }), next: holeStep }), { key: 'len', label: t.depth, step: STEP.len }];
  }
  if (sel.kind !== 'feature') {
    // A smooth curve's middle diameters sit between Start and End
    const mids = sel.kind === 'section' && itemAt(sel).shape === 'spline'
      ? itemAt(sel).midR.map((_, k) => ({
        key: `mid${k}`, label: k ? t.middleSecond : t.middle, step: STEP.dia,
        get: (x) => 2 * x.midR[k], patch: (v, x) => ({ midR: x.midR.map((m, j) => (j === k ? v / 2 : m)) })
      }))
      : [];
    return [
      { key: 'len', label: sel.kind === 'bore' ? t.depth : t.length, step: STEP.len },
      // Start and End are always both shown; End follows Start until End is changed (coupled)
      diaField('r1', t.start),
      ...mids,
      diaField('r2', t.end)
    ];
  }
  const f = design.features[sel.index];
  const out = [];
  if (SIDED.includes(f.type)) out.push({ key: 'side', label: t.side, options: [['out', t.sideNames.out], ['in', t.sideNames.in]] });
  for (const k of FEATURES[f.type]) {
    const list = SIZE_LISTS[f.type]?.[k];
    if (FEATURE_DIA.includes(k)) {                   // a cutter size (cross hole) is picked from the list of diameters
      const sizes = SIZE_LISTS[f.type]?.dia;
      out.push(diaField(k, t.fields.dia, sizes ? { options: sizeOptions(sizes, 2 * f[k]), num: true } : {}));
    } else if (k === 'pitch') out.push({ key: k, label: t.fields.pitch, help: f.type === 'thread' ? t.pitchHelp : undefined, options: sizeOptions(f.type === 'knurl' ? CONFIG.gcode.designProgram.knurl.pitchesMm : PITCHES, f.pitch), num: true });
    else if (k === 'pattern') out.push({ key: k, label: t.fields.pattern, options: CONFIG.gcode.designProgram.knurl.patterns.map((p) => [String(p), t.patterns[p]]), num: true });
    else if (list) out.push({ key: k, label: t.fields[k], options: sizeOptions(list, f[k]), num: true });
    else out.push({ key: k, label: t.fields[k], step: STEP[k] ?? 1, int: INTS.includes(k) });
  }
  return out;
}

/** A size tapped in the view: puts the cursor in that box of the open card. */
function focusField(key) {
  $('design-panel').querySelector(`.dz-card.open [data-key="${key}"] input, .dz-card.open [data-key="${key}"] select`)?.focus();
}

/** Keeps the selected part as one of my shapes (shapes.ownShape: plain JSON), with a name. */
function openSaveShape() {
  const entry = shapes.ownShape?.(design, selection) ?? null;
  if (!entry) return flash(t.shapeFailed, true);
  const body = div('dz-saved');
  const input = Object.assign(document.createElement('input'), {
    type: 'text', maxLength: 40, autocomplete: 'off', autocapitalize: 'off', spellcheck: false,
    placeholder: t.shapeName, value: itemName(selection)
  });
  input.setAttribute('aria-label', t.shapeName);
  const save = () => {
    const n = input.value.trim().slice(0, 40);
    if (!n) return flash(t.nameFirst, true);
    const kept = myShapes().filter((s) => s.name !== n);
    kept.push({ name: n, entry });
    if (!storeMine(kept)) return flash(t.saveFailed, true);
    flash(t.shapeSaved.replace('{name}', n));
    closeSheet();
  };
  body.append(input, btn(t.shapeSave, save, 'btn primary'));
  showSheet(t.saveShape, body);
}

function openStart() {
  const body = div('dz-list');
  body.append(btn(t.newBlank, newBlank), ...STARTERS.map((s) => btn(s.label, () => openDesigner({ next: fromStored(s.design) }))));
  showSheet(t.startTitle, body);
}

/** A blank canvas: nothing on it until the first part is added. Undo brings the old part back. */
function newBlank() { openDesigner({ next: blank().design }); }

/**
 * Puts a design (model form, radii) on screen as the part `partName`, after asking when the design on screen has changes that are not
 * saved. next: the design (null: only show the screen). from: the saved name it came from. fresh: nothing to lose.
 * Undo starts again with the new part, so it cannot bring back the last part under this name.
 */
export async function openDesigner({ next = null, partName = '', from = null, askText = t.startAskText, fresh = false } = {}) {
  if (next) {
    const clean = readDesign(next);
    if (!clean) return false;
    if (!untouched && design.sections.length && !isKept() && (await ask(t.stlAskTitle, askText, [
      { label: t.keep, value: false, primary: true },
      { label: t.replace, value: true }
    ])) !== true) return false;
    design = clean;
    history = createHistory(design);
    name = partName.slice(0, 40);
    savedAs = from;
    untouched = fresh;
    selection = null;
    bad = null;
    add = null;
    panelMode = null;
    editSyncs = [];
    note = { text: '', err: false };
  }
  if (!dialog.open) {
    dialog.showModal();
    view ??= createView($('design-3d'), {
      onSelect: (sel) => { if (!add) select(sel); },
      labels: { free: t.freeEnd, chuck: t.chuckEnd },
      // A size tapped in the view: its box (len, r1 or r2 of the selected section)
      onDim: (key) => { if (!add && selection) focusField(key); },
      // A drag reports the section's length and the radius of the end dragged; done=true at release
      onDrag: (index, end, v, done) => {
        if (add) return;
        setPatch({ kind: 'section', index }, { len: v.len, [end === 'start' ? 'r1' : 'r2']: v.r }, false);
        if (done && JSON.stringify(design) !== JSON.stringify(history.current())) commit();   // one undo step; the last valid value stays
      },
      // A tap near an end ring opens the edge items (chamfer, fillet) for that end
      onEdge: (index, end) => { if (!add) { select({ kind: 'section', index }); openMenu(end); } }
    });
    add = null;
    setViewMode(viewMode);
  }
  renderAll();
  return true;
}

/** A new part: a blank canvas in this material, under this name. */
export const newPart = (partName, material) => openDesigner({ next: { ...blank().design, material }, partName, fresh: true });
/** The saved designs (My parts): [{ name, design }]. */
export const savedParts = () => savedList();
/** Takes a design out of My parts. The part on screen keeps its name, unless it was saved as this one. */
export function removePart(n) {
  if (!storeSaved(savedList().filter((e) => e.name !== n))) return false;
  if (savedAs === n) { savedAs = null; keepDraft(); }
  return true;
}
/** The name of the part on screen ('' when it has none). */
export const currentPartName = () => name.trim();
/** False until the user has made something: a name, or a change to the example shown at first. */
export const hasPart = () => !!name.trim() || !same(design, DEFAULT);

/** Saves the part on screen as `typed`. Another saved part with that name is replaced only after asking. */
async function savePart(typed) {
  const n = cleanName(typed);
  if (!n) return flash(t.nameFirst, true);
  const list = savedList();
  if (needsOverwrite(list, n, savedAs) && (await ask(t.overwriteTitle, t.overwriteText.replace('{name}', n), [
    { label: t.keepIt, value: false, primary: true },
    { label: t.replace, value: true }
  ])) !== true) return;
  if (!storeSaved([...list.filter((e) => e.name !== n), { name: n, design: clone(design) }])) return flash(t.saveFailed, true);
  name = n;
  savedAs = n;
  keepDraft();
  flash(t.saved.replace('{name}', n));
  partState();
}

/** The Save line: whether the part on screen is saved under its name as it is now. */
function partState() {
  const el = document.querySelector('.dz-part-state');
  if (!el) return;
  const n = name.trim();
  const saved = !!n && savedList().some((e) => e.name === n && same(e.design, design));
  el.textContent = saved ? t.partSaved : t.partUnsaved;
  el.classList.toggle('dz-unsaved', !saved);
}

/** The part's name, material and Save, at the top of the stack. Saving sends the part to My parts. */
function partBar() {
  const bar = div('dz-part');
  const input = Object.assign(document.createElement('input'), {
    type: 'text', maxLength: 40, autocomplete: 'off', autocapitalize: 'off', spellcheck: false,
    placeholder: t.namePlaceholder, value: name
  });
  input.setAttribute('aria-label', t.name);
  input.addEventListener('input', () => { name = input.value.slice(0, 40); keepDraft(); partState(); });
  const mat = document.createElement('select');
  mat.className = 'dz-select';
  mat.setAttribute('aria-label', t.material);
  mat.append(...CONFIG.materials.materials.map((m) => new Option(m.label, m.id)));
  mat.addEventListener('change', () => { design = { ...design, material: mat.value }; commit(); });
  const state = Object.assign(document.createElement('span'), { className: 'dz-part-state' });
  const top = div('dz-part-row');
  top.append(input, btn(t.partSave, () => savePart(name), 'btn primary'));
  const foot = div('dz-part-row');
  foot.append(mat, state);
  bar.append(top, foot);
  editSyncs.push(() => {   // the name box is not rewritten while it has the keyboard
    if (input.value !== name && document.activeElement !== input) input.value = name;
    mat.value = design.material;
    partState();
  });
  return bar;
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
  const list = div('dz-chips');
  const empty = para(t.empty, 'design-hint');
  const drawList = () => {
    const saved = savedList();
    empty.hidden = saved.length > 0;
    list.replaceChildren(...saved.map((e) => btn(e.name, () => openNamed(e.name), 'dz-chip')));
  };
  const save = async () => { await savePart(input.value); drawList(); };
  const del = async () => {
    const n = input.value.trim();
    if (!n) return flash(t.nameFirst, true);
    if (!savedList().some((e) => e.name === n)) return;
    const answer = await ask(t.deleteTitle, t.deleteText.replace('{name}', n), [
      { label: t.keepIt, value: false, primary: true },
      { label: t.delete, value: true }
    ]);
    if (answer !== true) return;
    if (!removePart(n)) return flash(t.saveFailed, true);
    input.value = '';
    flash(t.deleted.replace('{name}', n));
    drawList();
  };
  const openNamed = (n) => {
    const entry = savedList().find((e) => e.name === n);
    if (entry) openDesigner({ next: entry.design, partName: n, from: n, askText: t.askText.replace('{name}', n) });
  };
  const row = div('dz-row2');
  row.append(btn(t.save, save, 'btn primary'), btn(t.delete, del));
  body.append(input, row, list, empty);
  showSheet(t.savedTitle, body);
  drawList();
}

function renderPanel() {
  if (panelMode === 'add') editSyncs.forEach((sync) => sync());
  else if (!panelMode) renderStack();
}

// ---- Views -------------------------------------------------------------------------------------
function setViewMode(mode) {
  viewMode = mode;
  if (mode === 'side') sideView = null;            // a fresh view of the part, fitted
  pointers.clear();
  gesture = { kind: 'idle' };
  $('design-3d').hidden = mode !== '3d';
  $('design-side').hidden = mode !== 'side';
  $('design-view-3d').setAttribute('aria-pressed', String(mode === '3d'));
  $('design-view-side').setAttribute('aria-pressed', String(mode === 'side'));
  renderView();
}
// A hole is best seen cut open: the end hole, and the side hole (the first one sits in the cut plane)
const isHole = (sel) => sel?.kind === 'bore' || (sel?.kind === 'feature' && shown().features[sel.index]?.type === 'crossHole');
function renderView() {
  if (!dialog.open) return;
  const dims = !add && !panelMode && !!selection;
  if (viewMode === '3d') {
    const editing = (!panelMode && !!selection) || !!add;   // edit: a handle at each end of the selected section
    view?.show(shown(), shownSel(), { mode: editing ? 'edit' : 'select', reveal: isHole(shownSel()), dims, focus: focusedKey() });
  } else drawEditor();
}

/** Everything that shows the design: the status, chips, problems, the bar and the views. */
function renderAll() {
  problems = checkDesign(shown(), LIMITS);
  flank = flankProblem(shown(), getSettings().tools);
  keepDraft();
  renderChrome();
  renderMessages();
  renderHeader();
  renderPanel();
  partState();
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
  savedAs = null;
  untouched = false;
  apply({ design: next, selection: null });
  flash([t.stlDone, ...(made.warnings ?? [])].join(' '));
});

// ---- Write G-code ----------------------------------------------------------------------------
$('design-write').addEventListener('click', () => {
  if (lock.blocked()) return flash(t.locked, true);
  let out;
  try {
    out = designProgram(clone(design), { tools: getSettings().tools, cfg: CONFIG.gcode.designProgram, faceZ: CONFIG.gcode.facingAllowanceMm, live: CONFIG.tools.liveTools, materialClass: classOf(), roundBar: getSettings().roundBar, toolpost: CONFIG.gcode.toolpost });
  } catch (err) {
    return flash(err.message || t.failed, true);
  }
  if (!out.text) return flash((out.warnings ?? []).join(' ') || t.failed, true);   // no free tool station
  const added = Object.keys(out.toolsToAdd ?? {});
  if (added.length) setSettings({ tools: out.toolsToAdd });
  advanceGuide({ over: true });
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
$('design-write').replaceChildren(
  Object.assign(document.createElement('span'), { textContent: t.write }),
  Object.assign(document.createElement('small'), { textContent: t.writeSub })
);
$('design-guide-skip').textContent = t.guideSkip;
$('design-guide-skip').addEventListener('click', () => { advanceGuide({ over: true }); renderGuide(); renderView(); });
// The focused field's dimension line: only the view is redrawn, so the keyboard stays open
$('design-panel').addEventListener('focusin', renderView);
$('design-panel').addEventListener('focusout', () => requestAnimationFrame(renderView));
$('design-view-3d').textContent = t.view3d;
$('design-view-side').textContent = t.viewSide;

$('design-undo').addEventListener('click', () => { if (history.canUndo() && !add) { history.undo(); restoreFromHistory(); } });
$('design-redo').addEventListener('click', () => { if (history.canRedo() && !add) { history.redo(); restoreFromHistory(); } });
$('design-view-3d').addEventListener('click', () => setViewMode('3d'));
$('design-view-side').addEventListener('click', () => setViewMode('side'));

$('btn-design').addEventListener('click', () => openDesigner());
$('design-close').addEventListener('click', () => dialog.close());
dialog.addEventListener('close', () => {
  view?.dispose();
  view = null;
  if (guide >= 2) guide = 3;                       // the third step was seen
  selection = null;
  bad = null;
  add = null;
  panelMode = null;
  editSyncs = [];
});
window.addEventListener('resize', () => { if (dialog.open) renderView(); });
