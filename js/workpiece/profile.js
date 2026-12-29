// The workpiece shape: outer radius (cm) of each axial slice. Modify in place,
// then call markWorkpieceDirty() from mesh.js.
import { SLICES, SEGMENTS, CHUCK_FACE_X } from '../constants.js';
import { stock } from '../state.js';

export const profileRadii = new Float32Array(SLICES).fill(stock.dia * 0.5);

export function getSliceSpacing() {
  return stock.len / SEGMENTS;
}

/** Index of the slice nearest to a world X, or -1 when off the workpiece. */
export function sliceIndexAt(worldX) {
  const localX = worldX - CHUCK_FACE_X;
  if (localX < 0 || localX > stock.len) return -1;
  return Math.round((localX / stock.len) * SEGMENTS);
}
