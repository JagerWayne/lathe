// Tool nose radius compensation, G41 / G42. Pure: no DOM, no config imports. The interpreter calls
// it at the hooks marked "nose" in interpreter.js.
//
// The simulator cuts the programmed path with a sharp point, so a compensated step keeps its
// programmed points and the cut is the profile. This module works out the tool-centre path
// (step.centre, program mm {x, z}), which the check view draws as "compensated", and raises the
// alarms for corners and arcs the nose cannot cut.
//
// Geometry is in (z, r) with r = X / 2, so distances are true mm. G41 keeps the centre on the left of
// the direction of travel, G42 on the right, in the plane where G03 is counter-clockwise (arcs.js).
// A rear toolpost mirrors both, and the arcs too (interpreter arc()).
// The tool tip (0-9) is checked by the interpreter but does not move the path: the programmed path
// is the profile, so a full nose radius gives the same offset for every tip.
import { Alarm } from './alarms.js';

const ANGLE_STEP = 0.05;      // rad per point on an outside corner's arc
const EPS = 1e-9;

const P = (v) => ({ x: 2 * v.r, z: v.z });           // (z, r) -> program {x, z}
const sub = (a, b) => ({ z: a.z - b.z, r: a.r - b.r });
const add = (a, b) => ({ z: a.z + b.z, r: a.r + b.r });
const scale = (a, k) => ({ z: a.z * k, r: a.r * k });
const dot = (a, b) => a.z * b.z + a.r * b.r;
const cross = (a, b) => a.z * b.r - a.r * b.z;
const len = (a) => Math.hypot(a.z, a.r);
const unit = (a) => scale(a, 1 / len(a));
const left = (d) => ({ z: -d.r, r: d.z });
const rot = (a, angle) => ({
  z: a.z * Math.cos(angle) - a.r * Math.sin(angle),
  r: a.z * Math.sin(angle) + a.r * Math.cos(angle)
});

/** Circumradius of three points: the radius of the arc through them (Infinity when straight). */
function radiusOf(a, b, c) {
  const area2 = Math.abs(cross(sub(b, a), sub(c, a)));
  return area2 < 1e-12 ? Infinity : len(sub(a, b)) * len(sub(b, c)) * len(sub(c, a)) / (2 * area2);
}

export class NoseComp {
  /** toolpost: 'front' (default) or 'rear'. */
  constructor(toolpost) {
    this.mirrored = toolpost === 'rear';
    this.active = false;
    this.cancelling = false;   // the block being run has G40: its move is the retract
    this.side = 0;             // +1 left of travel, -1 right
    this.R = 0;                // nose radius, program units
    this.last = null;          // segment still waiting for its end (the run's latest move)
  }

  /** G41 (code 41) or G42 (code 42): radius in program units. Tip checks are the interpreter's. */
  start(code, radius) {
    this.active = true;
    this.side = (code === 41 ? 1 : -1) * (this.mirrored ? -1 : 1);
    this.R = radius;
    this.last = null;
  }

  /** G40 in this block: the move of the block is the retract, with no offset. */
  cancel() {
    this.cancelling = true;
  }

  /** End of the block that ends the compensation, or end of the program. */
  stop() {
    this.flush();
    this.active = false;
    this.cancelling = false;
  }

  /**
   * One programmed move from program point `a` to `b` (both {x, z}). Joins it to the move before;
   * throws an Alarm if the nose cannot cut that corner. Returns the segment: its `pts` becomes the
   * step's `centre` path.
   */
  add(a, b, arc) {
    const seg = { a: { z: a.z, r: a.x / 2 }, b: { z: b.z, r: b.x / 2 }, arc: !!arc, cancel: this.cancelling, pts: [] };
    seg.dir = unit(sub(seg.b, seg.a));
    seg.off = seg.cancel ? { z: 0, r: 0 } : scale(left(seg.dir), this.side * this.R);
    if (this.last) this.join(this.last, seg);
    else seg.pts.push(P(seg.a));
    this.last = seg;
    return seg;
  }

  /** Ends the run: the last move's centre ends at its programmed point, offset by the nose. */
  flush() {
    const p = this.last;
    if (!p) return;
    p.pts.push(P(p.cancel ? p.b : add(p.b, p.off)));
    this.last = null;
  }

  /** Joins segment p (ends at V = p.b) to n: the end of p's centre path and the start of n's. */
  join(p, n) {
    const V = p.b;
    const R = this.R;
    if (n.cancel) {
      const e = P(add(V, p.off));
      p.pts.push(e);
      n.pts.push(e);
      return;
    }
    if (!R) {
      p.pts.push(P(V));
      n.pts.push(P(V));
      return;
    }
    const d1 = p.dir;
    const d2 = n.dir;
    const k = cross(d1, d2);
    if (Math.abs(k) < 1e-9) {
      if (dot(d1, d2) < 0) throw new Alarm('041', 'The path turns back on itself: the nose cannot cut it.');
      const e = P(add(V, p.off));
      p.pts.push(e);
      n.pts.push(e);
      return;
    }
    if (!(k * this.side > 0)) {
      // Outside corner: the centre goes round the vertex at radius R.
      const o1 = p.off;
      const o2 = n.off;
      const sweep = Math.atan2(cross(o1, o2), dot(o1, o2));
      const steps = Math.max(1, Math.ceil(Math.abs(sweep) / ANGLE_STEP));
      for (let i = 0; i <= steps; i++) p.pts.push(P(add(V, rot(o1, sweep * i / steps))));
      n.pts.push(P(add(V, o2)));
      return;
    }
    // Inside corner: the offset lines meet at X; an arc that curves into the nose must have R or more.
    if (p.arc && n.arc && radiusOf(p.a, V, n.b) < R - 1e-6) {
      throw new Alarm('042', 'A concave arc is smaller than the nose radius: use a smaller nose radius or a larger arc.');
    }
    const t = cross(sub(n.off, p.off), d2) / k;
    const X = add(add(V, p.off), scale(d1, t));
    const u = dot(sub(X, add(V, n.off)), d2);
    // shortcut: an arc is offset as chords, so a chord's length is not a test for an arc joint; only a line is checked. Upgrade: offset arcs as true arcs.
    if ((!p.arc && len(sub(p.b, p.a)) + t < -1e-6) || (!n.arc && u < -1e-6)) {
      throw new Alarm('041', 'The nose would cut into the path at this inside corner: the blocks are too short for the nose radius.');
    }
    const e = P(X);
    p.pts.push(e);
    n.pts.push(e);
  }
}
