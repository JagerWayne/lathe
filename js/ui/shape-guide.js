// Shape guide for the hand tools: the card controls, the outline and marks on the work (the top view
// renders the same scene) and the live match. Texts, tolerance and colours: config/ui.json "shapeGuide".
import * as THREE from 'three';
import { CONFIG } from '../config.js';
import { CHUCK_FACE_X, SPINDLE_Y, SEGMENTS } from '../constants.js';
import { state, stock } from '../state.js';
import { kit } from '../kit.js';
import { scene } from '../scene/renderer.js';
import { chuckEnvelope } from '../machine/spindle.js';
import { profileRadii, blankLimit } from '../workpiece/profile.js';
import { fromStored, normalise, profilePoints } from '../modules/design-common.js';
import { SAMPLE_DESIGNS } from '../modules/design-samples.js';
import { WOOD_SHAPES, fitTarget, compare, PROUD, ON, DEEP, NONE } from '../modules/shape-guide.js';

const t = CONFIG.ui.shapeGuide;
const STORE = 'lathe-shape-guide';   // { on, id }
const SAVED = 'lathe-designs';       // the designer's saved parts (design-dialog.js)
const $ = (id) => document.getElementById(id);
const read = (key) => { try { return JSON.parse(localStorage.getItem(key)); } catch { return null; } };

const kept = read(STORE);
let on = kept?.on === true;
let id = typeof kept?.id === 'string' ? kept.id : `wood:${Object.keys(WOOD_SHAPES)[0]}`;
const keep = () => { try { localStorage.setItem(STORE, JSON.stringify({ on, id })); } catch { /* storage blocked */ } };

// ---- Shapes -----------------------------------------------------------------------------------
const outline = (raw) => {
  const design = normalise(fromStored(raw), { materials: [], defaultMaterial: '' });
  return design?.sections.length ? profilePoints(design) : null;
};
let shapes = new Map();              // id -> { name, points }
let savedRaw;

/** Rebuilds the list when the saved parts have changed. */
function listShapes() {
  let raw = null;
  try { raw = localStorage.getItem(SAVED); } catch { /* storage blocked */ }
  if (raw === savedRaw) return;
  savedRaw = raw;
  shapes = new Map();
  select.textContent = '';
  const group = (label, entries) => {
    const g = Object.assign(document.createElement('optgroup'), { label });
    for (const [key, name, design] of entries) {
      const points = outline(design);
      if (!points) continue;
      shapes.set(key, { name, points });
      g.append(new Option(name, key));
    }
    if (g.children.length) select.append(g);
  };
  group(t.groupWood, Object.entries(WOOD_SHAPES).map(([k, sections]) => [`wood:${k}`, t.wood[k], { sections }]));
  group(t.groupSaved, (Array.isArray(read(SAVED)) ? read(SAVED) : [])
    .filter((e) => typeof e?.name === 'string').map((e) => [`saved:${e.name}`, e.name, e.design]));
  group(t.groupSamples, CONFIG.gcode.samples.filter((s) => SAMPLE_DESIGNS[s.id])
    .map((s) => [`sample:${s.id}`, s.name, SAMPLE_DESIGNS[s.id]]));
  if (!shapes.has(id)) id = select.options[0].value;   // the saved part was deleted
  select.value = id;
  fitted = '';
}

// ---- The card ---------------------------------------------------------------------------------
const el = (tag, cls, text = '') => Object.assign(document.createElement(tag), { className: cls, textContent: text });
const toggle = Object.assign(el('button', 'btn'), { type: 'button', id: 'shape-guide-on' });
const select = Object.assign(el('select', ''), { id: 'shape-guide-pick' });
select.setAttribute('aria-label', t.pick);
const status = el('p', 'sg-status');
const legend = el('p', 'sg-legend', t.legend);
const box = Object.assign(el('div', 'sg'), { id: 'shape-guide' });
box.append(toggle, select, status, legend);
$('manual-tools-card').append(box);
// Below the carving banner: the match with the sheet down, and the way to the card (the Tools section has
// no button of its own: the tool picker took its place)
const chip = Object.assign(el('button', 'btn sg-chip'), { type: 'button' });
chip.hidden = true;
document.body.append(chip);
chip.addEventListener('click', () => {
  document.querySelector('.drawer-item[data-tab="tools"]').click();
  box.scrollIntoView({ block: 'nearest' });
});

toggle.addEventListener('click', () => { on = !on; keep(); fitted = ''; updateShapeGuide(); });
select.addEventListener('change', () => { id = select.value; on = true; keep(); fitted = ''; updateShapeGuide(); });

// ---- Lines on the work ------------------------------------------------------------------------
function lines(color, dashed) {
  const Material = dashed ? THREE.LineDashedMaterial : THREE.LineBasicMaterial;
  const mesh = new THREE.LineSegments(new THREE.BufferGeometry(),
    new Material({ vertexColors: true, depthTest: false, transparent: true, ...(dashed && { dashSize: 0.18, gapSize: 0.12 }) }));
  mesh.position.set(CHUCK_FACE_X, SPINDLE_Y, 0);
  mesh.userData.photoHide = true;   // not in a photo
  mesh.renderOrder = 10;
  mesh.visible = false;
  mesh.frustumCulled = false;
  mesh.userData.color = new THREE.Color(color);
  scene.add(mesh);
  return mesh;
}
const guide = lines(t.colors.outline, true);
const marks = { [PROUD]: lines(t.colors.proud), [ON]: lines(t.colors.on), [DEEP]: lines(t.colors.deep) };
// A WebGL line is one device pixel wide: each is drawn again just beside itself, the last time in white,
// so that it reads on pale and on dark stock
const BESIDE = [0, 0.018, 0.036, 0.052];
const EDGE = new THREE.Color('#ffffff');
function setPoints(mesh, points, dist) {
  mesh.geometry.dispose();
  mesh.geometry = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(
    BESIDE.flatMap((d) => points.map((v, k) => (k % 3 === 2 ? v + d : v))), 3));
  mesh.geometry.setAttribute('color', new THREE.Float32BufferAttribute(
    BESIDE.flatMap((d, n) => {
      const c = n === BESIDE.length - 1 ? EDGE : mesh.userData.color;
      return Array.from({ length: points.length / 3 }, () => [c.r, c.g, c.b]).flat();
    }), 3));
  if (dist) mesh.geometry.setAttribute('lineDistance', new THREE.Float32BufferAttribute(BESIDE.flatMap(() => dist), 1));
}

// Both in the horizontal plane, which is the one a carving touch lands on
function drawOutline(target) {
  const dx = stock.blankLen / SEGMENTS;
  const pts = [];
  const dist = [];        // running length along each side, so the dashes run on across the short slices
  for (const side of [1, -1]) {
    let run = 0;
    for (let i = 1; i <= SEGMENTS; i++) {
      const r0 = side * target[i - 1];
      const r1 = side * target[i];
      if (Number.isNaN(r0 + r1)) continue;
      pts.push((i - 1) * dx, 0, r0, i * dx, 0, r1);
      dist.push(run, run += Math.hypot(dx, r1 - r0));
    }
  }
  setPoints(guide, pts, dist);
}

// Proud: slanted strokes. Too deep: crosses. On target: a solid line over the dashes.
function drawMarks(target, states) {
  const dx = stock.blankLen / SEGMENTS;
  const step = Math.max(1, Math.round(0.25 / dx));
  const out = { [PROUD]: [], [ON]: [], [DEEP]: [] };
  for (const side of [1, -1]) {
    for (let i = 0; i <= SEGMENTS; i++) {
      const s = states[i];
      if (s === NONE) continue;
      const x = i * dx;
      const a = side * target[i];
      if (s === ON) {
        if (states[i + 1] === ON) out[ON].push(x, 0, a, x + dx, 0, side * target[i + 1]);
        continue;
      }
      if (i % step) continue;
      const b = side * (i <= stock.end ? profileRadii[i] : 0);
      const w = Math.min(0.14, stock.blankLen - x);
      out[s].push(x, 0, a, x + w, 0, b);
      if (s === DEEP) out[s].push(x + w, 0, a, x, 0, b);
    }
  }
  for (const s of [PROUD, ON, DEEP]) setPoints(marks[s], out[s]);
}

// ---- Update -----------------------------------------------------------------------------------
let fitted = '';     // what the target was fitted to: a new fit only when one of these changes
let fit = null;
let drawn = '';

/** The radius of the raw blank that is there all round (a square or bark blank is not at dia / 2). */
function solidRadius() {
  let r = stock.dia / 2;
  for (let i = 0; i <= 8; i++) {
    for (let a = 0; a < 72; a++) r = Math.min(r, blankLimit((a * Math.PI) / 36, (i / 8) * stock.blankLen));
  }
  return r;
}

const say = (el, text) => { if (el.textContent !== text) el.textContent = text; };

export function updateShapeGuide() {
  listShapes();
  toggle.textContent = on ? t.on : t.off;
  toggle.setAttribute('aria-pressed', String(on));
  toggle.classList.toggle('active', on);
  select.hidden = !on;
  const show = on && state.carvingMode === 'manual';
  if (show) {
    const key = [id, stock.dia, stock.blankLen, stock.shape, state.chuckType].join('|');
    if (key !== fitted) {
      fitted = key;
      drawn = '';
      const { name, points } = shapes.get(id);
      fit = fitTarget(points, { radius: solidRadius(), length: stock.blankLen, reach: chuckEnvelope.reach,
        bore: kit.blankInnerRadius(stock.shape, stock.dia / 2), slices: SEGMENTS });
      fit.name = name;
      if (!fit.error) drawOutline(fit.target);
    }
  }
  // Parted off below the shape: none of it is left on the lathe
  const gone = show && !fit.error && fit.target.findIndex((r) => r >= 0) >= stock.end;
  const error = show && (gone ? 'cut' : fit.error);
  const ok = show && !error;
  guide.visible = ok;
  for (const s of [PROUD, ON, DEEP]) marks[s].visible = ok;
  legend.hidden = !ok;
  status.hidden = !show;
  status.classList.toggle('sg-error', show && !ok);
  if (error) say(status, t.errors[error].replace('{name}', fit.name));
  let short = !on ? t.off : gone ? t.chipCut : t.chipNoFit;
  if (ok) {
    const r = compare(fit.target, profileRadii, stock.end, t.toleranceMm / 10);
    const now = `${fitted}|${stock.end}|${profileRadii.join()}`;
    if (now !== drawn) { drawn = now; drawMarks(fit.target, r.states); }
    const fill = (text) => text.replace('{match}', r.match).replace('{proud}', r.proud).replace('{deep}', r.deep)
      .replace('{scale}', Math.round(fit.scale * 100)).replace('{length}', Math.round(fit.lengthCm * 10)).replace('{tol}', t.toleranceMm);
    say(status, fill(t.status));
    short = fill(t.chip);
  }
  say(chip, short);
  chip.hidden = state.carvingMode !== 'manual';
}
