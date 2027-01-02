// Wires the top bar and bottom-sheet controls to the machine.
import * as THREE from 'three';
import { CONFIG } from '../config.js';
import { state, stock, dro } from '../state.js';
import { CHUCK_FACE_X } from '../constants.js';
import { events } from '../events.js';
import { applyPreset, rememberView, cycleView } from '../scene/fit.js';
import { updateBlankPreview } from '../scene/preview.js';
import { setWorkLight } from '../machine/lamp.js';
import { updateChuckJaws } from '../machine/spindle.js';
import { rebuildMountedToolVisual } from '../machine/carriage.js';
import { rebuildTailTool } from '../machine/tailstock.js';
import { rebuildChisel } from '../machine/chisel.js';
import { controlPanel } from '../machine/extras.js';
import { buildWorkpieceMesh, setStockMaterial, markWorkpieceDirty, flushWorkpieceGeometry } from '../workpiece/mesh.js';
import { clearPieces } from '../workpiece/offcuts.js';
import { toolDefinition, selectedSize, getMountedToolSpec } from '../sim/tools.js';
import {
  readPose, resolvePose, teleportTo, enforceCollisions, clearCollisionToast, backOff, setCompoundAngle, retractClear
} from '../sim/collision.js';
import { resetCutSweep, cancelManualSweep } from '../sim/cutting.js';
import { stopFeed } from '../sim/feed.js';
import { history, undo, redo, clearHistory } from '../sim/history.js';
import { materialDef, isWood, isMetal } from '../kit.js';
import { setChiselTarget, pipFrame } from '../input/carve.js';
import { getDroPosition, syncSlidersToState, refreshDroLabels } from './dro.js';
import { notify } from './toast.js';
import { confirmCutAway } from './ask.js';
import { keepSetting, readSetups, writeSetups, SETUP_MAX } from '../project/keep.js';
import { lock } from '../sim/machine-control.js';
import { setDivide, applyCLock, removeLiveCutter } from '../sim/live.js';

const { machine, physics, ui, view, tools, materials } = CONFIG;
const { travel } = machine;
const $ = (id) => document.getElementById(id);
const on = (id, fn, type = 'click') => $(id).addEventListener(type, fn);
let recRpm = null;   // recommended [min, max] RPM for the material and stock, or null

// ---- Helpers ----------------------------------------------------------------
function setRange(id, { min, max, step }, value) {
  const el = $(id);
  el.min = min;
  el.max = max;
  if (step !== undefined) el.step = step;
  el.value = value;
}

/** A row of pill buttons with one selected. items: [{ value, label }] */
function chipRow(id, items, current, pick) {
  const row = $(id);
  row.innerHTML = '';
  for (const { value, label } of items) {
    const chip = document.createElement('button');
    chip.className = 'chip' + (value === current ? ' active' : '');
    chip.textContent = label;
    chip.dataset.value = value;
    chip.addEventListener('click', () => {
      pick(value);
      for (const c of row.children) c.classList.toggle('active', c.dataset.value === chip.dataset.value);
    });
    row.appendChild(chip);
  }
}

function toggle(id, isOn, text) {
  $(id).classList.toggle('active', isOn);
  $(id).textContent = text;
}

function buildToolCards(gridId, items, attr, activeKey, pick) {
  const grid = $(gridId);
  for (const item of items) {
    const card = document.createElement('button');
    card.className = 'tool-card' + (item.key === activeKey ? ' active' : '');
    card.dataset[attr] = item.key;
    const name = document.createElement('strong');
    name.textContent = item.name;
    const sub = document.createElement('span');
    sub.textContent = item.subtitle;
    card.append(name, sub);
    card.addEventListener('click', () => {
      for (const c of grid.children) c.classList.toggle('active', c === card);
      pick(item.key);
    });
    grid.appendChild(card);
  }
}

// ---- Spindle ----------------------------------------------------------------
export function updatePowerUI() {
  const running = state.powerOn && !state.estop;
  $('btn-power').textContent = running ? 'Power: ON' : 'Power: OFF';
  $('btn-power').classList.toggle('power-on', running);
  $('btn-estop').classList.toggle('tripped', state.estop);
  $('btn-estop').textContent = state.estop ? 'RESET' : 'STOP';
  controlPanel.userData.setPower(running);
}

export function setPower(wanted) {
  if (wanted && state.spindleMode === 'mill') {
    notify('C axis locked: unlock it to run the spindle');
    return;
  }
  if (wanted && state.interlock && state.guardOpen) {
    notify('Close the chuck guard to start the spindle');
    return;
  }
  if (wanted) state.estop = false;
  state.powerOn = wanted;
  if (!wanted) stopFeed();
  updatePowerUI();
}

export function toggleEstop() {
  state.estop = !state.estop;
  if (state.estop) {
    state.powerOn = false;
    stopFeed();
  }
  updatePowerUI();
}

export function setRpm(rpm) {
  const { minRpm, maxRpm, rpmStep } = physics.spindle;
  state.targetRPM = THREE.MathUtils.clamp(Math.round(rpm / rpmStep) * rpmStep, minRpm, maxRpm);
  $('rng-rpm').value = state.targetRPM;
  const cap = machine.gears[state.gear].maxRpm;
  $('val-rpm').textContent = state.targetRPM > cap ? `${state.targetRPM} RPM (LO: ${cap})` : `${state.targetRPM} RPM`;
  paintSpeedRange();
}

export function setGear(gear) {
  state.gear = gear;
  $('btn-gear').textContent = `Gear: ${machine.gears[gear].label}`;
  controlPanel.userData.setGear(gear);
  setRpm(state.targetRPM);
}
export const toggleGear = () => setGear(state.gear === 'high' ? 'low' : 'high');

on('btn-power', () => setPower(!(state.powerOn && !state.estop)));
on('btn-estop', toggleEstop);
on('btn-gear', toggleGear);
on('btn-dir', () => {
  state.direction *= -1;
  $('btn-dir').textContent = state.direction > 0 ? 'Dir: FWD ↻' : 'Dir: REV ↺';
});
on('rng-rpm', () => setRpm(Number($('rng-rpm').value)), 'input');

// ---- Material, blank and workholding -----------------------------------------
/** Recommended spindle range for the material at the mounted diameter. */
function speedHint() {
  const def = materialDef(state.material);
  const rpm = (vc) => Math.round((vc * 1000) / (Math.PI * stock.dia * 10) / 50) * 50;
  recRpm = [rpm(def.vc[0]), rpm(def.vc[1])];
  $('spindle-rec-label').textContent = `Ø${(stock.dia * 10).toFixed(0)}: ${recRpm[0]}–${recRpm[1]} RPM`;
  paintSpeedRange();
}

export function setMaterial(id) {
  state.material = materialDef(id).id;
  keepSetting('material', state.material);
  events.partChanged();
  $('sel-material').value = state.material;
  setStockMaterial(state.material);
  speedHint();
  buildShapeChips();
}

function buildShapeChips() {
  const items = Object.entries(materials.blankShapes)
    .filter(([key]) => key !== 'liveedge' || isWood(state.material))
    .map(([value, s]) => ({ value, label: s.label }));
  if (!items.some((i) => i.value === state.blankShape)) state.blankShape = 'round';
  chipRow('shape-chips', items, state.blankShape, (shape) => {
    state.blankShape = shape;
    pendingChanged();
  });
}

function pendingChanged() {
  const pending = state.stockDia !== stock.dia || state.stockLen !== stock.blankLen || state.blankShape !== stock.shape;
  $('btn-reset-stock').textContent = pending ? ui.text.newBlankPending : ui.text.newBlank;
  updateBlankPreview(pending);
}

function holderProblem(type, dia) {
  const h = machine.workholding[type];
  if (dia > h.maxStockDia) return `${h.label} holds up to Ø${h.maxStockDia * 10} mm`;
  if (h.woodOnly && !isWood(state.material)) return `${h.label} is for wood`;
  return null;
}

export function setChuckType(type) {
  if (lock.blocked()) { buildChuckChips(); return false; }
  const problem = holderProblem(type, stock.dia);
  if (problem) {
    notify(problem);
    buildChuckChips();
    return false;
  }
  state.chuckType = type;
  updateChuckJaws();
  buildChuckChips();
  retractClear();   // the new holder may reach where the tool is parked
  if (state.carvingMode === 'manual') setChiselTarget(state.manualWorldX, state.manualWorldZ);
  events.partChanged();
  return true;
}

function buildChuckChips() {
  const items = Object.entries(machine.workholding).filter(([k]) => !k.startsWith('_'))
    .map(([value, h]) => ({ value, label: h.label }));
  chipRow('chuck-chips', items, state.chuckType, setChuckType);
  // chipRow marks the clicked chip; re-mark in case the choice was refused
  queueMicrotask(() => {
    for (const c of $('chuck-chips').children) c.classList.toggle('active', c.dataset.value === state.chuckType);
  });
}

/** Mounts a fresh blank and moves the tools to a safe distance. */
export function resetStock() {
  if (lock.blocked()) return;
  if (holderProblem(state.chuckType, state.stockDia)) {
    notify(`${holderProblem(state.chuckType, state.stockDia)}; switched to faceplate`);
    state.chuckType = 'faceplate';
  }
  stopFeed();
  clearPieces();
  buildWorkpieceMesh();
  clearHistory();
  setDivide(0);   // divisions belonged to the old part
  updateChuckJaws();
  buildChuckChips();
  pendingChanged();
  speedHint();
  setRestPosition(state.steadyRest.pos);
  const pose = readPose();
  const { reset } = machine;
  pose.carriageZ = Math.min(travel.crossSlideRadius.max, Math.max(pose.carriageZ, stock.dia * 0.5 + reset.crossSlideClearance));
  pose.tailstockSlide = THREE.MathUtils.clamp(stock.len - reset.tailstockBehindStockEnd,
    travel.tailstockSlide.min, travel.tailstockSlide.max);
  pose.quillExt = state.tailTool === 'live' ? reset.quill : travel.quill.min;
  if (state.tailTool !== 'live') pose.tailstockSlide = travel.tailstockSlide.max;
  // A boring bar waits beyond the end of the new blank
  if (toolDefinition(state.mountedTool).internal) pose.carriageX = Math.min(travel.carriageZ.max, stock.len + 0.5);
  teleportTo(resolvePose(pose));
  if (state.carvingMode === 'manual') setChiselTarget(state.manualWorldX, stock.dia * 0.5 + 1.5);
}

on('sel-material', () => {
  if (lock.blocked()) { $('sel-material').value = state.material; return; }
  const id = $('sel-material').value;
  const h = machine.workholding[state.chuckType];
  setMaterial(id);
  if (h.woodOnly && !isWood(state.material)) setChuckType('faceplate');
  pendingChanged();
}, 'change');
on('rng-stock-dia', () => {
  state.stockDia = Number($('rng-stock-dia').value);
  showStockSize();
  pendingChanged();
}, 'input');
on('rng-stock-len', () => {
  state.stockLen = Number($('rng-stock-len').value);
  showStockSize();
  pendingChanged();
}, 'input');
on('btn-reset-stock', async () => {
  if (lock.blocked() || !(await confirmCutAway())) return;
  resetStock();
});

/** Mounts a fresh blank of the given size (cm) and keeps the sliders in step. */
export function mountBlank(dia, len, material) {
  if (material) setMaterial(material);
  state.blankShape = 'round';
  buildShapeChips();
  for (const [id, key, range, value] of [['dia', 'stockDia', machine.stock.diameter, dia],
    ['len', 'stockLen', machine.stock.length, len]]) {
    state[key] = THREE.MathUtils.clamp(value, range.min, range.max);   // a program may ask for any size
  }
  showStockSize();
  resetStock();
}

function setRestPosition(pos) {
  state.steadyRest.pos = Math.min(pos, Math.max(machine.steadyRest.min, stock.len - 1));
  $('rng-rest').value = state.steadyRest.pos;
  $('val-rest').textContent = `${(state.steadyRest.pos * 10).toFixed(0)} mm`;
}
on('btn-rest', () => {
  if (lock.blocked()) return;
  state.steadyRest.on = !state.steadyRest.on;
  toggle('btn-rest', state.steadyRest.on, `Steady Rest: ${state.steadyRest.on ? 'ON' : 'OFF'}`);
  $('rest-group').hidden = !state.steadyRest.on;
  setRestPosition(state.steadyRest.pos);
  if (state.steadyRest.on) teleportTo(resolvePose(readPose()));
});
on('rng-rest', () => {
  if (lock.blocked()) { $('rng-rest').value = state.steadyRest.pos; return; }
  setRestPosition(Number($('rng-rest').value));
  if (state.collisionEnabled) teleportTo(resolvePose(readPose()));
}, 'input');

// ---- Carriage, cross-slide & tailstock ----------------------------------------
export function requestPose(key, value) {
  requestPoses({ [key]: value });
}
/** Several axes in one move, so the collision walk goes straight from here to there. */
function requestPoses(pose) {
  if (lock.blocked()) return syncSlidersToState();
  Object.assign(state, pose);
  if (!enforceCollisions()) syncSlidersToState();
  else stopFeed();
}
export function nudge(key, delta) {
  const range = { carriageX: travel.carriageZ, carriageZ: travel.crossSlideRadius,
    tailstockSlide: travel.tailstockSlide, quillExt: travel.quill }[key];
  requestPose(key, THREE.MathUtils.clamp(state[key] + delta, range.min, range.max));
}
/** Unit vector [carriageX, carriageZ] of "into the work" along the mounted tool's own axis. */
export function toolAxis() {
  const a = THREE.MathUtils.degToRad(getMountedToolSpec().angle);   // 0 for boring bars
  return [-Math.sin(a), -Math.cos(a)];
}

/** Moves along the tool: cm > 0 goes in. Travel limits shorten both axes alike. */
export function moveAlong(cm) {
  if (state.carvingMode !== 'mounted' || lock.blocked()) return;
  const axis = toolAxis();
  const keys = ['carriageX', 'carriageZ'];
  const ranges = [travel.carriageZ, travel.crossSlideRadius];
  const uses = axis.map((u) => Math.abs(u) > 1e-6);
  if (uses[0] && state.threading.engaged) return notify('Disengage the half-nut first');
  if (state.feed.dir && uses[state.feed.axis === 'z' ? 0 : 1]) stopFeed('Feed stopped');
  let far = Math.abs(cm);
  keys.forEach((key, i) => {
    if (!uses[i]) return;
    const u = axis[i] * Math.sign(cm);
    far = Math.min(far, Math.max(0, ((u > 0 ? ranges[i].max : ranges[i].min) - state[key]) / u));
  });
  if (!far) return;
  requestPoses(Object.fromEntries(keys.map((key, i) => [key,
    uses[i] ? THREE.MathUtils.clamp(state[key] + axis[i] * Math.sign(cm) * far, ranges[i].min, ranges[i].max) : state[key]])));
}

for (const [id, key] of [['rng-carriage', 'carriageX'], ['rng-cross', 'carriageZ'], ['rng-ts-x', 'tailstockSlide'], ['rng-quill', 'quillExt']]) {
  on(id, () => requestPose(key, Number($(id).value)), 'input');
}

let microStep = false;
/** One jog of the DRO. axis: 'carriage' | 'cross', dir: +-1. */
export function jog(axis, dir, micro = microStep) {
  if (state.carvingMode !== 'mounted') return;   // hand tools: the toolpost is hidden
  const mm = dir * (micro ? ui.microStepMm : ui.jogStepMm);
  if (axis === 'carriage') nudge('carriageX', mm / 10);
  else nudge('carriageZ', mm / (dro.diameterMode ? 20 : 10));
}
for (const btn of document.querySelectorAll('.step-btn')) {
  btn.addEventListener('click', () => jog(btn.dataset.jog, Number(btn.dataset.dir)));
}
// Held down, these keep stepping along the tool
for (const btn of document.querySelectorAll('[data-along]')) {
  const step = () => moveAlong((Number(btn.dataset.along) * (microStep ? ui.microStepMm : ui.jogStepMm)) / 10);
  let timer = null;
  const release = () => { clearTimeout(timer); timer = null; };
  const repeat = (wait) => {
    timer = setTimeout(() => { step(); repeat(ui.holdRepeatMs); }, wait);
  };
  btn.addEventListener('pointerdown', (e) => {
    if (e.button) return;
    btn.setPointerCapture(e.pointerId);
    release();
    step();
    repeat(ui.widgets.longPressMs);
  });
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture', 'blur']) btn.addEventListener(type, release);
  btn.addEventListener('contextmenu', (e) => e.preventDefault());
  btn.addEventListener('click', (e) => { if (!e.detail) step(); });   // keyboard
}
on('btn-step', () => {
  microStep = !microStep;
  $('btn-step').textContent = `Step ${microStep ? ui.microStepMm : ui.jogStepMm}`;
  $('btn-step').classList.toggle('active', microStep);
});
on('btn-backoff', () => { if (!lock.blocked()) backOff(); });

// ---- Power feed, threading, compound -----------------------------------------
function updateFeedUI() {
  const z = state.feed.axis === 'z';
  $('btn-feed-axis').textContent = `Axis: ${z ? 'Z' : 'X'}`;
  $('btn-feed-neg').textContent = z ? '◀ Left' : '▲ In';
  $('btn-feed-pos').textContent = z ? 'Right ▶' : '▼ Out';
  for (const b of document.querySelectorAll('[data-feed]')) b.classList.toggle('active', Number(b.dataset.feed) === state.feed.dir);
  const mm = (v, k) => (v === null ? '—' : ((v - (k === 'z' ? dro.zeroZ : dro.zeroX)) * (k === 'x' && dro.diameterMode ? 20 : 10)).toFixed(2));
  $('feed-status').textContent = `Stops  Z ${mm(state.feed.limitZ, 'z')}  X ${mm(state.feed.limitX, 'x')}`;
  // With the C axis locked the same chips feed at a fixed speed, not per turn
  for (const b of $('feed-chips').children) {
    const v = Number(b.dataset.value);
    b.textContent = state.spindleMode === 'mill'
      ? `${Math.round(v * physics.milling.feedMmMinPerRev)} mm/min` : `${v} mm/rev`;
  }
  toggle('btn-halfnut', state.threading.engaged, state.threading.engaged ? 'Disengage Half-Nut' : 'Engage Half-Nut');
  $('btn-undo').disabled = !history.canUndo;
  $('btn-redo').disabled = !history.canRedo;
}
on('btn-feed-axis', () => {
  stopFeed();
  state.feed.axis = state.feed.axis === 'z' ? 'x' : 'z';
  updateFeedUI();
});
for (const b of document.querySelectorAll('[data-feed]')) {
  b.addEventListener('click', () => {
    const dir = Number(b.dataset.feed);
    if (lock.blocked()) return;
    stopFeed();
    if (dir && state.carvingMode !== 'mounted') return notify('Power feed needs the toolpost');
    if (state.spindleMode !== 'mill') {
      if (dir && !(state.powerOn && !state.estop)) notify('Feed starts when the spindle runs');
      if (dir && !state.powerOn) return updateFeedUI();
    }
    state.feed.dir = dir;
    updateFeedUI();
  });
}
for (const [id, axis] of [['btn-limit-z', 'z'], ['btn-limit-x', 'x']]) {
  on(id, () => {
    if (axis === 'z') state.feed.limitZ = state.carriageX;
    else state.feed.limitX = state.carriageZ;
    updateFeedUI();
  });
}
on('btn-limit-clear', () => {
  state.feed.limitZ = state.feed.limitX = null;
  updateFeedUI();
});
on('btn-halfnut', () => {
  if (lock.blocked()) return;
  if (state.threading.engaged) return stopFeed();
  if (state.carvingMode !== 'mounted' || !state.mountedTool.startsWith('thread')) return notify('Mount a 60° thread tool first');
  if (!state.powerOn) return notify('Start the spindle first');
  state.feed.dir = 0;
  state.threading.engaged = true;
  updateFeedUI();
});

on('rng-compound', () => {
  if (lock.blocked()) { $('rng-compound').value = state.compoundAngle; return; }
  $('rng-compound').value = setCompoundAngle(Number($('rng-compound').value));
  $('val-compound').textContent = `${state.compoundAngle}°`;
}, 'input');
for (const b of document.querySelectorAll('[data-compound]')) {
  b.addEventListener('click', () => {
    const a = THREE.MathUtils.degToRad(state.compoundAngle);
    // "Feed in" (-1) goes along the slide in whichever direction approaches the work.
    // At 0 deg the slide lies along the bed, so it goes toward the headstock.
    const flip = state.compoundAngle > 0 ? -1 : 1;
    const d = (flip * Number(b.dataset.compound) * ui.jogStepMm) / 10;
    nudge('carriageX', d * Math.cos(a));
    nudge('carriageZ', -d * Math.sin(a));
  });
}

// ---- Tailstock tooling ---------------------------------------------------------
function setTailTool(key) {
  if (lock.blocked()) return buildTailChips();
  state.tailTool = key;
  if (key !== 'live') {
    // Pull back first so a new bit never appears inside the work
    state.quillExt = travel.quill.min;
    state.tailstockSlide = travel.tailstockSlide.max;
  }
  rebuildTailTool();
  teleportTo(resolvePose(readPose()));
  const def = tools.tailstockTools[key];
  const sizes = def ? def.sizes ?? [def.diaMm] : [];
  chipRow('bit-chips', sizes.map((value) => ({ value, label: `Ø${value}` })), state.drillDia[key] ?? def?.diaMm, (dia) => {
    if (lock.blocked()) return;
    state.drillDia[key] = dia;
    state.quillExt = travel.quill.min;
    state.tailstockSlide = travel.tailstockSlide.max;
    rebuildTailTool();
    teleportTo(resolvePose(readPose()));
  });
}
function buildTailChips() {
  const items = [{ value: 'live', label: 'Live Center' },
    ...Object.entries(tools.tailstockTools).map(([value, t]) => ({ value, label: t.name }))];
  chipRow('tail-chips', items, state.tailTool, setTailTool);
}

// ---- Tools & manual mode -------------------------------------------------------
export function setCarvingMode(mode) {
  if (lock.blocked()) return;
  stopFeed();
  if (mode !== 'mounted') {
    removeLiveCutter();   // as the tool picker does
    state.live.on = false;
  }
  state.carvingMode = mode;
  $('btn-mode-mounted').classList.toggle('active', mode === 'mounted');
  $('btn-mode-manual').classList.toggle('active', mode === 'manual');
  $('mounted-tools-card').style.display = mode === 'mounted' ? 'flex' : 'none';
  $('manual-tools-card').style.display = mode === 'manual' ? 'flex' : 'none';
  $('carve-banner').classList.toggle('visible', mode === 'manual');
  resetCutSweep();
  cancelManualSweep();
  if (mode === 'manual') setChiselTarget(CHUCK_FACE_X + stock.len * 0.5, stock.dia * 0.5 + 1.5);
  else retractClear();
  syncSlidersToState();
}
on('btn-mode-mounted', () => setCarvingMode('mounted'));
on('btn-mode-manual', () => setCarvingMode('manual'));

export function renderToolSizeChips() {
  const def = toolDefinition(state.mountedTool);
  $('size-title').hidden = !def.sizes.length;
  chipRow('tool-size-chips', def.sizes.map((value, i) => ({ value, label: def.labels[i] })), selectedSize(), (size) => {
    if (lock.blocked()) return renderToolSizeChips();
    state.mountedSize[state.mountedTool] = size;
    rebuildMountedToolVisual();
    retractClear();
  });
}
/** Puts an app tool (and size) in the post without moving anything; for programs. */
export function selectTool(key, size) {
  if (size !== null && size !== undefined) state.mountedSize[key] = size;
  state.live.cutter = null;
  state.live.on = false;
  state.mountedTool = key;
  for (const c of $('mounted-tool-grid').children) c.classList.toggle('active', c.dataset.tool === key);
  renderToolSizeChips();
  rebuildMountedToolVisual();
}
/** Squares the tool post (programs assume it). */
export function squareCompound() {
  state.compoundAngle = 0;
  $('rng-compound').value = 0;
  $('val-compound').textContent = '0°';
  rebuildMountedToolVisual();
}
function pickMounted(key) {
  if (lock.blocked()) {
    for (const c of $('mounted-tool-grid').children) c.classList.toggle('active', c.dataset.tool === state.mountedTool);
    return;
  }
  stopFeed();
  const wasLive = !!state.live.cutter;
  state.live.cutter = null;
  state.live.on = false;
  state.mountedTool = key;
  renderToolSizeChips();
  rebuildMountedToolVisual();
  if (wasLive) applyCLock(false);   // the turning screens have no C lock button
  // A different shape may not fit where the last one was
  retractClear();
}
function pickChisel(key) {
  state.manualChisel = key;
  state.chiselWidthMm = THREE.MathUtils.clamp(state.chiselSize[key] ?? tools.manualTools[key].widthMm, physics.chisel.width.min, physics.chisel.width.max);
  $('rng-chisel-w').value = state.chiselWidthMm;
  $('val-chisel-w').textContent = `${state.chiselWidthMm} mm`;
  $('grit-chips').hidden = !tools.manualTools[key].abrasive;
  rebuildChisel();
}
on('rng-chisel-w', () => {
  state.chiselWidthMm = Number($('rng-chisel-w').value);
  state.chiselSize[state.manualChisel] = state.chiselWidthMm;
  $('val-chisel-w').textContent = `${state.chiselWidthMm} mm`;
  rebuildChisel();
}, 'input');
on('rng-chisel-d', () => {
  state.chiselDepthMm = Number($('rng-chisel-d').value);
  $('val-chisel-d').textContent = `${state.chiselDepthMm.toFixed(2)} mm`;
}, 'input');
on('btn-coolant', () => {
  state.coolant = !state.coolant;
  toggle('btn-coolant', state.coolant, `Coolant: ${state.coolant ? 'ON' : 'OFF'}`);
  if (state.coolant && !isMetal(state.material)) notify('Coolant only sprays while the spindle runs');
});

// ---- Safety, light, PiP, camera -------------------------------------------------
on('btn-collision-toggle', () => {
  if (lock.blocked()) return;
  state.collisionEnabled = !state.collisionEnabled;
  toggle('btn-collision-toggle', state.collisionEnabled, `Collision Guard: ${state.collisionEnabled ? 'ON' : 'OFF'}`);
  if (!state.collisionEnabled) clearCollisionToast();
});
function updateGuardUI() {
  toggle('btn-guard', !state.guardOpen, `Chuck Guard: ${state.guardOpen ? 'UP' : 'DOWN'}`);
  toggle('btn-interlock', state.interlock, `Interlock: ${state.interlock ? 'ON' : 'OFF'}`);
}
function guardChanged() {
  if (state.interlock && state.guardOpen && state.powerOn) {
    setPower(false);
    notify('Interlock: spindle stopped');
  }
  updateGuardUI();
}
on('btn-guard', () => { state.guardOpen = !state.guardOpen; guardChanged(); });
on('btn-interlock', () => { state.interlock = !state.interlock; guardChanged(); });

function applyWorkLight() {
  setWorkLight(state.workLightOn);
  const word = state.workLightOn ? 'ON' : 'OFF';
  $('btn-light').classList.toggle('active', state.workLightOn);
  $('btn-light').textContent = `${CONFIG.ui.settings.light}: ${word}`;
  toggle('btn-light-toggle2', state.workLightOn, `Light: ${word}`);
}
for (const id of ['btn-light', 'btn-light-toggle2']) {
  on(id, () => { state.workLightOn = !state.workLightOn; keepSetting('workLight', state.workLightOn); applyWorkLight(); });
}

const pipModes = ['off', 'compact', 'expanded', 'split'];
export function setPiPMode(mode) {
  state.pipMode = mode;
  keepSetting('pipMode', mode);
  pipFrame.classList.remove('hidden', 'expanded', 'split');
  if (mode === 'off') pipFrame.classList.add('hidden');
  if (mode === 'expanded' || mode === 'split') pipFrame.classList.add(mode);
  $('btn-pip').classList.toggle('active', mode !== 'off');
  $('btn-pip').textContent = `${CONFIG.ui.settings.topView}: ${mode === 'off' ? CONFIG.ui.settings.off : CONFIG.ui.settings.on}`;
  for (const b of document.querySelectorAll('[data-pip]')) b.classList.toggle('active', b.dataset.pip === mode);
}
on('btn-pip', () => setPiPMode(state.pipMode === 'off' ? 'compact' : 'off'));
on('btn-pip-cycle', () => {
  const next = pipModes[(pipModes.indexOf(state.pipMode) + 1) % pipModes.length];
  setPiPMode(next === 'off' ? 'compact' : next);
});
for (const b of document.querySelectorAll('[data-pip]')) b.addEventListener('click', () => setPiPMode(b.dataset.pip));

// Text size (View tab): Normal or Large. The CSS for Large is in styles.css (html[data-text]).
// (The html element carries the value too, so the buttons are picked by their tag.)
export function setTextSize(size) {
  state.textSize = size;
  document.documentElement.dataset.text = size;
  keepSetting('textSize', size);
  for (const b of document.querySelectorAll('button[data-text]')) b.classList.toggle('active', b.dataset.text === size);
}
for (const b of document.querySelectorAll('button[data-text]')) b.addEventListener('click', () => setTextSize(b.dataset.text));
setTextSize(state.textSize);
for (const b of document.querySelectorAll('[data-cam]')) {
  b.addEventListener('click', () => { applyPreset(b.dataset.cam); rememberView(); });
}
document.getElementById('btn-view').addEventListener('click', cycleView);

// ---- Undo / redo ------------------------------------------------------------------
function historyStep(fn) {
  if (lock.blocked()) return;
  stopFeed();
  clearPieces();
  if (!fn()) return;
  clearCollisionToast();
  retractClear();
  flushWorkpieceGeometry();
}
export const doUndo = () => historyStep(undo);
export const doRedo = () => historyStep(redo);
on('btn-undo', doUndo);
on('btn-redo', doRedo);

// ---- Simulation -> UI -----------------------------------------------------------
events.poseChanged = syncSlidersToState;
events.notify = notify;
events.machineChanged = () => { updateFeedUI(); updatePowerUI(); };
events.stockChanged = () => {
  markWorkpieceDirty();
  updateFeedUI();
  resetCutSweep();
};

// ---- Stock sizes in mm: typed in the field, or picked from common sizes ------
const mmOf = (cm) => Math.round(cm * 100) / 10;   // cm to mm, to 0.1 mm

/** Shows the stock size in mm in the sliders' fields and the common-size chips. */
export function showStockSize() {
  for (const [id, key] of [['dia', 'stockDia'], ['len', 'stockLen']]) {
    $(`rng-stock-${id}`).value = state[key];
    $(`val-stock-${id}`).value = mmOf(state[key]);
  }
  buildSizePresets();
}

function buildSizePresets() {
  for (const [id, key, cfg] of [['dia', 'stockDia', 'diameter'], ['len', 'stockLen', 'length']]) {
    const range = machine.stock[cfg];
    const items = machine.stock.presetsMm[cfg].map((mm) => ({ value: mm, label: String(mm) }));
    chipRow(`${id}-presets`, items, mmOf(state[key]), (mm) => {
      state[key] = THREE.MathUtils.clamp(mm / 10, range.min, range.max);
      showStockSize();
      pendingChanged();
    });
  }
}

function typeStockSize(id, key, range) {
  on(`val-stock-${id}`, () => {
    const mm = Number($(`val-stock-${id}`).value);
    if (mm > 0) state[key] = THREE.MathUtils.clamp(mm / 10, range.min, range.max);
    showStockSize();
    pendingChanged();
  }, 'change');
}
typeStockSize('dia', 'stockDia', machine.stock.diameter);
typeStockSize('len', 'stockLen', machine.stock.length);

/** The recommended RPM range as fractions [a, b] of the speed lever, or null when there is none. */
export function recRpmFraction() {
  if (!recRpm) return null;
  const { minRpm, maxRpm } = physics.spindle;
  const [lo, hi] = recRpm;
  if (hi <= lo || hi < minRpm || lo > maxRpm) return null;
  const at = (rpm) => THREE.MathUtils.clamp((rpm - minRpm) / (maxRpm - minRpm), 0, 1);
  return [at(lo), at(hi)];
}

/** True when this speed is outside the recommended range. */
export function rpmOutOfRec(rpm) {
  return Boolean(recRpm) && (rpm < recRpm[0] || rpm > recRpm[1]);
}

/** Marks the recommended speed range on the lever, and turns the value amber outside it. */
function paintSpeedRange() {
  const frac = recRpmFraction();
  $('rpm-band').hidden = !frac;
  if (frac) {
    $('rpm-band').style.setProperty('--a', frac[0]);
    $('rpm-band').style.setProperty('--b', frac[1]);
  }
  $('val-rpm').classList.toggle('out-of-range', rpmOutOfRec(state.targetRPM));
}

// ---- Handheld: Cut drags carve, Look drags turn the camera --------------------
function setHandAction(cut) {
  state.handCut = cut;
  $('btn-act-cut').classList.toggle('active', cut);
  $('btn-act-look').classList.toggle('active', !cut);
  $('carve-banner').textContent = cut ? ui.text.handCut : ui.text.handLook;
}
on('btn-act-cut', () => setHandAction(true));
on('btn-act-look', () => setHandAction(false));
$('btn-act-cut').textContent = ui.text.handCutLabel;
$('btn-act-look').textContent = ui.text.handLookLabel;
setHandAction(state.handCut);

// ---- Saved setups: material, blank and holder under a name -----------------
const setupLimits = { materialIds: materials.materials.map((m) => m.id), shapeIds: Object.keys(materials.blankShapes),
  chuckIds: Object.keys(machine.workholding).filter((k) => !k.startsWith('_')),
  dia: machine.stock.diameter, len: machine.stock.length };
const setupText = ui.text.setups;
let setups = readSetups(setupLimits);

function renderSetups() {
  chipRow('setup-chips', setups.map((s) => ({ value: s.name, label: s.name })), null, (name) => {
    $('setup-name').value = name;
    applySetup(name);
  });
  if (!setups.length) {
    const hint = document.createElement('span');
    hint.className = 'hint';
    hint.textContent = setupText.empty;
    $('setup-chips').appendChild(hint);
  }
}

async function applySetup(name) {
  const s = setups.find((x) => x.name === name);
  if (!s || lock.blocked() || !(await confirmCutAway())) return;
  setMaterial(s.material);
  state.blankShape = s.shape;
  buildShapeChips();
  state.chuckType = s.chuck;
  state.stockDia = s.dia;
  state.stockLen = s.len;
  showStockSize();
  resetStock();
}

function saveSetup() {
  const typed = $('setup-name').value.trim();
  const name = (typed || `${materialDef(state.material).label} Ø${mmOf(state.stockDia)} × ${mmOf(state.stockLen)}`).slice(0, 40);
  const entry = { name, material: state.material, shape: state.blankShape, chuck: state.chuckType, dia: state.stockDia, len: state.stockLen };
  setups = [...setups.filter((s) => s.name !== name), entry].slice(-SETUP_MAX);
  writeSetups(setups);
  $('setup-name').value = name;
  renderSetups();
  notify(setupText.saved.replace('{name}', name));
}

function deleteSetup() {
  const name = $('setup-name').value.trim();
  if (!setups.some((s) => s.name === name)) return;
  setups = setups.filter((s) => s.name !== name);
  writeSetups(setups);
  $('setup-name').value = '';
  renderSetups();
  notify(setupText.deleted.replace('{name}', name));
}

on('btn-setup-save', saveSetup);
on('btn-setup-del', deleteSetup);
$('setup-title').textContent = setupText.title;
$('setup-name').placeholder = setupText.namePlaceholder;
$('btn-setup-save').textContent = setupText.save;
$('btn-setup-del').textContent = setupText.delete;
renderSetups();

// ---- Startup -----------------------------------------------------------------------
function build() {
  setRange('rng-rpm', { min: physics.spindle.minRpm, max: physics.spindle.maxRpm, step: physics.spindle.rpmStep }, state.targetRPM);
  setRange('rng-stock-dia', machine.stock.diameter, state.stockDia);
  setRange('rng-stock-len', machine.stock.length, state.stockLen);
  showStockSize();
  setRange('rng-carriage', travel.carriageZ, state.carriageX);
  setRange('rng-cross', travel.crossSlideRadius, state.carriageZ);
  setRange('rng-ts-x', travel.tailstockSlide, state.tailstockSlide);
  setRange('rng-quill', travel.quill, state.quillExt);
  setRange('rng-chisel-w', physics.chisel.width, state.chiselWidthMm);
  setRange('rng-chisel-d', physics.chisel.depth, state.chiselDepthMm);
  setRange('rng-rest', machine.steadyRest, state.steadyRest.pos);
  setRange('rng-compound', { min: tools.compound.minAngle, max: tools.compound.maxAngle, step: 1 }, 0);
  $('val-chisel-d').textContent = `${state.chiselDepthMm.toFixed(2)} mm`;
  $('btn-step').textContent = `Step ${ui.jogStepMm}`;
  for (const b of document.querySelectorAll('[data-cam]')) b.textContent = view.presets[b.dataset.cam].label;

  const select = $('sel-material');
  const groups = new Map();
  for (const m of materials.materials) {
    if (!groups.has(m.category)) {
      const g = document.createElement('optgroup');
      g.label = m.category;
      groups.set(m.category, g);
      select.appendChild(g);
    }
    groups.get(m.category).appendChild(new Option(m.label, m.id));
  }

  buildToolCards('mounted-tool-grid', ui.mountedTools, 'tool', state.mountedTool, pickMounted);
  buildToolCards('manual-tool-grid', ui.chisels, 'chisel', state.manualChisel, pickChisel);
  chipRow('grit-chips', physics.sanding.grits.map((g) => ({ value: g.id, label: g.label })), state.grit, (v) => { state.grit = v; });
  chipRow('feed-chips', physics.feed.ratesMmPerRev.map((v) => ({ value: v, label: `${v} mm/rev` })), state.feed.rate, (v) => { state.feed.rate = v; });
  chipRow('pitch-chips', physics.threading.pitchesMm.map((v) => ({ value: v, label: `${v}` })), state.threading.pitch, (v) => { state.threading.pitch = v; });
}

/** Puts every control into the state the config asks for. */
export function initPanels() {
  build();
  setMaterial(state.material);
  setGear(state.gear);
  buildTailChips();
  rebuildTailTool();
  pickChisel(state.manualChisel);
  rebuildMountedToolVisual();
  renderToolSizeChips();
  if (!setChuckType(state.chuckType)) setChuckType('faceplate');
  setCarvingMode(state.carvingMode);
  setPiPMode(state.pipMode);
  updatePowerUI();
  updateGuardUI();
  applyWorkLight();
  updateFeedUI();
  toggle('btn-collision-toggle', state.collisionEnabled, `Collision Guard: ${state.collisionEnabled ? 'ON' : 'OFF'}`);
  $('btn-dir').textContent = state.direction > 0 ? 'Dir: FWD ↻' : 'Dir: REV ↺';
  refreshDroLabels();
}
