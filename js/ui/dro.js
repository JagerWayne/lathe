// Digital readout (lathe X/Z, diameter or radius, zero set) and slider sync.
import { CHUCK_FACE_X } from '../constants.js';
import { state, dro } from '../state.js';
import { keepSetting } from '../project/keep.js';

const rngCarriage = document.getElementById('rng-carriage');
const rngCross = document.getElementById('rng-cross');
const rngTsX = document.getElementById('rng-ts-x');
const rngQuill = document.getElementById('rng-quill');

// ---- Digital readout (values in mm) ----
const droXValue = (radiusCm) => (radiusCm - dro.zeroX) * (dro.diameterMode ? 20 : 10);
const droZValue = (longCm) => (longCm - dro.zeroZ) * 10;
const fmtDro = (v) => (Math.abs(v) < 0.005 ? 0 : v).toFixed(2);
export function getDroPosition() {
  const manual = state.carvingMode === 'manual';
  return {
    radial: manual ? state.manualWorldZ : state.carriageZ,
    long: manual ? state.manualWorldX - CHUCK_FACE_X : state.carriageX
  };
}
const hudX = document.getElementById('hud-x');
const hudZ = document.getElementById('hud-z');
const droXEl = document.getElementById('dro-x');
const droZEl = document.getElementById('dro-z');
export function updateDro() {
  const { radial, long } = getDroPosition();
  const x = fmtDro(droXValue(radial));
  const z = fmtDro(droZValue(long));
  if (hudX.textContent !== x) hudX.textContent = x;
  if (hudZ.textContent !== z) hudZ.textContent = z;
  if (droXEl.textContent !== x) droXEl.textContent = x;
  if (droZEl.textContent !== z) droZEl.textContent = z;
}

export function syncSlidersToState() {
  rngCarriage.value = state.carriageX.toFixed(3);
  rngCross.value = state.carriageZ.toFixed(3);
  rngTsX.value = state.tailstockSlide.toFixed(1);
  rngQuill.value = state.quillExt.toFixed(2);
  document.getElementById('val-carriage').textContent = `${fmtDro(droZValue(state.carriageX))} mm`;
  document.getElementById('val-cross').textContent = `${fmtDro(droXValue(state.carriageZ))} mm`;
  document.getElementById('val-ts-x').textContent = `${+(state.tailstockSlide * 10).toFixed(1)} mm`;
  document.getElementById('val-quill').textContent = `${+(state.quillExt * 10).toFixed(1)} mm`;
  updateDro();
}

export function refreshDroLabels() {
  const sym = dro.diameterMode ? 'Ø' : 'R';
  document.getElementById('hud-x-label').textContent = `X ${sym} mm`;
  document.getElementById('dro-x-label').textContent = `X ${sym}`;
  document.getElementById('cross-slider-label').textContent = dro.diameterMode ? 'X Diameter Ø' : 'X Radius';
  const btn = document.getElementById('btn-dro-mode');
  btn.textContent = `X reads: ${dro.diameterMode ? 'Diameter Ø' : 'Radius R'}`;
  btn.classList.toggle('active', dro.diameterMode);
  syncSlidersToState();
}
document.getElementById('btn-dro-mode').addEventListener('click', () => {
  dro.diameterMode = !dro.diameterMode;
  keepSetting('droDiameterMode', dro.diameterMode);
  refreshDroLabels();
});
document.getElementById('btn-zero-x').addEventListener('click', () => {
  dro.zeroX = getDroPosition().radial;
  syncSlidersToState();
});
document.getElementById('btn-zero-z').addEventListener('click', () => {
  dro.zeroZ = getDroPosition().long;
  syncSlidersToState();
});
document.getElementById('btn-dro-abs').addEventListener('click', () => {
  dro.zeroX = 0;
  dro.zeroZ = 0;
  syncSlidersToState();
});
