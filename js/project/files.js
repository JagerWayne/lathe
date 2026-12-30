// Save / load projects and export the workpiece as STL.
import { CONFIG } from '../config.js';
import { state, stock } from '../state.js';
import { buildSTL, serializeProject, parseProject, PROJECT_MAX_CHARS } from '../modules/export.js';
import {
  profileRadii, innerRadii, roughness, heat, knurl, thread, threadIn,
  gapLo, gapHi, normalizeSlice, blankLimit, getSliceSpacing, loadProfile, milled, commitSlices, ANGLES
} from '../workpiece/profile.js';
import { loadAutosave } from './program-files.js';
import { events } from '../events.js';

function download(data, name, type) {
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

/** STL of slices i0..i1; the whole workpiece by default. */
export function stlBuffer(i0 = 0, i1 = stock.end) {
  commitSlices();
  const shape = CONFIG.materials.blankShapes[stock.shape];
  const clip = shape.sides || shape.harmonics ? (x, theta) => blankLimit(theta, x + i0 * getSliceSpacing()) : null;
  // Square and hex corners need the ring count to be a multiple of the sides
  const segs = shape.sides ? shape.sides * Math.max(2, Math.round(CONFIG.ui.stlRadialSegments / shape.sides))
    : CONFIG.ui.stlRadialSegments;
  return buildSTL(profileRadii.subarray(i0, i1 + 1), innerRadii.subarray(i0, i1 + 1),
    (i1 - i0) * getSliceSpacing(), segs, clip,
    { lo: gapLo.map((a) => a.subarray(i0, i1 + 1)), hi: gapHi.map((a) => a.subarray(i0, i1 + 1)) },
    { angles: ANGLES, tables: milled.slice(i0, i1 + 1) });
}

// ---- STL file names ----------------------------------------------------------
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

/** Downloads the STL as `<typed>.stl` and remembers the name. */
export function downloadStl(buffer, typed, fallback) {
  const name = cleanName(typed) || fallback;
  try { localStorage.setItem(NAME_KEY, name); } catch { /* not kept after a reload */ }
  download(buffer, `${name}.stl`, 'model/stl');
}

export function projectText() {
  commitSlices();
  const gaps = {};
  gapLo.forEach((a, k) => { gaps[`gapLo${k}`] = used(a); });
  gapHi.forEach((a, k) => { gaps[`gapHi${k}`] = used(a); });
  return serializeProject({
    ...gaps,
    milled: milled.slice(0, stock.end + 1), angles: ANGLES,
    outer: used(profileRadii), inner: used(innerRadii),
    rough: used(roughness), heat: used(heat), knurl: used(knurl), thread: used(thread), threadIn: used(threadIn),
    length: stock.len, stockDia: stock.dia, stockLen: stock.len,
    material: state.material, chuckType: state.chuckType, blankShape: stock.shape
  });
}

export function saveProject() {
  download(projectText(), 'lathe-project.json', 'application/json');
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
