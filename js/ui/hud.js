// Top readouts and the spindle load meter.
import { CONFIG } from '../config.js';
import { state, stock, getToolWorldX } from '../state.js';
import { profileRadii, sliceIndexAt } from '../workpiece/profile.js';
import { updateDro } from './dro.js';

const $ = (id) => document.getElementById(id);
const set = (el, text) => { if (el.textContent !== text) el.textContent = text; };
const rpm = $('hud-rpm');
const dia = $('hud-dia');
const fill = $('load-fill');
const val = $('load-val');
const flag = $('load-flag');

export function updateHud() {
  set(rpm, `${Math.round(Math.abs(state.currentRPM))}${state.direction < 0 && state.currentRPM !== 0 ? 'R' : ''}`);
  const x = state.carvingMode === 'manual' ? state.manualWorldX : getToolWorldX();
  const i = sliceIndexAt(x);
  set(dia, `${(i >= 0 ? profileRadii[i] * 20 : stock.dia * 10).toFixed(1)}mm`);

  const load = Math.round(state.load);
  fill.style.width = `${Math.min(100, load)}%`;
  fill.className = load >= CONFIG.physics.load.stallPercent ? 'over' : load >= CONFIG.physics.load.sagStartPercent ? 'warn' : '';
  set(val, `${load}%`);
  $('load-meter').setAttribute('aria-valuenow', Math.min(100, load));
  set(flag, state.chatter > CONFIG.physics.chatter.threshold ? 'CHATTER' : state.sparking ? 'SPARKS' : '');
  updateDro();
}
