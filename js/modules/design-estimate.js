// The part designer's cutting time and bar, shown before the program is written. The program is compiled with the
// app's own interpreter and the same tool table the machine will load, and timed the way the executor times it.
import { CONFIG } from '../config.js';
import { compile } from '../gcode/interpreter.js';
import { getSettings } from '../sim/executor.js';
import { checkDesign, designProgram, blankFor } from './design-program.js';

// Mirrors estimate() in js/sim/executor.js (cycle time at 100 %, no spindle run-up). Keep the two in step.
const cArm = (dia, type) => Math.max(type === 'rapid' ? 10 : 1, dia / 2);
function cycleSeconds(steps) {
  let t = 0;
  let spin = { mode: 'rpm', value: 0, max: 0 };
  for (const s of steps) {
    if (s.type === 'spindle') spin = s;
    else if (s.type === 'dwell') t += s.seconds;
    else if (s.to) {
      const turn = s.to.c === undefined ? 0 : ((s.to.c - (s.from.c ?? s.to.c)) * Math.PI) / 180;
      const d = Math.hypot((s.to.x - s.from.x) / 2, s.to.z - s.from.z,
        turn * cArm(Math.abs((s.from.x + s.to.x) / 2 + s.offset.x), s.type));
      const dia = Math.abs((s.from.x + s.to.x) / 2 + s.offset.x);
      const rpm = spin.mode === 'css' ? Math.min(spin.max, (1000 * spin.value) / (Math.PI * Math.max(1, dia))) : spin.value;
      const f = s.type === 'rapid' ? CONFIG.gcode.rapidMmMin : s.type === 'thread' ? s.pitch * rpm
        : s.type === 'feed' && s.feedMode === 'rev' ? s.feed * rpm : s.feed;
      if (f > 0) t += (d / f) * 60;
    }
  }
  return t;
}

/** { seconds, bar: {diaMm, lenMm} } for a design that checks clean and writes a program that compiles, else null. */
export function estimateDesign(design, { tools, cfg, faceZ, live, limits, materialClass, roundBar = false }) {
  if (!design?.sections?.length || checkDesign(design, limits).length) return null;
  const prog = designProgram(design, { tools, cfg, faceZ, live, materialClass, roundBar, toolpost: CONFIG.gcode.toolpost });
  if (!prog.text) return null;
  const settings = { ...CONFIG.gcode, ...getSettings(), tools: { ...tools, ...prog.toolsToAdd }, blockDelete: false };
  const program = compile(prog.text, settings);
  if (program.alarms.length) return null;
  return { seconds: cycleSeconds(program.steps), bar: blankFor(design, limits, roundBar ? cfg.standardBar : null) };
}
