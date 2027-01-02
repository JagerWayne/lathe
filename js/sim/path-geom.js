// Pure geometry for the path checks before Start (no three.js, so tests can run in node).
// A point of the tool moves in a straight line from one pose to the next, so each move is
// tested exactly, not by sampling.

// ---- Hand tools -----------------------------------------------------------------
/** A press past the end of the stock does not cut. The far side of the axis stays allowed: in an angled view the top of the bar projects there. */
export const pressOnWork = (x, len) => x <= len;

/** How much further in one stroke may take a slice: `maxDepth` below `startR`, its radius when the stroke began. */
export const strokeRoom = (from, startR, maxDepth) => Math.max(0, from - (startR - maxDepth));

/** Parameter range t in [0, 1] where a + (b - a) * t < limit, or null when there is none. */
export function below(a, b, limit) {
  if (a < limit && b < limit) return [0, 1];
  if (a >= limit && b >= limit) return null;
  const t = (limit - a) / (b - a);
  return a < limit ? [0, t] : [t, 1];
}

/** True if the straight move (x0,r0) -> (x1,r1) is inside x < X and r < R for some moment. */
export function moveInQuadrant(x0, x1, r0, r1, X, R) {
  const a = below(x0, x1, X);
  const b = below(r0, r1, R);
  if (!a || !b) return false;
  return Math.max(a[0], b[0]) < Math.min(a[1], b[1]);
}

/**
 * Chuck test of one point of the tool, as collision.js does it. `point` = {ox, oz, hyp}: the point
 * sits at (CHUCK_FACE_X + carriageX + ox, carriageZ + oz) and, when hyp is set, its radius is
 * hypot(hyp, carriageZ + oz). `chuck` = {faceX, clearance, bodyRadius, reach, radius}.
 */
export function pointMovesIntoChuck(p0, p1, point, chuck) {
  const x0 = chuck.faceX + p0.carriageX + point.ox;
  const x1 = chuck.faceX + p1.carriageX + point.ox;
  const limit = (R) => (point.hyp ? (R > point.hyp ? Math.sqrt(R * R - point.hyp * point.hyp) : -Infinity) : R);
  const r0 = p0.carriageZ + point.oz;
  const r1 = p1.carriageZ + point.oz;
  const near = moveInQuadrant(x0, x1, r0, r1, chuck.faceX + chuck.clearance, limit(chuck.bodyRadius));
  const far = chuck.reach > 0 && moveInQuadrant(x0, x1, r0, r1, chuck.faceX + chuck.reach + 0.05, limit(chuck.radius + 0.05));
  return near || far;
}

/**
 * The points of a mounted turning tool that the chuck test uses, from its spec (cm).
 * Same formulas as collision.js getCollision(); the spec has: internal, reach, postOffset, postCentre, shift,
 * profile.xMin (mm), and the constants for the post (halfW of the post and the cross-slide).
 */
export function toolChuckPoints(spec, k) {
  const points = [];
  if (spec.internal) points.push({ ox: 0, oz: 0 });
  else points.push({ ox: spec.profile.xMin / 10, oz: 0 });
  points.push({ ox: spec.postOffset - k.postHalfW, oz: spec.reach });                       // toolpost
  const crossHalfW = k.crossHalfW + Math.abs(spec.postCentre.x - spec.postOffset) / 2;
  points.push({
    ox: (spec.postOffset + spec.postCentre.x) / 2 + k.crossHalfW - k.postHalfW - crossHalfW,
    oz: 1.4 + (spec.reach - k.setback) + spec.shift, hyp: 1.25                                   // cross-slide
  });
  return points;
}

/**
 * Longest rapid piece (mm) between two collision checks: the stock's slice spacing at most, so no
 * slice of material can be jumped over. Never zero (a zero-width blank would stall the run).
 */
export const rapidPiece = (spacingCm, pieceMm) => Math.max(0.02, Math.min(pieceMm, spacingCm * 10));
