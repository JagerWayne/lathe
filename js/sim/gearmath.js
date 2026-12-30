// Spur gear (20 degree, full depth, module system) and flat / polygon arithmetic.
// Pure: no imports, runs under Node. Lengths in mm, angles in degrees unless said.
const PA = (20 * Math.PI) / 180;
const inv = (a) => Math.tan(a) - a;
const INV20 = inv(PA);

/** Lowest tooth count of the standard module cutters No. 1 to 8. */
export const CUTTER_TEETH = [12, 14, 17, 21, 26, 35, 55, 135];
/** Disc cutter diameter (mm) per module. */
export const DISC_DIA = { 0.5: 40, 1: 50, 1.5: 55, 2: 60 };
export const discDia = (module) => DISC_DIA[module] ?? 40 + module * 10;

export function cutterNumber(teeth) {
  let n = 1;
  while (n < 8 && teeth >= CUTTER_TEETH[n]) n++;
  return n;
}

/** Travel past each face of the gear until the disc cutter is out of the full depth. */
const overtravelFor = (cutterDia, depth) => Math.sqrt(cutterDia * depth - depth * depth);

export function gearData(module, teeth) {
  const m = module;
  const z = teeth;
  const pitchDia = m * z;
  const wholeDepth = 2.25 * m;
  const cutterDia = discDia(m);
  const rootDia = m * (z - 2.5);
  return {
    module: m,
    teeth: z,
    pitchDia,
    outsideDia: m * (z + 2),
    rootDia,
    baseDia: pitchDia * Math.cos(PA),
    addendum: m,
    dedendum: 1.25 * m,
    wholeDepth,
    circularPitch: Math.PI * m,
    toothThickness: (Math.PI * m) / 2,
    indexDeg: 360 / z,
    divide: z,
    cutterNumber: cutterNumber(z),
    cutterDia,
    cutterX: rootDia,                              // X reading (diameter at the tip)
    overtravel: overtravelFor(cutterDia, wholeDepth),
    chordalThickness: pitchDia * Math.sin(Math.PI / (2 * z)),
    chordalHeight: m + (pitchDia / 2) * (1 - Math.cos(Math.PI / (2 * z))),
    crankTurns: 40 / z                             // by hand on a 40:1 dividing head
  };
}

export function flatData(sides, across, stockDia) {
  const R = stockDia / 2;
  const h = across / 2;
  const chord = h < R ? 2 * Math.sqrt(R * R - h * h) : 0;
  const side = sides >= 3 ? across * Math.tan(Math.PI / sides) : chord;
  const sharp = sides >= 3 && across / Math.cos(Math.PI / sides) <= stockDia + 1e-9;
  return {
    sides,
    depth: Math.max(0, R - h),
    cutterX: across,
    cStep: 360 / sides,
    sideLength: sides >= 3 && sharp ? side : Math.min(chord, side),
    width: sides >= 3 ? Math.min(chord, side) : chord,
    sharpCorners: sharp
  };
}

/**
 * Cross-section of the form cutter: the tooth space of a gear with the lowest tooth
 * count of its number. halfWidth(d) at d mm above the cutter tip (radially outward).
 */
export function cutterProfile(module, number) {
  const z = CUTTER_TEETH[number - 1];
  const root = (module * (z - 2.5)) / 2;
  const base = (module * z * Math.cos(PA)) / 2;
  const depth = 2.5 * module;
  const d = [];
  const w = [];
  const N = 200;
  for (let k = 0; k <= N; k++) {
    const r = root + ((depth + 0.2 * module) * k) / N;
    const flank = r > base ? inv(Math.acos(base / r)) : 0;      // radial below the base circle
    const half = Math.PI / z - (Math.PI / (2 * z) + INV20 - flank);
    const at = Math.max(0, r * Math.cos(half) - root);
    if (d.length && at <= d[d.length - 1]) continue;
    d.push(at);
    w.push(r * Math.sin(half));
  }
  const max = d[d.length - 1];
  const halfWidth = (x) => {
    if (x <= d[0]) return w[0];
    if (x >= max) return w[w.length - 1];
    let lo = 0;
    let hi = d.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (d[mid] <= x) lo = mid;
      else hi = mid;
    }
    return w[lo] + ((w[hi] - w[lo]) * (x - d[lo])) / (d[hi] - d[lo]);
  };
  return { teeth: z, depth: max, halfWidth, maxHalfWidth: w[w.length - 1] };
}
