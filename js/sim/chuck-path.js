// Before Start: finds the first move of a compiled program that runs the tool, its post or the
// cross-slide into the chuck. The same test as the run (collision.js), done on the whole path.
import { CONFIG } from '../config.js';
import { state } from '../state.js';
import { CHUCK_FACE_X, TOOLPOST_HALF_W, CROSS_SLIDE_HALF_W } from '../constants.js';
import { chuckEnvelope } from '../machine/spindle.js';
import { toolSpec, selectedSize, toolDefinition, isLiveTool } from './tools.js';
import { pointMovesIntoChuck, toolChuckPoints } from './path-geom.js';

const { safety, carriage } = CONFIG.machine;
const limits = { postHalfW: TOOLPOST_HALF_W, crossHalfW: CROSS_SLIDE_HALF_W, setback: carriage.toolpostSetback };

// Program millimetres (X diameter, Z) plus the work offset, as the pose the run uses (cm)
const poseOf = (x, z) => ({ carriageZ: x / 20, carriageX: z / 10 });

/** A warning { line, col, message } for the first move that hits the chuck, or null. */
export function chuckWarning(steps) {
  const chuck = {
    faceX: CHUCK_FACE_X, clearance: safety.chuckClearance,
    bodyRadius: chuckEnvelope.bodyRadius, reach: chuckEnvelope.reach, radius: chuckEnvelope.radius
  };
  // A program starts in turn mode with the turning tool, at square compound (the run does the same)
  const pointsOf = (key, size) => toolChuckPoints(toolSpec(key, size, 0), limits);
  let points = pointsOf(state.mountedTool, selectedSize(state.mountedTool));
  for (const s of steps) {
    if (s.type === 'tool') {
      // Live cutters are not checked here: the run tests them on the way
      points = isLiveTool(s.tool) ? null
        : pointsOf(s.tool, s.size ?? toolDefinition(s.tool).defaultSize ?? toolDefinition(s.tool).sizes?.[0]);
      continue;
    }
    if (!s.to || !points) continue;
    const from = poseOf(s.from.x + s.offset.x, s.from.z + s.offset.z);
    const to = poseOf(s.to.x + s.offset.x, s.to.z + s.offset.z);
    if (points.some((pt) => pointMovesIntoChuck(from, to, pt, chuck))) {
      return { line: s.line, col: 0, message: CONFIG.ui.chuckCrashWarning };
    }
  }
  return null;
}
