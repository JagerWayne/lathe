// Rules for settings, messages and update notes. No DOM and no imports, so node tests can load it.

// What "Reset all settings" removes. A list of exact keys, never localStorage.clear():
// the G-code program and its backup, the tool table and the saved part are not here.
export const RESET_KEYS = [
  'lathe-settings',              // sound, vibration, light, material, top view, diameter or radius
  'lathe-graphics',              // Graphics: Auto, High or Fast
  'latheSim.view',               // camera
  'latheSim.pipZoom',            // top view zoom
  'lathe-widget-positions',
  'lathe-widgets-on',
  'lathe-widget-sizes',
  'lathe-widgets-locked',
  'lathe-widgets-pinned',
  'lathe-widgets-phone'
];

/** How long a message stays on screen: longer text stays longer, up to maxMs. */
export function messageMs(text, cfg) {
  const extra = Math.max(0, String(text ?? '').length - cfg.freeChars);
  return Math.min(cfg.maxMs, cfg.baseMs + extra * cfg.msPerChar);
}

/**
 * The update note to show now, or null. previous: the version stored at the last load (null if none).
 * firstVisit: nothing is stored and the tips were never seen, so there is nothing to update from.
 */
export function whatsNewFor({ previous, current, notes, firstVisit }) {
  if (firstVisit || previous === current) return null;
  return notes?.[current] ?? null;
}
