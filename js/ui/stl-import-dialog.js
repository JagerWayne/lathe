// Import STL (Parts and files): a mesh file becomes a part, loaded the same way as Load project.
import { CONFIG } from '../config.js';
import { state } from '../state.js';
import { parseStl, stlToProject } from '../modules/stl-import.js';
import { serializeProject } from '../modules/export.js';
import { ANGLES } from '../workpiece/profile.js';
import { loadProjectText } from './project.js';
import { notify } from './toast.js';
import { confirmCutAway } from './ask.js';
import { lock } from '../sim/machine-control.js';

const $ = (id) => document.getElementById(id);
const text = CONFIG.ui.stlImport;
const machine = CONFIG.machine;
const dialog = $('stl-import-dialog');
const AXES = ['x', 'y', 'z'];
let parsed = null;   // { triangles, size } of the file open
let warned = null;   // the options the warnings were shown for

const fill = (template, values) => template.replace(/\{(\w+)\}/g, (_, k) => values[k]);
const mm = (cm) => cm * 10;

$('btn-stl-import').textContent = text.button;
$('stl-import-title').textContent = text.title;
$('stl-import-axis-label').textContent = text.axisLabel;
$('stl-import-flip-label').textContent = text.flipLabel;
$('stl-import-scale-label').textContent = text.scaleLabel;
$('stl-import-fit').textContent = text.fitButton;
$('stl-import-material-label').textContent = text.materialLabel;
$('stl-import-warnings-title').textContent = text.warningsTitle;
$('stl-import-cancel').textContent = text.cancel;
$('stl-import-load').textContent = text.load;
$('stl-import-axis').replaceChildren(...AXES.map((a) => new Option(text.axisNames[a], a)));
$('stl-import-material').replaceChildren(...CONFIG.materials.materials.map((m) => new Option(m.label, m.id)));

/** The machine's limits, in cm as config/machine.json has them. */
function limits() {
  const stock = machine.stock;
  return {
    minDia: stock.diameter.min,
    maxDia: Math.min(stock.diameter.max, machine.workholding[state.chuckType].maxStockDia),
    minLen: stock.length.min,
    maxLen: stock.length.max,
    angles: ANGLES,
    material: $('stl-import-material').value,
    chuckType: state.chuckType
  };
}

/** The spindle axis: the odd one out when two sides match (a round bar), else the longest side. */
function guessAxis(size) {
  const same = (a, b) => Math.abs(a - b) <= text.axisTol * Math.max(a, b);
  const [x, y, z] = AXES.map((a) => size[a]);
  if (same(x, y) && !same(x, z)) return 'z';
  if (same(x, z) && !same(x, y)) return 'y';
  if (same(y, z) && !same(x, y)) return 'x';
  return AXES.reduce((best, a) => (size[a] > size[best] ? a : best), 'x');
}

function options() {
  return { axis: $('stl-import-axis').value, flip: $('stl-import-flip').checked, scale: Number($('stl-import-scale').value) / 100 };
}

function showError(message) {
  $('stl-import-error').textContent = message;
  $('stl-import-error').hidden = false;
}

/** Any change to the options drops the warnings, so they are checked again. */
function clearWarnings() {
  warned = null;
  $('stl-import-warnings').hidden = true;
  $('stl-import-error').hidden = true;
  $('stl-import-load').textContent = text.load;
}

/** Largest scale (whole %) at which the part fits the machine's length and chuck. */
function fitScale() {
  const axis = $('stl-import-axis').value;
  const L = limits();
  const along = parsed.size[axis];
  const across = Math.max(...AXES.filter((a) => a !== axis).map((a) => parsed.size[a]));
  return Math.max(1, Math.floor(Math.min(100, 100 * mm(L.maxLen) / along, 100 * mm(L.maxDia) / across)));
}

function openDialog() {
  $('stl-import-status').textContent = text.reading;
  $('stl-import-status').hidden = false;
  $('stl-import-form').hidden = true;
  if (!dialog.open) dialog.showModal();
}

function showForm() {
  const { size } = parsed;
  $('stl-import-size').textContent = fill(text.size, { x: size.x.toFixed(1), y: size.y.toFixed(1), z: size.z.toFixed(1) });
  $('stl-import-axis').value = guessAxis(size);
  $('stl-import-flip').checked = false;
  $('stl-import-scale').value = text.scaleDefault;
  $('stl-import-material').value = state.material;
  clearWarnings();
  $('stl-import-status').hidden = true;
  $('stl-import-form').hidden = false;
}

$('btn-stl-import').addEventListener('click', () => {
  if (lock.blocked()) return;
  $('stl-input').click();
});

$('stl-input').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file || lock.blocked()) return;
  if (file.size > text.maxMB * 1e6) return notify(fill(text.tooBig, { mb: text.maxMB }));
  openDialog();
  await new Promise((done) => setTimeout(done, 30));   // let "Reading…" paint before the work
  try {
    parsed = parseStl(await file.arrayBuffer());
  } catch (err) {
    dialog.close();
    return notify(err.message);
  }
  if (dialog.open) showForm();
});

dialog.addEventListener('close', () => {
  parsed = null;
  clearWarnings();
});

$('stl-import-cancel').addEventListener('click', () => dialog.close());
for (const id of ['stl-import-axis', 'stl-import-flip', 'stl-import-scale', 'stl-import-material']) {
  $(id).addEventListener('change', clearWarnings);
}
$('stl-import-fit').addEventListener('click', () => {
  $('stl-import-scale').value = fitScale();
  clearWarnings();
});

$('stl-import-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (lock.blocked() || !parsed) return;
  const opt = options();
  if (!(opt.scale > 0)) return showError(text.badScale);
  let converted;
  try {
    converted = stlToProject(parsed, opt, limits());
  } catch (err) {
    return showError(err.message);
  }
  const { project, warnings } = converted;
  // Warnings are shown first; a second press loads the part with them
  const key = JSON.stringify([opt, $('stl-import-material').value]);
  if (warnings.length && warned !== key) {
    warned = key;
    $('stl-import-warning-list').replaceChildren(...warnings.map((w) => {
      const li = document.createElement('li');
      li.textContent = w;
      return li;
    }));
    $('stl-import-warnings').hidden = false;
    $('stl-import-load').textContent = text.loadAnyway;
    return;
  }
  if (!(await confirmCutAway()) || lock.blocked()) return;
  let file;
  try {
    file = serializeProject(project);
  } catch (err) {
    return showError(err.message);
  }
  dialog.close();
  loadProjectText(file);
});
