// Asks whether to keep a parted-off piece. Save makes its STL file and downloads it,
// leaving the piece in the chip pan; Discard removes it. Several cuts are asked in turn.
import { CONFIG } from '../config.js';
import { events } from '../events.js';
import { saveStl, suggestedStlName, fillQualityChoices, hasTextures } from '../project/files.js';
import { removePiece } from '../workpiece/offcuts.js';
import { stopFeed } from '../sim/feed.js';

const dialog = document.getElementById('cut-part-dialog');
const label = document.getElementById('cut-part-size');
const nameField = document.getElementById('cut-part-name');
const quality = document.getElementById('cut-part-quality');
const note = document.getElementById('cut-part-note');
const text = CONFIG.ui.stlName;
const queue = [];
document.getElementById('cut-part-name-label').textContent = text.label;
document.getElementById('cut-part-quality-label').textContent = text.qualityLabel;
fillQualityChoices(quality);
note.textContent = text.threadNote;
nameField.maxLength = text.maxLength + 4;       // room to type ".stl"

function showNext() {
  if (dialog.open || !queue.length) return;
  label.textContent = `Length ${queue[0].length.toFixed(1)} mm, largest Ø${queue[0].dia.toFixed(1)} mm`;
  nameField.value = suggestedStlName(text.cutDefault);
  note.hidden = !queue[0].cap.textures;
  dialog.showModal();
}

function answer(save) {
  const cut = queue.shift();
  if (save) {
    saveStl(cut.cap, nameField.value, text.cutDefault, quality.value)
      .catch((err) => events.notify(`Save failed: ${err.message}`));
  } else removePiece(cut.piece);
  dialog.close();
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
document.getElementById('cut-part-discard').addEventListener('click', () => answer(false));
// Escape must not skip the question
dialog.addEventListener('cancel', (e) => e.preventDefault());
