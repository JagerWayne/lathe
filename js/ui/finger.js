// Finger control for the hand tools: the card's switches, where a finger aims, and the tip marker.
import * as THREE from 'three';
import { CONFIG } from '../config.js';
import { SPINDLE_Y } from '../constants.js';
import { state } from '../state.js';
import { canvas, camera, pipCam } from '../scene/renderer.js';
import { keepSetting } from '../project/keep.js';
import { aimGap, aimPoint, aimDepth } from '../modules/finger.js';

const $ = (id) => document.getElementById(id);
const marker = $('finger-tip');
const point = new THREE.Vector3();
let start = { x: 0, y: 0 };
let lockedZ = null;      // the depth kept by Straight, set by the stroke's first point
let view = canvas;       // the view the finger is on
let frame = 0;

/** True while the stroke under way is on the top view. */
export const strokeOnPip = () => state.isManualDragging && view !== canvas;

/** Where the tool is aimed for this pointer event, as [clientX, clientY]. */
export function fingerAim(e) {
  if (e.type === 'pointerdown') {
    start = { x: e.clientX, y: e.clientY };
    lockedZ = null;
    view = e.currentTarget;
    if (e.pointerType === 'touch' && !frame) frame = requestAnimationFrame(drawMarker);
  }
  const small = view === canvas ? Infinity : view.getBoundingClientRect().height;
  return aimPoint(start, e.clientX, e.clientY, state.fineMove,
    aimGap(e.pointerType, state.fingerOffset, state.fingerGapPx, small));
}

/** The tool's radius for the aimed radius z. */
export function fingerDepth(z) {
  const depth = aimDepth(z, state.straightLock ? lockedZ : null, state.stopDiaMm);
  lockedZ ??= depth;
  return depth;
}

/** Marks the tool tip itself, which Fine, Straight and the limits can hold away from the aim. */
function drawMarker() {
  if (!state.isManualDragging) {
    frame = 0;
    marker.hidden = true;
    return;
  }
  const rect = view.getBoundingClientRect();
  let x;
  let y;
  if (view === canvas) {
    point.set(state.manualWorldX, SPINDLE_Y, state.manualWorldZ).project(camera);
    x = (point.x + 1) / 2;
    y = (1 - point.y) / 2;
  } else {
    x = (state.manualWorldX - pipCam.position.x) / (pipCam.right - pipCam.left) + 0.5;
    y = (state.manualWorldZ - pipCam.position.z) / (pipCam.top - pipCam.bottom) + 0.5;
  }
  marker.hidden = x < 0 || x > 1 || y < 0 || y > 1;
  marker.style.transform = `translate(${rect.left + x * rect.width}px, ${rect.top + y * rect.height}px)`;
  frame = requestAnimationFrame(drawMarker);
}

// ---- The switches in the Hand Tools card ---------------------------------------
const text = CONFIG.ui.text.finger;
const keep = (key, value) => {
  state[key] = value;
  keepSetting(key, value);
};
for (const [id, key] of [['btn-finger-offset', 'fingerOffset'], ['btn-finger-fine', 'fineMove'], ['btn-finger-straight', 'straightLock']]) {
  const button = $(id);
  const show = () => {
    button.classList.toggle('active', state[key]);
    button.setAttribute('aria-pressed', state[key]);
  };
  button.textContent = text[key];
  button.addEventListener('click', () => { keep(key, !state[key]); show(); });
  show();
}

const gap = $('rng-finger-gap');
const showGap = () => { $('val-finger-gap').textContent = `${state.fingerGapPx} px`; };
$('lbl-finger-gap').textContent = text.gap;
gap.setAttribute('aria-label', text.gap);
gap.value = state.fingerGapPx;
gap.addEventListener('input', () => { keep('fingerGapPx', Number(gap.value)); showGap(); });
showGap();

const stopDia = $('inp-stop-dia');
$('lbl-stop-dia').textContent = text.stopDia;
stopDia.placeholder = text.stopOff;
stopDia.value = state.stopDiaMm || '';
stopDia.addEventListener('input', () => keep('stopDiaMm', Math.max(0, Number(stopDia.value) || 0)));
