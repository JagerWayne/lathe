// Corners of a turned profile: the slices where a step, shoulder, taper start or groove turns.
// Plain runs have no corner. Used by the caliper snap and the part drawing.

/**
 * Slice indices of the corners of one radius profile, from 0 to `last`, both ends included.
 * `spacing` is cm per slice. A run of slices whose slope changes by more than `minSlope`
 * (a step counts as a very steep change) is one corner, at its sharpest slice.
 */
export function profileCorners(radii, last, minSlope, spacing) {
  const corners = [0];
  let run = null;
  for (let i = 1; i < last; i++) {
    const slope = Math.abs(radii[i - 1] - 2 * radii[i] + radii[i + 1]) / spacing;
    if (slope > minSlope) {
      if (!run || slope > run.slope) run = { i, slope };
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
export function allCorners(outer, inner, last, minSlope, spacing) {
  const set = new Set([...profileCorners(outer, last, minSlope, spacing), ...profileCorners(inner, last, minSlope, spacing)]);
  return [...set].sort((a, b) => a - b);
}
