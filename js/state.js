// Machine state shared by all modules.
// Axis naming: code uses three.js world axes (X = along the bed, Z = radial
// toward the operator). The UI uses the lathe convention, where world X is
// shown as lathe "Z" and world Z (radius) as lathe "X".
import { CONFIG } from './config.js';
import { CHUCK_FACE_X, SEGMENTS } from './constants.js';
import { readSettings } from './project/keep.js';

const { machine, physics, ui } = CONFIG;
const d = { ...ui.defaults, ...readSettings(CONFIG.materials.materials.map((m) => m.id), {
  tools: Object.keys(CONFIG.tools.manualTools), grits: physics.sanding.grits.map((g) => g.id),
  width: physics.chisel.width, depth: physics.chisel.depth
}) };   // kept settings win

export const state = {
  powerOn: false,
  estop: false,
  direction: d.spindleDirection,           // 1 = FWD, -1 = REV
  targetRPM: physics.spindle.defaultRpm,
  currentRPM: 0,
  gear: d.gear,                            // 'low' | 'high'
  material: d.material,                    // materials.json id (of the mounted blank)
  chuckType: d.chuck,                      // key of machine.json workholding
  blankShape: d.blankShape,                // next blank
  stockDia: machine.stock.diameter.default,
  stockLen: machine.stock.length.default,

  carriageX: machine.travel.carriageZ.default,        // lathe Z; worldX = CHUCK_FACE_X + carriageX
  carriageZ: machine.travel.crossSlideRadius.default, // lathe X radius; worldZ = carriageZ
  tailstockSlide: machine.travel.tailstockSlide.default,
  quillExt: machine.travel.quill.default,
  tailTool: d.tailstockTool,               // 'live' | 'center' | 'twist' | 'forstner'
  drillDia: {},                            // bit -> diameter mm

  carvingMode: d.carvingMode,              // 'mounted' | 'manual'
  mountedTool: d.mountedTool,
  mountedSize: {},                         // tool key -> chosen size
  manualChisel: d.chisel,
  chiselWidthMm: physics.chisel.width.default,
  chiselSize: { ...d.chiselSize },         // manual tool key -> chosen width mm
  chiselDepthMm: d.chiselDepthMm ?? physics.chisel.depth.default,
  grit: d.grit ?? physics.sanding.defaultGrit,
  compoundAngle: 0,

  // C axis and live tools (change through sim/live.js)
  spindleMode: 'turn',                     // 'turn' | 'mill' (main spindle held at cAngle)
  cAngle: 0,                               // deg, rotation of the held spindle
  live: { cutter: null, on: false, rpm: physics.milling.rpm.default, direction: 1 },   // cutter: {type, size}

  feed: { axis: 'z', dir: 0, rate: physics.feed.defaultRate, limitZ: null, limitX: null },
  threading: { engaged: false, pitch: physics.threading.defaultPitch },

  steadyRest: { on: false, pos: machine.steadyRest.default },
  guardOpen: machine.guard.startOpen,
  interlock: machine.guard.interlockDefault,
  coolant: false,

  collisionEnabled: d.collisionGuard,
  collisionActive: false,
  workLightOn: d.workLight,
  muted: d.muted,
  // Vibration: on unless the phone asks for less motion (Settings can change it)
  vibrate: d.vibrate ?? !matchMedia('(prefers-reduced-motion: reduce)').matches,
  pipMode: d.pipMode,                      // 'off' | 'compact' | 'expanded' | 'split'
  textSize: d.textSize,                    // 'normal' | 'large' (View tab)
  measuring: false,

  // Runtime flags
  isManualDragging: false,
  fingerOffset: d.fingerOffset,   // finger control, hand tools (js/ui/finger.js)
  fingerGapPx: d.fingerGapPx,
  fineMove: d.fineMove,
  straightLock: d.straightLock,
  stopDiaMm: d.stopDiaMm,
  handCut: d.handCut ?? true, // handheld: true = a drag at the work carves, false = a drag turns the camera
  manualWorldX: 0,
  manualWorldZ: machine.travel.crossSlideRadius.default,
  lastDOC: 0,           // mm removed this frame
  engagement: 0,        // mm of radial depth the tool is taking
  cutDepth: 0,          // the same, held briefly for load and sound
  load: 0,              // spindle load %
  chatter: 0,           // 0..1
  sanding: '',          // grit id while sandpaper is on the work (sound)
  sparking: false,
  interrupted: false
};

// Workpiece currently in the machine. `dia`/`shape` change only with a new blank;
// `len`/`end` shrink when it is faced or parted off.
export const stock = {
  dia: state.stockDia, len: state.stockLen, blankLen: state.stockLen,
  shape: d.blankShape, end: SEGMENTS
};

// Digital readout: zero offsets are in cm (zeroX is a radius)
export const dro = { diameterMode: d.droDiameterMode, zeroX: 0, zeroZ: 0 };

export function getTailstockWorldX(slide = state.tailstockSlide) {
  return machine.tailstock.originX + slide;
}
export function getToolWorldX() {
  return CHUCK_FACE_X + state.carriageX;
}
