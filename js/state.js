// Machine state shared by all modules.
// Axis naming: code uses three.js world axes (X = along the bed, Z = radial
// toward the operator). The UI uses the lathe convention, where world X is
// shown as lathe "Z" and world Z (radius) as lathe "X".
import { CONFIG } from './config.js';
import { CHUCK_FACE_X } from './constants.js';

const { machine, physics, ui } = CONFIG;
const d = ui.defaults;

export const state = {
  powerOn: false,
  estop: false,
  direction: d.spindleDirection,           // 1 = FWD, -1 = REV
  targetRPM: physics.spindle.defaultRpm,
  currentRPM: 0,
  material: d.material,                    // 'wood' | 'metal'
  chuckType: d.chuck,                      // 'faceplate' | '3jaw'
  stockDia: machine.stock.diameter.default, // next blank (slider); mounted size is in `stock`
  stockLen: machine.stock.length.default,

  carriageX: machine.travel.carriageZ.default,        // lathe Z; worldX = CHUCK_FACE_X + carriageX
  carriageZ: machine.travel.crossSlideRadius.default, // lathe X radius; worldZ = carriageZ
  tailstockSlide: machine.travel.tailstockSlide.default,
  quillExt: machine.travel.quill.default,

  carvingMode: d.carvingMode,              // 'mounted' | 'manual'
  mountedTool: d.mountedTool,
  mountedSizeIdx: d.mountedSizeIndex,
  manualChisel: d.chisel,
  chiselWidthMm: physics.chisel.width.default,
  chiselDepthMm: physics.chisel.depth.default,

  collisionEnabled: d.collisionGuard,
  collisionActive: false,
  workLightOn: d.workLight,
  pipMode: d.pipMode,                      // 'off' | 'compact' | 'expanded' | 'split'

  // Runtime flags
  isManualDragging: false,
  manualWorldX: 0,
  manualWorldZ: machine.travel.crossSlideRadius.default,
  lastDOC: 0,
  cutIntensity: 0
};

// Workpiece currently in the machine. Changes only on "Reset Stock Blank".
export const stock = { dia: state.stockDia, len: state.stockLen };

// Digital readout: zero offsets are in cm (zeroX is a radius)
export const dro = { diameterMode: d.droDiameterMode, zeroX: 0, zeroZ: 0 };

export function getTailstockWorldX(slide = state.tailstockSlide) {
  return machine.tailstock.originX + slide;
}
export function getLiveCenterTipWorldX(slide = state.tailstockSlide, quill = state.quillExt) {
  return getTailstockWorldX(slide) - quill - machine.tailstock.liveTipOffset;
}
export function getToolWorldX() {
  return CHUCK_FACE_X + state.carriageX;
}
