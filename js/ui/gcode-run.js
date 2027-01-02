// The phone run strip: speed buttons, progress with time left, Zoom to cut, the
// end-of-program card, and a screen that stays awake while a program runs.
// Settings: config/gcode.json "runSpeeds", config/view.json "workFocus", config/ui.json "keepAwake".
import { CONFIG } from '../config.js';
import { GCODE } from '../project/program-files.js';
import { events } from '../events.js';
import { focusTool, leaveTool } from '../scene/fit.js';
import { saveModel, suggestedStlName } from '../project/files.js';
import { canSeek, seek, secondsAt, shareAt } from '../sim/timeline.js';

const $ = (id) => document.getElementById(id);
const BUSY = ['running', 'hold'];
const TIMELINE = ['running', 'hold', 'done', 'alarm', 'stopped'];   // states in which the timeline slider can seek
const names = CONFIG.ui.stlName;
const focus = CONFIG.view.workFocus;

let zoom = focus.start;
let prev = 'idle';      // the state at the last update, to spot a new run
let made = 0;           // parts cut off in this run
let lastCut = null;     // the last part cut off, for Save STL
let wantWake = false;
let wakeLock = null;
let asking = false;     // a wake lock request is pending

// cut-part.js owns events.pieceCut (it asks about each part); wrap it to count and keep the part
const askCut = events.pieceCut;
events.pieceCut = (cut) => {
  made++;
  lastCut = cut;
  askCut(cut);
};

const clock = (s) => (Number.isFinite(s) ? `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}` : '–');
const setText = (id, text) => { const node = $(id); if (node.textContent !== text) node.textContent = text; };

// Released by the browser when the page is hidden, so it is asked for again when shown
async function holdScreen(on) {
  wantWake = on;
  if (!on) {
    const lock = wakeLock;
    wakeLock = null;
    lock?.release();
    return;
  }
  if (wakeLock || asking || !navigator.wakeLock) return;
  asking = true;
  try {
    const lock = await navigator.wakeLock.request('screen');
    if (!wantWake) lock.release();          // the program ended while the request was pending
    else {
      wakeLock = lock;
      lock.addEventListener('release', () => { if (wakeLock === lock) wakeLock = null; });
    }
  } catch {
    // Refused (battery saver, hidden tab): the screen may sleep as usual
  }
  asking = false;
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && wantWake) holdScreen(true);
});

/**
 * Builds the strip's buttons. `runAgain` reloads the program on a new blank and starts it.
 * Returns update(status), called with each executor status.
 */
export function createRunStrip(exec, { runAgain }) {
  const speeds = $('gc-speed-buttons');
  for (const value of GCODE.runSpeeds) {
    const button = Object.assign(document.createElement('button'), { textContent: value ? `${value}×` : 'Max' });
    button.addEventListener('click', () => { exec.setSpeed(value); });
    button.dataset.speed = value;
    speeds.appendChild(button);
  }

  $('gc-focus').addEventListener('click', () => {
    zoom = !zoom;
    if (zoom && BUSY.includes(exec.status().state)) focusTool(focus.distance);
    if (!zoom) leaveTool();
    $('gc-focus').setAttribute('aria-pressed', zoom);
  });
  $('gc-save-stl').addEventListener('click', () => {
    // The part cut off is the one to keep; with none, the STL dialog in Parts and files saves the bar
    if (lastCut) {
      saveModel(lastCut.cap, suggestedStlName(names.cutDefault), names.cutDefault)
        .catch((err) => events.notify(`Save failed: ${err.message}`));
    }
    else $('btn-stl').click();
  });
  $('gc-again').addEventListener('click', runAgain);

  // Timeline: the slider is read on release (change); while it is held, the run's own time does not move it
  const timeline = $('gc-timeline');
  let grabbing = false;
  timeline.addEventListener('pointerdown', () => { grabbing = true; });
  window.addEventListener('pointerup', () => setTimeout(() => { grabbing = false; }, 50));
  timeline.addEventListener('change', () => {
    const { estimated } = exec.status();
    seek(secondsAt(timeline.value / 1000, estimated));
  });

  $('gc-focus').setAttribute('aria-pressed', zoom);

  return function update(status) {
    const busy = BUSY.includes(status.state);
    const done = status.state === 'done';

    const timeline = $('gc-timeline');
    const shown = canSeek() && TIMELINE.includes(status.state);
    $('gc-timeline-row').hidden = !shown;
    if (shown) {
      setText('gc-timeline-at', `${clock(status.elapsed)} of ${clock(status.estimated)}`);
      if (!grabbing) timeline.value = Math.round(shareAt(status.elapsed, status.estimated) * 1000);
    }

    // A new run starts from anything but a hold (Single Block and Feed Hold resume the same run)
    if (status.state === 'running' && prev !== 'hold' && prev !== 'running') {
      made = 0;
      lastCut = null;
      if (zoom) focusTool(focus.distance);
    }
    if (CONFIG.ui.keepAwake && busy !== wantWake) holdScreen(busy);
    prev = status.state;

    $('gc-live').hidden = done;
    $('gc-done').hidden = !done;
    if (done) {
      const parts = made ? `${made} part${made === 1 ? '' : 's'} made` : 'No part cut off: the bar is still in the chuck.';
      setText('gc-done-text', `Finished in ${clock(status.elapsed)}\n${parts}`);
      return;
    }

    for (const button of speeds.children) {
      button.setAttribute('aria-pressed', Number(button.dataset.speed) === status.speed);
    }
    const { elapsed, estimated, speed } = status;
    const share = estimated > 0 ? Math.min(elapsed / estimated, busy ? 0.99 : 1) : 0;
    $('gc-progress').setAttribute('aria-valuenow', Math.round(share * 100));
    $('gc-progress-fill').style.width = `${share * 100}%`;
    // Time left in real time at this speed; Max has no fixed rate, so show the share done
    setText('gc-left', speed ? `${clock(Math.max(0, estimated - elapsed) / speed)} left` : `${Math.round(share * 100)} %`);
  };
}
