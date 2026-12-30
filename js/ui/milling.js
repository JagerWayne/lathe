// The "Milling and gears" drawer card (flat and gear helpers) and the readout
// lines under the load meter. The helpers only work out numbers and set up the
// cutter and the divisions; the cutting is done by hand or by program.
import { CONFIG } from '../config.js';
import { state, stock } from '../state.js';
import { flatData, gearData } from '../sim/gearmath.js';
import { selectLiveCutter, setDivide, millingStatus, subscribe } from '../sim/live.js';
import { currentStep, positionLine, machineDone } from '../modules/mill-steps.js';
import { lock } from '../sim/machine-control.js';
import { profileRadii, radiusAt, anyMilled, isMilled, getSliceSpacing, partAngleFacingTool } from '../workpiece/profile.js';
import { getDroPosition } from './dro.js';
import { notify } from './toast.js';
import { mountBlank } from './panels.js';
import { confirmCutAway } from './ask.js';
import { getSettings, setSettings } from '../sim/executor.js';
import { flatProgram, gearProgram, gearFits, pickStation } from '../gcode/mill-program.js';
import { loadWrittenProgram } from './gcode-tab.js';

const $ = (id) => document.getElementById(id);
const set = (node, text) => { if (node.textContent !== text) node.textContent = text; };
const { liveTools } = CONFIG.tools;
const mm = (v) => v.toFixed(2);
const BAR_TOLERANCE_MM = 0.05;
const TIP_TOLERANCE_MM = 0.05;
const barRange = CONFIG.machine.stock.diameter;   // cm

// ---- Steps ------------------------------------------------------------------
// Steps are ticked from the machine where it can tell (js/modules/mill-steps.js). A tap sets the
// step by hand and wins over the machine until the inputs change.
const shown = { flat: [], gear: [] };        // step texts for the current inputs
const overrides = { flat: new Map(), gear: new Map() };
const painted = { flat: '', gear: '' };
const sideCuts = { flat: null, gear: null };  // per side (or tooth) cut flags, from the last valid look
let job = null;                              // 'flat' | 'gear': the section the user worked in last
let lastCutter = null;

function steps(key, lines) {
  // Ticks stay while the same job is shown again (opening the card): only new inputs clear them
  if (JSON.stringify(shown[key]) !== JSON.stringify(lines)) { overrides[key].clear(); sideCuts[key] = null; }
  shown[key] = lines;
  paintSteps(key);
}
/** Done flag for each step: a tap if there is one, else what the machine shows. */
function doneFlags(key, auto = machineFlags(key)) {
  return shown[key].map((_, i) => (overrides[key].has(i) ? overrides[key].get(i) : !!auto?.[i]));
}
function paintSteps(key, done = doneFlags(key)) {
  const current = currentStep(done.length, new Set(done.flatMap((d, i) => (d ? [i] : []))));
  const sig = `${shown[key].join('\n')}|${done.map(Number).join('')}|${current}`;
  if (sig === painted[key]) return;            // replacing the nodes each frame would swallow taps
  painted[key] = sig;
  $(`${key}-steps`).replaceChildren(...shown[key].map((line, i) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = `mill-step${done[i] ? ' done' : ''}${i === current ? ' current' : ''}`;
    button.textContent = line;
    button.setAttribute('aria-pressed', String(done[i]));
    button.addEventListener('click', () => {
      overrides[key].set(i, !done[i]);
      paintSteps(key);
    });
    const item = document.createElement('li');
    item.append(button);
    return item;
  }));
}
/** "Side 3 of 6" under the steps, from the divide the cutter is on. */
function showPosition(s) {
  const side = (node, text) => { set(node, text); node.hidden = !text; };
  side($('flat-count'), flat ? positionLine('Side', s, flat.sides) : '');
  side($('gear-count'), gear ? positionLine('Tooth', s, gear.teeth) : '');
}
subscribe(showPosition);

function mount(type, size, name) {
  if (state.carvingMode !== 'mounted') $('btn-mode-mounted').click();
  selectLiveCutter(type, size);
  if (state.live.cutter?.type === type) notify(`Selected: ${name}`);
}

function divideBy(n) {
  setDivide(n);
  notify(`Divide set to ${n}`);
}

// ---- Program for the G-code tab ---------------------------------------------
const millCfg = CONFIG.gcode.millProgram;
const xMax = CONFIG.gcode.limits.xMax;

/**
 * Station of the G-code tool table for this cutter. A cutter the table lacks is written to the
 * lowest free station (the program needs its T word): `note` says so. Null when the table is full.
 */
function stationFor(tool, size, name) {
  const pick = pickStation(getSettings().tools, tool, size);
  if (!pick) {
    notify('The G-code tool table is full. Free a station in Setup.');
    return null;
  }
  if (pick.add) setSettings({ tools: { [pick.station]: { tool, size, offsetX: 0, offsetZ: 0, noseRadius: 0, tip: 0 } } });
  return { station: pick.station, note: pick.add ? `${name} added to tool station ${pick.station}. ` : '' };
}

function openProgram(text, message) {
  loadWrittenProgram(text, message);
  document.querySelector('.tab-btn[data-tab="gcode"]').click();   // after the text: the tab checks it
}

$('flat-program').addEventListener('click', () => {
  if (!flat || lock.blocked() || barTooBig('flat')) return;
  const table = stationFor('endRadial', flat.size, `Ø${flat.size} end mill`);
  if (!table) return;
  job = null;
  openProgram(flatProgram({ sides: flat.sides, across: flat.across, length: flat.length, barDia: flat.dia,
    station: table.station, size: flat.size, faceZ: CONFIG.gcode.facingAllowanceMm, cfg: millCfg }),
  `${table.note}Flat program written: ${flat.sides} sides`);
});
$('gear-program').addEventListener('click', () => {
  if (!gear || lock.blocked() || barTooBig('gear')) return;
  const table = stationFor('gear', { module: gear.module, number: gear.number },
    `Gear cutter M${gear.module} No. ${gear.number}`);
  if (!table) return;
  job = null;
  openProgram(gearProgram({ module: gear.module, teeth: gear.teeth, width: gear.width, station: table.station,
    number: gear.number, faceZ: CONFIG.gcode.facingAllowanceMm, cfg: millCfg }),
  `${table.note}Gear program written: ${gear.teeth} teeth`);
});

// ---- Bar check: the part at the cut end must be the size the card needs ------
const wanted = { flat: null, gear: null };     // bar Ø in mm the current inputs need, or null
const wantedLen = { flat: null, gear: null };  // bar length in mm from the end face the job needs: its cut and the cutter's reach
const cutLen = { flat: null, gear: null };     // the cut itself: flat length or gear face width, mm
/**
 * Diameter (mm) of the part over the first `lenMm` from the end face, where the cut is made. The
 * rest of the bar does not count, so turning only the cut end is enough. `milled`: milling has
 * started there, which lowers the diameter, so the check does not apply.
 */
function sectionDia(lenMm) {
  const from = Math.max(0, Math.ceil(stock.end - (lenMm / 10) / getSliceSpacing()));
  let r = 0;
  for (let i = from; i < stock.end; i++) r = Math.max(r, profileRadii[i]);
  return { dia: r * 20, from, milled: anyMilled(from, stock.end) };   // radius in cm, diameter in mm
}
/** The bar check for one section: null when the inputs need no bar. */
function barCheck(key) {
  const need = wanted[key];
  if (!(need > 0) || !(wantedLen[key] > 0)) return null;
  const sec = sectionDia(wantedLen[key]);
  return { ...sec, need, len: wantedLen[key], differs: !sec.milled && Math.abs(sec.dia - need) > BAR_TOLERANCE_MM };
}
function checkBar(key) {
  const box = $(`${key}-bar`);
  const bar = barCheck(key);
  box.hidden = !bar?.differs;
  if (!bar?.differs) return;
  const { need, dia: have } = bar;
  const fits = need >= barRange.min * 10 && need <= barRange.max * 10;
  set($(`${key}-bar-text`), fits
    ? `The part at the cut end is Ø${have.toFixed(1)} mm. This needs Ø${need.toFixed(1)} over the last ${Math.round(bar.len)} mm.`
    : `Ø${need.toFixed(1)} mm is outside the lathe's bar range (${barRange.min * 10} to ${barRange.max * 10} mm).`);
  $(`${key}-bar-mount`).disabled = !fits;
  set($(`${key}-bar-mount`), `Mount Ø${need.toFixed(1)} bar`);
}
/** A part thicker at the cut end than the program expects would hit the tool post: say so instead. */
function barTooBig(key) {
  const bar = barCheck(key);
  if (!bar || bar.milled || bar.dia <= bar.need + BAR_TOLERANCE_MM) return false;
  notify(`The part is Ø${bar.dia.toFixed(1)} mm at the cut end. Turn it to Ø${bar.need.toFixed(1)} or mount that bar first.`);
  return true;
}
async function mountBar(key) {
  const need = wanted[key];
  if (!(need > 0) || lock.blocked() || !(await confirmCutAway())) return;
  mountBlank(need / 10, stock.blankLen);
  notify(`Mounted a Ø${need.toFixed(1)} mm bar`);
}
/** Opens the Milling and gears card on the Controls tab (the tool picker links here). */
export function openMillingHelper() {
  if ($('btn-drawer').getAttribute('aria-pressed') !== 'true') $('btn-drawer').click();   // the menu may be hidden
  document.querySelector('.tab-btn[data-tab="controls"]').click();
  const card = $('mill-card');
  card.open = true;
  card.scrollIntoView({ block: 'start' });
}
$('flat-bar-mount').addEventListener('click', () => mountBar('flat'));
$('gear-bar-mount').addEventListener('click', () => mountBar('gear'));

// ---- Flat or polygon --------------------------------------------------------
let flat = null;   // { sides, size, across, dia, length, width, cutterX } of the last good input
let seededFor = null;   // the blank (stock.dia) the bar size was last set for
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
    wantedLen.flat = cutLen.flat = null;
    $('flat-program').disabled = true;
    set($('flat-result'), problem);
    steps('flat', []);
    return;
  }
  const sizes = liveTools.endRadial.sizes;
  const size = sizes.find((d) => d >= data.width) ?? Math.max(...sizes);
  flat = { sides, size, across, dia, length: Number($('flat-length').value), width: data.width, cutterX: data.cutterX };
  // The cutter centre stops at the length, so its edge runs half a cutter further
  cutLen.flat = flat.length > 0 ? flat.length : null;
  wantedLen.flat = cutLen.flat && cutLen.flat + size / 2;
  // No program for a flat wider than the widest end mill, or deeper than its flutes reach
  const { fluteDias, fluteMinMm, fluteMaxMm } = liveTools;
  const flute = Math.min(fluteMaxMm, Math.max(fluteMinMm, size * fluteDias));
  const tooDeep = data.depth > flute;
  $('flat-program').disabled = size < data.width || tooDeep || !(flat.length > 0);
  set($('flat-result'), [
    `Depth of cut  ${mm(data.depth)} mm`,
    `Set X Ø       ${mm(data.cutterX)}`,
    `Flat width    ${mm(data.width)} mm`,
    sides > 1 ? `Side length   ${mm(data.sideLength)} mm\nC step        ${+data.cStep.toFixed(3)}°` : null,
    sides > 2 ? `Corners       ${data.sharpCorners ? 'sharp' : 'rounded'}` : null,
    size < data.width ? `Ø${size} end mill is too narrow for this flat.` : null,
    tooDeep ? `Too deep for the Ø${size} end mill (${flute} mm), so no program. Use a smaller bar.` : null,
  ].filter(Boolean).join('\n'));
  steps('flat', [
    `Turn the bar to Ø${dia}.`,
    `Tap "Use end mill" (Ø${size})${sides > 1 ? ' and "Set divide"' : ''}.`,
    'Lock C. Start the cutter.',
    `Move Z off the end of the bar. Set X to ${mm(data.cutterX)}.`,
    'Feed Z past the flat. Pull X out and return Z.',
    ...(sides > 1 ? [`Tap Divide. Repeat for all ${sides} sides.`] : [])
  ]);
}
$('flat-cutter').addEventListener('click', () => { job = 'flat'; flat && mount('endRadial', flat.size, `Ø${flat.size} end mill`); });
$('flat-divide').addEventListener('click', () => { job = 'flat'; flat && divideBy(flat.sides); });

// ---- Spur gear --------------------------------------------------------------
let gear = null;   // { module, teeth, number, width, outsideDia, cutterX }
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
    wantedLen.gear = cutLen.gear = null;
    $('gear-program').disabled = true;
    set($('gear-result'), 'Teeth: 12 to 120.');
    set($('gear-hand'), '');
    steps('gear', []);
    return;
  }
  gear = { module, teeth, number: data.cutterNumber, width: Number($('gear-width').value), outsideDia: data.outsideDia, cutterX: data.cutterX };
  cutLen.gear = gear.width > 0 ? gear.width : null;
  wantedLen.gear = cutLen.gear && gear.width + data.overtravel;   // the disc runs past the face by the overtravel
  const note = !gearFits(gear, millCfg, xMax) ? 'Too big for the lathe\'s X travel, so no program.' : null;
  $('gear-program').disabled = !!note || !(gear.width > 0);
  set($('gear-result'), [
    `Blank Ø (outside)  ${mm(data.outsideDia)} mm`,
    `Pitch Ø            ${mm(data.pitchDia)}`,
    `Root Ø             ${mm(data.rootDia)}`,
    `Tooth depth        ${mm(data.wholeDepth)}`,
    `Cutter             No. ${data.cutterNumber}`,
    `C step             ${+data.indexDeg.toFixed(3)}°`,
    `Set X Ø            ${mm(data.cutterX)}`,
    `Z overtravel       ${mm(data.overtravel)}`,
    `Tooth at pitch Ø   ${mm(data.chordalThickness)}`,
    note
  ].filter(Boolean).join('\n'));
  steps('gear', [
    `Turn the blank to Ø${mm(data.outsideDia)}.`,
    'Tap "Use gear cutter" and "Set divide".',
    'Lock C. Start the cutter.',
    `Move Z ${mm(data.overtravel)} mm past one face. Set X to ${mm(data.cutterX)}.`,
    'Feed Z across the face width. Stop before the chuck.',
    `Pull X out and return Z. Tap Divide. Repeat ${teeth} times.`
  ]);
  set($('gear-hand'), `By hand on a 40:1 dividing head: ${handTurns(teeth)} crank turns per tooth.`);
}
$('gear-cutter').addEventListener('click', () => { job = 'gear'; gear
  && mount('gear', { module: gear.module, number: gear.number }, `gear cutter M${gear.module} No. ${gear.number}`); });
$('gear-divide').addEventListener('click', () => { job = 'gear'; gear && divideBy(gear.teeth); });

for (const id of ['flat-sides', 'flat-across', 'flat-stock', 'flat-length']) {
  $(id).addEventListener('input', () => {
    job = 'flat';
    if (id === 'flat-stock') seededFor = stock.dia;   // typed for the blank mounted now
    updateFlat();
  });
}
for (const id of ['gear-module', 'gear-teeth', 'gear-width']) {
  $(id).addEventListener('input', () => { job = 'gear'; updateGear(); });
}
// The bar size starts at the blank that is mounted when the card is first opened for it. A value
// typed for this blank stays when the card is closed and opened again.
$('mill-card').addEventListener('toggle', () => {
  if (!$('mill-card').open) return;
  if (seededFor !== stock.dia) {
    seededFor = stock.dia;
    $('flat-stock').value = +(stock.dia * 10).toFixed(1);
  }
  updateFlat();
});
updateFlat();
updateGear();

// ---- Machine facts for the steps --------------------------------------------
/** Tool-facing part angle of each side (or tooth), from the divide start (indexNext turns from there). */
function sideAngles(s, n) {
  const from = s.divide === n ? s.from : state.cAngle;   // a divide for another job is not this one's
  return Array.from({ length: n }, (_, k) => partAngleFacingTool(from + (k * 360) / n));
}
/** Steps the machine can show as done for the job in `key`, or null when its inputs are not set. */
function machineFlags(key) {
  const input = key === 'flat' ? flat : gear;
  if (!input) return null;
  const s = millingStatus();
  const n = key === 'flat' ? Math.max(1, input.sides ?? 1) : input.teeth;
  const bar = barCheck(key);
  // Sides are read while the divide is the one for this job (a program run has its own C origin).
  // Index k sits at divideFrom + k steps, as indexNext turns it.
  if (n === 1 || s.divide === n) {
    const inner = Math.max(0, stock.end - Math.round(((cutLen[key] - 1) / 10) / getSliceSpacing()));   // 1 mm short of the inner end
    // Nothing milled at the inner end: no side is cut yet, or this is a new blank
    const milled = anyMilled(inner, stock.end);
    // A side is cut when the surface there is at the cutter's floor, not the bar's outside
    const floor = input.cutterX / 20 + 0.005;   // cm radius, with 0.05 mm allowed
    sideCuts[key] = milled ? sideAngles(s, n).map((a) => isMilled(inner) && radiusAt(inner, a) <= floor) : Array(n).fill(false);
  }
  const sideCut = sideCuts[key] ?? Array(n).fill(false);
  const cut = s.cutter;
  const cutterOk = key === 'flat'
    ? cut?.type === 'endRadial' && cut.size === input.size
    : cut?.type === 'gear' && cut.size?.module === input.module && cut.size?.number === input.number;
  const tip = getDroPosition().radial * 20;
  return machineDone(key, {
    barOk: !!bar && !bar.differs,
    cutterOk: !!cutterOk,
    divideOk: s.divide === n,
    locked: s.locked,
    on: !!(cut && s.on),
    atDepth: !!cut && Math.abs(tip - input.cutterX) < TIP_TOLERANCE_MM,
    xOut: tip > wanted[key] + TIP_TOLERANCE_MM,
    sideCut,
    tooth: s.divide === n ? s.tooth : 1,
  }, key === 'flat' ? n > 1 : true);
}
// Short step names with their numbers, for the line under the load meter (the card has the full text)
function shortSteps(key) {
  const j = key === 'flat' ? flat : gear;
  const x = +j.cutterX.toFixed(2);
  return key === 'flat'
    ? [`Turn end to Ø${+j.dia.toFixed(2)}`, 'Cutter, divide', 'Lock C, start', `Set X to Ø${x}`, 'Feed past, X out', 'Tap Divide']
    : [`Turn blank to Ø${+j.outsideDia.toFixed(2)}`, 'Gear cutter, divide', 'Lock C, start', `Set X to Ø${x}`, 'Feed across, X out', 'Tap Divide'];
}

// ---- Readout line -----------------------------------------------------------
const line = $('mill-line');
const lastTooth = { flat: 0, gear: 0 };
/** Call once per frame. */
export function updateMilling() {
  const open = $('mill-card').open;
  if (open) { checkBar('flat'); checkBar('gear'); }
  const s = millingStatus();
  if (job && lastCutter && !s.cutter) job = null;   // the cutter was taken out: the job is over
  lastCutter = s.cutter;
  // Steps are only read when they are on screen, and not while a program moves the machine
  let jobText = '';
  for (const key of ['flat', 'gear']) {
    const tooth = s.divide ? s.tooth : 0;
    if (tooth !== lastTooth[key]) {   // a tap on a per-side step is for that side only
      lastTooth[key] = tooth;
      overrides[key].delete(3);
      overrides[key].delete(4);
    }
    if (lock.busy || !(open || job === key)) continue;
    const done = doneFlags(key);
    paintSteps(key, done);
    if (job === key) {
      const at = currentStep(done.length, new Set(done.flatMap((d, i) => (d ? [i] : []))));
      if (at < 0) job = null;                          // finished: the card keeps the ticks
      else {
        const n = key === 'flat' ? flat?.sides : gear?.teeth;
        const pos = positionLine(key === 'flat' ? 'Side' : 'Tooth', s, n);
        jobText = [pos, `Next: ${shortSteps(key)[at]}`].filter(Boolean).join(' · ');
      }
    }
  }
  const show = !!s.cutter || s.locked || !!jobText;
  if (line.hidden === show) line.hidden = !show;
  if (!show) return;
  set(line, jobText
    ? `${jobText} · C ${s.angle.toFixed(1)}°`
    : [
      `C ${s.angle.toFixed(1)}°`,
      s.divide ? `tooth ${s.tooth}/${s.divide}` : null,
      s.cutter ? (s.on ? `live ${s.rpm} rpm` : 'live off') : null
    ].filter(Boolean).join(' · '));
}
