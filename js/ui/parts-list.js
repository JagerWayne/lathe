// Parts and files: the pieces cut off in this visit. Save opens the cut-part dialog for that piece.
import { CONFIG } from '../config.js';
import { partsList, onParts } from '../project/parts.js';
import { askAboutPart } from './cut-part.js';

const text = CONFIG.ui.parts;
const host = document.getElementById('parts-list');
document.getElementById('parts-title').textContent = text.title;
document.getElementById('parts-hint').textContent = text.hint;

function draw() {
  const items = partsList().map((entry) => {
    const li = document.createElement('li');
    const label = document.createElement('span');
    label.textContent = text.size.replace('{dia}', entry.dia.toFixed(1)).replace('{length}', entry.length.toFixed(1));
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'btn';
    button.textContent = text.save;
    button.addEventListener('click', () => askAboutPart(entry));
    li.append(label, button);
    return li;
  });
  if (!items.length) {
    const li = document.createElement('li');
    li.textContent = text.empty;
    items.push(li);
  }
  host.replaceChildren(...items);
}

onParts(draw);
draw();
