// The G-code tab: editor, run controls, check view, tool table and the phone run view.
import * as exec from '../sim/executor.js';
import { stock } from '../state.js';
import { refitOnResize } from '../scene/fit.js';
import { openDrawer } from './drawer.js';
import { notify } from './toast.js';
import { createEditor } from './gcode-editor.js';
import { createView } from './gcode-view.js';
import { createRunStrip } from './gcode-run.js';
import { createSettings } from './gcode-settings.js';
import { addProgramWidgets } from './gcode-widgets.js';
import { findFix } from '../gcode/fixes.js';
import { startWhy, stateLine } from './gcode-words.js';
import { openSamples } from './samples.js';
import { typing } from '../input/keyboard.js';
import {
  GCODE, sampleText, loadAutosave, autosave, saveProgramFile, renumber, loadPrevious, keepPrevious, dropPrevious,
  isFromSample, setFromSample, loadSaved, storeSaved, isSavedText
} from '../project/program-files.js';
import { isOwnProgram } from '../project/keep.js';
import { confirmCutAway, ask } from './ask.js';
import { events } from '../events.js';

const NEW_PROGRAM = '%\nO0001\nG21 G99\n\nM30\n%';
const own = (text) => isOwnProgram(text, [...GCODE.samples.map(sampleText), NEW_PROGRAM]);
// Only the user's own program that is not kept under My programs needs a backup
const backupable = (text) => own(text) && !isSavedText(text);
const showBack = () => { $('gc-back').hidden = !loadPrevious(); };

const $ = (id) => document.getElementById(id);
const panel = $('tab-gcode');
const body = document.body;
const BUSY = ['running', 'hold'];
const phone = () => window.innerWidth < 820 || window.innerHeight <= 500;

let loaded = null;      // the result of the last load()
let dirty = true;       // the editor or the settings differ from what was loaded
let ran = false;
let path = [];
let offered = null;    // a fix-it offer for the first alarm: {label, text, alarm, source}; source is the text it was made for
let view = 'edit';

// ---- Editor -----------------------------------------------------------------

let timer = 0;
const editor = createEditor($('gc-editor'), {
  keypad: GCODE.keypad,
  onChange(text) {
    dirty = true;
    autosave(text);
    $('gc-info').textContent = '';
    clearTimeout(timer);
    timer = setTimeout(check, 500);
  },
  onCursor() { preview.draw(); },
  onWord(text) { $('gc-info').textContent = text; }
});
$('gc-pad').appendChild(editor.pad);

const isBusy = () => BUSY.includes(exec.status().state);

const active = () => panel.classList.contains('active');

/**
 * Loads the program into the machine control, which finds the errors and the path.
 * Only while G-code is in use: a (STOCK ...) comment may mount a new blank.
 */
function check(freshBlank = false) {
  clearTimeout(timer);
  if (!dirty || isBusy() || !(active() || body.classList.contains('gc-runview'))) return;
  dirty = false;
  ran = false;
  loaded = exec.load(editor.text, { freshBlank });
  path = exec.getPath();
  $('gc-centre').hidden = !exec.hasCentre();
  offerFix();
  preview.draw();
  big.draw();
  refresh();
}

/** Works out a fix for a simple alarm, to offer as a button. Nothing is changed until it is pressed. */
function offerFix() {
  const fix = loaded?.alarms?.length ? findFix(editor.text, loaded.alarms, exec.alarmsOf, GCODE.fixes) : null;
  offered = fix ? { ...fix, source: editor.text } : null;
}

// A sample is a new job: it gets a new blank, whatever was done to the old one
// On a short phone, while the text has the focus, the keypad shows and the tab rows step aside (css/gcode.css)
$('gc-editor').addEventListener('focusin', () => body.classList.add('gc-typing'));
$('gc-editor').addEventListener('focusout', () => body.classList.remove('gc-typing'));
// The editor's own buttons keep the text focus when tapped, so the rows do not jump under the tap
for (const node of [panel.querySelector('.gc-tools'), $('gc-back'), panel.querySelector('.gc-run')]) {
  node.addEventListener('pointerdown', (e) => { if (e.target.closest('button, summary')) e.preventDefault(); });
}
// A choice in the More menu closes it
for (const button of $('gc-more').querySelectorAll('button')) button.addEventListener('click', () => { $('gc-more').open = false; });
$('gc-samples').addEventListener('click', () => openSamples(loadSample));

/**
 * Puts another program in the editor. The user's own program is kept first, so a sample does not
 * replace it. A sample also gets a new blank, once the user agrees when a part was cut.
 */
async function replaceProgram(text, message, { freshBlank = false, sample = false } = {}) {
  if (isBusy()) return notify('Press Reset first');
  if (freshBlank && !(await confirmCutAway())) return;
  if (isBusy()) return notify('Press Reset first');
  // A sample, even one edited, never replaces a backup of the user's own program
  const backedUp = loadPrevious() !== null;
  if ((!isFromSample() || !backedUp) && backupable(editor.text) && !keepPrevious(editor.text)) {
    // No storage (blocked, or full): the user decides whether this text is lost
    const replace = await ask('Could not keep your program', 'Without storage there is no backup. Replace it anyway? Your text is lost.', [
      { label: 'Keep my program', value: false, primary: true },
      { label: 'Replace', value: true }
    ]);
    if (replace !== true) return notify('Could not keep your program, so it was not replaced');
  }
  setFromSample(sample);
  showBack();
  open(text, message, freshBlank);
  return true;
}

/** A program the milling card wrote: it is kept like a sample, so the user's own program stays backed up. */
export const loadWrittenProgram = (text, message) => replaceProgram(text, message, { sample: true });
/** A sample in the editor (the G-code dialog and the Project tab). Resolves true when it is loaded. */
export const loadSample = (sample) => replaceProgram(sampleText(sample), `${sample.name}: new blank mounted`, { freshBlank: true, sample: true });

function open(text, message, freshBlank = false) {
  if (isBusy()) return notify('Press Reset first');
  editor.replace(text.replace(/\r\n?/g, '\n'));
  if (freshBlank) dirty = true;           // the same text picked again still needs its blank
  check(freshBlank);
  if (message) notify(message);
}

const fileInput = $('gc-file');
$('gc-open').addEventListener('click', () => fileInput.click());
fileInput.addEventListener('change', async () => {
  const file = fileInput.files[0];
  fileInput.value = '';
  if (!file) return;
  if (file.size > (GCODE.maxSourceBytes ?? 200000)) return notify('That file is too large');
  replaceProgram(await file.text(), `Opened ${file.name}`);
});
$('gc-back').addEventListener('click', () => {
  const previous = loadPrevious();
  if (!previous) return showBack();
  if (isBusy()) return notify('Press Reset first');
  // The program on screen is kept in its place only if the user wrote it
  // A program kept under My programs needs no backup: the backup is used up
  if (!isFromSample() && backupable(editor.text)) { if (!keepPrevious(editor.text)) return notify('Could not keep your program'); } else dropPrevious();
  setFromSample(false);
  showBack();
  open(previous, 'Your program is back');
});
// ---- My programs: named copies kept on this phone. The backup of the own program is kept as before.
const progDialog = $('prog-dialog');
/** The title from the O line, else the program number, to suggest as a name. */
function suggestName(text) {
  const m = /^[ \t]*(O\d+)[ \t]*(?:\(([^)]*)\))?/m.exec(text);
  return (m?.[2]?.trim() || m?.[1] || '').slice(0, 40);
}
function drawSaved() {
  const saved = loadSaved();
  $('prog-empty').hidden = saved.length > 0;
  $('prog-list').replaceChildren(...saved.map((p) => {
    const row = document.createElement('li');
    const name = Object.assign(document.createElement('span'), { className: 'prog-name', textContent: p.name });
    const open = Object.assign(document.createElement('button'), { className: 'btn', type: 'button', textContent: 'Open' });
    const remove = Object.assign(document.createElement('button'), { className: 'btn', type: 'button', textContent: 'Delete' });
    open.addEventListener('click', () => { progDialog.close(); replaceProgram(p.text, `Opened ${p.name}`); });
    remove.addEventListener('click', async () => {
      const answer = await ask('Delete this program?', `"${p.name}" is removed from this phone. This cannot be undone.`, [
        { label: 'Keep it', value: false, primary: true },
        { label: 'Delete', value: true }
      ]);
      if (answer !== true) return;
      if (!storeSaved(loadSaved().filter((x) => x.name !== p.name))) return notify('Could not change the list');
      drawSaved();
    });
    row.append(name, open, remove);
    return row;
  }));
}
$('gc-mine').addEventListener('click', () => {
  $('prog-name').value = suggestName(editor.text);
  drawSaved();
  progDialog.showModal();
});
$('prog-close').addEventListener('click', () => progDialog.close());
$('prog-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const name = $('prog-name').value.trim().slice(0, 40);
  const text = editor.text;
  if (!name) return notify('Type a name first');
  if (text.trim() === '') return notify('The program is empty');
  const saved = loadSaved();
  const same = saved.find((p) => p.name === name);
  if (same && same.text !== text) {
    const replace = await ask('Replace the saved program?', `"${name}" is already kept. Replace it with this one?`, [
      { label: 'Keep the old one', value: false, primary: true },
      { label: 'Replace', value: true }
    ]);
    if (replace !== true) return;
  }
  if (!storeSaved([{ name, text }, ...saved.filter((p) => p.name !== name)])) return notify('Could not save: the browser has no room');
  setFromSample(false);   // a copy the user kept is the user's own program now
  drawSaved();
  notify(`Saved ${name}`);
});
$('gc-save').addEventListener('click', () => saveProgramFile(editor.text));
// A loaded project brings its program; the user's own program is kept, as for a sample
events.projectProgram = (text) => replaceProgram(text, 'Program loaded from the project');
$('gc-new').addEventListener('click', () => replaceProgram(NEW_PROGRAM, 'New program. Get back my program brings the old one back.', { sample: true }));
$('gc-renum').addEventListener('click', () => open(renumber(editor.text), 'Blocks renumbered'));
$('gc-undo').addEventListener('click', () => editor.undo());
$('gc-redo').addEventListener('click', () => editor.redo());
let system = false;
$('gc-keypad-show').addEventListener('click', () => {
  const on = !body.classList.contains('gc-keypad-on');
  body.classList.toggle('gc-keypad-on', on);
  $('gc-keypad-show').setAttribute('aria-pressed', on);
});
$('gc-keyboard').addEventListener('click', () => {
  system = !system;
  $('gc-keyboard').setAttribute('aria-pressed', system);
  $('gc-pad').hidden = system;
  editor.keyboard(system);
});
$('gc-find-toggle').addEventListener('click', () => {
  $('gc-findbar').hidden = !$('gc-findbar').hidden;
  if (!$('gc-findbar').hidden) $('gc-find').focus();
});
const findNext = () => { if (!editor.find($('gc-find').value)) notify('Not found'); };
$('gc-find-next').addEventListener('click', findNext);
$('gc-find').addEventListener('keydown', (e) => { if (e.key === 'Enter') findNext(); });

// ---- Views ------------------------------------------------------------------

const scene = (all) => {
  const status = exec.status();
  return {
    path: centre ? exec.getCentrePath() : path, all,
    stock: { dia: stock.dia * 10, len: stock.len * 10 },
    line: BUSY.includes(status.state) ? status.line : editor.cursor,
    tool: status.position?.machine
  };
};
let fitAll = false;
let centre = false;   // nose: show the tool-centre path of a G41 / G42 program
const preview = createView($('gc-preview'), () => scene(false), null);
const big = createView($('gc-check'), () => scene(fitAll), (line) => {
  show('edit');
  editor.goto(line);
});
$('gc-preview').addEventListener('click', () => show('check'));
$('gc-fit').addEventListener('click', () => {
  fitAll = !fitAll;
  $('gc-fit').textContent = fitAll ? 'Show the part' : 'Show all moves';
  big.draw();
});
$('gc-centre').addEventListener('click', () => {
  centre = !centre;
  $('gc-centre').setAttribute('aria-pressed', String(centre));
  $('gc-centre').textContent = centre ? 'Show programmed path' : 'Show tool centre';
  big.draw();
});

const drawSettings = createSettings($('gc-view-setup'), {
  get: () => exec.getSettings(),
  set: (partial) => applySettings(() => exec.setSettings(partial)),
  zeroZ: (name) => applySettings(() => exec.setZeroHere(name)),
  defaults: () => applySettings(() => {
    const now = exec.getSettings();
    const none = (table) => Object.fromEntries(Object.keys(table).map((key) => [key, null]));
    exec.setSettings({
      tools: none(now.tools), workOffsets: none(now.workOffsets), startOffset: 'G54',
      toolClearMm: null, safeZMm: null, drillClearanceMm: null, retractMm: null, roundBar: false
    });
  })
});
function applySettings(change) {
  if (isBusy()) return notify('Press Reset first');
  change();
  dirty = true;
  check();
}

function show(name) {
  view = name;
  for (const node of panel.querySelectorAll('.gc-view')) node.hidden = node.id !== `gc-view-${name}`;
  // Check is part of Write: the Write tab stays pressed while the check view shows
  for (const node of panel.querySelectorAll('[data-view]')) node.setAttribute('aria-pressed', node.dataset.view === name || (name === 'check' && node.dataset.view === 'edit'));
  // Undo and Redo typing are for the text only
  for (const id of ['gc-undo', 'gc-redo']) $(id).hidden = name !== 'edit';
  check();
  if (name === 'setup') drawSettings();
  if (name === 'check') big.draw();
}
for (const node of panel.querySelectorAll('[data-view]')) node.addEventListener('click', () => show(node.dataset.view));

// ---- Run controls -------------------------------------------------------------

async function cycleStart(line) {
  const { state } = exec.status();
  if (state === 'running') return;
  if (state !== 'hold') {
    if (ran && (state === 'alarm' || state === 'stopped')) return notify('Press Reset first');
    if (dirty) {
      clearTimeout(timer);
      dirty = false;
      loaded = exec.load(editor.text);
      path = exec.getPath();
      offerFix();
      preview.draw();
      big.draw();
    }
  }
  // A cut bar that the program replaces with a new blank: ask first
  if (exec.freshBlankPending() && !(await confirmCutAway())) return;
  if (exec.status().state === 'running') return;
  // The machine comes into view first: the run starts from the screen the user will watch
  if (line === undefined) exec.start();
  else exec.runToLine(line);
  const now = exec.status();
  if (BUSY.includes(now.state)) {
    ran = true;
    if (phone()) runView(true);
  } else if (now.state === 'ready' && now.message) notify(now.message);
  refresh();
}
$('gc-start').addEventListener('click', () => cycleStart());
$('gc-runto').addEventListener('click', () => cycleStart(editor.cursor));
$('gc-hold').addEventListener('click', () => { exec.hold(); refresh(); });
$('gc-reset').addEventListener('click', () => {
  exec.reset();
  ran = false;
  check();
  refresh();
});
// Run again from the end card: a fresh blank, then the program from its start
async function runAgain() {
  // Only a (STOCK ...) program mounts a new blank, which throws the cut bar away
  if (/\(\s*STOCK\b/i.test(editor.text) && !(await confirmCutAway())) return;
  exec.reset();
  ran = false;
  loaded = exec.load(editor.text, { freshBlank: true });
  dirty = false;
  path = exec.getPath();
  offerFix();
  preview.draw();
  big.draw();
  cycleStart();
}
const OPTIONS = { 'gc-single': 'singleBlock', 'gc-ostop': 'optionalStop', 'gc-skip': 'blockSkip', 'gc-dry': 'dryRun' };
for (const [id, name] of Object.entries(OPTIONS)) {
  $(id).addEventListener('click', () => {
    exec.setOption(name, !exec.status().options?.[name]);
    // Block skip changes which lines run, so the path too
    if (name === 'blockSkip') { dirty = true; check(); }
    refresh();
  });
}

const { feed, rapid, spindle } = GCODE.overrides;
for (const [name, cfg] of Object.entries({ feed, spindle })) {
  const input = $(`gc-ov-${name}`);
  Object.assign(input, { min: cfg.min, max: cfg.max, step: cfg.step });
  input.addEventListener('input', () => { exec.setOverride(name, Number(input.value)); refresh(); });
}
for (const value of rapid.steps) $('gc-ov-rapid').appendChild(new Option(value ? `${value} %` : 'F0', value));
$('gc-ov-rapid').addEventListener('change', () => { exec.setOverride('rapid', Number($('gc-ov-rapid').value)); refresh(); });
for (const value of GCODE.simSpeeds) $('gc-speed').appendChild(new Option(value ? `${value}×` : 'Max', value));
$('gc-speed').value = 1;
$('gc-speed').addEventListener('change', () => { exec.setSpeed(Number($('gc-speed').value)); refresh(); });

// ---- Run view (the machine stays in sight) --------------------------------------

function runView(on) {
  if (on === body.classList.contains('gc-runview')) return;
  body.classList.toggle('gc-runview', on);
  body.classList.remove('gc-full');
  openDrawer(!on);   // the run view hides the menu; leaving it shows the menu again
  setTimeout(refitOnResize, 400);
  refresh();
}
$('gc-runview').addEventListener('click', () => { check(); runView(true); });
$('gc-exit').addEventListener('click', () => {
  runView(false);
  if (active()) body.classList.add('gc-full');
  sizeButton();
});

// ---- Status -----------------------------------------------------------------

const setText = (id, text) => { const node = $(id); if (node.textContent !== text) node.textContent = text; };
const num = (v, d = 3) => (Number.isFinite(v) ? v.toFixed(d) : '–');
const clock = (s) => (Number.isFinite(s) ? `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}` : '–');

const lineText = (i) => {
  const rows = editor.text.split('\n');
  return i >= 0 && i < rows.length ? `${i + 1}  ${rows[i]}` : '';
};
function nextLine(status) {
  const blocks = loaded?.blocks ?? [];
  const next = Number.isInteger(status.block) ? blocks[status.block + 1] : null;
  return next ? next.line : status.line + 1;
}
const NAMES = { idle: 'Empty', ready: 'Ready', running: 'Running', hold: 'Feed hold', stopped: 'Stopped', alarm: 'Alarm', done: 'Finished' };
const TEXTS = GCODE.texts;
/** The state on screen. While the parting question is open the engine still says "running". */
const stateName = (status) => (status.state === 'running' && $('cut-part-dialog').open ? TEXTS.waiting : NAMES[status.state] ?? status.state);

/** The alarm to show: the running one, else the first found when the program was checked. */
function alarmOf(status) {
  return status.alarm ?? loaded?.alarms?.[0] ?? null;
}

export function programReadout() {
  const status = exec.status();
  const line = Number.isInteger(status.line) && status.line >= 0 ? status.line : 0;
  const now = BUSY.includes(status.state) || status.state === 'done' || status.state === 'alarm';
  return {
    status,
    current: lineText(now ? line : 0),
    next: lineText(now ? nextLine(status) : 1)
  };
}

function refresh() {
  const { status, current, next } = programReadout();
  updateRunStrip(status);
  const busy = BUSY.includes(status.state);
  body.classList.toggle('gc-busy', busy);
  // The Tools section is reachable from the menu now: a program running locks it, as it locks the tool picker
  $('tab-tools').inert = busy;
  document.querySelector('.drawer-item[data-tab="tools"]').disabled = busy;
  // Start is off while a program runs, and when it cannot run; the reason is written below it.
  // It reads Continue after a hold. Hold is on only while it runs. Reset is off with no program.
  const why = startWhy(status.state, TEXTS);
  $('gc-start').disabled = why !== '';
  $('gc-runto').disabled = why !== '';
  setText('gc-start', status.state === 'hold' ? 'Continue' : 'Start');
  $('gc-hold').disabled = status.state !== 'running';
  $('gc-reset').disabled = status.state === 'idle';
  setText('gc-why', why);
  $('gc-why').hidden = !why;
  body.classList.toggle('gc-panel-open', active() && !body.classList.contains('drawer-hidden'));
  editor.lock(busy);
  for (const node of panel.querySelectorAll('.gc-lockable')) node.disabled = busy;

  const alarm = alarmOf(status);
  const errorLine = alarm && Number.isInteger(alarm.line) ? alarm.line : -1;
  editor.setMarks(busy || status.state === 'done' ? status.line : -1, errorLine);

  const more = (loaded?.alarms?.length ?? 0) - 1;
  const box = $('gc-alarm');
  box.hidden = !alarm;
  if (alarm) {
    const rows = editor.text.split('\n');
    const n = /^\s*\/?\s*(N\d+)/i.exec(rows[alarm.line] ?? '')?.[1];
    setText('gc-alarm-head', `Error ${alarm.code} · line ${alarm.line + 1}${n ? ` · ${n}` : ''}${more > 0 ? ` · ${more} more` : ''}`);
    setText('gc-alarm-text', alarm.message);
    setText('gc-alarm-hint', alarm.hint ? `Fix: ${alarm.hint}` : '');
  }
  const fixable = !busy && !!offered && !!alarm && offered.alarm.code === alarm.code && offered.alarm.line === alarm.line && offered.source === editor.text;
  $('gc-fix').hidden = !fixable;
  if (fixable) setText('gc-fix', `Fix it: ${offered.label}`);
  const warning = loaded?.warnings?.[0];
  setText('gc-warn', !alarm && warning ? `Note, line ${warning.line + 1}: ${warning.message}` : '');

  const name = stateName(status);
  const state = alarm ? name : stateLine(name, status.message);
  setText('gc-state', name);
  $('gc-state').title = status.message;

  const o = status.options ?? {};
  for (const [id, name] of Object.entries(OPTIONS)) $(id).setAttribute('aria-pressed', !!o[name]);
  for (const name of ['feed', 'rapid', 'spindle']) {
    const value = status.overrides?.[name] ?? 100;
    const input = $(`gc-ov-${name}`);
    if (Number(input.value) !== value) input.value = value;
    if (name !== 'rapid') setText(`gc-ov-${name}-val`, `${value} %`);
  }
  if (Number($('gc-speed').value) !== status.speed) $('gc-speed').value = status.speed;

  const p = status.position ?? {};
  setText('gc-pos', `X ${num(p.work?.x)}\nZ ${num(p.work?.z)}`);
  setText('gc-togo', `X ${num(p.toGo?.x)}\nZ ${num(p.toGo?.z)}`);
  const feedUnit = status.feedMode === 'min' ? 'mm/min' : 'mm/rev';
  setText('gc-fst', `S ${status.spindle} rpm   F ${+status.feed.toFixed(3)} ${feedUnit}   ${status.tool || 'T –'}`);
  setText('gc-time', `Time ${clock(status.elapsed)} of about ${clock(status.estimated)}`);
  setText('gc-blocks', `Now   ${current}\nNext  ${next}`);

  if (body.classList.contains('gc-runview')) {
    if (!body.classList.contains('drawer-hidden')) runView(false);       // the Menu button was used
    const at = busy || status.state === 'done' || status.state === 'alarm' ? status.line : 0;
    setText('gc-prev', lineText(at - 1) || ' ');
    setText('gc-cur', lineText(at) || ' ');
    setText('gc-next', lineText(at + 1) || ' ');
    setText('gc-strip-state', alarm ? `Error ${alarm.code}, line ${alarm.line + 1}: ${alarm.message} ${alarm.hint ?? ''}` : state);
    $('gc-strip').classList.toggle('alarm', !!alarm);
  }
  if (view === 'check' && busy) big.draw();
}
// The button sits in the alarm box, which jumps to the line: this press only fixes
$('gc-fix').addEventListener('click', (e) => {
  e.stopPropagation();
  if (!offered || isBusy()) return;
  if (offered.source !== editor.text) return notify('The program changed. Check it again first');
  open(offered.text, `Fixed: ${offered.label}. Tap Undo to take it back.`);
});
$('gc-alarm').addEventListener('click', () => {
  const alarm = alarmOf(exec.status());
  if (!alarm) return;
  show('edit');
  editor.goto(alarm.line);
});

// ---- The drawer -----------------------------------------------------------

function sizeButton() {
  $('gc-size').textContent = body.classList.contains('gc-full') ? '▼ Smaller' : '▲ Full';
}
$('gc-size').addEventListener('click', () => {
  body.classList.toggle('gc-full');
  sizeButton();
});
for (const tab of document.querySelectorAll('.drawer-item')) {
  tab.addEventListener('click', () => {
    const mine = tab.dataset.tab === 'gcode';
    body.classList.toggle('gc-full', mine);
    body.classList.toggle('gc-panel-open', mine);
    sizeButton();
    if (mine) { check(); preview.draw(); }
  });
}
// Typing here must not jog the machine or trip the E-stop. Space still stops the
// machine from a slider or list, which take no text.
panel.addEventListener('keydown', (e) => {
  if (e.code === 'Space' && !typing(e.target)) return;
  if (e.target.matches('input, textarea, select')) e.stopPropagation();
});

// Before the first refresh, which reads it
const updateRunStrip = createRunStrip(exec, { runAgain });
const first = loadAutosave() ?? (GCODE.samples[0] ? sampleText(GCODE.samples[0]) : '');
if (!own(first)) setFromSample(true);   // the default sample, not the user's program
editor.replace(first);
showBack();
show('edit');
sizeButton();
addProgramWidgets(exec, { active, readout: programReadout });
exec.subscribe(refresh);
setInterval(() => { if (active() || isBusy() || body.classList.contains('gc-runview')) refresh(); }, 120);

// Handle for tests
window.latheGcode = { exec, editor, check, big };
