// Digital caliper: tap the workpiece (3D or PiP) to read the local size. A second tap
// gives the length between the two points. A tap snaps to a nearby step or groove;
// the arrow buttons move the last point one slice. Texts and snap distance: config/ui.json "measure".
import * as THREE from 'three';
import { CONFIG } from '../config.js';
import { CHUCK_FACE_X, SPINDLE_Y, roundSegments } from '../constants.js';
import { state, stock } from '../state.js';
import { canvas, camera, scene, pipCam } from '../scene/renderer.js';
import { workpieceMesh } from '../workpiece/mesh.js';
import { profileRadii, innerRadii, solidIntervals, sliceIndexAt, getSliceSpacing,
  isMilled, radiusAt, partAngleFacingTool } from '../workpiece/profile.js';
import { allCorners } from '../modules/outline.js';
import { pipFrame } from './carve.js';
import { cDisplayAngle } from '../sim/live.js';
import { endViewSlice } from '../ui/pip.js';
import { openDrawer } from '../ui/drawer.js';

const cfg = CONFIG.ui.measure;
const panel = document.getElementById('measure-panel');
const text = document.getElementById('measure-text');
const button = document.getElementById('btn-measure');
const raycaster = new THREE.Raycaster();
const ringFor = (color) => {
  const ring = new THREE.Mesh(
    new THREE.TorusGeometry(1, 0.05, 6, roundSegments(48)).rotateY(Math.PI / 2),
    new THREE.MeshBasicMaterial({ color, depthTest: false, transparent: true })
  );
  ring.visible = false;
  ring.userData.photoHide = true;   // not in a photo
  scene.add(ring);
  return ring;
};
const rings = [ringFor('#22d3ee'), ringFor('#f472b6')];   // point A, point B
const LABELS = [cfg.pointA, cfg.pointB];
let points = [];   // local X of each point, in cm: one, or two for a length

const mm = (cm) => (cm * 10).toFixed(1);

/**
 * Slice of a tap. A corner within snapMm takes the tap: a step lies between the corner and the
 * slice after it, so a tap on the right of the corner takes the slice after it, and a tap on the
 * left takes the corner. The chuck face and the right end are not moved.
 */
function snapSlice(i) {
  const spacing = getSliceSpacing();
  const reach = (cfg.snapMm / 10) / spacing;
  let best = null;
  let gap = reach + 1;
  for (const c of allCorners(profileRadii, innerRadii, stock.end, cfg.edgeSlope, spacing)) {
    const d = Math.abs(c - i);
    if (d <= reach && d < gap) { best = c; gap = d; }
  }
  if (best === null) return i;
  return best > 0 && best < stock.end && i > best ? best + 1 : best;
}

/** Lines of the readout for one point on the part: size, bore, undercuts, position. */
function detail(i) {
  const x = i * getSliceSpacing();
  const ro = profileRadii[i];
  const ri = innerRadii[i];
  const lines = [`Ø ${(ro * 20).toFixed(2)} mm`];
  if (ri > 0) lines.push(`Bore Ø ${(ri * 20).toFixed(2)}  Wall ${((ro - ri) * 10).toFixed(2)}`);
  const solid = solidIntervals(i);
  for (let k = 1; k < solid.length; k++) {   // empty rings under the skin
    lines.push(`Undercut Ø ${(solid[k - 1][1] * 20).toFixed(2)} to ${(solid[k][0] * 20).toFixed(2)}`);
  }
  if (isMilled(i) || state.live.cutter) {
    // The side of the part that faces the tool now, and the side opposite it
    const deg = partAngleFacingTool((workpieceMesh.rotation.x * 180) / Math.PI);
    const near = radiusAt(i, deg) * 10;
    const far = radiusAt(i, deg + 180) * 10;
    lines.push(`At C ${cDisplayAngle().toFixed(1)}°: R ${near.toFixed(2)}`, `Across   ${(near + far).toFixed(2)}`);
  }
  lines.push(`From chuck face ${mm(x)}`, `From right end  ${mm(stock.len - x)}`);
  return lines;
}

/** Puts the rings on the points, and writes the readout. */
export function updateMeasure() {
  if (!points.length) return;
  const slices = points.map((x) => sliceIndexAt(CHUCK_FACE_X + x));
  points.forEach((x, k) => {
    const i = slices[k];
    rings[k].visible = i >= 0;
    if (i < 0) return;
    rings[k].position.set(CHUCK_FACE_X + x, SPINDLE_Y, 0);
    rings[k].scale.set(1, profileRadii[i] + 0.04, profileRadii[i] + 0.04);
  });
  const last = points.length - 1;
  let lines;
  if (points.length === 1) {
    lines = slices[0] < 0 ? [cfg.prompt] : detail(slices[0]);
  } else {
    lines = [];
    if (slices.every((i) => i >= 0)) lines.push(`${cfg.length} ${(Math.abs(points[1] - points[0]) * 10).toFixed(2)} mm`);
    points.forEach((x, k) => {
      const i = slices[k];
      lines.push(i < 0 ? `${LABELS[k]}  off the part` : `${LABELS[k]}  Ø ${(profileRadii[i] * 20).toFixed(2)} mm`);
    });
    if (slices[last] >= 0) lines.push(...detail(slices[last]).slice(1));
  }
  const s = lines.join('\n');
  if (text.textContent !== s) text.textContent = s;
  rings.forEach((r, k) => { if (k >= points.length) r.visible = false; });
}

/** Moves the last point one slice toward the chuck (-1) or the right end (+1). */
function nudge(step) {
  if (!points.length) return;
  const last = points.length - 1;
  const spacing = getSliceSpacing();
  const i = Math.round(points[last] / spacing) + step;
  points[last] = Math.max(0, Math.min(stock.end, i)) * spacing;
  updateMeasure();
}

/** A tap at local X (cm): the first point, or the second point of a length; a third tap starts again. */
export function measureAt(localX) {
  if (sliceIndexAt(CHUCK_FACE_X + localX) < 0) return;   // off the part: not a point
  const spacing = getSliceSpacing();
  const at = snapSlice(Math.round(localX / spacing)) * spacing;
  points = points.filter((x) => sliceIndexAt(CHUCK_FACE_X + x) >= 0);   // part cut off since
  if (points.length === 2) points = [];
  points.push(at);
  updateMeasure();
}

export function setMeasuring(on) {
  state.measuring = on;
  if (on) openDrawer(false);   // measuring taps the part: the menu must not cover it
  button.classList.toggle('active', on);
  panel.hidden = !on;
  if (on) text.textContent = cfg.prompt;
  else {
    points = [];
    rings.forEach((r) => { r.visible = false; });
  }
}
button.addEventListener('click', () => setMeasuring(!state.measuring));
button.title = cfg.buttonTitle;
const arrows = { 'measure-left': [-1, cfg.left], 'measure-right': [1, cfg.right] };
for (const [id, [step, label]] of Object.entries(arrows)) {
  const b = document.getElementById(id);
  b.title = label;
  b.setAttribute('aria-label', label);
  b.addEventListener('click', () => nudge(step));
}

let down = null;
const start = (e) => { down = { x: e.clientX, y: e.clientY }; };
const tapped = (e) => state.measuring && down && Math.hypot(e.clientX - down.x, e.clientY - down.y) < 8;
canvas.addEventListener('pointerdown', start);
pipFrame.addEventListener('pointerdown', start);

canvas.addEventListener('pointerup', (e) => {
  if (!tapped(e)) return;
  const rect = canvas.getBoundingClientRect();
  raycaster.setFromCamera(new THREE.Vector2(
    ((e.clientX - rect.left) / rect.width) * 2 - 1,
    -((e.clientY - rect.top) / rect.height) * 2 + 1
  ), camera);
  workpieceMesh.geometry.computeBoundingSphere();
  const hit = raycaster.intersectObject(workpieceMesh)[0];
  if (hit) measureAt(hit.point.x - CHUCK_FACE_X);
});
pipFrame.addEventListener('pointerup', (e) => {
  if (!tapped(e) || e.target.closest('button')) return;   // the top view's own buttons are not taps
  const rect = pipFrame.getBoundingClientRect();
  const slice = endViewSlice();                       // the end view has one slice only
  if (slice !== null) return measureAt(slice * getSliceSpacing());
  const nx = ((e.clientX - rect.left) / rect.width) * 2 - 1;
  measureAt(pipCam.position.x + nx * (pipCam.right - pipCam.left) * 0.5 - CHUCK_FACE_X);
});
