// The milling card's step list: which step is the current one, and the "Side 3 of 6" line.
// Pure (no DOM), so it can be tested with node. The card keeps the ticks (js/ui/milling.js).

/** Index of the first step not ticked, or -1 when all are done. */
export function currentStep(count, done) {
  for (let i = 0; i < count; i++) if (!done.has(i)) return i;
  return -1;
}

/** "Side 3 of 6" while the divide is set for this job, else ''. */
export function positionLine(noun, { divide, tooth }, total) {
  return divide === total && total > 1 ? `${noun} ${tooth} of ${total}` : '';
}

/**
 * Which card steps the machine shows as done. kind 'flat' has a divide step only for more than
 * one side. facts: barOk, cutterOk, divideOk, locked, on, atDepth (tip Ø at the cutter's X), xOut
 * (tip Ø beyond the bar: X is pulled out), sideCut (one bool per side or tooth), tooth (1..n, the
 * one now). The per-side steps are done once that side is in the part, and the last step once
 * every side is.
 */
export function machineDone(kind, facts, needDivide) {
  const all = facts.sideCut.length > 0 && facts.sideCut.every(Boolean);
  const here = facts.sideCut[facts.tooth - 1] === true;
  const done = [
    facts.barOk,
    facts.cutterOk && (!needDivide || facts.divideOk),
    facts.locked && facts.on,
    all || facts.atDepth || here,
    all || (here && facts.xOut),
  ];
  if (needDivide || kind === 'gear') done.push(all);
  return all ? done.map(() => true) : done;   // every side cut: the job is done, motor or not
}
