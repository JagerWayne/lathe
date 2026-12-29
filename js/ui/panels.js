// Wires the top bar and bottom-sheet controls to the machine.
import * as THREE from 'three';
import { CONFIG } from '../config.js';
import { state, stock, dro } from '../state.js';
import { CHUCK_FACE_X } from '../constants.js';
import { events } from '../events.js';
import { camera, controls } from '../scene/renderer.js';
import { setWorkLight } from '../machine/lamp.js';
import { faceplateGroup, chuckGroup, updateChuckJaws } from '../machine/spindle.js';
import { rebuildMountedToolVisual } from '../machine/carriage.js';
import { buildWorkpieceMesh, setStockMaterial } from '../workpiece/mesh.js';
import { getToolDefinition } from '../sim/tools.js';
import {
  readPose, resolvePose, teleportTo, enforceCollisions, clearCollisionToast, backOff
} from '../sim/collision.js';
import { resetCutSweep, cancelManualSweep } from '../sim/cutting.js';
import { setChiselTarget, pipFrame } from '../input/carve.js';
import { getDroPosition, syncSlidersToState, refreshDroLabels } from './dro.js';

// ---- Build config-driven controls -------------------------------------------
function setRange(id, { min, max, step }, value) {
  const el = document.getElementById(id);
  el.min = min;
  el.max = max;
  if (step !== undefined) el.step = step;
  el.value = value;
}

function buildToolCards(gridId, items, attr, activeKey) {
  const grid = document.getElementById(gridId);
  for (const item of items) {
    const card = document.createElement('button');
    card.className = 'tool-card' + (item.key === activeKey ? ' active' : '');
    card.dataset[attr] = item.key;
    const name = document.createElement('strong');
    name.textContent = item.name;
    const sub = document.createElement('span');
    sub.textContent = item.subtitle;
    card.append(name, sub);
    grid.appendChild(card);
  }
}

function buildControlsFromConfig() {
  const { machine, physics, ui, view } = CONFIG;
  setRange('rng-rpm', { min: physics.spindle.minRpm, max: physics.spindle.maxRpm, step: physics.spindle.rpmStep }, state.targetRPM);
  document.getElementById('val-rpm').textContent = `${state.targetRPM} RPM`;
  setRange('rng-stock-dia', machine.stock.diameter, state.stockDia);
  setRange('rng-stock-len', machine.stock.length, state.stockLen);
  document.getElementById('val-stock-dia').textContent = `${state.stockDia.toFixed(1)} cm`;
  document.getElementById('val-stock-len').textContent = `${state.stockLen.toFixed(1)} cm`;
  setRange('rng-carriage', machine.travel.carriageZ, state.carriageX);
  setRange('rng-cross', machine.travel.crossSlideRadius, state.carriageZ);
  setRange('rng-ts-x', machine.travel.tailstockSlide, state.tailstockSlide);
  setRange('rng-quill', machine.travel.quill, state.quillExt);
  setRange('rng-chisel-w', physics.chisel.width, state.chiselWidthMm);
  setRange('rng-chisel-d', physics.chisel.depth, state.chiselDepthMm);
  document.getElementById('val-chisel-w').textContent = `${state.chiselWidthMm} mm`;
  document.getElementById('val-chisel-d').textContent = `${state.chiselDepthMm.toFixed(2)} mm`;
  for (const btn of document.querySelectorAll('.step-btn')) {
    const delta = Math.sign(Number(btn.dataset.delta)) * ui.jogStepMm;
    btn.dataset.delta = delta;
    btn.textContent = `${delta > 0 ? '+' : ''}${delta}`;
  }
  for (const btn of document.querySelectorAll('[data-cam]')) btn.textContent = view.presets[btn.dataset.cam].label;
  document.getElementById('btn-mat-wood').textContent = physics.materials.wood.label;
  document.getElementById('btn-mat-metal').textContent = physics.materials.metal.label;
  buildToolCards('mounted-tool-grid', ui.mountedTools, 'tool', state.mountedTool);
  buildToolCards('manual-tool-grid', ui.chisels, 'chisel', state.manualChisel);
}
buildControlsFromConfig();

// Top bar & Safety buttons
const btnPower = document.getElementById('btn-power');
const btnDir = document.getElementById('btn-dir');
const btnEstop = document.getElementById('btn-estop');

export function updatePowerUI() {
  btnPower.textContent = state.powerOn && !state.estop ? 'Power: ON' : 'Power: OFF';
  btnPower.classList.toggle('power-on', state.powerOn && !state.estop);
  btnEstop.classList.toggle('tripped', state.estop);
  btnEstop.textContent = state.estop ? 'RESET' : 'STOP';
}

btnPower.addEventListener('click', () => {
  if (state.estop) state.estop = false;
  state.powerOn = !state.powerOn;
  updatePowerUI();
});

btnDir.addEventListener('click', () => {
  state.direction *= -1;
  btnDir.textContent = state.direction > 0 ? 'Dir: FWD ↻' : 'Dir: REV ↺';
});

btnEstop.addEventListener('click', () => {
  state.estop = !state.estop;
  if (state.estop) state.powerOn = false;
  updatePowerUI();
});

// RPM Slider
const rngRpm = document.getElementById('rng-rpm');
const valRpm = document.getElementById('val-rpm');
rngRpm.addEventListener('input', () => {
  state.targetRPM = Number(rngRpm.value);
  valRpm.textContent = `${state.targetRPM} RPM`;
});

// Wood / Metal Material Toggle
const btnMatWood = document.getElementById('btn-mat-wood');
const btnMatMetal = document.getElementById('btn-mat-metal');
export function setMaterial(mat) {
  state.material = mat;
  btnMatWood.classList.toggle('active', mat === 'wood');
  btnMatMetal.classList.toggle('active', mat === 'metal');
  setStockMaterial(mat);
  const info = CONFIG.physics.materials[mat];
  document.getElementById('spindle-rec-label').textContent = info.speedHint;
  if (info.fallbackRpm && state.targetRPM > info.maxRecommendedRpm) {
    state.targetRPM = info.fallbackRpm;
    rngRpm.value = info.fallbackRpm;
    valRpm.textContent = `${info.fallbackRpm} RPM`;
  }
}
btnMatWood.addEventListener('click', () => setMaterial('wood'));
btnMatMetal.addEventListener('click', () => setMaterial('metal'));

// Chuck Type Toggle
const btnFaceplate = document.getElementById('btn-chuck-faceplate');
const btn3Jaw = document.getElementById('btn-chuck-3jaw');
export function setChuckType(type) {
  state.chuckType = type;
  btnFaceplate.classList.toggle('active', type === 'faceplate');
  btn3Jaw.classList.toggle('active', type === '3jaw');
  faceplateGroup.visible = (type === 'faceplate');
  chuckGroup.visible = (type === '3jaw');
  updateChuckJaws();
  if (state.carvingMode === 'manual') setChiselTarget(state.manualWorldX, state.manualWorldZ);
}
btnFaceplate.addEventListener('click', () => setChuckType('faceplate'));
btn3Jaw.addEventListener('click', () => setChuckType('3jaw'));

// Stock Dimensions & Reset
const rngDia = document.getElementById('rng-stock-dia');
const rngLen = document.getElementById('rng-stock-len');

// The sliders only describe the next blank; the mounted one is untouched until reset.
const btnResetStock = document.getElementById('btn-reset-stock');
function updateResetButton() {
  const pending = state.stockDia !== stock.dia || state.stockLen !== stock.len;
  btnResetStock.textContent = pending ? 'Reset Stock Blank (apply new size)' : 'Reset Stock Blank';
}
rngDia.addEventListener('input', () => {
  state.stockDia = Number(rngDia.value);
  document.getElementById('val-stock-dia').textContent = `${state.stockDia.toFixed(1)} cm`;
  updateResetButton();
});
rngLen.addEventListener('input', () => {
  state.stockLen = Number(rngLen.value);
  document.getElementById('val-stock-len').textContent = `${state.stockLen.toFixed(1)} cm`;
  updateResetButton();
});
btnResetStock.addEventListener('click', () => {
  buildWorkpieceMesh();
  updateResetButton();
  const pose = readPose();
  const { reset, travel } = CONFIG.machine;
  pose.carriageZ = Math.min(travel.crossSlideRadius.max, Math.max(pose.carriageZ, stock.dia * 0.5 + reset.crossSlideClearance));
  pose.tailstockSlide = THREE.MathUtils.clamp(stock.len - reset.tailstockBehindStockEnd,
    travel.tailstockSlide.min, travel.tailstockSlide.max);
  pose.quillExt = reset.quill;
  teleportTo(resolvePose(pose));
  if (state.carvingMode === 'manual') setChiselTarget(state.manualWorldX, stock.dia * 0.5 + 1.5);
});

// Carriage (lathe Z), Cross-Slide (lathe X) & Tailstock Controls
const rngCarriage = document.getElementById('rng-carriage');
const rngCross = document.getElementById('rng-cross');
const rngTsX = document.getElementById('rng-ts-x');
const rngQuill = document.getElementById('rng-quill');
const { travel } = CONFIG.machine;
events.poseChanged = syncSlidersToState;

function requestPose(key, value) {
  state[key] = value;
  if (!enforceCollisions()) syncSlidersToState();
}
rngCarriage.addEventListener('input', () => requestPose('carriageX', Number(rngCarriage.value)));
rngCross.addEventListener('input', () => requestPose('carriageZ', Number(rngCross.value)));
rngTsX.addEventListener('input', () => requestPose('tailstockSlide', Number(rngTsX.value)));
rngQuill.addEventListener('input', () => requestPose('quillExt', Number(rngQuill.value)));

// Fine step buttons: 0.1 mm as read on the DRO
document.querySelectorAll('.step-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    const mm = Number(btn.dataset.delta);
    if (btn.dataset.jog === 'carriage') {
      requestPose('carriageX', THREE.MathUtils.clamp(state.carriageX + mm / 10, travel.carriageZ.min, travel.carriageZ.max));
    } else {
      const radiusCm = mm / (dro.diameterMode ? 20 : 10);
      requestPose('carriageZ', THREE.MathUtils.clamp(state.carriageZ + radiusCm, travel.crossSlideRadius.min, travel.crossSlideRadius.max));
    }
  });
});

// Collision Back Off Button
document.getElementById('btn-backoff').addEventListener('click', backOff);

// Tools & Manual Carving Mode
const btnModeMounted = document.getElementById('btn-mode-mounted');
const btnModeManual = document.getElementById('btn-mode-manual');
const mountedCard = document.getElementById('mounted-tools-card');
const manualCard = document.getElementById('manual-tools-card');
const carveBanner = document.getElementById('carve-banner');

export function setCarvingMode(mode) {
  state.carvingMode = mode;
  btnModeMounted.classList.toggle('active', mode === 'mounted');
  btnModeManual.classList.toggle('active', mode === 'manual');
  mountedCard.style.display = mode === 'mounted' ? 'flex' : 'none';
  manualCard.style.display = mode === 'manual' ? 'flex' : 'none';
  carveBanner.classList.toggle('visible', mode === 'manual');
  resetCutSweep();
  cancelManualSweep();
  if (mode === 'manual') setChiselTarget(CHUCK_FACE_X + stock.len * 0.5, stock.dia * 0.5 + 1.5);
  syncSlidersToState();
}
btnModeMounted.addEventListener('click', () => setCarvingMode('mounted'));
btnModeManual.addEventListener('click', () => setCarvingMode('manual'));

export function renderToolSizeChips() {
  const container = document.getElementById('tool-size-chips');
  const spec = getToolDefinition(state.mountedTool);
  state.mountedSizeIdx = Math.min(state.mountedSizeIdx, spec.sizes.length - 1);
  container.innerHTML = '';
  spec.labels.forEach((lbl, idx) => {
    const chip = document.createElement('button');
    chip.className = 'chip' + (idx === state.mountedSizeIdx ? ' active' : '');
    chip.textContent = lbl;
    chip.addEventListener('click', () => {
      state.mountedSizeIdx = idx;
      renderToolSizeChips();
      rebuildMountedToolVisual();
    });
    container.appendChild(chip);
  });
}

document.querySelectorAll('#mounted-tool-grid .tool-card').forEach((card) => {
  card.addEventListener('click', () => {
    document.querySelectorAll('#mounted-tool-grid .tool-card').forEach((c) => c.classList.remove('active'));
    card.classList.add('active');
    state.mountedTool = card.dataset.tool;
    state.mountedSizeIdx = 0;
    renderToolSizeChips();
    rebuildMountedToolVisual();
  });
});

document.querySelectorAll('#manual-tool-grid .tool-card').forEach((card) => {
  card.addEventListener('click', () => {
    document.querySelectorAll('#manual-tool-grid .tool-card').forEach((c) => c.classList.remove('active'));
    card.classList.add('active');
    state.manualChisel = card.dataset.chisel;
  });
});

document.getElementById('rng-chisel-w').addEventListener('input', (e) => {
  state.chiselWidthMm = Number(e.target.value);
  document.getElementById('val-chisel-w').textContent = `${state.chiselWidthMm} mm`;
});
document.getElementById('rng-chisel-d').addEventListener('input', (e) => {
  state.chiselDepthMm = Number(e.target.value);
  document.getElementById('val-chisel-d').textContent = `${state.chiselDepthMm.toFixed(2)} mm`;
});

// Safety, Work Light, PiP & Camera Presets
const btnColToggle = document.getElementById('btn-collision-toggle');
btnColToggle.addEventListener('click', () => {
  state.collisionEnabled = !state.collisionEnabled;
  btnColToggle.classList.toggle('active', state.collisionEnabled);
  btnColToggle.textContent = `Collision Guard: ${state.collisionEnabled ? 'ON' : 'OFF'}`;
  if (!state.collisionEnabled) clearCollisionToast();
});

function toggleWorkLight() {
  state.workLightOn = !state.workLightOn;
  setWorkLight(state.workLightOn);
  document.getElementById('btn-light').classList.toggle('active', state.workLightOn);
  const b2 = document.getElementById('btn-light-toggle2');
  b2.classList.toggle('active', state.workLightOn);
  b2.textContent = `Work LED: ${state.workLightOn ? 'ON' : 'OFF'}`;
}
document.getElementById('btn-light').addEventListener('click', toggleWorkLight);
document.getElementById('btn-light-toggle2').addEventListener('click', toggleWorkLight);

const pipModes = ['off', 'compact', 'expanded', 'split'];
export function setPiPMode(mode) {
  state.pipMode = mode;
  pipFrame.classList.remove('hidden', 'expanded', 'split');
  if (mode === 'off') pipFrame.classList.add('hidden');
  if (mode === 'expanded') pipFrame.classList.add('expanded');
  if (mode === 'split') pipFrame.classList.add('split');
  document.getElementById('btn-pip').classList.toggle('active', mode !== 'off');
  document.querySelectorAll('[data-pip]').forEach((b) => b.classList.toggle('active', b.dataset.pip === mode));
}

document.getElementById('btn-pip').addEventListener('click', () => {
  setPiPMode(state.pipMode === 'off' ? 'compact' : 'off');
});
document.getElementById('btn-pip-cycle').addEventListener('click', () => {
  const idx = pipModes.indexOf(state.pipMode);
  const next = pipModes[(idx + 1) % pipModes.length];
  setPiPMode(next === 'off' ? 'compact' : next);
});
document.querySelectorAll('[data-pip]').forEach((btn) => {
  btn.addEventListener('click', () => setPiPMode(btn.dataset.pip));
});

document.querySelectorAll('[data-cam]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const preset = CONFIG.view.presets[btn.dataset.cam];
    camera.position.fromArray(preset.position);
    controls.target.fromArray(preset.target);
    controls.update();
  });
});

/** Puts every control into the state the config asks for. */
export function initPanels() {
  setMaterial(state.material);
  setChuckType(state.chuckType);
  setCarvingMode(state.carvingMode);
  setPiPMode(state.pipMode);
  renderToolSizeChips();
  rebuildMountedToolVisual();
  updatePowerUI();
  btnColToggle.classList.toggle('active', state.collisionEnabled);
  btnColToggle.textContent = `Collision Guard: ${state.collisionEnabled ? 'ON' : 'OFF'}`;
  document.getElementById('btn-light').classList.toggle('active', state.workLightOn);
  const lightToggle = document.getElementById('btn-light-toggle2');
  lightToggle.classList.toggle('active', state.workLightOn);
  lightToggle.textContent = `Work LED: ${state.workLightOn ? 'ON' : 'OFF'}`;
  btnDir.textContent = state.direction > 0 ? 'Dir: FWD ↻' : 'Dir: REV ↺';
  refreshDroLabels();
}
