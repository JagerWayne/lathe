// Asks whether to keep a parted-off piece. Save downloads it as an STL file and
// leaves it in the chip pan; Discard removes it. Several cuts are asked in turn.
import { CONFIG } from '../config.js';
import { events } from '../events.js';
import { downloadStl } from '../project/files.js';
import { removePiece } from '../workpiece/offcuts.js';
import { stopFeed } from '../sim/feed.js';

const dialog = document.getElementById('cut-part-dialog');
const label = document.getElementById('cut-part-size');
const queue = [];

function showNext() {
  if (dialog.open || !queue.length) return;
  label.textContent = `Length ${queue[0].length.toFixed(1)} mm, largest Ø${queue[0].dia.toFixed(1)} mm`;
  dialog.showModal();
}

function answer(save) {
  const cut = queue.shift();
  if (save) downloadStl(cut.stl, `lathe-cut-part-${++answer.saved}.stl`);
  else removePiece(cut.piece);
  dialog.close();
  showNext();
}
answer.saved = 0;

events.pieceCut = (cut) => {
  if (!CONFIG.ui.askAboutCutPart) return;
  stopFeed();
  queue.push(cut);
  showNext();
};
document.getElementById('cut-part-save').addEventListener('click', () => answer(true));
document.getElementById('cut-part-discard').addEventListener('click', () => answer(false));
// Escape must not skip the question
dialog.addEventListener('cancel', (e) => e.preventDefault());
