// Tips on the first visit, the Help button, and the "Make your first part" steps.
// Texts and step list: config/ui.json "help". Step tests: js/modules/lesson.js.
import { CONFIG } from '../config.js';
import { state } from '../state.js';
import { profileRadii } from '../workpiece/profile.js';
import { events } from '../events.js';
import { progress } from '../modules/lesson.js';
import { notify } from './toast.js';

const cfg = CONFIG.ui.help;
const $ = (id) => document.getElementById(id);
const dialog = $('help-dialog');
const lesson = $('lesson');
const steps = cfg.steps;

$('help-title').textContent = cfg.title;
$('help-tips').replaceChildren(...cfg.tips.map((text) => Object.assign(document.createElement('li'), { textContent: text })));
$('help-lesson').textContent = cfg.lessonButton;
$('help-close').textContent = cfg.close;
$('lesson-title').textContent = cfg.lessonTitle;
$('lesson-close').textContent = cfg.lessonClose;

let start = null;    // {x, z, sum} when the lesson began; null when it is not running
let done = [];       // ids of the steps done
let saved = false;

function seen() {
  try { return localStorage.getItem(cfg.seenKey) === '1'; } catch { return false; }
}
function markSeen() {
  try { localStorage.setItem(cfg.seenKey, '1'); } catch { /* storage blocked: the tips show again on reload */ }
}

function openTips() {
  if (!dialog.open) dialog.showModal();
}
/** Called when the welcome screen is left: the tips open once, on the first visit. */
export function offerTips() {
  if (seen()) return;
  markSeen();
  openTips();
}

// Sum of the blank's outer radii (cm), slice by slice. Any cut lowers it; the largest radius would not, as cuts are local
function stockSum() {
  let sum = 0;
  for (const r of profileRadii) sum += r;
  return sum;
}

function probe() {
  return {
    powerOn: state.powerOn,
    moved: state.carriageX !== start.x || state.carriageZ !== start.z,
    cut: stockSum() < start.sum - 0.001,
    saved
  };
}

function render() {
  const next = steps.find((s) => !done.includes(s.id));
  $('lesson-steps').replaceChildren(...steps.map((s) => {
    const li = Object.assign(document.createElement('li'), { textContent: s.text });
    if (done.includes(s.id)) li.className = 'done';
    else if (s === next) li.className = 'next';
    return li;
  }));
}

/** Ticks the steps the machine has reached. Runs a few times a second from the frame loop. */
export function updateLesson() {
  if (!start) return;
  const before = done.length;
  done = progress(steps, done, probe());
  if (done.length === before) return;
  render();
  const next = steps.find((s) => !done.includes(s.id));
  notify(next ? `${cfg.next}${next.text}` : cfg.done);
}

function startLesson() {
  dialog.close();
  start = { x: state.carriageX, z: state.carriageZ, sum: stockSum() };
  done = [];
  saved = false;
  render();
  lesson.hidden = false;
  notify(`${cfg.next}${steps[0].text}`);
}

$('help-lesson').addEventListener('click', startLesson);
$('help-close').addEventListener('click', () => dialog.close());
$('lesson-close').addEventListener('click', () => { start = null; lesson.hidden = true; });
$('btn-help').addEventListener('click', openTips);
events.projectSaved = () => {
  if (!start) return;
  saved = true;
  updateLesson();
};
