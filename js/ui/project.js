// Project tab: blueprint challenge, save, load and STL export.
import { state, stock } from '../state.js';
import { blueprints, activeBlueprint, startBlueprint, stopBlueprint, currentScore } from '../project/blueprint.js';
import { captureSlices, saveStl, suggestedStlName, fillQualityChoices, hasTextures, saveProject, readProject, PROJECT_MAX_CHARS } from '../project/files.js';
import { rebuildWorkpieceMesh } from '../workpiece/mesh.js';
import { clearPieces } from '../workpiece/offcuts.js';
import { clearHistory } from '../sim/history.js';
import { stopFeed } from '../sim/feed.js';
import { retractClear } from '../sim/collision.js';
import { updateBlankPreview } from '../scene/preview.js';
import { resetStock, setMaterial, setChuckType } from './panels.js';
import { notify } from './toast.js';
import { confirmCutAway } from './ask.js';
import { lock } from '../sim/machine-control.js';
import { CONFIG } from '../config.js';

const $ = (id) => document.getElementById(id);
const select = $('sel-blueprint');
blueprints.forEach((bp, i) => select.appendChild(new Option(bp.name, i)));

$('btn-bp-start').addEventListener('click', async () => {
  if (lock.blocked() || !(await confirmCutAway())) return;
  const bp = blueprints[Number(select.value)];
  setMaterial(bp.material);
  startBlueprint(Number(select.value));
  state.chuckType = 'faceplate';
  resetStock();
  setChuckType('faceplate');
  $('rng-stock-dia').value = state.stockDia;
  $('rng-stock-len').value = state.stockLen;
  $('val-stock-dia').textContent = `${state.stockDia.toFixed(1)} cm`;
  $('val-stock-len').textContent = `${state.stockLen.toFixed(1)} cm`;
  updateScore();
});
$('btn-bp-stop').addEventListener('click', () => {
  stopBlueprint();
  updateScore();
});

export function updateScore() {
  const s = currentScore();
  const text = s?.notScored ? `${activeBlueprint.name}\nNot scored: the part is milled.` : s
    ? `${activeBlueprint.name}\nWithin ±${activeBlueprint.toleranceMm} mm: ${s.percentWithin.toFixed(1)}%\nWorst error: ${s.maxErrorMm.toFixed(2)} mm`
    : 'No challenge running.';
  if ($('bp-score').textContent !== text) $('bp-score').textContent = text;
}

$('btn-save').addEventListener('click', () => {
  try {
    saveProject();
  } catch (err) {
    notify(err.message);
  }
});
const stlText = CONFIG.ui.stlName;
$('stl-title').textContent = stlText.exportTitle;
$('stl-name-label').textContent = stlText.label;
$('stl-export').textContent = stlText.export;
$('stl-cancel').textContent = stlText.cancel;
$('stl-name').maxLength = stlText.maxLength + 4;
$('stl-quality-label').textContent = stlText.qualityLabel;
fillQualityChoices($('stl-quality'));
$('stl-note').textContent = stlText.threadNote;
$('btn-stl').addEventListener('click', () => {
  $('stl-name').value = suggestedStlName(stlText.partDefault);
  $('stl-note').hidden = !hasTextures();
  $('stl-dialog').showModal();
});
$('stl-cancel').addEventListener('click', () => $('stl-dialog').close());
$('stl-form').addEventListener('submit', (e) => {
  e.preventDefault();
  $('stl-dialog').close();
  saveStl(captureSlices(), $('stl-name').value, stlText.partDefault, $('stl-quality').value)
    .catch((err) => notify(`Export failed: ${err.message}`));
});
$('btn-load').addEventListener('click', () => $('file-input').click());

export function loadProjectText(text) {
  if (lock.blocked()) return false;
  stopFeed();
  try {
    readProject(text);
  } catch (err) {
    notify(err.message);
    return false;
  }
  stopBlueprint();
  clearPieces();
  rebuildWorkpieceMesh();
  clearHistory();
  setMaterial(state.material);
  if (!setChuckType(state.chuckType)) setChuckType('faceplate');
  updateBlankPreview(false);
  $('btn-reset-stock').textContent = 'Reset Stock Blank';
  $('rng-stock-dia').value = stock.dia;
  $('rng-stock-len').value = stock.len;
  $('val-stock-dia').textContent = `${stock.dia.toFixed(1)} cm`;
  $('val-stock-len').textContent = `${stock.len.toFixed(1)} cm`;
  retractClear();
  updateScore();
  notify('Project loaded');
  return true;
}

$('file-input').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  if (file.size > PROJECT_MAX_CHARS) return notify('That file is too large');
  const text = await file.text();
  if (await confirmCutAway()) loadProjectText(text);
});

