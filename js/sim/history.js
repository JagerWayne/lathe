// Undo / redo. One snapshot per continuous cutting stroke.
import { CONFIG } from '../config.js';
import { createUndoStack } from '../modules/export.js';
import { snapshot, restore } from '../workpiece/profile.js';
import { events } from '../events.js';

export const history = createUndoStack(CONFIG.ui.undoLimit);
let lastEdit = -Infinity;
let group = null;                              // null, 'open' (no edit yet) or 'done'

/** While on, every edit belongs to one undo entry (a whole program run). */
export function groupEdits(on) {
  group = on ? 'open' : null;
  lastEdit = -Infinity;
}

/** Call before modifying the profile. */
export function beginEdit() {
  const now = performance.now();
  if (group ? group === 'open' : now - lastEdit > CONFIG.ui.undoStrokeGapMs) {
    if (group) group = 'done';
    history.push(snapshot());
    events.machineChanged();
  }
  lastEdit = now;
}

export function endStroke() {
  lastEdit = -Infinity;
}

function step(direction) {
  const s = history[direction](snapshot());
  if (!s) return false;
  restore(s);
  endStroke();
  events.stockChanged();
  return true;
}
export const undo = () => step('undo');
export const redo = () => step('redo');

export function clearHistory() {
  history.clear();
  endStroke();
  events.machineChanged();
}
