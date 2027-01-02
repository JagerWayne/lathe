// Finger control maths for the hand tools. No DOM and no imports, so node tests can load it.
export const FINE_FACTOR = 0.25;

/** Radius in cm that hand tools stop at, for a diameter in mm. 0 = no limit. */
export const stopRadius = (diaMm) => (Number.isFinite(diaMm) && diaMm > 0 ? diaMm / 20 : 0);

/** How far above the finger the tool is aimed, px: touch only, at most a quarter of a small view. */
export const aimGap = (pointerType, on, gapPx, maxViewPx = Infinity) =>
  (on && pointerType === 'touch' ? Math.min(gapPx, maxViewPx * 0.25) : 0);

/** The screen point the tool goes to, for a finger at (x, y) on a stroke that began at start. */
export function aimPoint(start, x, y, fine, gap) {
  const k = fine ? FINE_FACTOR : 1;
  return [start.x + (x - start.x) * k, start.y + (y - start.y) * k - gap];
}

/** The tool's radius: the stroke's first depth when locked, never inside the stop radius. */
export const aimDepth = (z, lockedZ, diaMm) => Math.max(lockedZ ?? z, stopRadius(diaMm));

/** A sanded radius: sanding never takes r below the floor, and never raises work already under it. */
export const keepAbove = (next, r, floor) => Math.max(next, Math.min(r, floor));
