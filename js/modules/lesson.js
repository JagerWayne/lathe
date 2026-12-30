// "Make your first part": which steps are done. Pure (no DOM, no settings), so it can be tested
// with node. The page builds the probe from the machine state (js/ui/help.js).
const TESTS = {
  spindle: (p) => p.powerOn,
  move: (p) => p.moved,
  cut: (p) => p.cutMm >= p.cutTargetMm,
  retract: (p) => p.clear,
  stop: (p) => !p.powerOn,
  save: (p) => p.saved
};

/** Step ids done so far. Steps go in order, and a step that is done stays done. */
export function progress(steps, done, probe) {
  const out = [...done];
  for (const { id } of steps) {
    if (out.includes(id)) continue;
    if (!TESTS[id]?.(probe)) break;   // shortcut: unknown ids stop the list, so a typo in config shows up as a step that never ticks
    out.push(id);
  }
  return out;
}
