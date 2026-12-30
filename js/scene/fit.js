// Auto-fit camera: frames the whole lathe in the screen area left free by the
// top bar and the bottom sheet. Settings: config/view.json "fit".
import * as THREE from 'three';
import { CONFIG } from '../config.js';
import { SPINDLE_Y } from '../constants.js';
import { camera, controls, scene } from './renderer.js';
import { leaving } from '../project/keep.js';
import { latheGroup } from '../machine/parts.js';
import { tailstockGroup } from '../machine/tailstock.js';
import { mountedToolGroup } from '../machine/carriage.js';

const { view, appearance, machine } = CONFIG;
const cfg = view.fit;
const rad = THREE.MathUtils.degToRad;

/** Box corners of every lathe part, with the tailstock at its rearmost position. */
function lathePoints() {
  scene.updateMatrixWorld(true);
  const rearShift = machine.tailstock.originX + machine.travel.tailstockSlide.max - tailstockGroup.position.x;
  const points = [];
  const walk = (obj, shift) => {
    if (!obj.visible) return;
    if (obj === tailstockGroup) shift = rearShift;
    if (obj.isMesh) {
      if (!obj.geometry.boundingBox) obj.geometry.computeBoundingBox();
      const { min, max } = obj.geometry.boundingBox;
      for (let i = 0; i < 8; i++) {
        const p = new THREE.Vector3(i & 1 ? max.x : min.x, i & 2 ? max.y : min.y, i & 4 ? max.z : min.z);
        p.applyMatrix4(obj.matrixWorld);
        p.x += shift;
        p.y = Math.min(p.y, cfg.maxHeight); // the lamp may stick out of frame
        points.push(p);
      }
    }
    for (const child of obj.children) walk(child, shift);
  };
  walk(latheGroup, 0);
  return points;
}

/** Screen rectangle (CSS px) not covered by the top bar, PiP or bottom sheet. */
function freeArea(w, h) {
  const rect = (id) => document.getElementById(id).getBoundingClientRect();
  let top = Math.max(rect('top-bar').bottom, rect('load-meter').bottom);
  const pip = rect('pip-frame');
  if (pip.width > w * cfg.wideOverlayFraction) top = Math.max(top, pip.bottom);
  let bottom = h;
  let right = w;
  const sheet = rect('bottom-sheet');
  if (sheet.width > w * cfg.wideOverlayFraction) bottom = sheet.top;
  else if (h - sheet.top > h * cfg.sidePanelFraction) right = sheet.left;
  else bottom = sheet.top;
  bottom = Math.min(bottom, h); // a hidden sheet sits below the screen
  // A fully open sheet leaves nothing to frame: keep a usable minimum
  bottom = Math.max(bottom, top + h * cfg.minHeightFraction);
  // Right edge of the buttons/PiP standing along the left side
  const leftOverlays = ['float-bar', 'pip-frame'].map(rect)
    .filter((r) => r.width && r.left < w / 4 && r.width < w / 2 && r.top < bottom && r.height > h * 0.1)
    .reduce((edge, r) => Math.max(edge, r.right), 0);
  const m = cfg.marginPx;
  return { x: m, y: top + m, w: right - 2 * m, h: bottom - top - 2 * m, clearLeft: leftOverlays + m };
}

/** Closest camera distance along `dir` at which all points fit into `area`. */
function solve(points, center, dir, area, screenHeight) {
  const focal = screenHeight / 2 / Math.tan(rad(camera.fov) / 2);
  const side = new THREE.Vector3(0, 1, 0).cross(dir).normalize();
  const up = dir.clone().cross(side);
  const local = points.map((p) => {
    const v = p.clone().sub(center);
    return [v.dot(side), v.dot(up), v.dot(dir)];
  });
  const extent = (distance) => {
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const [x, y, z] of local) {
      const depth = distance - z;
      if (depth <= camera.near) return null;
      const sx = (focal * x) / depth;
      const sy = (-focal * y) / depth;
      x0 = Math.min(x0, sx); x1 = Math.max(x1, sx);
      y0 = Math.min(y0, sy); y1 = Math.max(y1, sy);
    }
    return { x0, x1, y0, y1 };
  };
  let lo = 0;
  let hi = cfg.searchMaxDistance;
  for (let i = 0; i < 30; i++) {
    const mid = (lo + hi) / 2;
    const e = extent(mid);
    if (e && e.x1 - e.x0 <= area.w && e.y1 - e.y0 <= area.h) hi = mid;
    else lo = mid;
  }
  return { distance: hi, extent: extent(hi), dir };
}

function direction(azimuthDeg, elevationDeg) {
  const az = rad(azimuthDeg);
  const el = rad(elevationDeg);
  return new THREE.Vector3(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el));
}

/** Viewing directions to try: a search range on upright screens, else the preset's own. */
function candidates(preset, portrait) {
  if (portrait && preset.portraitSearch) {
    const { azimuthDeg, elevationDeg, stepDeg } = cfg.portrait;
    const list = [];
    for (let az = azimuthDeg[0]; az <= azimuthDeg[1]; az += stepDeg) {
      for (let el = elevationDeg[0]; el <= elevationDeg[1]; el += stepDeg) list.push(direction(az, el));
    }
    return list;
  }
  return [new THREE.Vector3().fromArray(preset.position).sub(new THREE.Vector3().fromArray(preset.target)).normalize()];
}

function setDepthRange(distance) {
  const extra = Math.max(0, distance - cfg.referenceDistance);
  controls.maxDistance = Math.max(view.camera.maxDistance, distance * cfg.maxDistanceFactor);
  camera.far = Math.max(view.camera.far, controls.maxDistance + cfg.farPadding);
  scene.fog.near = appearance.scene.fogNear + extra;
  scene.fog.far = appearance.scene.fogFar + extra;
}

let fitted = null; // { key, landscape, position, target } of the last auto-fit

function fit(key) {
  const preset = view.presets[key];
  const w = window.innerWidth;
  const h = window.innerHeight;
  const area = freeArea(w, h);
  const points = lathePoints();
  const center = new THREE.Box3().setFromPoints(points).getCenter(new THREE.Vector3());

  let best = null;
  for (const dir of candidates(preset, h > w)) {
    const found = solve(points, center, dir, area, h);
    if (!best || found.distance < best.distance) best = found;
  }

  // Shift the picture (not the orbit pivot) into the middle of the free area
  const { x0, x1, y0, y1 } = best.extent;
  // Spare width is used to move clear of the buttons on the left, never shrinking the lathe
  const half = (x1 - x0) / 2;
  const centerX = Math.min(Math.max(area.x + area.w / 2, area.clearLeft + half), area.x + area.w - half);
  camera.setViewOffset(w, h,
    w / 2 - centerX + (x0 + x1) / 2,
    h / 2 - (area.y + area.h / 2) + (y0 + y1) / 2,
    w, h);
  setDepthRange(best.distance);
  controls.target.copy(center);
  camera.position.copy(center).addScaledVector(best.dir, best.distance);
  camera.updateProjectionMatrix();
  controls.update();
  fitted = { key, landscape: w >= h, position: camera.position.clone(), target: controls.target.clone() };
}

let presetKey = view.camera.startPreset;   // the last preset applied, for remembering
let follow = null;   // Work view: { dir, distance, anchor, easing } while the camera follows the tool tip
let dragging = false; // a pointer is down on the 3D view: the camera holds still

const viewButton = () => document.getElementById('btn-view');
controls.domElement.addEventListener('pointerdown', () => { dragging = true; });
const released = () => {
  if (dragging && follow) follow.easing = true;   // catch up to the tool gently, not in one jump
  dragging = false;
};
window.addEventListener('pointerup', released);
window.addEventListener('pointercancel', released);

/** Applies a view.json camera preset; presets with "fit": true frame the whole lathe. */
export function applyPreset(key) {
  const preset = view.presets[key];
  presetKey = key;
  beforeZoom = null;   // a chosen view is not undone by leaveTool when a zoomed run ends
  if (viewButton()) viewButton().textContent = preset.label;
  if (preset.follow) {
    fitted = null;
    camera.clearViewOffset();
    const dir = new THREE.Vector3().fromArray(preset.position).sub(new THREE.Vector3().fromArray(preset.target));
    follow = { dir: dir.normalize(), distance: view.workView.distance, anchor: null, easing: false };
    return followWork();
  }
  follow = null;
  if (preset.fit) return fit(key);
  fitted = null;
  camera.clearViewOffset();
  camera.position.fromArray(preset.position);
  controls.target.fromArray(preset.target);
  controls.update();
}

/**
 * Work view, once a frame after the machine has moved: the camera and orbit target move
 * with the tool tip, so the angle and distance the user chose are kept. Holds still while
 * a pointer is down. After a drag the camera eases back to the tool (view.json workView.catchUp).
 */
export function followWork() {
  if (!follow) return;
  // Aim at the spindle axis under the tool: the cut is about one radius above it, near the middle of the screen
  const tool = mountedToolGroup.getWorldPosition(new THREE.Vector3());
  const tip = new THREE.Vector3(tool.x, SPINDLE_Y, 0);
  if (!follow.anchor) {
    controls.target.copy(tip);
    camera.position.copy(tip).addScaledVector(follow.dir, follow.distance);
    controls.update();
    follow.anchor = tip;
    return;
  }
  if (dragging) return;
  const gap = tip.clone().sub(follow.anchor);
  if (gap.lengthSq() < 1e-8) { follow.easing = false; return; }
  const step = follow.easing ? gap.clone().multiplyScalar(view.workView.catchUp) : gap;
  if (follow.easing && gap.lengthSq() < 1e-4) follow.easing = false;   // close enough: follow exactly
  follow.anchor.add(step);
  controls.target.add(step);
  camera.position.add(step);
}

/** The View button in the float bar: the next view in view.workView.cycle. */
export function cycleView() {
  const list = view.workView.cycle;
  applyPreset(list[(list.indexOf(presetKey) + 1) % list.length]);
  rememberView();
}

const isUntouched = () => !!fitted
  && camera.position.distanceTo(fitted.position) < cfg.untouchedTolerance
  && controls.target.distanceTo(fitted.target) < cfg.untouchedTolerance;

let beforeZoom = null; // camera and target from before focusTool, for leaveTool

/**
 * Moves the orbit target onto the tool tip and the camera in to `distance`, keeping its angle.
 * The machine moves in the next frame, so the tip is read then.
 */
export function focusTool(distance) {
  if (follow) return; // Work view already follows the tool
  if (!beforeZoom) beforeZoom = { position: camera.position.clone(), target: controls.target.clone() };
  const dir = camera.position.clone().sub(controls.target).normalize();
  requestAnimationFrame(() => {
    if (follow) return;
    const tip = mountedToolGroup.getWorldPosition(new THREE.Vector3());
    controls.target.copy(tip);
    camera.position.copy(tip).addScaledVector(dir, distance);
    fitted = null;
    controls.update();
  });
}

/** Puts the camera back where focusTool found it. */
export function leaveTool() {
  if (!beforeZoom) return;
  camera.position.copy(beforeZoom.position);
  controls.target.copy(beforeZoom.target);
  beforeZoom = null;
  fitted = null;
  controls.update();
}

/** Re-fits after a rotation, or after a resize if the camera was not moved by hand. */
export function refitOnResize() {
  if (!fitted) return;
  const rotated = fitted.landscape !== (window.innerWidth >= window.innerHeight);
  if (rotated || isUntouched()) fit(fitted.key);
}

// The camera is remembered across reloads (localStorage). A camera left at a fitted
// preset is stored as the preset only, so it still refits to a new screen size.
const VIEW_KEY = 'latheSim.view';
export function rememberView() {
  if (leaving.resetting) return;   // a reset is reloading the page: keep it cleared
  const data = { preset: presetKey, landscape: window.innerWidth >= window.innerHeight };
  if (!follow && !isUntouched()) {   // the Work view keeps only its preset: the tool may be elsewhere next time
    data.position = camera.position.toArray();
    data.target = controls.target.toArray();
  }
  try { localStorage.setItem(VIEW_KEY, JSON.stringify(data)); } catch { /* not kept after a reload */ }
}
controls.addEventListener('end', rememberView);
// Also when the page is left: the view may still be settling (damping) after a drag
window.addEventListener('pagehide', rememberView);
document.addEventListener('visibilitychange', () => { if (document.hidden) rememberView(); });

/** The start view: the remembered preset and camera if the screen is still the same shape. */
export function restoreView() {
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem(VIEW_KEY)); } catch { /* storage blocked */ }
  const known = (key) => typeof key === 'string' && !!view.presets[key];
  const numbers = (v) => Array.isArray(v) && v.length === 3 && v.every(Number.isFinite);
  applyPreset(known(saved?.preset) ? saved.preset : view.camera.startPreset);
  if (!follow && saved?.landscape === (window.innerWidth >= window.innerHeight) && numbers(saved.position) && numbers(saved.target)) {
    camera.position.fromArray(saved.position);
    controls.target.fromArray(saved.target);
    controls.update();
  }
}
