// Rules for settings, messages and update notes. No DOM and no imports, so node tests can load it.

// What "Reset all settings" removes. A list of exact keys, never localStorage.clear():
// the G-code program and its backup, the tool table and the saved part are not here.
export const RESET_KEYS = [
  'lathe-settings',              // sound, vibration, light, material, top view, diameter or radius
  'lathe-shape-guide',         // hand tools: the shape guide, on or off and which shape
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
 * The designer's first-run strip: step 0 "add a cylinder", 1 "tap its numbers", 2 "write G-code"; 3 = gone.
 * sections: how many the part has. sized: a size was just changed. over: Skip, or G-code was written.
 */
export function guideStep(step, { sections = 0, sized = false, over = false }) {
  if (over || step >= 3) return 3;
  if (step === 0) return sections > 0 ? 1 : 0;
  return step === 1 && sized ? 2 : step;
}

/**
 * The update note to show now, or null. previous: the version stored at the last load (null if none).
 * firstVisit: nothing is stored and the tips were never seen, so there is nothing to update from.
 */
export function whatsNewFor({ previous, current, notes, firstVisit }) {
  if (firstVisit || previous === current) return null;
  return notes?.[current] ?? null;
}
