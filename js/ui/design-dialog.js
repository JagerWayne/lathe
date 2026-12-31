// Part designer: a turned part as a side profile (drag the corners), a 3D view and typed values per section.
// The design is kept as a draft on this phone and can be saved under a name. Writing the G-code follows
// the milling card (js/ui/milling.js): tools go to the tool table, then the program opens on the G-code tab.
// Texts: config/ui.json "designer". Design rules: js/modules/design-program.js.
import { CONFIG } from '../config.js';
import { lock } from '../sim/machine-control.js';
import { getSettings, setSettings } from '../sim/executor.js';
import { loadWrittenProgram } from './gcode-tab.js';
import { checkDesign, profilePoints, designProgram } from '../modules/design-program.js';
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
const LIMITS = { maxDiaMm: CONFIG.gcode.designProgram.maxBarDiaMm, maxLenMm: CONFIG.machine.stock.length.max * 10 };
const SHAPES = Object.keys(t.shapes);
const DRAFT = 'lathe-design-draft';               // kept while the page is open and after a reload
const SAVED = 'lathe-designs';                    // named designs on this phone

const clone = (v) => JSON.parse(JSON.stringify(v));
const snap = (v) => Math.round(v * 2) / 2;
const clampD = (v) => Math.min(LIMITS.maxDiaMm, Math.max(MIN_D, snap(v)));
const fmt = (v) => String(+v.toFixed(2));
const read = (key) => { try { return JSON.parse(localStorage.getItem(key)); } catch { return null; } };

/** A design from storage, or null if it is not one. Values out of range are left for checkDesign. */
function readDesign(raw) {
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.sections) || !raw.sections.length) return null;
  const num = (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0;
  const sections = raw.sections.map((s) => (s && num(s.len) && num(s.d1) && num(s.d2) && SHAPES.includes(s.shape)
    ? { len: s.len, d1: s.d1, d2: s.d2, shape: s.shape } : null));
  if (sections.includes(null)) return null;
  const materials = CONFIG.materials.materials.map((m) => m.id);
  return { material: materials.includes(raw.material) ? raw.material : CONFIG.materials.defaultMaterial, partOff: raw.partOff === true, sections };
}

const DEFAULT = {                                  // a two-step shaft: 10 mm, then 16 mm
  material: CONFIG.materials.defaultMaterial,
  partOff: false,
  sections: [{ len: 20, d1: 10, d2: 10, shape: 'line' }, { len: 30, d1: 16, d2: 16, shape: 'line' }]
};
let design = readDesign(read(DRAFT)) ?? clone(DEFAULT);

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
  const top = profile.map((p) => `${g.x(p.z).toFixed(1)},${g.y(p.d).toFixed(1)}`);
  const under = profile.map((p) => `${g.x(p.z).toFixed(1)},${(2 * g.cy - g.y(p.d)).toFixed(1)}`).reverse();
  const nodes = [
    el('line', { x1: g.x(total) - 12, x2: g.x(0) + 12, y1: g.cy, y2: g.cy, class: 'dz-axis' }),
    el('polygon', { points: [...top, ...under].join(' '), class: 'dz-body' }),
    ...design.sections.map((s, i) => el('text', { x: g.x(Z[i] + s.len / 2), y: H - 6, class: 'dz-len' }, `${fmt(s.len)}`)),
    ...handles().map((h) => {
      const group = el('g', {});
      const x = g.x(h.z);
      const y = g.y(h.d);
      group.append(el('circle', { cx: x, cy: y, r: 22, class: 'dz-hit' }), el('circle', { cx: x, cy: y, r: 9, class: 'dz-handle' }));
      return group;
    })
  ];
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

// ---- Values per section --------------------------------------------------------------------
const rowsBox = $('design-rows');
let rows = [];   // {box, inputs: {len, d1, d2}, shape, remove, msg}

function buildRows() {
  rows = design.sections.map((_, i) => {
    const box = document.createElement('div');
    box.className = 'dz-row';
    const head = document.createElement('div');
    head.className = 'dz-row-head';
    head.append(Object.assign(document.createElement('b'), { textContent: `${i + 1}` }));
    const remove = Object.assign(document.createElement('button'), { className: 'btn', type: 'button', textContent: t.remove });
    remove.addEventListener('click', () => {
      design.sections.splice(i, 1);
      buildRows();
      update();
    });
    head.append(remove);
    const grid = document.createElement('div');
    grid.className = 'dz-grid';
    const field = (label, key, min) => {
      const wrap = document.createElement('label');
      const input = Object.assign(document.createElement('input'), { type: 'number', inputMode: 'decimal', step: '0.5', min: String(min) });
      input.addEventListener('input', () => {
        const v = Number(input.value);
        if (input.value.trim() === '' || !Number.isFinite(v) || v <= 0) return;   // never NaN: the old value stays
        design.sections[i][key] = v;
        update();
      });
      input.addEventListener('blur', () => { input.value = fmt(design.sections[i][key]); });
      wrap.append(label, input);
      grid.append(wrap);
      return input;
    };
    const len = field(t.length, 'len', 0.1);
    const shapeWrap = document.createElement('label');
    const shape = document.createElement('select');
    for (const id of SHAPES) shape.append(new Option(t.shapes[id], id));
    shape.addEventListener('change', () => { design.sections[i].shape = shape.value; update(); });
    shapeWrap.append(t.shape, shape);
    grid.append(shapeWrap);
    const d1 = field(t.start, 'd1', MIN_D);
    const d2 = field(t.end, 'd2', MIN_D);
    const msg = Object.assign(document.createElement('p'), { className: 'dz-msg' });
    box.append(head, grid, msg);
    return { box, inputs: { len, d1, d2 }, shape, remove, msg };
  });
  rowsBox.replaceChildren(...rows.map((r) => r.box));
  syncRows();
}

/** Puts the design's values into the boxes, except the one being typed in. */
function syncRows() {
  design.sections.forEach((s, i) => {
    const r = rows[i];
    if (!r) return;
    for (const key of ['len', 'd1', 'd2']) {
      const input = r.inputs[key];
      if (document.activeElement !== input) input.value = fmt(s[key]);
    }
    r.shape.value = s.shape;
    r.remove.disabled = design.sections.length < 2;
  });
}

$('design-add').textContent = t.add;
$('design-add').addEventListener('click', () => {
  const last = design.sections.at(-1);
  design.sections.push({ len: 10, d1: last.d2, d2: last.d2, shape: 'line' });
  buildRows();
  update();
});

// ---- Messages, preview, draft -------------------------------------------------------------
const globalBox = $('design-messages');

function showProblems() {
  const problems = checkDesign(design, LIMITS);
  rows.forEach((r, i) => {
    r.msg.textContent = problems.filter((p) => p.section === i).map((p) => p.message).join(' ');
    r.msg.hidden = !r.msg.textContent;
  });
  globalBox.replaceChildren(...problems.filter((p) => p.section == null).map((p) => Object.assign(document.createElement('p'), { textContent: p.message })));
  $('design-write').disabled = problems.length > 0;
}

function showPreviewNow() {
  const total = cumulative().at(-1);
  showPreview({ kind: 'part', points: profilePoints(design), total, maxDia: maxDia() }, t.title, '');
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

async function openSaved(name) {
  const entry = savedList().find((e) => e.name === name);
  if (!entry) return;
  const now = JSON.stringify(design);
  const kept = savedList().some((e) => JSON.stringify(e.design) === now);
  if (!kept && (await ask(t.askTitle, t.askText.replace('{name}', name), [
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

// ---- Write G-code ----------------------------------------------------------------------------
$('design-write').textContent = t.write;
$('design-write').addEventListener('click', () => {
  if (lock.blocked()) return setStatus(t.locked);
  let out;
  try {
    out = designProgram(clone(design), { tools: getSettings().tools, cfg: CONFIG.gcode.designProgram, faceZ: CONFIG.gcode.facingAllowanceMm });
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
