// Undo / redo. One snapshot per continuous cutting stroke.
import { CONFIG } from '../config.js';
import { createUndoStack } from '../modules/export.js';
import { snapshot, restore } from '../workpiece/profile.js';
import { events } from '../events.js';
import { state } from '../state.js';
import { applySpindleAngle } from './update.js';

export const history = createUndoStack(CONFIG.ui.undoLimit, CONFIG.machine.mesh.undoMaxMB * 1e6);
/** The stock, plus the C angle once the machine has one (state.cAngle). */
const current = () => ({ ...snapshot(), cAngle: state.cAngle });
let lastEdit = -Infinity;
let group = null;                              // null, 'open' (no edit yet) or 'done'

/** While on, every edit belongs to one undo entry (a whole program run). */
export function groupEdits(on) {
  group = on ? 'open' : null;
  lastEdit = -Infinity;
}

/** Call before modifying the profile. */
export function beginEdit() {
  events.partChanged();
  const now = performance.now();
  if (group ? group === 'open' : now - lastEdit > CONFIG.ui.undoStrokeGapMs) {
    if (group) group = 'done';
    history.push(current());
    events.machineChanged();
  }
  lastEdit = now;
}

export function endStroke() {
  lastEdit = -Infinity;
}

function step(direction) {
  const s = history[direction](current());
  if (!s) return false;
  restore(s);
  events.partChanged();
  if (s.cAngle !== undefined) {
    state.cAngle = s.cAngle;
    applySpindleAngle();
  }
  endStroke();
  if (group) group = 'open';   // undone in mid-stroke: what is cut next gets its own entry
  events.stockChanged();
  return true;
}
export const undo = () => step('undo');
export const redo = () => step('redo');

export function clearHistory() {
  history.clear();
  events.partChanged();
  endStroke();
  events.machineChanged();
}
