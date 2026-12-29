// Tool sizes (config/tools.json) and the edge shape each tool leaves in the stock.
import { CONFIG } from '../config.js';
import { MIN_CORE_RADIUS } from '../constants.js';
import { state } from '../state.js';
import { profileRadii, getSliceSpacing } from '../workpiece/profile.js';
import { SEGMENTS } from '../constants.js';

const { physics, tools } = CONFIG;

/** tools.json entry for a mounted tool key: { sizes, labels, unit } */
export function getToolDefinition(key) {
  return tools.mountedTools[key] ?? tools.mountedTools[tools.mountedToolAliases?.[key]];
}

/** Active mounted tool: { shape, width (cm), maxStep (cm per pass) } */
export function getMountedToolSpec() {
  const key = state.mountedTool;
  const def = getToolDefinition(key);
  const size = def.sizes[Math.min(state.mountedSizeIdx, def.sizes.length - 1)];
  const width = def.unit === 'R'
    ? Math.max(physics.toolWidth.minRoundNoseWidth, size * physics.toolWidth.cmPerNoseRadiusUnit)
    : size * 0.1;
  return { shape: physics.cutShapes[key], width, maxStep: physics.cutting.mountedMaxDepthPerPass };
}

export function getChiselShape() {
  return physics.cutShapes[state.manualChisel];
}

export function getCutHalfWidth(widthCm) {
  return Math.max(getSliceSpacing(), widthCm * 0.5);
}

/** Radius a tool whose tip is at tipR leaves at axial distance dx from its centre. */
export function toolProfileRadius(shape, tipR, dx, halfW) {
  const norm = Math.min(1, dx / halfW);
  let r = tipR;
  if (shape === 'vee') r += dx * physics.cutShapes.veeSlope;
  else if (shape === 'round') r += norm * norm * halfW * physics.cutShapes.roundNose;
  else if (shape === 'angled') r += norm * halfW * physics.cutShapes.angled;
  return Math.max(MIN_CORE_RADIUS, r);
}

/** True if the mounted tool, at this pose, overlaps the stock by more than `tolerance`. */
export function toolOverlapsStock(pose, tolerance) {
  const tool = getMountedToolSpec();
  const spacing = getSliceSpacing();
  const halfW = getCutHalfWidth(tool.width);
  const localX = pose.carriageX;               // tool world X - CHUCK_FACE_X
  const iMin = Math.max(0, Math.floor((localX - halfW) / spacing));
  const iMax = Math.min(SEGMENTS, Math.ceil((localX + halfW) / spacing));
  for (let i = iMin; i <= iMax; i++) {
    const r = toolProfileRadius(tool.shape, pose.carriageZ, Math.abs(i * spacing - localX), halfW);
    if (profileRadii[i] - r > tolerance) return true;
  }
  return false;
}
