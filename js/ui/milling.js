// The "Milling and gears" drawer card (flat and gear helpers) and the readout
// line under the load meter. The helpers only work out numbers and set up the
// cutter and the divisions; the cutting is done by hand or by program.
import { CONFIG } from '../config.js';
import { state, stock } from '../state.js';
import { flatData, gearData } from '../sim/gearmath.js';
import { selectLiveCutter, setDivide, millingStatus } from '../sim/live.js';
import { lock } from '../sim/machine-control.js';
import { profileRadii } from '../workpiece/profile.js';
import { notify } from './toast.js';
import { mountBlank } from './panels.js';
import { confirmCutAway } from './ask.js';

const $ = (id) => document.getElementById(id);
const set = (node, text) => { if (node.textContent !== text) node.textContent = text; };
const { liveTools } = CONFIG.tools;
const mm = (v) => v.toFixed(2);
const BAR_TOLERANCE_MM = 0.05;
const barRange = CONFIG.machine.stock.diameter;   // cm

function steps(id, lines) {
  $(id).replaceChildren(...lines.map((line) => Object.assign(document.createElement('li'), { textContent: line })));
}

function mount(type, size, name) {
  if (state.carvingMode !== 'mounted') $('btn-mode-mounted').click();
  selectLiveCutter(type, size);
  if (state.live.cutter?.type === type) notify(`Selected: ${name}`);
}

function divideBy(n) {
  setDivide(n);
  notify(`Divide set to ${n}`);
}

// ---- Bar check: the part in the chuck must be the size the card needs -------
const wanted = { flat: null, gear: null };   // bar Ø in mm the current inputs need, or null
/** Largest diameter (mm) of the part now, over its whole length. */
function partDia() {
  let r = 0;
  for (let i = 0; i < stock.end; i++) r = Math.max(r, profileRadii[i]);
  return r * 20;   // radius in cm, diameter in mm
}
function checkBar(key) {
  const box = $(`${key}-bar`);
  const need = wanted[key];
  const have = partDia();
  const differs = need > 0 && Math.abs(have - need) > BAR_TOLERANCE_MM;
  box.hidden = !differs;
  if (!differs) return;
  const fits = need >= barRange.min * 10 && need <= barRange.max * 10;
  set($(`${key}-bar-text`), fits
    ? `The mounted part is Ø${have.toFixed(1)} mm. This needs Ø${need.toFixed(1)}.`
    : `Ø${need.toFixed(1)} mm is outside the lathe's bar range (${barRange.min * 10} to ${barRange.max * 10} mm).`);
  $(`${key}-bar-mount`).disabled = !fits;
  set($(`${key}-bar-mount`), `Mount Ø${need.toFixed(1)} bar`);
}
async function mountBar(key) {
  const need = wanted[key];
  if (!(need > 0) || lock.blocked() || !(await confirmCutAway())) return;
  mountBlank(need / 10, stock.blankLen);
  notify(`Mounted a Ø${need.toFixed(1)} mm bar`);
}
$('flat-bar-mount').addEventListener('click', () => mountBar('flat'));
$('gear-bar-mount').addEventListener('click', () => mountBar('gear'));

// ---- Flat or polygon --------------------------------------------------------
let flat = null;   // { sides, size } of the last good input
function updateFlat() {
  const sides = Number($('flat-sides').value);
  const across = Number($('flat-across').value);
  const dia = Number($('flat-stock').value);
  const problem = !(Number.isInteger(sides) && sides >= 1 && sides <= 8) ? 'Sides: 1 to 8.'
    : !(across > 0 && dia > 0) ? 'Enter both sizes.'
      : across >= dia ? 'Across must be less than the bar.' : null;
  const data = problem ? null : flatData(sides, across, dia);
  wanted.flat = data ? dia : null;
  $('flat-cutter').disabled = !data;
  $('flat-divide').disabled = !data || sides < 2;
  if (!data) {
    flat = null;
    set($('flat-result'), problem);
    steps('flat-steps', []);
    return;
  }
  const sizes = liveTools.endRadial.sizes;
  const size = sizes.find((d) => d >= data.width) ?? Math.max(...sizes);
  flat = { sides, size };
  set($('flat-result'), [
    `Depth of cut  ${mm(data.depth)} mm`,
    `Set X Ø       ${mm(data.cutterX)}`,
    `Flat width    ${mm(data.width)} mm`,
    sides > 1 ? `Side length   ${mm(data.sideLength)} mm\nC step        ${+data.cStep.toFixed(3)}°` : null,
    sides > 2 ? `Corners       ${data.sharpCorners ? 'sharp' : 'rounded'}` : null,
    size < data.width ? `Ø${size} end mill is too narrow for this flat.` : null
  ].filter(Boolean).join('\n'));
  steps('flat-steps', [
    `Turn the bar to Ø${dia}.`,
    `Tap "Use end mill" (Ø${size})${sides > 1 ? ' and "Set divide"' : ''}.`,
    'Lock C. Start the cutter.',
    `Move Z off the end of the bar. Set X to ${mm(data.cutterX)}.`,
    'Feed Z past the flat. Pull X out and return Z.',
    ...(sides > 1 ? [`Tap Divide. Repeat for all ${sides} sides.`] : [])
  ]);
}
$('flat-cutter').addEventListener('click', () => flat && mount('endRadial', flat.size, `Ø${flat.size} end mill`));
$('flat-divide').addEventListener('click', () => flat && divideBy(flat.sides));

// ---- Spur gear --------------------------------------------------------------
let gear = null;   // { module, teeth, number }
for (const module of liveTools.gear.modules) $('gear-module').add(new Option(String(module), String(module)));
$('gear-module').value = liveTools.gear.modules.includes(1) ? '1' : String(liveTools.gear.modules[0]);

/** Crank turns per tooth on a 40:1 dividing head. */
function handTurns(teeth) {
  const whole = Math.floor(40 / teeth);
  let part = 40 % teeth;
  let of = teeth;
  for (let a = of, b = part; b;) {
    [a, b] = [b, a % b];
    if (!b) { part /= a; of /= a; }
  }
  return [whole || null, part ? `${part}/${of}` : null].filter(Boolean).join(' and ');
}

function updateGear() {
  const module = Number($('gear-module').value);
  const teeth = Number($('gear-teeth').value);
  const good = Number.isInteger(teeth) && teeth >= 12 && teeth <= 120;
  const data = good ? gearData(module, teeth) : null;
  wanted.gear = data ? data.outsideDia : null;
  $('gear-cutter').disabled = $('gear-divide').disabled = !data;
  if (!data) {
    gear = null;
    set($('gear-result'), 'Teeth: 12 to 120.');
    set($('gear-hand'), '');
    steps('gear-steps', []);
    return;
  }
  gear = { module, teeth, number: data.cutterNumber };
  set($('gear-result'), [
    `Blank Ø (outside)  ${mm(data.outsideDia)} mm`,
    `Pitch Ø            ${mm(data.pitchDia)}`,
    `Root Ø             ${mm(data.rootDia)}`,
    `Tooth depth        ${mm(data.wholeDepth)}`,
    `Cutter             No. ${data.cutterNumber}`,
    `C step             ${+data.indexDeg.toFixed(3)}°`,
    `Set X Ø            ${mm(data.cutterX)}`,
    `Z overtravel       ${mm(data.overtravel)}`,
    `Tooth at pitch Ø   ${mm(data.chordalThickness)}`
  ].join('\n'));
  steps('gear-steps', [
    `Turn the blank to Ø${mm(data.outsideDia)}.`,
    'Tap "Use gear cutter" and "Set divide".',
    'Lock C. Start the cutter.',
    `Move Z ${mm(data.overtravel)} mm past one face. Set X to ${mm(data.cutterX)}.`,
    'Feed Z across the face width. Stop before the chuck.',
    `Pull X out and return Z. Tap Divide. Repeat ${teeth} times.`
  ]);
  set($('gear-hand'), `By hand on a 40:1 dividing head: ${handTurns(teeth)} crank turns per tooth.`);
}
$('gear-cutter').addEventListener('click', () => gear
  && mount('gear', { module: gear.module, number: gear.number }, `gear cutter M${gear.module} No. ${gear.number}`));
$('gear-divide').addEventListener('click', () => gear && divideBy(gear.teeth));

for (const id of ['flat-sides', 'flat-across', 'flat-stock']) $(id).addEventListener('input', updateFlat);
for (const id of ['gear-module', 'gear-teeth']) $(id).addEventListener('input', updateGear);
// The bar size starts at the blank that is mounted when the card is opened
$('mill-card').addEventListener('toggle', () => {
  if (!$('mill-card').open) return;
  $('flat-stock').value = +(stock.dia * 10).toFixed(1);
  updateFlat();
});
updateFlat();
updateGear();

// ---- Readout line -----------------------------------------------------------
const line = $('mill-line');
/** Call once per frame. */
export function updateMilling() {
  if ($('mill-card').open) { checkBar('flat'); checkBar('gear'); }
  const s = millingStatus();
  const show = !!s.cutter || s.locked;
  if (line.hidden === show) line.hidden = !show;
  if (!show) return;
  set(line, [
    `C ${s.angle.toFixed(1)}°`,
    s.divide ? `tooth ${s.tooth}/${s.divide}` : null,
    s.cutter ? (s.on ? `live ${s.rpm} rpm` : 'live off') : null
  ].filter(Boolean).join(' · '));
}
