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
 * one side. facts: barOk, cutterOk, divideOk, locked, on, atDepth (tip Ø at the cutter's X),
 * sideCut (one bool per side or tooth: that cut is in the part), tooth (1..n, the one now).
 * Steps 3 and 4 are per side; every step is done once every side is cut.
 */
export function machineDone(kind, facts, needDivide) {
  const all = facts.sideCut.length > 0 && facts.sideCut.every(Boolean);
  const here = facts.sideCut[facts.tooth - 1] === true;
  const done = [
    facts.barOk,
    facts.cutterOk && (!needDivide || facts.divideOk),
    facts.locked && facts.on,
    all || facts.atDepth,
    all || here,
  ];
  if (needDivide || kind === 'gear') done.push(all);
  return all ? done.map(() => true) : done;   // every side cut: the job is done, motor or not
}
