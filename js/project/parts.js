// Pieces cut off in this visit, kept in memory until the app closes, so a discarded piece can still be saved.
import { CONFIG } from '../config.js';

const kept = [];          // newest first: {cap, length, dia} (mm)
const listeners = [];

export const partsList = () => kept.slice();
export function onParts(fn) { listeners.push(fn); }

/** Keeps a piece that was just cut off. The oldest one goes once the list is full. */
export function keepPart(entry) {
  kept.unshift(entry);
  kept.length = Math.min(kept.length, CONFIG.ui.parts.keep);
  for (const fn of listeners) fn();
}
