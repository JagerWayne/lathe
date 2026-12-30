// Asks whether to keep a parted-off piece. Save makes its STL file and downloads it,
// leaving the piece in the chip pan; Discard removes it. Several cuts are asked in turn.
import { CONFIG } from '../config.js';
import { events } from '../events.js';
import { saveModel, suggestedStlName, fillQualityChoices, fillFormatChoices, formatNamed, hasTextures } from '../project/files.js';
import { removePiece } from '../workpiece/offcuts.js';
import { stopFeed } from '../sim/feed.js';

const dialog = document.getElementById('cut-part-dialog');
const label = document.getElementById('cut-part-size');
const nameField = document.getElementById('cut-part-name');
const discardButton = document.getElementById('cut-part-discard');
const quality = document.getElementById('cut-part-quality');
const note = document.getElementById('cut-part-note');
const text = CONFIG.ui.stlName;
const queue = [];
const TEXT = CONFIG.ui.parts;
document.getElementById('cut-part-name-label').textContent = text.label;
document.getElementById('cut-part-quality-label').textContent = text.qualityLabel;
fillQualityChoices(quality);
const format = document.getElementById('cut-part-format');
const extension = document.getElementById('cut-part-ext');
document.getElementById('cut-part-format-label').textContent = text.formatLabel;
fillFormatChoices(format);
const showExtension = () => { extension.textContent = formatNamed(format.value).ext; };
format.addEventListener('change', showExtension);
showExtension();
note.textContent = text.threadNote;
nameField.maxLength = text.maxLength + 4;       // room to type ".stl"

function showNext() {
  if (dialog.open || !queue.length) return;
  label.textContent = `Length ${queue[0].length.toFixed(1)} mm, largest Ø${queue[0].dia.toFixed(1)} mm`;
  nameField.value = suggestedStlName(text.cutDefault);
  showExtension();
  note.hidden = !queue[0].cap.textures;
  discardButton.textContent = queue[0].listed ? TEXT.close : TEXT.discard;
  dialog.showModal();
}

function answer(save) {
  const cut = queue.shift();
  if (save) {
    saveModel(cut.cap, nameField.value, text.cutDefault, quality.value, format.value)
      .catch((err) => events.notify(`Save failed: ${err.message}`));
  } else if (!cut.listed) removePiece(cut.piece);   // a listed piece is still in the chip pan
  dialog.close();
  showNext();
}

/** A piece from the Parts list: Save writes its STL, Close leaves it in the chip pan. */
export function askAboutPart(entry) {
  queue.push({ ...entry, listed: true });
  showNext();
}

events.pieceCut = (cut) => {
  if (!CONFIG.ui.askAboutCutPart) return;
  stopFeed();
  queue.push(cut);
  showNext();
};
// Save button, or Enter in the name field
document.getElementById('cut-part-form').addEventListener('submit', (e) => {
  e.preventDefault();
  answer(true);
});
discardButton.addEventListener('click', () => answer(false));
// Escape must not skip the question
dialog.addEventListener('cancel', (e) => e.preventDefault());
