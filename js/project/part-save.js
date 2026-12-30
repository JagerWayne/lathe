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
let ready = false;     // false until a saved part has been read and the question answered
let failing = false;   // one failure is shown; the same failure is not shown again

/** Writes the part, or removes the record when nothing has been cut. Failures are shown once. */
export async function savePart() {
  clearTimeout(timer);
  timer = null;
  if (!ready) return;
  try {
    if (blankUntouched()) await run('readwrite', (s) => s.delete(KEY));
    else await run('readwrite', (s) => s.put(projectText(), KEY));
    failing = false;
  } catch (err) {
    if (!failing) notify(`Could not save the part: ${reason(err)}. It will not survive a reload.`);
    failing = true;
  }
}

/** A change happened: save a moment later, and at most once per delay while cutting goes on. */
function markChanged() {
  if (ready && !timer) timer = setTimeout(savePart, CONFIG.ui.partSave.delayMs);
}
events.partChanged = markChanged;
document.addEventListener('visibilitychange', () => { if (document.hidden) savePart(); });

async function offerSaved() {
  let text;
  try {
    text = await run('readonly', (s) => s.get(KEY));
  } catch (err) {
    notify(`Could not read the saved part: ${reason(err)}. It will not be replaced until you answer.`);
    return;
  }
  if (!text) {
    ready = true;
    return;
  }
  const choice = await ask('Continue where you left off?', 'A part you were cutting is saved on this device.', [
    { label: 'Continue', value: 'continue', primary: true },
    { label: 'Start a new blank', value: 'new' }
  ]);
  if (choice === 'continue') {
    if (loadProjectText(text)) ready = true;
    else notify('The saved part was not loaded. It is still saved.');
  } else if (choice === 'new') {
    try {
      await run('readwrite', (s) => s.delete(KEY));
    } catch (err) {
      notify(`Could not clear the saved part: ${reason(err)}`);
    }
    ready = true;
  }
}

started.then(offerSaved);
