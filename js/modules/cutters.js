/**
 * Geometry of rotating cutters: fluted end mills and drills, and disc gear cutters.
 * The envelope each one sweeps is exactly the size and shape the simulator cuts with.
 * Units cm.
 */
import * as THREE from 'three';
import { toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';

const DEG = Math.PI / 180;

/** Surface through rows of closed loops of [x, y, z]; the face normal is (along loop) x (next row). */
function loft(rows, { closed = false, caps = null } = {}) {
  const pos = [];
  const tri = (a, b, c) => pos.push(...a, ...b, ...c);
  const n = rows[0].length;
  const last = closed ? rows.length : rows.length - 1;
  for (let i = 0; i < last; i++) {
    const p = rows[i];
    const q = rows[(i + 1) % rows.length];
    for (let j = 0; j < n; j++) {
      const k = (j + 1) % n;
      tri(p[j], p[k], q[k]);
      tri(p[j], q[k], q[j]);
    }
  }
  if (caps) {
    const [c0, c1] = caps;
    for (let j = 0; j < n; j++) {
      const k = (j + 1) % n;
      tri(c0, rows[0][k], rows[0][j]);
      tri(c1, rows[rows.length - 1][j], rows[rows.length - 1][k]);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  const out = toCreasedNormals(g, 35 * DEG);
  if (out !== g) g.dispose();
  return out;
}

/** Cross-section of one tooth, u = 0..1 toward the cutting edge: fraction of the full radius. */
export const FLUTES = {
  mill: { teeth: 4, f: (u) => (u < 0.6 ? 0.6 + 0.34 * (u / 0.6) ** 2 : 0.94 + 0.06 * ((u - 0.6) / 0.4)) },
  drill: { teeth: 2, f: (u) => (u < 0.6 ? 0.42 + 0.55 * Math.abs(u / 0.6 - 0.35) ** 2 * 1.3 : 1) }
};

/**
 * Fluted cutter about the +X axis: tip at x = 0, shank toward +X.
 * stations = [[x, radius]] along the tool, sign = sense of the cutting rotation about +X.
 * helixDeg = flute helix angle at radius R (0: straight flutes).
 */
export function flutedGeometry({ stations, flutes, R, helixDeg = 30, sign = 1 }) {
  const { teeth, f } = flutes;
  const period = (Math.PI * 2) / teeth;
  const n = Math.max(10, Math.ceil(period / (7 * DEG)));
  const twist = -sign * Math.tan(helixDeg * DEG) / R;            // chips travel to the shank
  const length = stations[stations.length - 1][0];
  const step = twist ? Math.min(length / 12, 0.16 / Math.abs(twist)) : length;
  const all = [];
  for (let i = 0; i < stations.length - 1; i++) {
    const [x0, r0] = stations[i];
    const [x1, r1] = stations[i + 1];
    const m = Math.max(1, Math.ceil((x1 - x0) / step));
    for (let k = 0; k < m; k++) all.push([x0 + ((x1 - x0) * k) / m, r0 + ((r1 - r0) * k) / m]);
  }
  all.push(stations[stations.length - 1]);
  const rows = all.map(([x, r]) => {
    const loop = [];
    for (let t = 0; t < teeth; t++) {
      for (let j = 0; j <= n; j++) {
        const u = j / n;
        const a = sign * (t + u) * period + twist * x;
        const rr = r * f(u);
        loop.push([x, rr * Math.cos(a), rr * Math.sin(a)]);
      }
    }
    return sign > 0 ? loop : loop.reverse();
  });
  return loft(rows, { caps: [[0, 0, 0], [length, 0, 0]] });
}

export const GEAR_TEETH = 12;

/**
 * Disc gear cutter in the X-Z plane, axis +Y, cutting tip pointing to -Z at distance Rc.
 * Each tooth has the tooth space profile halfWidth(d) on its rake face, relieved behind
 * it, with a gullet ahead. Rotation about +Y cuts.
 */
export function gearCutterGeometry({ Rc, depth, halfWidth, maxHalfWidth, module, bore }) {
  const relief = module * 0.05;                  // cm the profile falls away behind the edge
  const floor = Rc - depth - module * 0.18;      // bottom of the gullet
  const hub = floor - 0.02;
  const H = maxHalfWidth;
  const N = 24;                                  // points up each flank
  const GULLET = 0.35;                           // part of the pitch
  const period = (Math.PI * 2) / GEAR_TEETH;
  const rows = [];
  for (let t = 0; t < GEAR_TEETH; t++) {
    const us = [];
    for (let j = 0; j <= 8; j++) us.push((GULLET * j) / 8);
    for (let j = 1; j <= 10; j++) us.push(GULLET + ((1 - GULLET) * j) / 10);
    for (const u of us) {
      const gullet = u < GULLET;
      const shift = gullet ? relief : relief * (1 - (u - GULLET) / (1 - GULLET));
      const clip = gullet ? floor + (Rc - relief - floor) * (u / GULLET) ** 3 : Rc;
      const flank = [];                          // [r, half width] from the tip inward
      const d0 = Math.min(depth, Math.max(0, Rc - shift - clip));   // cut away by the gullet
      for (let k = 0; k <= N; k++) {
        const d = d0 + ((depth - d0) * k) / N;
        flank.push([Math.min(Rc - shift - d, clip), halfWidth(d)]);
      }
      const section = [
        [bore, -H], [hub, -H],
        ...flank.slice().reverse().map(([r, w]) => [r, -w]),
        ...flank,
        [hub, H], [bore, H]
      ];
      const a = Math.PI / 2 + (t + u) * period;  // u = 1 of the last tooth is at the tip
      rows.push(section.map(([r, y]) => [r * Math.cos(a), y, -r * Math.sin(a)]));
    }
  }
  return loft(rows.reverse(), { closed: true });
}

/** Knurling wheel about the X axis: lands at radius R, grooves cut along each slant (deg). */
export function knurlGeometry({ R, width, pitch, slants }) {
  const teeth = Math.round((2 * Math.PI * R) / pitch);
  const depth = Math.min(0.04, pitch * 0.3);
  const n = teeth * 6;
  const m = Math.max(8, Math.ceil((width / pitch) * 6));
  const wave = (v) => Math.abs((v - Math.floor(v)) * 2 - 1);        // 0..1 triangle
  const rows = [];
  for (let i = 0; i <= m; i++) {
    const x = (i / m - 0.5) * width;
    const loop = [];
    for (let j = 0; j < n; j++) {
      const a = (j / n) * Math.PI * 2;
      const r = R - depth * Math.max(...slants.map((s) => wave((a * teeth) / (Math.PI * 2) + (x * Math.tan(s * DEG)) / pitch)));
      loop.push([x, r * Math.cos(a), r * Math.sin(a)]);
    }
    rows.push(loop);
  }
  return loft(rows, { caps: [[-width / 2, 0, 0], [width / 2, 0, 0]] });
}
