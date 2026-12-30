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
