// Save / load projects and export the workpiece as STL.
import { CONFIG } from '../config.js';
import { state, stock } from '../state.js';
import { buildSTL, serializeProject, parseProject } from '../modules/export.js';
import {
  profileRadii, innerRadii, roughness, heat, knurl, thread, threadIn,
  blankLimit, getSliceSpacing, loadProfile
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

export function stlBuffer() {
  const shape = CONFIG.materials.blankShapes[stock.shape];
  const clip = shape.sides || shape.harmonics ? (x, theta) => blankLimit(theta, x) : null;
  // Square and hex corners need the ring count to be a multiple of the sides
  const segs = shape.sides ? shape.sides * Math.max(2, Math.round(CONFIG.ui.stlRadialSegments / shape.sides))
    : CONFIG.ui.stlRadialSegments;
  return buildSTL(used(profileRadii), used(innerRadii), stock.end * getSliceSpacing(), segs, clip);
}

export const exportStl = () => download(stlBuffer(), 'lathe-part.stl', 'model/stl');

export function projectText() {
  return serializeProject({
    outer: used(profileRadii), inner: used(innerRadii),
    rough: used(roughness), heat: used(heat), knurl: used(knurl), thread: used(thread), threadIn: used(threadIn),
    length: stock.len, stockDia: stock.dia, stockLen: stock.len,
    material: state.material, chuckType: state.chuckType, blankShape: stock.shape
  });
}

export const saveProject = () => download(projectText(), 'lathe-project.json', 'application/json');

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
  return p;
}
