// "What's new" after an update: a short card, shown once per version after the welcome
// screen. Texts: config/ui.json "whatsNew". A card, not a question: it never blocks saving.
import { CONFIG } from '../config.js';
import { whatsNewFor } from '../modules/prefs.js';
import { started } from './splash.js';

const cfg = CONFIG.ui.whatsNew;
// Builds before 0.28 could write the next version under the old key while still running old code
const VERSION_KEY = 'lathe-note-seen';
const current = String(CONFIG.version.version);

// Read now, before the welcome screen can mark the tips as seen
let previous = null;
let tipsSeen = false;
try {
  previous = localStorage.getItem(VERSION_KEY);
  tipsSeen = localStorage.getItem(CONFIG.ui.help.seenKey) === '1'
    || localStorage.getItem('lathe-version-seen') !== null;
} catch { /* storage blocked: nothing is shown */ }
const firstVisit = previous === null && !tipsSeen;
try { localStorage.setItem(VERSION_KEY, current); } catch { /* not kept: may show again */ }

const entry = whatsNewFor({ previous, current, notes: cfg.notes, firstVisit });
if (entry) {
  const card = document.getElementById('whats-new');
  document.getElementById('whats-new-title').textContent = entry.title;
  document.getElementById('whats-new-items').replaceChildren(...entry.items.map((text) =>
    Object.assign(document.createElement('li'), { textContent: text })));
  const close = document.getElementById('whats-new-close');
  close.textContent = cfg.close;
  close.addEventListener('click', () => { card.hidden = true; });
  // Leaving the welcome screen opens the tips first (help.js): the card waits until they close
  started.then(() => {
    const help = document.getElementById('help-dialog');
    if (help.open) help.addEventListener('close', () => { card.hidden = false; }, { once: true });
    else card.hidden = false;
  });
}
