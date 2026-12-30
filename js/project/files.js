// Save / load projects and export the workpiece as STL.
import { CONFIG } from '../config.js';
import { state, stock } from '../state.js';
import { buildSTL, serializeProject, parseProject, PROJECT_MAX_CHARS } from '../modules/export.js';
import {
  profileRadii, innerRadii, roughness, heat, knurl, thread, threadIn,
  gapLo, gapHi, normalizeSlice, blankLimit, getSliceSpacing, loadProfile, milled, commitSlices, ANGLES
} from '../workpiece/profile.js';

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

export const downloadStl = (buffer, name) => download(buffer, name, 'model/stl');
export const exportStl = () => downloadStl(stlBuffer(), 'lathe-part.stl');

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

export const saveProject = () => download(projectText(), 'lathe-project.json', 'application/json');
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
