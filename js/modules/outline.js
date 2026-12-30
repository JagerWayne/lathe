// Corners of a turned profile: the slices where a step, shoulder or groove turns.
// Plain runs and tapers have no corner. Used by the caliper snap and the part drawing.

/**
 * Slice indices of the corners of one radius profile, from 0 to `last`, both ends included.
 * A run of slices that bend more than `minBend` (cm) counts as one corner, at its sharpest slice.
 */
export function profileCorners(radii, last, minBend) {
  const corners = [0];
  let run = null;
  for (let i = 1; i < last; i++) {
    const bend = Math.abs(radii[i - 1] - 2 * radii[i] + radii[i + 1]);
    if (bend > minBend) {
      if (!run || bend > run.bend) run = { i, bend };
    } else if (run) {
      corners.push(run.i);
      run = null;
    }
  }
  if (run) corners.push(run.i);
  corners.push(last);
  return corners;
}

/** Corners of the outer and bore profiles together, sorted, without repeats. */
export function allCorners(outer, inner, last, minBend) {
  const set = new Set([...profileCorners(outer, last, minBend), ...profileCorners(inner, last, minBend)]);
  return [...set].sort((a, b) => a - b);
}
