// Tips on the first visit, Help in the menu, and the "Make your first part" steps.
// Texts and step list: config/ui.json "help". Step tests: js/modules/lesson.js.
import { CONFIG } from '../config.js';
import { state, stock } from '../state.js';
import { profileRadii, getSliceSpacing } from '../workpiece/profile.js';
import { events } from '../events.js';
import { progress } from '../modules/lesson.js';
import { notify } from './toast.js';

const cfg = CONFIG.ui.help;
const $ = (id) => document.getElementById(id);
const dialog = $('help-dialog');
const lesson = $('lesson');
const lessonCount = $('lesson-count');
const lessonNext = $('lesson-next');
const steps = cfg.steps;

$('help-title').textContent = cfg.title;
$('help-tips').replaceChildren(...cfg.tips.map((text) => Object.assign(document.createElement('li'), { textContent: text })));
$('help-lesson').textContent = cfg.lessonButton;
$('help-close').textContent = cfg.close;
$('lesson-title').textContent = cfg.lessonTitle;
$('lesson-close').textContent = cfg.lessonClose;

let start = null;    // {x, z} when the lesson began; null when it is not running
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

// Length (mm) of the blank that is now at least cutDiameterLossMm smaller across
function cutLengthMm() {
  const limit = stock.dia / 2 - cfg.cutDiameterLossMm / 20;   // cm: a radius loss of half the diameter loss
  let slices = 0;
  for (let i = 0; i <= stock.end; i++) if (profileRadii[i] < limit) slices++;
  return slices * getSliceSpacing() * 10;
}

function probe() {
  return {
    powerOn: state.powerOn,
    moved: state.carriageX !== start.x || state.carriageZ !== start.z,
    cutMm: cutLengthMm(),
    cutTargetMm: cfg.cutLengthMm,
    clear: state.carriageZ > stock.dia / 2,
    saved
  };
}

const label = (s) => s.text.replace('{loss}', cfg.cutDiameterLossMm).replace('{length}', cfg.cutLengthMm);

function render() {
  const next = steps.find((s) => !done.includes(s.id));
  lessonCount.textContent = `${done.length}/${steps.length}`;
  lessonNext.textContent = next ? `${cfg.next}${label(next)}` : cfg.done;
  $('lesson-steps').replaceChildren(...steps.map((s) => {
    const li = Object.assign(document.createElement('li'), { textContent: label(s) });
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
  notify(next ? `${cfg.next}${label(next)}` : cfg.done);
}

function startLesson() {
  dialog.close();
  start = { x: state.carriageX, z: state.carriageZ };
  done = [];
  saved = false;
  render();
  lesson.hidden = false;
  notify(`${cfg.next}${label(steps[0])}`);
}

$('help-lesson').addEventListener('click', startLesson);
$('help-close').addEventListener('click', () => dialog.close());
$('lesson-close').addEventListener('click', () => { start = null; lesson.hidden = true; });
$('btn-help').addEventListener('click', openTips);
// Counts only when saving is the next step; an earlier save does not finish the lesson
events.projectSaved = () => {
  if (!start || steps.find((s) => !done.includes(s.id))?.id !== 'save') return;
  saved = true;
  updateLesson();
};
