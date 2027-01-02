// Top-down picture-in-picture render and its 2D overlay.
import * as THREE from 'three';
import { CONFIG } from '../config.js';
import { quality } from '../scene/quality.js';
import { SPINDLE_Y, CHUCK_FACE_X } from '../constants.js';
import { state, stock, getToolWorldX } from '../state.js';
import { renderer, scene, pipCam } from '../scene/renderer.js';
import { pipFrame } from '../input/carve.js';
import {
  profileRadii, innerRadii, sliceIndexAt, solidIntervals, angleIndex, getSliceSpacing
} from '../workpiece/profile.js';
import { workpieceMesh } from '../workpiece/mesh.js';
import { getDrill, getTailTipWorldX } from '../machine/tailstock.js';
import { getMountedToolSpec, getChiselSpec } from '../sim/tools.js';
import { cDisplayAngle } from '../sim/live.js';
import { drawBlueprintOverlay } from '../project/blueprint.js';
import { zoomView } from './pip-zoom.js';
import { strokeOnPip } from './finger.js';

const style = CONFIG.view.pip;
const pipHudCanvas = document.getElementById('pip-hud');
const pipCtx = pipHudCanvas.getContext('2d');
const badge = pipFrame.querySelector('.pip-badge');

/** The slice the end view shows: the one under the live cutter, or null without one. */
export function endViewSlice() {
  if (!state.live.cutter) return null;
  const i = Math.round((getToolWorldX() - CHUCK_FACE_X) / getSliceSpacing());
  return Math.min(stock.end, Math.max(0, i));
}

/** Sizes the overlay canvas to the frame and leaves the context scaled to CSS pixels. */
function beginOverlay(rect) {
  const dpr = renderer.getPixelRatio();
  const cw = Math.round(rect.width * dpr);
  const ch = Math.round(rect.height * dpr);
  if (pipHudCanvas.width !== cw || pipHudCanvas.height !== ch) {
    pipHudCanvas.width = cw;
    pipHudCanvas.height = ch;
  }
  pipCtx.save();
  pipCtx.scale(dpr, dpr);
  pipCtx.clearRect(0, 0, rect.width, rect.height);
}

function footer(rect, text) {
  pipCtx.fillStyle = style.footerColor;
  pipCtx.fillRect(0, rect.height - 22, rect.width, 22);
  pipCtx.fillStyle = style.textColor;
  // A bore adds text: shrink the font so the whole line fits the frame
  pipCtx.font = '700 10px ui-monospace, Menlo, monospace';
  const size = Math.min(10, (10 * (rect.width - 12)) / pipCtx.measureText(text).width);
  pipCtx.font = `700 ${size}px ui-monospace, Menlo, monospace`;
  pipCtx.fillText(text, 6, rect.height - 8);
}

// The live cutter seen from the chuck end, in cm: h is the tip's distance from the axis
function drawCutter(X, Y, s, h) {
  const { type, size } = state.live.cutter;
  const poly = (points) => {
    pipCtx.beginPath();
    points.forEach(([z, y], k) => pipCtx[k ? 'lineTo' : 'moveTo'](X(z), Y(y)));
    pipCtx.closePath();
    pipCtx.fill();
    pipCtx.stroke();
  };
  pipCtx.fillStyle = style.toolColor;
  pipCtx.strokeStyle = style.textColor;
  pipCtx.lineWidth = 1;
  pipCtx.globalAlpha = 0.65;
  if (type === 'gear') {
    const m = size.module / 10;
    const tip = 0.5 * m;                                 // half widths of the tooth form
    const root = 1.05 * m;
    const depth = 2.25 * m;
    poly([[h, -tip], [h + depth, -root], [h + depth, -2 * m], [h + 5, -2 * m],
      [h + 5, 2 * m], [h + depth, 2 * m], [h + depth, root], [h, tip]]);
  } else if (type.endsWith('Axial')) {
    pipCtx.beginPath();
    pipCtx.arc(X(h), Y(0), (size / 20) * s, 0, Math.PI * 2);
    pipCtx.fill();
    pipCtx.stroke();
  } else {
    const r = size / 20;
    const point = type.startsWith('drill') ? r * 0.6 : 0;
    poly([[h, 0], [h + point, -r], [h + 6, -r], [h + 6, r], [h + point, r]]);
  }
  pipCtx.globalAlpha = 1;
}

function drawEndView(rect) {
  const i = endViewSlice();
  const x = CHUCK_FACE_X + i * getSliceSpacing();
  const off = Math.abs(getToolWorldX() - x) > getSliceSpacing();
  beginOverlay(rect);
  pipCtx.fillStyle = '#10141c';
  pipCtx.fillRect(0, 0, rect.width, rect.height);
  const R = Math.max(0.2, stock.dia / 2);
  const fit = Math.min((rect.height - 34) / (2.3 * R), rect.width / (3.2 * R));
  const bx = rect.width * 0.4;
  const by = (rect.height - 22) / 2 + 4;
  const zoom = zoomView('end', bx + state.carriageZ * fit, by, rect.width, rect.height);
  const s = fit * zoom.k;
  const cx = bx * zoom.k + zoom.x;
  const cy = by * zoom.k + zoom.y;
  const X = (z) => cx + z * s;
  const Y = (y) => cy - y * s;
  const turn = workpieceMesh.rotation.x;

  pipCtx.beginPath();
  const step = Math.PI / 180;
  // Neighbouring degrees with the same material are drawn as one sector
  let d = 0;
  let ahead = solidIntervals(i, angleIndex(0.5));
  while (d < 360) {
    const parts = ahead;
    const key = String(parts);
    let end = d + 1;
    while (end < 360 && String(ahead = solidIntervals(i, angleIndex(end + 0.5))) === key) end++;
    // Part angle d sits at d + spindle angle, measured from up towards the tool
    const from = d * step + turn - Math.PI / 2;
    const to = from + step * (end - d + 0.15);     // a little overlap hides the seams
    d = end;
    for (const [lo, hi] of parts) {
      pipCtx.moveTo(cx + Math.cos(from) * hi * s, cy + Math.sin(from) * hi * s);
      pipCtx.arc(cx, cy, hi * s, from, to);
      pipCtx.lineTo(cx + Math.cos(to) * lo * s, cy + Math.sin(to) * lo * s);
      pipCtx.arc(cx, cy, lo * s, to, from, true);
      pipCtx.closePath();
    }
  }
  pipCtx.fillStyle = off ? '#475569' : '#9fb3c8';
  pipCtx.fill();

  pipCtx.strokeStyle = style.centerlineColor;
  pipCtx.setLineDash([5, 4]);
  pipCtx.beginPath();
  pipCtx.moveTo(0, cy); pipCtx.lineTo(rect.width, cy);
  pipCtx.moveTo(cx, 0); pipCtx.lineTo(cx, rect.height);
  pipCtx.stroke();
  pipCtx.setLineDash([]);
  drawCutter(X, Y, s, state.carriageZ);
  footer(rect, `${off ? 'Off the part ' : ''}X Ø${(state.carriageZ * 20).toFixed(2)}  C ${cDisplayAngle().toFixed(1)}°`);
  pipCtx.restore();
}


// Below full rate the 3D view is drawn into a texture every few frames and that is
// copied to the screen every frame, which costs one triangle pair instead of the scene
let target = null;
let age = Infinity;
let shown = '';
const blit = new THREE.Scene();
const blitMaterial = new THREE.MeshBasicMaterial({ fog: false, depthTest: false, depthWrite: false });
blit.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), blitMaterial));
const blitCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

function targetFor(width, height) {
  const ratio = renderer.getPixelRatio();
  const w = Math.max(1, Math.round(width * ratio));
  const h = Math.max(1, Math.round(height * ratio));
  const { samples } = quality;
  if (target && (target.width !== w || target.height !== h || target.samples !== samples)) {
    target.dispose();
    target = null;
  }
  if (!target) {
    target = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, samples });
    blitMaterial.map = target.texture;
    age = Infinity;
  }
  return target;
}

let held = null;   // the tool when a stroke on the top view began

export function renderPiP() {
  if (state.pipMode === 'off') return;
  const rect = pipFrame.getBoundingClientRect();
  if (rect.width < 10 || rect.height < 10) return;

  const end = !!state.live.cutter;
  const name = end ? 'END VIEW' : 'TOP VIEW';
  if (badge.textContent !== name) badge.textContent = name;
  // A new frame size, pipe mode or zoom redraws at once
  const layout = `${name} ${rect.left} ${rect.top} ${rect.width} ${rect.height} ${state.pipMode} ${renderer.getPixelRatio()}`;
  const every = quality.pipEvery;
  const stale = ++age >= every || layout !== shown;
  if (stale) {
    age = 0;
    shown = layout;
  }
  if (end) {
    if (stale) drawEndView(rect);
    return;
  }
  const buffer = every > 1 ? targetFor(rect.width, rect.height) : null;
  if (!stale && buffer) return show(rect, buffer);

  // The view holds still during a stroke on it, so the tool stays where the finger aims it.
  // Taken only on drawn frames, so it always matches what the camera shows.
  const manual = state.carvingMode === 'manual';
  if (!held || !(manual && strokeOnPip())) {
    held = { x: manual ? state.manualWorldX : getToolWorldX(), z: manual ? state.manualWorldZ : state.carriageZ };
  }

  const focusX = manual ? state.manualWorldX : getToolWorldX();
  const activeZ = manual ? state.manualWorldZ : state.carriageZ;
  const halfH = state.pipMode === 'split' ? style.splitHalfHeight : style.halfHeight;
  const halfW = halfH * (rect.width / rect.height);
  // Slide the view so the tip stays clear of the footer on large stock
  const focusZ = Math.max(style.focusZ, held.z - halfH * 0.2);

  // Zoom moves and shrinks the camera window, so the 3D view stays sharp and the
  // carving and caliper taps, which read the camera, follow it
  const pxPerCm = rect.height / (halfH * 2);
  const zoom = zoomView('top', rect.width / 2, (held.z - focusZ) * pxPerCm + rect.height / 2,
    rect.width, rect.height);
  const viewX = held.x + ((rect.width / 2 - zoom.x) / zoom.k - rect.width / 2) / pxPerCm;
  const viewZ = focusZ + ((rect.height / 2 - zoom.y) / zoom.k - rect.height / 2) / pxPerCm;
  const viewW = halfW / zoom.k;
  const viewH = halfH / zoom.k;

  pipCam.left = -viewW;
  pipCam.right = viewW;
  pipCam.top = viewH;
  pipCam.bottom = -viewH;
  pipCam.position.set(viewX, style.cameraHeight, viewZ);
  pipCam.lookAt(viewX, SPINDLE_Y, viewZ);
  pipCam.updateProjectionMatrix();

  if (buffer) {
    renderer.setRenderTarget(buffer);
    renderer.clear();
    renderer.render(scene, pipCam);
    renderer.setRenderTarget(null);
  }
  show(rect, buffer);

  // 2D overlay: ruler, centerline, blueprint, tool outline and readout
  beginOverlay(rect);

  const toX = (wx) => (wx - (viewX - viewW)) * (rect.width / (viewW * 2));
  const toY = (wz) => (wz - (viewZ - viewH)) * (rect.height / (viewH * 2));

  pipCtx.strokeStyle = style.gridColor;
  pipCtx.lineWidth = 1;
  for (let gx = Math.floor(viewX - viewW); gx <= Math.ceil(viewX + viewW); gx++) {
    pipCtx.beginPath();
    pipCtx.moveTo(toX(gx), 0);
    pipCtx.lineTo(toX(gx), rect.height);
    pipCtx.stroke();
    pipCtx.fillStyle = style.rulerColor;
    pipCtx.fillRect(toX(gx) - 0.5, rect.height - 30, 1, 8);
  }
  pipCtx.strokeStyle = style.centerlineColor;
  pipCtx.setLineDash([5, 4]);
  pipCtx.beginPath();
  pipCtx.moveTo(0, toY(0));
  pipCtx.lineTo(rect.width, toY(0));
  pipCtx.stroke();
  pipCtx.setLineDash([]);

  drawBlueprintOverlay(pipCtx, toX, toY);

  // Active tool outline, to scale (mm -> cm)
  const shape = (points) => {
    pipCtx.beginPath();
    points.forEach(([x, z], i) => pipCtx[i ? 'lineTo' : 'moveTo'](toX(x), toY(z)));
    pipCtx.closePath();
    pipCtx.fill();
    pipCtx.stroke();
  };
  const tool = manual ? getChiselSpec() : getMountedToolSpec();
  pipCtx.fillStyle = style.toolColor;
  pipCtx.globalAlpha = 0.6;
  pipCtx.strokeStyle = style.textColor;
  shape(tool.outline.map(([x, z]) => [focusX + x / 10, activeZ + z / 10]));
  const drill = getDrill();
  if (drill) {
    const tip = getTailTipWorldX();
    shape(drill.outline.map(([x, r]) => [tip + x / 10, r / 10]));
  }
  pipCtx.globalAlpha = 1;

  const tx = toX(focusX);
  const ty = toY(activeZ);
  pipCtx.strokeStyle = style.crosshairColor;
  pipCtx.lineWidth = 1.25;
  pipCtx.beginPath();
  pipCtx.moveTo(tx - 8, ty); pipCtx.lineTo(tx + 8, ty);
  pipCtx.moveTo(tx, ty - 8); pipCtx.lineTo(tx, ty + 8);
  pipCtx.stroke();

  const i = sliceIndexAt(focusX);
  const r = CONFIG.ui.text.readout;
  const off = i < 0 ? r.off : null;   // a dash when the tool is off the part
  let text = `${r.diameter} ${off ?? (profileRadii[i] * 20).toFixed(1)}`;
  if (i >= 0 && innerRadii[i] > 0) text += `  ${r.bore} ${(innerRadii[i] * 20).toFixed(1)}`;
  text += `  ${r.tool} ${(tool.profile.widthMm).toFixed(tool.profile.widthMm < 10 ? 1 : 0)}  ${r.cutDepth} ${off ?? state.cutDepth.toFixed(2)}`;
  footer(rect, text);
  pipCtx.restore();
}


/** Puts the top view into its frame on the screen: the texture, or the scene itself. */
function show(rect, buffer) {
  const glLeft = Math.round(rect.left);
  const glBottom = Math.round(window.innerHeight - rect.bottom);
  const glWidth = Math.round(rect.width);
  const glHeight = Math.round(rect.height);
  renderer.setScissorTest(true);
  renderer.setViewport(glLeft, glBottom, glWidth, glHeight);
  renderer.setScissor(glLeft, glBottom, glWidth, glHeight);
  renderer.clearDepth();
  if (buffer) renderer.render(blit, blitCamera);
  else renderer.render(scene, pipCam);
  renderer.setScissorTest(false);
}
