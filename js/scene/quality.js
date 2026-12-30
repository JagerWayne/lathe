// Graphics level: Auto (follows the real frame time), High or Fast. Only how the
// picture is drawn changes, never what the tool cuts.
import { CONFIG } from '../config.js';
import { renderer, keyLight } from './renderer.js';
import { setMilledDetail } from '../workpiece/milled.js';

const cfg = CONFIG.view.graphics;
const STORE = 'lathe-graphics';
const MODES = ['auto', 'high', 'fast'];

let mode = cfg.default;
try {
  const saved = localStorage.getItem(STORE);
  if (MODES.includes(saved)) mode = saved;
} catch { /* storage blocked: use the default */ }

let level = 0;                        // Auto's step, 0 = best
let active = null;

export const quality = {
  pipEvery: 1,
  samples: 0,
  onChange: () => {},                 // the pixel ratio changed: resize the canvas
  get mode() { return mode; },
  get level() { return level; },
  pixelRatio: () => Math.min(window.devicePixelRatio || 1, active.pixelRatio, CONFIG.appearance.scene.maxPixelRatio)
};

function apply() {
  const next = mode === 'auto' ? cfg.levels[level] : cfg[mode];
  const ratio = active && quality.pixelRatio();
  active = next;
  quality.pipEvery = next.pipEvery;
  quality.samples = next.samples;
  setMilledDetail(next.milledAngles);
  keyLight.castShadow = next.shadowSize > 0;
  if (next.shadowSize && keyLight.shadow.mapSize.x !== next.shadowSize) {
    keyLight.shadow.mapSize.set(next.shadowSize, next.shadowSize);
    keyLight.shadow.map?.dispose();
    keyLight.shadow.map = null;
  }
  renderer.shadowMap.needsUpdate = true;
  if (ratio !== quality.pixelRatio()) quality.onChange();
}

// ---- Auto ----------------------------------------------------------------------
let last = 0;
let count = 0;
let total = 0;
let good = 0;
let patience = cfg.auto.goodWindows;  // doubles each time a step up did not hold
let trial = 0;                        // windows left in which a step up is on trial
let settle = 2;                       // windows ignored: loading and shader compiling

function restart() {
  count = total = good = 0;
}

function judge(average) {
  const { slowMs, goodMs } = cfg.auto;
  if (settle > 0) return void settle--;
  if (trial > 0) trial--;
  if (average > slowMs) {
    good = 0;
    if (level === cfg.levels.length - 1) return;
    if (trial > 0) patience = Math.min(patience * 2, 100);
    trial = 0;
    level++;
  } else if (average < goodMs && level > 0) {
    if (++good < patience) return;
    good = 0;
    trial = 3;
    level--;
  } else {
    good = 0;
    return;
  }
  settle = 1;
  apply();
}

let frame = 0;
/** Call once per frame, before rendering. `live`: false on the start screen. */
export function updateQuality(now, live) {
  if (++frame % active.shadowEvery === 0) renderer.shadowMap.needsUpdate = true;
  const gap = now - last;
  last = now;
  // Long gaps are a hidden tab or a dialog, not the graphics
  if (mode !== 'auto' || !live || !(gap > 0 && gap < 250)) return;
  total += gap;
  if (++count < cfg.auto.windowFrames) return;
  const average = total / count;
  count = total = 0;
  judge(average);
}

export function setGraphics(next) {
  mode = next;
  level = 0;
  settle = 1;
  trial = 0;
  patience = cfg.auto.goodWindows;
  restart();
  try {
    localStorage.setItem(STORE, mode);
  } catch { /* not kept */ }
  apply();
  mark();
}

const buttons = [...document.querySelectorAll('[data-gfx]')];
const mark = () => buttons.forEach((b) => b.classList.toggle('active', b.dataset.gfx === mode));
buttons.forEach((b) => b.addEventListener('click', () => setGraphics(b.dataset.gfx)));

renderer.shadowMap.autoUpdate = false;
apply();
mark();
