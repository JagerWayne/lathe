// Blueprint challenge: translucent target in 3D and the PiP, with a live score.
import * as THREE from 'three';
import { CONFIG } from '../config.js';
import { CHUCK_FACE_X, SPINDLE_Y, roundSegments } from '../constants.js';
import { state, stock } from '../state.js';
import { createBlueprints, score } from '../modules/blueprints.js';
import { scene } from '../scene/renderer.js';
import { profileRadii, innerRadii, solidIntervals, hasGaps, getSliceSpacing, anyMilled } from '../workpiece/profile.js';

const config = CONFIG.blueprints;
export const blueprints = createBlueprints(config);
const allowance = config.holdAllowanceCm;   // extra stock at the chuck end for holding

export let activeBlueprint = null;
let ghost = null;

function lathe(radiusAt, length, material) {
  const points = [];
  const n = 120;
  for (let i = 0; i <= n; i++) {
    const x = (i / n) * length;
    points.push(new THREE.Vector2(radiusAt(x), x));
  }
  const geo = new THREE.LatheGeometry(points, roundSegments(40));
  geo.rotateZ(-Math.PI / 2);
  return new THREE.Mesh(geo, material);
}

function showGhost(bp) {
  if (ghost) {
    scene.remove(ghost);
    ghost.traverse((o) => o.geometry?.dispose());
  }
  ghost = null;
  if (!bp) return;
  const { blueprintColor, opacity } = CONFIG.appearance.ghost;
  const mat = new THREE.MeshBasicMaterial({
    color: blueprintColor, transparent: true, opacity, side: THREE.DoubleSide, depthWrite: false, depthTest: false
  });
  ghost = new THREE.Group();
  ghost.add(lathe(bp.outer, bp.lengthCm, mat));
  if (bp.inner(bp.lengthCm) > 0 || bp.inner(0) > 0) ghost.add(lathe(bp.inner, bp.lengthCm, mat));
  ghost.position.set(CHUCK_FACE_X + allowance, SPINDLE_Y, 0);
  ghost.userData.photoHide = true;   // not in a photo
  scene.add(ghost);
}

/** Sets the pending blank for a challenge; the caller then resets the stock. */
export function startBlueprint(index) {
  const bp = blueprints[index];
  activeBlueprint = bp;
  state.stockDia = bp.stockDiaCm;
  state.stockLen = bp.lengthCm + allowance;
  state.blankShape = 'round';
  showGhost(bp);
  return bp;
}

export function stopBlueprint() {
  activeBlueprint = null;
  showGhost(null);
}

/** { percentWithin, maxErrorMm } for the part beyond the holding stub. */
export function currentScore() {
  if (!activeBlueprint) return null;
  if (anyMilled()) return { notScored: true };
  const sp = getSliceSpacing();
  const i0 = Math.min(stock.end - 1, Math.round(allowance / sp));
  const outer = profileRadii.slice(i0, stock.end + 1);
  // An undercut counts against the outer radius: its width adds to the error.
  for (let i = i0; i <= stock.end; i++) {
    if (!hasGaps(i)) continue;
    const solid = solidIntervals(i);
    let missing = 0;
    for (let k = 1; k < solid.length; k++) missing += solid[k][0] - solid[k - 1][1];
    const x = Math.min((i - i0) * sp, activeBlueprint.lengthCm);
    outer[i - i0] += outer[i - i0] >= activeBlueprint.outer(x) ? missing : -missing;
  }
  return score(outer, innerRadii.subarray(i0, stock.end + 1), stock.len - i0 * sp, activeBlueprint);
}

/** Draws the target outline on the PiP overlay. */
export function drawBlueprintOverlay(ctx, toX, toY) {
  const bp = activeBlueprint;
  if (!bp) return;
  ctx.save();
  ctx.strokeStyle = CONFIG.appearance.ghost.blueprintColor;
  ctx.lineWidth = 1.5;
  const x0 = CHUCK_FACE_X + allowance;
  for (const radiusAt of [bp.outer, bp.inner]) {
    for (const side of [1, -1]) {
      ctx.beginPath();
      for (let i = 0; i <= 120; i++) {
        const x = (i / 120) * bp.lengthCm;
        const r = radiusAt(x);
        ctx[i ? 'lineTo' : 'moveTo'](toX(x0 + x), toY(side * r));
      }
      ctx.stroke();
    }
  }
  ctx.restore();
}
