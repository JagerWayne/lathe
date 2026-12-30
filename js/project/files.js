// Save / load projects and export the workpiece as STL.
import { CONFIG } from '../config.js';
import { state, stock } from '../state.js';
import { events } from '../events.js';
import { kit } from '../kit.js';
import { buildSTL, serializeProject, parseProject, PROJECT_MAX_CHARS } from '../modules/export.js';
import { stlToThreeMF } from '../modules/threemf.js';
import {
  profileRadii, innerRadii, roughness, heat, knurl, thread, threadIn,
  gapLo, gapHi, normalizeSlice, getSliceSpacing, loadProfile, milled, commitSlices, ANGLES, isShortened
} from '../workpiece/profile.js';
import { loadAutosave } from './program-files.js';

export function download(data, name, type) {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

const used = (a) => a.subarray(0, stock.end + 1);

const STL_QUALITIES = CONFIG.ui.stlQuality.options;
export const stlQualityNamed = (id) => STL_QUALITIES.find((q) => q.id === id) ?? STL_QUALITIES.find((q) => q.id === CONFIG.ui.stlQuality.default);

/** Fills a <select> with the STL qualities, the default one chosen. */
export function fillQualityChoices(select) {
  select.replaceChildren(...STL_QUALITIES.map((q) => new Option(q.label, q.id, false, q.id === CONFIG.ui.stlQuality.default)));
}

const FILE_FORMATS = CONFIG.ui.modelFormat.options;
export const formatNamed = (id) => FILE_FORMATS.find((f) => f.id === id) ?? FILE_FORMATS.find((f) => f.id === CONFIG.ui.modelFormat.default);

/** Fills a <select> with the file types, the default one chosen. */
export function fillFormatChoices(select) {
  select.replaceChildren(...FILE_FORMATS.map((f) => new Option(f.label, f.id, false, f.id === CONFIG.ui.modelFormat.default)));
}

/** Any thread or knurl on slices i0..i1 (the STL does not hold them). */
export function hasTextures(i0 = 0, i1 = stock.end) {
  for (let i = i0; i <= i1; i++) if (thread[i] || threadIn[i] || knurl[i]) return true;
  return false;
}

/** Copies slices i0..i1 as they are now. Cheap: no triangles are made until saveStl(). */
export function captureSlices(i0 = 0, i1 = stock.end) {
  commitSlices();
  const spacing = getSliceSpacing();
  const shapeId = stock.shape, dia = stock.dia;
  const shape = CONFIG.materials.blankShapes[shapeId];
  const x0 = i0 * spacing;
  const cut = (a) => a.slice(i0, i1 + 1);
  return {
    L: (i1 - i0) * spacing, shape, shapeId, dia, x0,
    outer: cut(profileRadii), inner: cut(innerRadii),
    gaps: { lo: gapLo.map(cut), hi: gapHi.map(cut) },
    // Tables are replaced, never edited, once their slices are cut off
    milled: milled.slice(i0, i1 + 1), angles: ANGLES,
    textures: hasTextures(i0, i1)
  };
}

/** The STL (binary, mm) of a captured part at a quality id from config/ui.json. */
export function buildStl(cap, qualityId) {
  const q = stlQualityNamed(qualityId);
  const shape = cap.shape;
  // Square and hex corners need the ring count to be a multiple of the sides
  const segs = shape.sides ? shape.sides * Math.max(2, Math.round(q.radialSegments / shape.sides)) : q.radialSegments;
  const clip = shape.sides || shape.harmonics
    ? (x, theta) => kit.blankRadius(cap.shapeId, theta, x + cap.x0, cap.dia * 0.5) : null;
  // Slices on a live-edge blank differ along the length, so they are kept as they are
  const simplify = shape.harmonics ? 0 : q.simplifyMm / 10;
  return buildSTL(cap.outer, cap.inner, cap.L, segs, clip, cap.gaps,
    { angles: cap.angles, tables: cap.milled, coarse: q.coarseAngles }, simplify);
}

/** STL of slices i0..i1 at a quality; the whole workpiece by default. */
export function stlBuffer(i0 = 0, i1 = stock.end, qualityId = CONFIG.ui.stlQuality.default) {
  return buildStl(captureSlices(i0, i1), qualityId);
}

// ---- file names ----------------------------------------------------------
const NAME_KEY = 'lathe-stl-name';

/** A typed name made safe for any filesystem, without ".stl". May be ''. */
export function cleanName(text) {
  const name = String(text ?? '')
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, '')
    .replace(/[<>:"/\\|?*]+/g, '-')
    .slice(0, 255)
    .replace(/^[\s.]+|[\s.]+$/g, '')
    .replace(/(\.stl)+$/i, '');
  const short = Array.from(name).slice(0, CONFIG.ui.stlName.maxLength).join('').replace(/[\s.]+$/, '');
  return /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(short) ? `_${short}` : short;
}

/** "O0007 (NUT M8)" -> "nut-m8" while that program is being run, else ''. */
function programName() {
  const run = window.latheSim?.executor.status().state;
  if (!['running', 'hold', 'stopped', 'alarm', 'done'].includes(run)) return '';
  const title = /^[ \t]*O\d+[ \t]*\(([^)]*)\)/m.exec(loadAutosave() ?? '')?.[1] ?? '';
  return cleanName(title.toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, '-').replace(/^-+|-+$/g, ''));
}

/** The name offered in a file name field: program title, last one used, or `fallback`. */
export function suggestedStlName(fallback) {
  let last = null;
  try { last = localStorage.getItem(NAME_KEY); } catch { /* storage blocked */ }
  return programName() || cleanName(last) || fallback;
}

/** Downloads the file as `<typed><ext>` and remembers the name. Returns the file name. */
export function downloadModel(data, typed, fallback, format) {
  const f = formatNamed(format);
  const name = cleanName(typed) || fallback;
  try { localStorage.setItem(NAME_KEY, name); } catch { /* not kept after a reload */ }
  download(data, `${name}${f.ext}`, f.mime);
  return `${name}${f.ext}`;
}

/** Builds and downloads a captured part as STL or 3MF, showing "Saving..." first and the size after. */
export async function saveModel(cap, typed, fallback, qualityId, format = 'stl') {
  events.notify('Saving…');
  await new Promise((done) => setTimeout(done, 30));   // let the message paint before the build
  const stl = buildStl(cap, qualityId);
  const buffer = format === '3mf' ? await stlToThreeMF(stl) : stl;
  const file = downloadModel(buffer, typed, fallback, format);
  const kb = buffer.byteLength / 1000;
  const size = kb < 1000 ? `${Math.round(kb)} kB` : `${(kb / 1000).toFixed(1)} MB`;
  events.notify(`Saved ${file}, ${size}. It is in your downloads.`);
}

/** extra: program and tool table, added by Save project only (autosave keeps the part alone). */
export function projectText(extra = {}) {
  commitSlices();
  const gaps = {};
  gapLo.forEach((a, k) => { gaps[`gapLo${k}`] = used(a); });
  gapHi.forEach((a, k) => { gaps[`gapHi${k}`] = used(a); });
  return serializeProject({
    ...gaps,
    milled: milled.slice(0, stock.end + 1), angles: ANGLES,
    outer: used(profileRadii), inner: used(innerRadii),
    rough: used(roughness), heat: used(heat), knurl: used(knurl), thread: used(thread), threadIn: used(threadIn),
    length: stock.len, stockDia: stock.dia, stockLen: stock.len, shortened: isShortened(),
    material: state.material, chuckType: state.chuckType, blankShape: stock.shape,
    ...extra
  });
}

export function saveProject(extra) {
  download(projectText(extra), 'lathe-project.json', 'application/json');
  events.projectSaved();
}
export { PROJECT_MAX_CHARS };

/** Validates the file and fills the profile. Returns the parsed project. */
export function readProject(text) {
  const p = parseProject(text);
  const shapes = CONFIG.materials.blankShapes;
  const shape = Object.hasOwn(shapes, p.blankShape ?? '') ? p.blankShape : 'round';
  const dia = p.stockDia ?? 2 * p.outer.reduce((m, r) => Math.max(m, r), 0);
  state.material = CONFIG.materials.materials.some((m) => m.id === p.material) ? p.material : state.material;
  state.chuckType = Object.hasOwn(CONFIG.machine.workholding, p.chuckType ?? '') ? p.chuckType : 'faceplate';
  state.blankShape = shape;
  state.stockDia = dia;
  state.stockLen = p.length;
  loadProfile(p, { dia, shape });
  for (let i = 0; i <= stock.end; i++) normalizeSlice(i);   // resampled radii may have moved past a gap
  return p;
}
