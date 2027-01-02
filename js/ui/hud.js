// Top readouts and the spindle load meter.
import { CONFIG } from '../config.js';
import { state, stock, getToolWorldX } from '../state.js';
import { profileRadii, sliceIndexAt } from '../workpiece/profile.js';
import { updateDro } from './dro.js';
import { sandingStatus } from '../sim/cutting.js';

const loadFix = CONFIG.ui.text.loadFix;

const $ = (id) => document.getElementById(id);
const set = (el, text) => { if (el.textContent !== text) el.textContent = text; };
const rpm = $('hud-rpm');
const dia = $('hud-dia');
const fill = $('load-fill');
const val = $('load-val');
const flag = $('load-flag');
const meter = $('load-meter');
const sand = $('sand-line');

export function updateHud() {
  set(rpm, `${Math.round(Math.abs(state.currentRPM))}${state.direction < 0 && state.currentRPM !== 0 ? 'R' : ''}`);
  const x = state.carvingMode === 'manual' ? state.manualWorldX : getToolWorldX();
  const i = sliceIndexAt(x);
  set(dia, `${(i >= 0 ? profileRadii[i] * 20 : stock.dia * 10).toFixed(1)}mm`);

  const load = Math.round(state.load);
  const width = `${Math.min(100, load)}%`;
  if (fill.style.width !== width) fill.style.width = width;
  const level = load >= CONFIG.physics.load.stallPercent ? 'over' : load >= CONFIG.physics.load.sagStartPercent ? 'warn' : '';
  if (fill.className !== level) fill.className = level;
  set(val, `${load}%`);
  if (meter.getAttribute('aria-valuenow') !== String(Math.min(100, load))) meter.setAttribute('aria-valuenow', Math.min(100, load));
  set(flag, state.chatter > CONFIG.physics.chatter.threshold ? loadFix.CHATTER : state.sparking ? loadFix.SPARKS : '');
  const sanding = state.carvingMode === 'manual' && !!CONFIG.tools.manualTools[state.manualChisel]?.abrasive;
  if (sand.hidden === sanding) sand.hidden = !sanding;
  if (sanding) set(sand, sandingStatus());
  updateDro();
}
