// The pure path checks before Start: the chuck test on a straight move, and the rapid piece length.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { below, moveInQuadrant, pointMovesIntoChuck, toolChuckPoints, rapidPiece } from '../js/sim/path-geom.js';

// Chuck: face at -9.5 cm, 0.15 cm clearance, body to r 5, a reach of 2 cm out to r 4
const chuck = { faceX: -9.5, clearance: 0.15, bodyRadius: 5, reach: 2, radius: 4 };
const at = (carriageX, carriageZ) => ({ carriageX, carriageZ });
const tip = { ox: 0, oz: 0 };

test('below() gives the part of a straight move under a limit', () => {
  assert.deepEqual(below(0, 1, 5), [0, 1]);
  assert.equal(below(6, 7, 5), null);
  assert.deepEqual(below(0, 10, 5), [0, 0.5]);
  assert.deepEqual(below(10, 0, 5), [0.5, 1]);
});

test('moveInQuadrant needs both conditions at the same moment', () => {
  assert.equal(moveInQuadrant(0, 1, 0, 1, 2, 2), true);
  assert.equal(moveInQuadrant(0, 1, 3, 3, 2, 2), false);            // radius never low enough
  assert.equal(moveInQuadrant(0, 1, 0, 1, -5, 2), false);           // x never low enough
  // x drops below 2, but r never gets below 2 on the way
  assert.equal(moveInQuadrant(3, 0, 5, 3, 2, 2), false);
});

test('a move into the chuck body is found, a move beside it is not', () => {
  const inside = pointMovesIntoChuck(at(0, 2), at(1, 2), tip, chuck);   // world x -9.5 .. -8.5, r 2
  assert.equal(inside, true);
  assert.equal(pointMovesIntoChuck(at(0, 6), at(1, 6), tip, chuck), false);   // beyond the body radius
  assert.equal(pointMovesIntoChuck(at(3, 2), at(4, 2), tip, chuck), false);   // clear of the face, world x -6.5 .. -5.5
});

test('the reach ring of the chuck counts out to its radius', () => {
  // Reach 2 cm: world x -7.5 .. -8.5 is past the face clearance but inside the ring (x < -7.45, r < 4.05)
  assert.equal(pointMovesIntoChuck(at(1.5, 3.5), at(1.5, 3.5), tip, chuck), true);
  assert.equal(pointMovesIntoChuck(at(1.5, 4.5), at(1.5, 4.5), tip, chuck), false);   // beyond the ring
});

test('a hypot point (cross-slide) uses the radius the run uses', () => {
  // radius = hypot(1.25, r) must stay under 4.05 (the ring): r 3.7 is inside, r 3.9 is not
  const p = { ox: 1.5, oz: 0, hyp: 1.25 };
  assert.equal(pointMovesIntoChuck(at(0, 3.7), at(0, 3.7), p, chuck), true);
  assert.equal(pointMovesIntoChuck(at(0, 3.9), at(0, 3.9), p, chuck), false);
});

test('toolChuckPoints gives the nose, the post and the cross-slide', () => {
  const spec = { internal: false, reach: 3, postOffset: 1, postCentre: { x: 1, z: 0 }, shift: 0, profile: { xMin: -20 } };
  const pts = toolChuckPoints(spec, { postHalfW: 0.5, crossHalfW: 1, setback: 1 });
  assert.equal(pts.length, 3);
  assert.deepEqual(pts[0], { ox: -2, oz: 0 });                        // xMin in mm -> cm
  assert.deepEqual(pts[1], { ox: 0.5, oz: 3 });                       // post: offset - half width, at reach
  assert.equal(pts[2].hyp, 1.25);
  assert.equal(pts[2].oz, 1.4 + 2);                                   // extra = reach - setback
});

test('rapid pieces never exceed the slice spacing', () => {
  assert.equal(rapidPiece(0.0125, 0.3), 0.125);                      // 10 cm blank in 799 slices
  assert.equal(rapidPiece(0.1, 0.3), 0.3);
  assert.equal(rapidPiece(0, 0.3), 0.02);                            // never stalls at zero
});

test('a sampled rapid cannot skip a slice of material', () => {
  const spacing = 0.0125;                                            // cm
  const piece = rapidPiece(spacing, 0.3) / 10;                       // cm per check
  const samples = [];
  for (let x = -1; x < 1; x += piece) samples.push(x);
  for (let slice = -0.9; slice < 0.9; slice += spacing) {
    assert.ok(samples.some((x) => x >= slice - 1e-9 && x < slice + spacing - 1e-9), `slice at ${slice.toFixed(4)} not sampled`);
  }
});
