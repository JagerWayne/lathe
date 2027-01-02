// Parts and files: blueprint challenge, save, load and STL export.
import { state, stock } from '../state.js';
import { blueprints, activeBlueprint, startBlueprint, stopBlueprint, currentScore } from '../project/blueprint.js';
import { captureSlices, saveModel, suggestedStlName, fillQualityChoices, fillFormatChoices, formatNamed, leavesOut, saveProject, readProject, PROJECT_MAX_CHARS } from '../project/files.js';
import { rebuildWorkpieceMesh } from '../workpiece/mesh.js';
import { clearPieces } from '../workpiece/offcuts.js';
import { clearHistory } from '../sim/history.js';
import { stopFeed } from '../sim/feed.js';
import { retractClear } from '../sim/collision.js';
import { updateBlankPreview } from '../scene/preview.js';
import { resetStock, setMaterial, setChuckType, showStockSize } from './panels.js';
import { notify } from './toast.js';
import { confirmCutAway } from './ask.js';
import { lock } from '../sim/machine-control.js';
import { CONFIG } from '../config.js';
import { events } from '../events.js';
import { getSettings, setSettings } from '../sim/executor.js';
import { loadAutosave } from '../project/program-files.js';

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
  showStockSize();
  updateScore();
});
$('btn-bp-stop').addEventListener('click', () => {
  stopBlueprint();
  updateScore();
});

export function updateScore() {
  const s = currentScore();
  const t = CONFIG.ui.text.score;
  const text = s?.notScored ? `${activeBlueprint.name}\n${t.notScored}` : s
    ? `${activeBlueprint.name}\n${t.within.replace('{tol}', activeBlueprint.toleranceMm)}: ${s.percentWithin.toFixed(1)}%\n${t.worst}: ${s.maxErrorMm.toFixed(2)} mm\n${t.overcut}: ${s.overcutMm.toFixed(2)} mm\n${t.leftover}: ${s.leftoverMm.toFixed(2)} mm`
    : 'No challenge running.';
  if ($('bp-score').textContent !== text) $('bp-score').textContent = text;
}

$('btn-save').addEventListener('click', () => {
  try {
    saveProject({ program: loadAutosave(), tools: getSettings().tools });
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
fillFormatChoices($('stl-format'));
$('stl-format-label').textContent = stlText.formatLabel;
const showStlExtension = () => { $('stl-ext').textContent = formatNamed($('stl-format').value).ext; };
$('stl-format').addEventListener('change', showStlExtension);
$('stl-real-label').textContent = stlText.realThreads;
// The note and the real-thread box follow the part as it is now
function showStlNote() {
  const cap = captureSlices(), real = $('stl-real-threads').checked;
  $('stl-real-row').hidden = !cap.threaded;
  $('stl-note').hidden = !leavesOut(cap, real);
  $('stl-note').textContent = real && cap.threaded ? stlText.realThreadNote : stlText.threadNote;
}
$('stl-real-threads').addEventListener('change', showStlNote);
$('btn-stl').addEventListener('click', () => {
  $('stl-name').value = suggestedStlName(stlText.partDefault);
  $('stl-real-threads').checked = false;
  showStlNote();
  showStlExtension();
  $('stl-dialog').showModal();
});
$('stl-cancel').addEventListener('click', () => $('stl-dialog').close());
$('stl-form').addEventListener('submit', (e) => {
  e.preventDefault();
  $('stl-dialog').close();
  saveModel(captureSlices(), $('stl-name').value, stlText.partDefault, $('stl-quality').value, $('stl-format').value, $('stl-real-threads').checked)
    .catch((err) => notify(`Export failed: ${err.message}`));
});
$('btn-load').addEventListener('click', () => $('file-input').click());

export function loadProjectText(text) {
  if (lock.blocked()) return false;
  stopFeed();
  let project;
  try {
    project = readProject(text);
  } catch (err) {
    notify(err.message);
    return false;
  }
  // Only files that hold a tool table or program change them; older files leave both alone
  if (project.tools) {
    const known = (tool) => CONFIG.ui.mountedTools.some((t) => t.key === tool) || Object.hasOwn(CONFIG.tools.liveTools, tool);
    const tools = Object.fromEntries(Object.entries(project.tools).filter(([, e]) => !e.tool || known(e.tool)));
    setSettings({ tools });
  }
  stopBlueprint();
  clearPieces();
  rebuildWorkpieceMesh();
  clearHistory();
  setMaterial(state.material);
  if (!setChuckType(state.chuckType)) setChuckType('faceplate');
  updateBlankPreview(false);
  $('btn-reset-stock').textContent = CONFIG.ui.text.newBlank;
  showStockSize();
  retractClear();
  updateScore();
  if (project.program !== undefined) events.projectProgram(project.program);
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

