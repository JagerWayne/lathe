// Blueprint Challenge targets and scoring. No dependencies, no DOM.
// All definitions come from config/blueprints.json (passed in already parsed).
// x in cm from the chuck face (0) toward the tailstock (lengthCm); radii in cm.

// Piecewise-linear profile through [x, r] points; a repeated x makes a sharp step.
function blueprintPoly(points, name) {
  const valid = Array.isArray(points) && points.length > 0 && points.every((p, i) =>
    Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]) && p[1] >= 0 &&
    (i === 0 || p[0] >= points[i - 1][0]));
  if (!valid) throw new Error(`blueprints config: bad point list in "${name}" (need [x, r] pairs, x ascending)`);
  return (x) => {
    if (x <= points[0][0]) return points[0][1];
    for (let i = 1; i < points.length; i++) {
      const [x1, r1] = points[i];
      if (x <= x1) {
        const [x0, r0] = points[i - 1];
        return x1 === x0 ? r1 : r0 + (r1 - r0) * ((x - x0) / (x1 - x0));
      }
    }
    return points[points.length - 1][1];
  };
}

/** config = {toleranceMm, blueprints:[{name, lengthCm, stockDiaCm, material, outer, inner?}]} */
export function createBlueprints(config) {
  if (!config || !Array.isArray(config.blueprints) || !(config.toleranceMm >= 0)) {
    throw new Error('blueprints config: need toleranceMm and a blueprints array');
  }
  return config.blueprints.map((b) => {
    if (!(b.lengthCm > 0) || !(b.stockDiaCm > 0)) {
      throw new Error(`blueprints config: "${b.name}" needs lengthCm and stockDiaCm`);
    }
    return {
      name: String(b.name),
      lengthCm: b.lengthCm,
      stockDiaCm: b.stockDiaCm,
      material: b.material,
      toleranceMm: config.toleranceMm,
      outer: blueprintPoly(b.outer, b.name),
      inner: b.inner ? blueprintPoly(b.inner, b.name) : () => 0
    };
  });
}

/**
 * Compare radii at every slice (and any missing/excess length) with the target.
 * overcutMm: worst too-much-removed (outer under target, or bore over target); leftoverMm: worst still-to-cut.
 */
export function score(outer, inner, L, blueprint) {
  const n = outer.length;
  if (n < 2 || !(L > 0)) return { percentWithin: 0, maxErrorMm: Infinity, overcutMm: Infinity, leftoverMm: Infinity };
  const dx = L / (n - 1);
  const target = blueprint.lengthCm;
  // Extend past the stock end if it is shorter than the blueprint.
  const total = n + Math.max(0, Math.ceil((target - L) / dx - 1e-6));
  let within = 0;
  let maxErrorMm = 0, overcutMm = 0, leftoverMm = 0;
  for (let i = 0; i < total; i++) {
    const x = i === n - 1 ? L : i * dx;
    const have = i < n;
    const inTarget = x <= target + 1e-6;
    const tx = Math.min(x, target);
    const to = inTarget ? blueprint.outer(tx) : 0;
    const ti = inTarget ? blueprint.inner(tx) : 0;
    const ao = have ? outer[i] : 0;
    const ai = have && inner ? inner[i] : 0;
    // A fully severed slice is simply "no material".
    const gone = ao - ai <= 1e-3;
    const dOut = (gone ? 0 : ao) - to;   // > 0: outside still to cut; < 0: outside cut too far
    const dIn = (gone ? 0 : ai) - ti;    // > 0: bore cut too far; < 0: bore still to cut
    const err = Math.max(Math.abs(dOut), Math.abs(dIn)) * 10;
    if (err <= blueprint.toleranceMm + 1e-4) within++;
    if (err > maxErrorMm) maxErrorMm = err;
    overcutMm = Math.max(overcutMm, -dOut * 10, dIn * 10);
    leftoverMm = Math.max(leftoverMm, dOut * 10, -dIn * 10);
  }
  return { percentWithin: (within / total) * 100, maxErrorMm, overcutMm, leftoverMm };
}
