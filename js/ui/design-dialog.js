// Part designer: a turned part as a side profile (drag the corners), a 3D view, typed values for the outside,
// the bore and the features, and a part made from an STL file. The design is kept as a draft on this phone and
// can be saved under a name. Writing the G-code follows the milling card (js/ui/milling.js): tools go to the
// tool table, then the program opens on the G-code tab.
// Texts: config/ui.json "designer". Design rules: js/modules/design-program.js.
import { CONFIG } from '../config.js';
import { lock } from '../sim/machine-control.js';
import { getSettings, setSettings } from '../sim/executor.js';
import { loadWrittenProgram } from './gcode-tab.js';
import { checkDesign, profilePoints, designProgram } from '../modules/design-program.js';
import { normalise, shapeAt, FEATURES } from '../modules/design-common.js';
import * as thread from '../modules/design-thread.js';
import { designFromStl } from '../modules/design-from-stl.js';
import { showPreview, closePreview, previewElement } from './tool-preview.js';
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
const DRAFT = 'lathe-design-draft';               // kept while the page is open and after a reload
const SAVED = 'lathe-designs';                    // named designs on this phone

const clone = (v) => JSON.parse(JSON.stringify(v));
const snap = (v) => Math.round(v * 2) / 2;
const clampD = (v) => Math.min(LIMITS.maxDiaMm, Math.max(MIN_D, snap(v)));
const fmt = (v) => (Number.isFinite(v) ? String(+v.toFixed(2)) : '');   // a row can outlive its value after a rebuild
const read = (key) => { try { return JSON.parse(localStorage.getItem(key)); } catch { return null; } };
const div = (cls) => Object.assign(document.createElement('div'), { className: cls });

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

// Values a new feature starts with; at is the mid point of the part unless given
const FEATURE_DEFAULTS = {
  groove: { width: 2, dia: 0, side: 'out' },
  thread: { len: 10, pitch: PITCHES[1] ?? PITCHES[0], side: 'out' },
  flats: { len: 10, sides: 2, across: 8 },
  slot: { len: 6, width: 2, depth: 1, count: 1 },
  crossHole: { dia: 3, depth: 6, count: 1 },
  gear: { width: 6, module: 1, teeth: 20 }
};
function newFeature(type, at = snap(cumulative().at(-1) / 2)) {
  const f = { type, at, ...FEATURE_DEFAULTS[type] };
  if (type === 'groove') f.dia = snap(0.8 * 2 * shapeAt(design, at).outer);   // 80% of the diameter there
  return f;
}

function keepDraft() {
  try { localStorage.setItem(DRAFT, JSON.stringify(design)); } catch { /* storage blocked: the draft is lost at reload */ }
}

function savedList() {
  const list = read(SAVED);
  if (!Array.isArray(list)) return [];
  return list.flatMap((e) => {
    const name = typeof e?.name === 'string' ? e.name.trim().slice(0, 40) : '';
    const saved = readDesign(e?.design);
    return name && saved ? [{ name, design: saved }] : [];
  });
}
function storeSaved(list) {
  try { localStorage.setItem(SAVED, JSON.stringify(list)); return true; } catch { return false; }
}

// ---- Geometry: sections run from the free end (z = 0) towards the chuck --------------------
const cumulative = () => {
  const Z = [0];
  for (const s of design.sections) Z.push(Z[Z.length - 1] + s.len);
  return Z;
};
const maxDia = () => Math.max(...design.sections.flatMap((s) => [s.d1, s.d2]));

/**
 * Corner handles. Boundary b sits between section b-1 and section b (b = 0 is the free end, b = n the chuck end).
 * Where the diameters meet there is one handle that moves both; at a step there is one for each side.
 */
function handles() {
  const { sections } = design;
  const Z = cumulative();
  const n = sections.length;
  const out = [{ b: 0, z: 0, d: sections[0].d1, set: (v) => { sections[0].d1 = v; } }];
  for (let b = 1; b < n; b++) {
    const a = sections[b - 1];
    const c = sections[b];
    if (a.d2 === c.d1) out.push({ b, z: Z[b], d: a.d2, set: (v) => { a.d2 = v; c.d1 = v; } });
    else {
      out.push({ b, z: Z[b], d: a.d2, set: (v) => { a.d2 = v; } });
      out.push({ b, z: Z[b], d: c.d1, set: (v) => { c.d1 = v; } });
    }
  }
  out.push({ b: n, z: Z[n], d: sections[n - 1].d2, set: (v) => { sections[n - 1].d2 = v; } });
  return out;
}

/** Moves boundary b to z (mm from the free end), keeping the neighbouring sections at least MIN_LEN long. */
function moveBoundary(b, z) {
  const Z = cumulative();
  const n = design.sections.length;
  const lo = Z[b - 1] + MIN_LEN;
  const hi = b < n ? Z[b + 1] - MIN_LEN : Infinity;
  const at = Math.min(Math.max(z, lo), hi);
  design.sections[b - 1].len = at - Z[b - 1];
  if (b < n) design.sections[b].len = Z[b + 1] - at;
}

// ---- 2D side view ---------------------------------------------------------------------------
let geo = null;    // the frame last drawn: scale s and the mapping of z and d to pixels
let drag = null;   // {h, g, sx, sy, z0, d0} while a corner is moved; the frame stays as it was at touch

function frame(W, H, total, top) {
  const s = Math.min((W - 2 * PAD) / Math.max(total, 1), (H - 2 * PAD) / Math.max(top, 1));
  const cy = H / 2;
  const xOff = (W - total * s) / 2;
  return { W, H, s, x: (z) => xOff + (total - z) * s, y: (d) => cy - (d / 2) * s, cy, total };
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
  if (W < 40 || H < 40) return;                  // dialog not shown yet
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

// Dragging moves the corner you touched, relative to where the touch started (no jump)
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
  if (!best) return;
  svg.setPointerCapture(e.pointerId);
  drag = { h: best, g: geo, sx: e.clientX, sy: e.clientY, z0: best.z, d0: best.d };
  e.preventDefault();
});
svg.addEventListener('pointermove', (e) => {
  if (!drag) return;
  const { h, g } = drag;
  if (h.b) moveBoundary(h.b, snap(drag.z0 - (e.clientX - drag.sx) / g.s));
  h.set(clampD(drag.d0 - ((e.clientY - drag.sy) * 2) / g.s));   // moveBoundary changes lengths only, so h.set still holds
  update();
});
function endDrag() {
  if (!drag) return;
  drag = null;
  update();   // the view fits the part again now the finger is up
}
svg.addEventListener('pointerup', endDrag);
svg.addEventListener('pointercancel', endDrag);

// ---- Values: outside sections, bore sections and features ------------------------------------
const boxes = { sections: $('design-rows'), bore: $('design-bore-rows'), features: $('design-feature-rows') };
const rowSets = { sections: [], bore: [], features: [] };   // each row: {box, msg, syncs: [fn]}

/** A typed number for a value of the design. Text that is not a number, or a value below the limit, is ignored. */
function numberBox(label, get, set, { integer = false, positive = false } = {}) {
  const wrap = document.createElement('label');
  const input = Object.assign(document.createElement('input'), { type: 'number', inputMode: 'decimal', step: integer ? '1' : '0.5', min: '0' });
  input.addEventListener('input', () => {
    const v = Number(input.value);
    if (input.value.trim() === '' || !Number.isFinite(v) || v < 0 || (positive && v === 0)) return;   // never NaN: the old value stays
    set(integer ? Math.round(v) : v);
    update();
  });
  input.addEventListener('blur', () => { input.value = fmt(get()); });
  wrap.append(label, input);
  return { wrap, sync: () => { if (document.activeElement !== input) input.value = fmt(get()); } };
}

/** Rows for design.sections (outside) or design.bore (inside): length, start and end diameter, shape. */
function sectionRows(key) {
  rowSets[key] = design[key].map((_, i) => {
    const sec = () => design[key][i];
    const box = div('dz-row');
    const head = div('dz-row-head');
    head.append(Object.assign(document.createElement('b'), { textContent: `${i + 1}` }));
    const remove = Object.assign(document.createElement('button'), { className: 'btn', type: 'button', textContent: t.remove });
    remove.addEventListener('click', () => {
      design[key].splice(i, 1);
      sectionRows(key);
      update();
    });
    head.append(remove);
    const grid = div('dz-grid');
    const syncs = [];
    const shapeWrap = document.createElement('label');
    const shape = document.createElement('select');
    for (const id of SHAPES) shape.append(new Option(t.shapes[id], id));
    shape.addEventListener('change', () => { sec().shape = shape.value; update(); });
    shapeWrap.append(t.shape, shape);
    for (const [label, k] of [[t.length, 'len'], [null, 'shape'], [t.start, 'd1'], [t.end, 'd2']]) {
      if (k === 'shape') { grid.append(shapeWrap); continue; }
      const box2 = numberBox(label, () => sec()?.[k], (v) => { sec()[k] = v; }, { positive: true });
      grid.append(box2.wrap);
      syncs.push(box2.sync);
    }
    syncs.push(() => { shape.value = sec()?.shape ?? ''; remove.disabled = key === 'sections' && design[key].length < 2; });
    const msg = Object.assign(document.createElement('p'), { className: 'dz-msg' });
    box.append(head, grid, msg);
    return { box, msg, syncs };
  });
  boxes[key].replaceChildren(...rowSets[key].map((r) => r.box));
  syncRows();
}

/** Rows for design.features: type, side (groove, thread) and the values of the type. */
function featureRows() {
  rowSets.features = design.features.map((f, i) => {
    const feat = () => design.features[i];
    const box = div('dz-row');
    const head = div('dz-row-head');
    head.append(Object.assign(document.createElement('b'), { textContent: `${i + 1}` }));
    const type = document.createElement('select');
    for (const id of TYPES) type.append(new Option(t.types[id], id));
    type.value = f.type;
    type.addEventListener('change', () => {
      design.features[i] = newFeature(type.value, feat().at);
      featureRows();
      update();
    });
    const remove = Object.assign(document.createElement('button'), { className: 'btn', type: 'button', textContent: t.remove });
    remove.addEventListener('click', () => {
      design.features.splice(i, 1);
      featureRows();
      update();
    });
    head.append(type, remove);
    const grid = div('dz-grid');
    const syncs = [];
    if (SIDED.includes(f.type)) {
      const wrap = document.createElement('label');
      const side = document.createElement('select');
      for (const id of ['out', 'in']) side.append(new Option(t.sideNames[id], id));
      side.addEventListener('change', () => { feat().side = side.value; update(); });
      wrap.append(t.side, side);
      grid.append(wrap);
      syncs.push(() => { side.value = feat()?.side ?? ''; });
    }
    for (const k of FEATURES[f.type]) {
      if (k === 'pitch') {
        const wrap = document.createElement('label');
        const pitch = document.createElement('select');
        for (const p of PITCHES) pitch.append(new Option(String(p), String(p)));
        pitch.addEventListener('change', () => { feat().pitch = Number(pitch.value); update(); });
        wrap.append(t.fields.pitch, pitch);
        grid.append(wrap);
        syncs.push(() => { pitch.value = String(feat()?.pitch); });
      } else {
        const box2 = numberBox(t.fields[k], () => feat()?.[k], (v) => { feat()[k] = v; }, { integer: INTS.includes(k) });
        grid.append(box2.wrap);
        syncs.push(box2.sync);
      }
    }
    const msg = Object.assign(document.createElement('p'), { className: 'dz-msg' });
    box.append(head, grid, msg);
    return { box, msg, syncs };
  });
  boxes.features.replaceChildren(...rowSets.features.map((r) => r.box));
  syncRows();
}

function buildRows() {
  sectionRows('sections');
  sectionRows('bore');
  featureRows();
}

/** Puts the design's values into the boxes, except the one being typed in. */
function syncRows() {
  for (const key of Object.keys(rowSets)) rowSets[key].forEach((r) => r.syncs.forEach((sync) => sync()));
}

$('design-add').textContent = t.add;
$('design-add').addEventListener('click', () => {
  const last = design.sections.at(-1);
  design.sections.push({ len: 10, d1: last.d2, d2: last.d2, shape: 'line' });
  sectionRows('sections');
  update();
});

$('design-bore-add').textContent = t.addBore;
$('design-bore-add').addEventListener('click', () => {
  const last = design.bore.at(-1);
  const d = last ? last.d2 : 6;                    // the first bore section starts at 6 mm
  design.bore.push({ len: 10, d1: d, d2: d, shape: 'line' });
  sectionRows('bore');
  update();
});

$('design-feature-add').textContent = t.addFeature;
$('design-feature-type').replaceChildren(...TYPES.map((id) => new Option(t.types[id], id)));
$('design-feature-add').addEventListener('click', () => {
  design.features.push(newFeature($('design-feature-type').value));
  featureRows();
  update();
});

// ---- Messages, preview, draft -------------------------------------------------------------
const globalBox = $('design-messages');

/** A problem sits at its section, bore section or feature when it says which; the rest go to the top. */
function showProblems() {
  const problems = checkDesign(design, LIMITS);
  const placed = new Set();
  const where = { sections: 'section', bore: 'bore', features: 'feature' };
  for (const key of Object.keys(rowSets)) {
    rowSets[key].forEach((r, i) => {
      const mine = problems.filter((p) => p[where[key]] === i);
      mine.forEach((p) => placed.add(p));
      r.msg.textContent = mine.map((p) => p.message).join(' ');
      r.msg.hidden = !r.msg.textContent;
    });
  }
  globalBox.replaceChildren(...problems.filter((p) => !placed.has(p)).map((p) => Object.assign(document.createElement('p'), { textContent: p.message })));
  $('design-write').disabled = problems.length > 0;
}

function showPreviewNow() {
  showPreview({ kind: 'part', design, total: cumulative().at(-1), maxDia: maxDia() }, t.title, '');
}

/** After any change: the draft is kept, and the view, the preview and the messages follow. */
function update() {
  keepDraft();
  syncRows();
  drawEditor();
  showPreviewNow();
  showProblems();
}

function rebuildAll() {
  $('design-material').value = design.material;
  $('design-partoff').checked = design.partOff;
  buildRows();
  drawSaved();
  update();
}

$('design-material').replaceChildren(...CONFIG.materials.materials.map((m) => new Option(m.label, m.id)));
$('design-material').addEventListener('change', () => { design.material = $('design-material').value; update(); });
$('design-partoff').addEventListener('change', () => { design.partOff = $('design-partoff').checked; update(); });

// ---- Saved designs ---------------------------------------------------------------------------
function setStatus(text) { $('design-status').textContent = text; }

function drawSaved() {
  const list = savedList();
  $('design-empty').hidden = list.length > 0;
  $('design-saved').replaceChildren(...list.map((e) => {
    const chip = Object.assign(document.createElement('button'), { type: 'button', className: 'chip', textContent: e.name });
    chip.addEventListener('click', () => openSaved(e.name));
    return chip;
  }));
}

/** True when the design on screen is the same as a saved one. */
function isKept() {
  const now = JSON.stringify(design);
  return savedList().some((e) => JSON.stringify(e.design) === now);
}

async function openSaved(name) {
  const entry = savedList().find((e) => e.name === name);
  if (!entry) return;
  if (!isKept() && (await ask(t.askTitle, t.askText.replace('{name}', name), [
    { label: t.keep, value: false, primary: true },
    { label: t.open, value: true }
  ])) !== true) return;
  design = clone(entry.design);
  $('design-name').value = name;
  rebuildAll();
  setStatus('');
}

$('design-save').textContent = t.save;
$('design-save').addEventListener('click', () => {
  const name = $('design-name').value.trim().slice(0, 40);
  if (!name) return setStatus(t.nameFirst);
  const list = savedList().filter((e) => e.name !== name);
  list.push({ name, design: clone(design) });
  if (!storeSaved(list)) return setStatus(t.saveFailed);
  drawSaved();
  setStatus(t.saved.replace('{name}', name));
});

$('design-delete').textContent = t.delete;
$('design-delete').addEventListener('click', async () => {
  const name = $('design-name').value.trim();
  if (!name) return setStatus(t.nameFirst);
  if (!savedList().some((e) => e.name === name)) return;
  const answer = await ask(t.deleteTitle, t.deleteText.replace('{name}', name), [
    { label: t.keepIt, value: false, primary: true },
    { label: t.delete, value: true }
  ]);
  if (answer !== true) return;
  if (!storeSaved(savedList().filter((e) => e.name !== name))) return setStatus(t.saveFailed);
  $('design-name').value = '';
  drawSaved();
  setStatus(t.deleted.replace('{name}', name));
});

// ---- From an STL file ------------------------------------------------------------------------
// designFromStl(arrayBuffer, limits) -> { design, warnings } (js/modules/design-from-stl.js); throws Error with a plain message
const stlInput = $('design-stl-input');
$('design-stl').textContent = t.fromStl;
$('design-stl').addEventListener('click', () => stlInput.click());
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
    return setStatus(err.message || t.stlFailed);
  }
  const next = readDesign(made?.design);
  if (!next) return setStatus(t.stlFailed);
  design = next;
  $('design-name').value = '';
  rebuildAll();
  setStatus([t.stlDone, ...(made.warnings ?? [])].join(' '));
});

// ---- Write G-code ----------------------------------------------------------------------------
$('design-write').textContent = t.write;
$('design-write').addEventListener('click', () => {
  if (lock.blocked()) return setStatus(t.locked);
  let out;
  try {
    out = designProgram(clone(design), { tools: getSettings().tools, cfg: CONFIG.gcode.designProgram, faceZ: CONFIG.gcode.facingAllowanceMm, live: CONFIG.tools.liveTools });
  } catch (err) {
    return setStatus(err.message || t.failed);
  }
  if (!out.text) return setStatus((out.warnings ?? []).join(' '));   // no free tool station
  const added = Object.keys(out.toolsToAdd ?? {});
  if (added.length) setSettings({ tools: out.toolsToAdd });
  dialog.close();
  const note = added.length ? t.toolAdded.replace('{station}', added.join(', ')) : '';
  const warnings = (out.warnings ?? []).join(' ');
  loadWrittenProgram(out.text, `${note}${t.written}${warnings ? `. ${warnings}` : ''}`);
  document.querySelector('.tab-btn[data-tab="gcode"]').click();   // after the text: the tab checks it
});

// ---- Dialog ----------------------------------------------------------------------------------
$('btn-design').textContent = t.button;
$('btn-design').addEventListener('click', () => {
  if (dialog.open) return;
  $('design-preview').prepend(previewElement);   // taken from the tool picker while this is open
  $('design-title').textContent = t.title;
  $('design-close').textContent = t.close;
  $('design-hint').textContent = t.hint;
  $('design-sections-title').textContent = t.sections;
  $('design-bore-title').textContent = t.bore;
  $('design-features-title').textContent = t.features;
  $('design-material-label').textContent = t.material;
  $('design-partoff-label').textContent = t.partOff;
  $('design-name').placeholder = t.namePlaceholder;
  $('design-empty').textContent = t.empty;
  setStatus('');
  dialog.showModal();
  rebuildAll();
});
$('design-close').addEventListener('click', () => dialog.close());
dialog.addEventListener('close', () => closePreview());
window.addEventListener('resize', () => { if (dialog.open) drawEditor(); });
