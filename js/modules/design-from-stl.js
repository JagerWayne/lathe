// STL to part designer: a mesh becomes the design format of design-common.js (mm). Pure: no DOM.
// Slices come from stlToProject (js/modules/stl-import.js), the same way the STL import reads them.
// Outside: a running maximum from the free end (grooves are the dips below it), fitted by a few
// line / arc sections; a one-slice jump is a shoulder. Bore: the free-end bore (or a through bore),
// fitted by lines. Regular flats at the designer's angles: the milled slices.
import { parseStl, stlToProject } from './stl-import.js';
import { profilePoints, shapeAt } from './design-common.js';

const MAX_SECTIONS = 20;
const FIT_TOL = 0.025;          // mm of radius a section may be off by
const DIP_TOL = 0.05;           // mm of radius: a dip this far below the running maximum is a groove
const BORE_MIN = 0.05;          // mm of radius: less than this is no bore
const ENDS_TOL = 0.05;          // mm: ends this close in radius count as equal
const FLAT_TOL = 0.1;           // mm of radius a flats model may miss by
const FLAT_SIDES = [2, 3, 4, 5, 6, 8];
const ANGLES = 360;             // table angles per slice (within stl-import's 90..2880)
const RADIUS_STEP_MM = 0.002;   // stl-import's table unit (2e-4 cm), in mm
const AXIS_TOL = 0.02;          // config/ui.json stlImport.axisTol
const AXES = ['x', 'y', 'z'];

const fail = (msg) => { throw new Error(msg); };
const round1 = (x) => Math.round(x * 10) / 10;
const round2 = (x) => Math.round(x * 100) / 100;
const roundR = (r) => round1(2 * r) / 2;   // a radius, rounded to 0.1 mm of diameter

// The spindle axis, as js/ui/stl-import-dialog.js guesses it
function guessAxis(size) {
  const same = (a, b) => Math.abs(a - b) <= AXIS_TOL * Math.max(a, b);
  const [x, y, z] = AXES.map((a) => size[a]);
  if (same(x, y) && !same(x, z)) return 'z';
  if (same(x, z) && !same(x, y)) return 'y';
  if (same(y, z) && !same(x, y)) return 'x';
  return AXES.reduce((best, a) => (size[a] > size[best] ? a : best), 'x');
}

// Worst radius error of one section from samples a..b against ys (stops early past tol)
function segError(zs, ys, a, b, shape, tol) {
  const P = profilePoints({ sections: [{ len: zs[b] - zs[a], r1: ys[a], r2: ys[b], shape }] });
  let worst = 0;
  let j = 0;
  for (let k = a; k <= b; k++) {
    const t = zs[k] - zs[a];
    while (j < P.length - 2 && P[j + 1].z < t) j++;
    const p = P[j];
    const q = P[j + 1];
    const r = q.z > p.z ? p.r + (q.r - p.r) * (t - p.z) / (q.z - p.z) : q.r;
    worst = Math.max(worst, Math.abs(r - ys[k]));
    if (worst > tol) return worst;
  }
  return worst;
}

// Greedy: each section runs to the furthest end where one shape (first that fits, in the order given)
// keeps within tol. An arc fits only at its own ends, so the scan does not stop at the first miss.
function fitSegments(zs, ys, tol, shapes) {
  const out = [];
  let a = 0;
  while (a < zs.length - 1) {
    let best = null;
    for (let b = a + 1; b < zs.length; b++) {
      const shape = shapes.find((s) => segError(zs, ys, a, b, s, tol) <= tol);
      if (shape) best = { a, b, shape };
    }
    out.push(best);
    a = best.b;
  }
  return out;
}

// Fits with the fewest sections the cap allows: the tolerance loosens until the list is short enough
function fitCapped(zs, ys, shapes) {
  let tol = FIT_TOL;
  for (;;) {
    const segs = fitSegments(zs, ys, tol, shapes);
    if (segs.length <= MAX_SECTIONS || tol > 10) return { segs, tol };
    tol *= 1.5;
  }
}

// Sections from the fitted runs, boundaries rounded to 0.1 mm. A one-slice jump is a shoulder: the
// two sections meet at its midpoint, each keeping its own radius.
function sectionsOf(zs, ys, segs, tol) {
  const pc = segs.map((s) => ({ z0: zs[s.a], z1: zs[s.b], r1: ys[s.a], r2: ys[s.b], shape: s.shape }));
  const runs = [];
  pc.forEach((p, i) => {
    const s = segs[i];
    const step = i > 0 && i + 1 < pc.length && s.b === s.a + 1 && Math.abs(p.r2 - p.r1) > tol;
    if (step) {
      const mid = (p.z0 + p.z1) / 2;
      runs[runs.length - 1].z1 = mid;
      pc[i + 1].z0 = mid;
    } else runs.push({ ...p });
  });
  const out = [];
  for (const p of runs) {
    const z0 = round1(p.z0);
    const z1 = round1(p.z1);
    if (z1 > z0) out.push({ len: round1(z1 - z0), r1: roundR(p.r1), r2: roundR(p.r2), shape: p.shape });
  }
  return out;
}

// Flats on one milled slice at the designer's angles (sides at 0): { sides, across } or null
function fitFlats(milled) {
  const r = new Float64Array(ANGLES);
  for (let a = 0; a < ANGLES; a++) {
    let m = 0;
    for (let q = 0; q < milled.slots; q++) m = Math.max(m, milled.v[(q * ANGLES + a) * 2 + 1]);
    r[a] = m * RADIUS_STEP_MM;
  }
  const R0 = Math.max(...r);
  const across = 2 * Math.min(...r);
  if (!(R0 - across / 2 > FLAT_TOL)) return null;
  let best = null;
  for (const N of FLAT_SIDES) {
    let err = 0;
    for (let a = 0; a < ANGLES; a++) {
      const th = (a * 2 * Math.PI) / ANGLES;
      let pred = R0;
      for (let k = 0; k < N; k++) {
        const c = Math.cos(th - (2 * Math.PI * k) / N);
        if (c > 0) pred = Math.min(pred, across / (2 * c));
      }
      err = Math.max(err, Math.abs(pred - r[a]));
    }
    if (!best || err < best.err) best = { sides: N, err };
  }
  return best.err <= FLAT_TOL ? { sides: best.sides, across: round1(across) } : null;
}

/**
 * A mesh file as a design. limits: { maxDiaMm, maxLenMm }.
 * Returns { design, warnings }. Throws Error with a plain message when the file cannot be read or does not fit.
 */
export function designFromStl(arrayBuffer, limits) {
  const { maxDiaMm, maxLenMm } = limits ?? {};
  if (!(maxDiaMm > 0 && maxLenMm > 0)) fail('The lathe limits are missing.');
  const parsed = parseStl(arrayBuffer);
  const { project, warnings } = stlToProject(parsed, { axis: guessAxis(parsed.size), flip: false, scale: 1 },
    { minDia: 0, maxDia: maxDiaMm / 10, minLen: 0, maxLen: maxLenMm / 10, angles: ANGLES });
  const SEG = project.outer.length - 1;
  const L = project.length * 10;
  const h = L / SEG;

  // The free end is the smaller end, and a bore sits at the free end. On a tie in diameter the open bore end is free.
  const maxOf = (arr, from, to) => Math.max(...arr.subarray(from, to)) * 10;   // cm radius -> mm radius
  const outer0 = maxOf(project.outer, 0, 10);
  const outerL = maxOf(project.outer, SEG - 9, SEG + 1);
  const bore0 = maxOf(project.inner, 0, 10) > BORE_MIN;
  const boreL = maxOf(project.inner, SEG - 9, SEG + 1) > BORE_MIN;
  const reversed = Math.abs(outer0 - outerL) > ENDS_TOL ? outer0 > outerL : boreL && !bore0;
  const at = (k) => (reversed ? SEG - k : k);
  const z = (k) => k * h;
  const R = [];                    // outside radius per slice (mm)
  const I = [];                    // bore radius per slice (mm)
  const milled = [];
  for (let k = 0; k <= SEG; k++) {
    R.push(project.outer[at(k)] * 10);
    I.push(project.inner[at(k)] * 10);
    milled.push(project.milled[at(k)]);
  }

  const features = [];
  // Milled slices: regular flats become a feature; any other milled slice is kept at its largest radius
  let unknownMilled = 0;
  let run = null;
  const closeRun = () => {
    if (!run) return;
    const start = run.k0 > 0 ? (z(run.k0 - 1) + z(run.k0)) / 2 : 0;
    const end = run.k1 < SEG ? (z(run.k1) + z(run.k1 + 1)) / 2 : L;
    features.push({ type: 'flats', at: round1(start), len: round1(end - start), sides: run.sides, across: run.across });
    run = null;
  };
  for (let k = 0; k <= SEG; k++) {
    const fit = milled[k] ? fitFlats(milled[k]) : null;
    if (milled[k] && !fit) unknownMilled++;
    if (fit && run && run.sides === fit.sides && Math.abs(run.across - fit.across) <= FLAT_TOL) run.k1 = k;
    else {
      closeRun();
      if (fit) run = { k0: k, k1: k, sides: fit.sides, across: fit.across };
    }
  }
  closeRun();

  // Outside: the running maximum from the free end; dips below it are grooves
  const M = [];
  for (let k = 0, m = 0; k <= SEG; k++) {
    m = Math.max(m, R[k]);
    M.push(m);
  }
  for (let k = 0; k <= SEG;) {
    if (M[k] - R[k] <= DIP_TOL) { k++; continue; }
    let j = k;
    let low = R[k];
    while (j < SEG && M[j + 1] - R[j + 1] > DIP_TOL) low = Math.min(low, R[++j]);
    const start = k > 0 ? (z(k - 1) + z(k)) / 2 : 0;
    const end = j < SEG ? (z(j) + z(j + 1)) / 2 : L;
    features.push({ type: 'groove', side: 'out', at: round1(start), width: round1(Math.max(end - start, 0.1)), floorR: roundR(low) });
    k = j + 1;
  }
  const zs = Array.from({ length: SEG + 1 }, (_, k) => z(k));
  const outer = fitCapped(zs, M, ['line', 'convex', 'concave']);
  const sections = sectionsOf(zs, M, outer.segs, outer.tol);
  if (outer.segs.length > MAX_SECTIONS) warnings.push(`The outside needs ${outer.segs.length} sections; the limit is ${MAX_SECTIONS}.`);

  // Bore: open at the free end. A through bore runs the whole length; a blind one ends where the slices close.
  const bore = [];
  const open = I.map((r) => r > BORE_MIN);
  if (open.some(Boolean)) {
    if (!open[0]) {
      warnings.push(open[SEG]
        ? 'A bore from the held end is not recognised: the part is made solid there.'
        : 'A hollow inside the part that does not reach the open end is not recognised: the part is made solid there.');
    } else {
      const kClosed = open.indexOf(false);
      if (kClosed > 0 && open.indexOf(true, kClosed) >= 0) warnings.push('More than one bore: only the one at the open end is kept.');
      const endK = kClosed < 0 ? SEG : kClosed;
      const bz = [];
      const br = [];
      let m = Infinity;
      let widened = false;
      for (let k = 0; k < endK; k++) {
        m = Math.min(m, I[k]);
        if (I[k] > m + DIP_TOL) widened = true;
        bz.push(z(k));
        br.push(m);
      }
      bz.push(z(endK));
      br.push(br[br.length - 1]);
      if (widened) warnings.push('The bore is wider somewhere in its length (a groove in the bore). That is not recognised: the bore is kept no wider than its narrowest point there.');
      const b = fitCapped(bz, br, ['line']);
      bore.push(...sectionsOf(bz, br, b.segs, b.tol));
      if (b.segs.length > MAX_SECTIONS) warnings.push(`The bore needs ${b.segs.length} sections; the limit is ${MAX_SECTIONS}.`);
    }
  }
  if (project.gapHi0 || project.gapHi1 || project.gapHi2) {
    warnings.push('Layers inside the wall (a part within a part, or gaps in the wall) are not recognised: they are made solid.');
  }
  if (unknownMilled) {
    warnings.push(`${unknownMilled} slices have cuts that are not round or regular flats at the designer's angles (threads, slots, holes, teeth, or flats turned off 0 degrees). They are kept at their largest radius, so these cuts are not made.`);
  }

  const design = { partOff: false, sections, bore, features };
  // Largest deviation over the round slices, with a z allowance of one slice (or 0.1 mm) at each edge
  const cache = {};
  const w = Math.max(h, 0.1);
  const shifts = [-w, -w / 2, 0, w / 2, w];
  const best = (zk, pick, target) => Math.min(...shifts.map((dz) => {
    const zz = Math.min(L, Math.max(0, zk + dz));
    return Math.abs(pick(shapeAt(design, zz, 0, cache)) - target);
  }));
  let worst = 0;
  for (let k = 0; k <= SEG; k++) {
    if (milled[k]) continue;
    worst = Math.max(worst, best(z(k), (s) => s.outer, R[k]));
    if (bore.length) worst = Math.max(worst, best(z(k), (s) => s.inner, I[k]));
  }
  warnings.push(`Largest deviation from the part: ${round2(2 * worst)} mm (diameter; cuts that are not recognised are left out).`);
  return { design, warnings };
}
