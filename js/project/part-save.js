// Keeps the cut part on this device, so a reload or a closed tab does not lose it.
// The record is kept in IndexedDB: a milled part can be larger than localStorage allows.
import { CONFIG } from '../config.js';
import { events } from '../events.js';
import { blankUntouched } from '../workpiece/profile.js';
import { projectText } from './files.js';
import { notify } from '../ui/toast.js';
import { ask } from '../ui/ask.js';
import { loadProjectText } from '../ui/project.js';
import { started } from '../ui/splash.js';

const DB = 'lathe-save';
const STORE = 'kv';
const KEY = 'part';
const UNREADABLE = 'part-unreadable';   // a saved part that could not be loaded is copied here, not lost
let opening = null;

const db = () => (opening ??= new Promise((resolve, reject) => {
  const request = indexedDB.open(DB, 1);
  request.onupgradeneeded = () => request.result.createObjectStore(STORE);
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => { opening = null; reject(request.error); };
}));

/** One request in its own transaction. Resolves once it has committed, rejects on failure or abort. */
async function run(mode, make) {
  const tx = (await db()).transaction(STORE, mode);
  const request = make(tx.objectStore(STORE));
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve(request.result ?? null);
    tx.onerror = () => reject(tx.error ?? request.error);
    tx.onabort = () => reject(tx.error ?? new Error('the save was cancelled'));
  });
}

const reason = (err) => err?.message || err?.name || 'unknown error';
let timer = null;
let ready = false;     // false until the saved part has been read and the question answered
let pending = false;   // this tab changed the part and has not saved it yet
let failing = false;   // one failure is shown; the same failure is not shown again

function arm() {
  if (!timer) timer = setTimeout(savePart, CONFIG.ui.partSave.delayMs);
}

/**
 * Writes this tab's part, or removes the record when nothing has been cut. Only a tab with a change
 * writes, so an untouched tab never removes a part another tab saved. A failure is retried.
 */
export async function savePart() {
  clearTimeout(timer);
  timer = null;
  if (!ready || !pending) return;
  pending = false;
  try {
    if (blankUntouched()) await run('readwrite', (s) => s.delete(KEY));
    else await run('readwrite', (s) => s.put(projectText(), KEY));
    failing = false;
  } catch (err) {
    pending = true;
    arm();
    if (!failing) notify(`Could not save the part: ${reason(err)}. It will be retried. It will not survive a reload until it is saved.`);
    failing = true;
  }
}

/** A change happened: save a moment later, and at most once per delay while cutting goes on. */
function markChanged() {
  pending = true;
  if (ready) arm();
}
events.partChanged = markChanged;
// Leaving with a cut that is not saved yet asks first (a save a moment later is usually in time)
window.addEventListener('beforeunload', (e) => { if (pending && !blankUntouched()) e.preventDefault(); });
document.addEventListener('visibilitychange', () => { if (document.hidden) savePart(); });

/** Saving may start: from now on changes are saved. */
function becomeReady() {
  ready = true;
  if (pending) arm();
}

async function offerSaved() {
  let text;
  try {
    text = await run('readonly', (s) => s.get(KEY));
  } catch (err) {
    // Nothing can be copied when reading fails: new changes replace the record, and this says so
    notify(`Could not read the saved part (${reason(err)}). New changes will replace it.`);
    becomeReady();
    return;
  }
  if (!text) {
    becomeReady();
    return;
  }
  const choice = await ask('Continue where you left off?', 'A part you were cutting is saved on this device.', [
    { label: 'Continue', value: 'continue', primary: true },
    { label: 'Start a new blank', value: 'new' }
  ]);
  if (choice === 'continue') {
    if (loadProjectText(text)) {
      becomeReady();
      return;
    }
    // Unreadable: keep a copy so nothing is lost, then carry on with new changes
    try {
      await run('readwrite', (s) => s.put(text, UNREADABLE));
      notify('The saved part could not be read. A copy is kept, and new changes are saved.');
    } catch (err) {
      notify(`The saved part could not be read or copied (${reason(err)}). New changes will replace it.`);
    }
    becomeReady();
  } else if (choice === 'new') {
    try {
      await run('readwrite', (s) => s.delete(KEY));
    } catch (err) {
      notify(`Could not clear the saved part: ${reason(err)}`);
    }
    becomeReady();
  }
}

started.then(offerSaved);
