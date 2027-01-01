// Project tab: the part designer (New part, Continue), My parts, and the samples as cards with
// "Run program" and, when a design exists, "Edit in designer". Loaded after design-dialog.js and gcode-tab.js.
import { CONFIG } from '../config.js';
import { SAMPLE_DESIGNS } from '../modules/design-samples.js';
import { fromStored } from '../modules/design-common.js';
import { cleanName, partLabel } from '../modules/part-names.js';
import { openDesigner, newPart, savedParts, removePart, currentPartName, hasPart } from './design-dialog.js';
import { drawSamples } from './samples.js';
import { loadSample } from './gcode-tab.js';
import { ask } from './ask.js';
import { notify } from './toast.js';

const $ = (id) => document.getElementById(id);
const t = CONFIG.ui.designer;
const materialName = (id) => CONFIG.materials.materials.find((m) => m.id === id)?.label ?? id;
const button = (label, onClick, cls = 'btn') => Object.assign(document.createElement('button'), { type: 'button', className: cls, textContent: label, onclick: onClick });

$('part-card-title').textContent = t.partCard;
$('btn-part-new').textContent = t.newPart;
$('my-parts-title').textContent = t.myParts;
$('samples-card-title').textContent = t.samples;
$('samples-hint').textContent = t.samplesHint;

/** The part buttons and My parts, from what is saved now. */
function renderParts() {
  $('btn-design').textContent = hasPart() ? t.continuePart.replace('{name}', partLabel(currentPartName(), t.untitled)) : t.tryExample;
  const parts = savedParts();
  $('my-parts-empty').textContent = t.noParts;
  $('my-parts-empty').hidden = parts.length > 0;
  $('my-parts').replaceChildren(...parts.map((p) => {
    const row = document.createElement('li');
    row.className = 'part-row';
    const info = document.createElement('div');
    info.className = 'part-info';
    info.append(Object.assign(document.createElement('strong'), { textContent: p.name }),
      Object.assign(document.createElement('span'), { textContent: materialName(p.design.material) }));
    const open = button(t.openPart, () => openDesigner({ next: p.design, partName: p.name, from: p.name, askText: t.askText.replace('{name}', p.name) }).then(renderParts));
    const del = button(t.delete, async () => {
      const answer = await ask(t.deleteTitle, t.deleteText.replace('{name}', p.name), [
        { label: t.keepIt, value: false, primary: true },
        { label: t.delete, value: true }
      ]);
      if (answer !== true) return;
      if (!removePart(p.name)) return notify(t.saveFailed);
      notify(t.deleted.replace('{name}', p.name));
      renderParts();
    });
    row.append(info, open, del);
    return row;
  }));
}

// New part: a small sheet for the name and material; the designer then opens on a blank part
const dialog = $('new-part-dialog');
$('new-part-title').textContent = t.newPartTitle;
$('new-part-hint').textContent = t.newPartHint;
$('new-part-name-label').textContent = t.name;
$('new-part-name').placeholder = t.namePlaceholder;
$('new-part-material-label').textContent = t.material;
$('new-part-material').append(...CONFIG.materials.materials.map((m) => new Option(m.label, m.id)));
$('new-part-create').textContent = t.createPart;
$('new-part-cancel').textContent = t.cancel;
$('btn-part-new').addEventListener('click', () => {
  $('new-part-name').value = '';
  $('new-part-material').value = CONFIG.materials.defaultMaterial;
  $('new-part-error').hidden = true;
  dialog.showModal();
  $('new-part-name').focus();
});
$('new-part-cancel').addEventListener('click', () => dialog.close());
$('new-part-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const n = cleanName($('new-part-name').value);
  if (!n) {
    $('new-part-error').textContent = t.nameFirst;
    $('new-part-error').hidden = false;
    return $('new-part-name').focus();
  }
  dialog.close();
  await newPart(n, $('new-part-material').value);
  renderParts();
});

// Samples: a card per sample. Run program loads it (the G-code tab then shows it).
async function runSample(sample) {
  if (!(await loadSample(sample))) return;
  document.querySelector('.tab-btn[data-tab="gcode"]').click();
}
const sampleActions = (sample) => {
  const design = SAMPLE_DESIGNS[sample.id] ?? null;
  const actions = [{ label: t.runSample, primary: true, run: () => runSample(sample) }];
  if (design) actions.push({ label: t.editSample, run: () => openDesigner({ next: fromStored(design), partName: sample.name, askText: t.startAskText, fresh: true }).then(renderParts) });
  return actions;
};

// Worked out when the Project tab is first opened (and again after that, where it is already drawn)
document.querySelector('.tab-btn[data-tab="project"]').addEventListener('click', () => {
  drawSamples($('project-samples'), sampleActions);
  renderParts();
});
$('design-dialog').addEventListener('close', renderParts);
renderParts();
