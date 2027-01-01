/**
 * Runs a compiled G-code program on the machine. API (used by the UI):
 *
 *   load(source) -> {alarms, warnings, steps, blocks}   compiles with the current settings; resets.
 *                                A chuck crash on the path comes back as a warning (Note, line N).
 *   start()      cycle start / continue      hold()      feed hold (the spindle keeps turning)
 *   reset()      stop, spindle off, rewind   runToLine(line)  run, then hold before that line
 *   setOption(name, bool)        'singleBlock' | 'optionalStop' | 'blockSkip' | 'dryRun' (all off)
 *   setOverride(name, percent)   'feed' 0-150 | 'rapid' 0-100 | 'spindle' 50-120
 *   setSpeed(mult)               0.25 | 1 | 2 | 5 | 10 (0 = as fast as possible)
 *   getSettings() / setSettings(partial)   {tools, workOffsets, startOffset, roundBar, toolClearMm, safeZMm,
 *                                drillClearanceMm, retractMm}, kept in localStorage 'lathe-gcode'.
 *                                workOffsets: {G54..G59: {x, z} | null}; null = back to automatic.
 *                                startOffset: the offset a program starts with (G54 by default).
 *   status() -> {state: 'idle'|'ready'|'running'|'hold'|'stopped'|'alarm'|'done', line, block,
 *                message, alarm: null|{code,line,message,hint}, position: {work, machine, toGo} ({x,z} mm,
 *                x = diameter), spindle (rpm now), feed (programmed F), feedMode 'rev'|'min', tool 'T0101'|'',
 *                elapsed, estimated (s), options, overrides, speed}
 *   subscribe(fn) -> unsubscribe     fn(status()) on state or line change, about 10x/s while running
 *   isBusy()     running or held     setZeroHere(name)  work Z zero of an offset at the tool tip
 *   getPath() -> [{from:{x,z}, to:{x,z}, type, line}]   machine mm; lines are 0-based like status().line
 *
 * frame(dt) is called by the frame loop; the run itself advances in fixed 1/120 s substeps.
 */
import { CONFIG } from '../config.js';
import { state, stock } from '../state.js';
import { SEGMENTS, MIN_CUT_RPM } from '../constants.js';
import { events } from '../events.js';
import { compile } from '../gcode/interpreter.js';
import { showToolpath } from '../scene/toolpath.js';
import { blankUntouched, getSliceSpacing } from '../workpiece/profile.js';
import {
  setPower, setGear, setRpm, setCarvingMode, selectTool, squareCompound, mountBlank
} from '../ui/panels.js';
import {
  readPose, resolvePose, teleportTo, enforceCollisions, toolOverlapsStock, getCollision,
  getSpindleDemandRPM, clearCollisionToast, backOff
} from './collision.js';
import { updateCutting, resetCutSweep, setProgramCut } from './cutting.js';
import { updateLoad } from './load.js';
import { stepSpindle } from './update.js';
import { stopFeed } from './feed.js';
import { groupEdits } from './history.js';
import { toolDefinition, selectedSize, getMountedToolSpec, isLiveTool, liveSize } from './tools.js';
import { applyCLock, mountLive, emit as emitMill } from './live.js';
import { applySpindleAngle } from './update.js';
import { lock } from './machine-control.js';
import { chuckWarning } from './chuck-path.js';
import { rapidPiece } from './path-geom.js';

const cfg = CONFIG.gcode;
const { travel, gears } = CONFIG.machine;
const STORE = 'lathe-gcode';
const H = 1 / 120;
const FRAME_BUDGET_MS = 6;          // substep time per frame at max speed (keeps frames smooth)
const PIECE = 0.3;                  // longest move between two checks (mm)
const RAPID_TOLERANCE = 0.01;       // cm of overlap before a rapid counts as a crash
const STOCK_COMMENT = /\(\s*STOCK\s+D([\d.]+)\s+L([\d.]+)(?:\s+([A-Z0-9]+))?\s*\)/i;
const MATERIALS = { ALU: 'al6061', ALUMINIUM: 'al6061', ALUMINUM: 'al6061', BRASS: 'brass360', COPPER: 'copper110',
  STEEL: 'steel1018', STAINLESS: 'ss304', TITANIUM: 'ti5', DELRIN: 'delrin', ACRYLIC: 'acrylic', NYLON: 'nylon' };
const HINTS = {
  911: 'A G00 move ran into material. Use G01, or move clear of the stock first.',
  912: 'Check the positions before this line, the tool and the work offset. Press Reset.',
  913: 'Take a lighter cut, lower the feed or speed, or use M41 (low gear). Press Reset.',
  914: 'Release the E-stop, close the chuck guard and leave the power on while the program runs.'
};

// ---- settings ----------------------------------------------------------------
const clone = (o) => JSON.parse(JSON.stringify(o));
const user = { tools: {}, workOffsets: {}, startOffset: 'G54', clearances: {}, roundBar: false };
try {
  const saved = JSON.parse(localStorage.getItem(STORE));
  Object.assign(user.tools, saved?.tools);
  Object.assign(user.workOffsets, saved?.workOffsets);
  if (saved?.startOffset) user.startOffset = saved.startOffset;
  if (typeof saved?.roundBar === 'boolean') user.roundBar = saved.roundBar;
  Object.assign(user.clearances, saved?.clearances);
} catch { /* storage blocked or damaged: use the defaults */ }

/** User-set clearances (mm) and their config defaults. */
const CLEARANCES = [['toolClearMm', 40], ['safeZMm', 5], ['drillClearanceMm', 0.5], ['retractMm', 0.5]];

const autoZ = () => +(stock.len * 10 - cfg.facingAllowanceMm).toFixed(3);

export function getSettings() {
  const tools = { ...clone(cfg.tools), ...clone(user.tools) };
  const workOffsets = Object.fromEntries(Object.keys(cfg.workOffsets)
    .map((k) => [k, { ...(user.workOffsets[k] ?? { x: cfg.workOffsets[k].x, z: autoZ() }) }]));
  const clear = Object.fromEntries(CLEARANCES.map(([key, fallback]) => [key, user.clearances[key] ?? cfg[key] ?? fallback]));
  return { tools, workOffsets, startOffset: user.startOffset, roundBar: user.roundBar, ...clear };
}

export function setSettings(partial = {}) {
  const now = getSettings();
  for (const [station, entry] of Object.entries(partial.tools ?? {})) {
    if (entry === null) delete user.tools[station];
    else user.tools[station] = { ...now.tools[station], ...entry };
  }
  for (const [name, value] of Object.entries(partial.workOffsets ?? {})) {
    if (value === null) {
      delete user.workOffsets[name];
      continue;
    }
    const next = { ...now.workOffsets[name], ...value };
    // Writing back the automatic value does not pin it
    if (user.workOffsets[name] || next.x !== now.workOffsets[name]?.x || next.z !== now.workOffsets[name]?.z) {
      user.workOffsets[name] = next;
    }
  }
  for (const [key] of CLEARANCES) {
    if (!(key in partial)) continue;
    if (partial[key] === null) delete user.clearances[key];
    else if (Number.isFinite(partial[key]) && partial[key] >= 0) user.clearances[key] = partial[key];
  }
  if (Object.hasOwn(cfg.workOffsets, partial.startOffset)) user.startOffset = partial.startOffset;
  if (typeof partial.roundBar === 'boolean') user.roundBar = partial.roundBar;
  try {
    localStorage.setItem(STORE, JSON.stringify(user));
  } catch { /* not kept after a reload */ }
  if (source !== null && !isBusy()) build();
  emit();
  return getSettings();
}

// ---- program and run state ---------------------------------------------------
let source = null;
let program = { steps: [], alarms: [], warnings: [], blocks: [] };
const options = { singleBlock: false, optionalStop: false, blockSkip: false, dryRun: false };
const overrides = { feed: 100, rapid: 100, spindle: 100 };
let speed = 1;
const listeners = new Set();
let run = null;                     // live data of the current run
let mode = 'idle';
let message = '';
let alarm = null;
let estimated = 0;
let sinceEmit = 0;
let acc = 0;

export const isBusy = () => mode === 'running' || mode === 'hold';

export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
function emit() {
  sinceEmit = 0;
  if (!listeners.size) return;
  const s = status();
  for (const fn of listeners) {
    try {
      fn(s);
    } catch (err) {
      console.error(err);
    }
  }
}
function setMode(next, text = '') {
  mode = next;
  message = text;
  emit();
}

// ---- loading -----------------------------------------------------------------

/** Something was parted off: the bar is shorter than the blank that was mounted. */
const partedOff = () => stock.end < SEGMENTS;

/** True when the next start mounts a new blank over a cut bar (a STOCK comment). The UI asks first. */
export const freshBlankPending = () => mode !== 'running' && mode !== 'hold' && source !== null &&
  partedOff() && STOCK_COMMENT.test(source);

/**
 * Applies a (STOCK D40 L80 ALU) comment to an untouched blank; returns a warning otherwise.
 * `fresh` mounts a new blank whatever was done to the old one.
 */
function applyStockComment(text, fresh = false) {
  const m = STOCK_COMMENT.exec(text);
  if (!m) return null;
  const dia = Number(m[1]) / 10;
  const len = Number(m[2]) / 10;
  const material = m[3] ? MATERIALS[m[3].toUpperCase()] ?? CONFIG.materials.materials.find((x) => x.id === m[3].toLowerCase())?.id : null;
  if (!fresh && Math.abs(stock.dia - dia) < 0.01 && Math.abs(stock.blankLen - len) < 0.01 &&
    (!material || material === state.material)) return null;
  const line = text.slice(0, m.index).split('\n').length - 1;
  if (!fresh && !blankUntouched()) {
    return { line, col: 0, message: `The program expects a D${m[1]} L${m[2]} blank. Reset the stock blank and load again.` };
  }
  mountBlank(dia, len, material);
  return null;
}

function settingsFor() {
  const s = getSettings();
  return { ...cfg, ...s, blockDelete: options.blockSkip };
}

function build() {
  const settings = settingsFor();
  if (source.length > (cfg.maxSourceBytes ?? 200000)) {
    program = { steps: [], blocks: [], warnings: [],
      alarms: [{ code: '903', line: 0, col: 0, message: 'The program is too long.', hint: 'Make it shorter.' }] };
  } else program = compile(source, settings);
  program.settings = settings;
  estimated = estimate(program.steps);
  showToolpath(getPath());
  alarm = program.alarms[0] ?? null;
  const crash = !alarm && chuckWarning(program.steps);
  if (crash) program.warnings.unshift(crash);
  mode = alarm ? 'alarm' : program.steps.length ? 'ready' : 'idle';
  message = alarm?.message ?? '';
}

/** options.freshBlank: mount the blank of the STOCK comment even if this one was cut (a sample). */
export function load(text, { freshBlank = false } = {}) {
  if (isBusy() || run) reset();
  source = String(text ?? '');
  const warning = applyStockComment(source, freshBlank);
  build();
  if (warning) program.warnings.unshift(warning);
  emit();
  const { alarms, warnings, steps, blocks } = program;
  return { alarms, warnings, steps, blocks };
}

/** The alarms a program text would give, checked without loading it (the fix-it offer). */
export const alarmsOf = (text) => compile(String(text ?? ''), settingsFor()).alarms;

/**
 * Facts about a sample, from the config defaults and not the session: run time at 100 % (s), the
 * blank's material name, its size (mm) and the path in program coordinates (Z0 is the work zero on the
 * part's front face; tests/gcode.test.mjs checks that every sample compiles without alarms).
 */
export function sampleFacts(text) {
  const source = String(text ?? '');
  const program = compile(source, { ...cfg, blockDelete: false });
  const m = STOCK_COMMENT.exec(source);
  const id = m?.[3] ? MATERIALS[m[3].toUpperCase()] ?? CONFIG.materials.materials.find((x) => x.id === m[3].toLowerCase())?.id : null;
  return {
    seconds: estimate(program.steps),
    material: CONFIG.materials.materials.find((x) => x.id === id)?.label ?? '',
    stock: m ? { dia: Number(m[1]), len: Number(m[2]) } : null,
    path: program.steps.filter((s) => s.to).map((s) => ({
      type: s.type,
      from: { x: s.from.x, z: s.from.z },
      to: { x: s.to.x, z: s.to.z }
    }))
  };
}

export function getPath() {
  return program.steps.filter((s) => s.to).map((s) => ({
    from: { x: s.from.x + s.offset.x, z: s.from.z + s.offset.z },
    to: { x: s.to.x + s.offset.x, z: s.to.z + s.offset.z },
    type: s.type, line: s.line
  }));
}

/** A compensated program (G41 / G42) has tool-centre paths; the check view draws them on request. */
export const hasCentre = () => !!program?.steps.some((s) => s.centre);

/** Like getPath(), but a compensated step shows its tool-centre path (step.centre) instead. */
export function getCentrePath() {
  const shift = (p, o) => ({ x: p.x + o.x, z: p.z + o.z });
  return program.steps.filter((s) => s.to).flatMap((s) => {
    if (!s.centre) return [{ from: shift(s.from, s.offset), to: shift(s.to, s.offset), type: s.type, line: s.line }];
    const out = [];
    for (let i = 1; i < s.centre.length; i++) {
      out.push({ from: shift(s.centre[i - 1], s.offset), to: shift(s.centre[i], s.offset), type: s.type, line: s.line });
    }
    return out;
  });
}

/** Radius (mm) a C move is measured at, for its feed: that of the tip, never tiny. */
const cArm = (dia, type) => Math.max(type === 'rapid' ? 10 : 1, dia / 2);

/** Cycle time at 100 %, without spindle run-up. */
function estimate(steps) {
  let t = 0;
  let spin = { mode: 'rpm', value: 0, max: 0 };
  for (const s of steps) {
    if (s.type === 'spindle') spin = s;
    else if (s.type === 'dwell') t += s.seconds;
    else if (s.to) {
      const turn = s.to.c === undefined ? 0 : ((s.to.c - (s.from.c ?? s.to.c)) * Math.PI) / 180;
      const d = Math.hypot((s.to.x - s.from.x) / 2, s.to.z - s.from.z,
        turn * cArm(Math.abs((s.from.x + s.to.x) / 2 + s.offset.x), s.type));
      const dia = Math.abs((s.from.x + s.to.x) / 2 + s.offset.x);
      const rpm = spin.mode === 'css' ? Math.min(spin.max, (1000 * spin.value) / (Math.PI * Math.max(1, dia))) : spin.value;
      const f = s.type === 'rapid' ? cfg.rapidMmMin : s.type === 'thread' ? s.pitch * rpm
        : s.type === 'feed' && s.feedMode === 'rev' ? s.feed * rpm : s.feed;
      if (f > 0) t += (d / f) * 60;
    }
  }
  return t;
}

// ---- machine helpers ---------------------------------------------------------
const tip = () => ({ x: state.carriageZ * 20, z: state.carriageX * 10 });   // machine mm, x on diameter

/** The only place that turns program millimetres into the code's swapped axes. */
const poseAt = (x, z) => ({ carriageZ: x / 20, carriageX: z / 10 });

function spindleOff() {
  state.powerOn = false;
  setPower(false);
}

function release() {
  if (!run) return;
  lock.busy = false;
  setProgramCut(null);
  groupEdits(false);
  state.collisionEnabled = run.saved.collision;
  state.coolant = false;
  state.live.on = false;
  state.cAngle = ((state.cAngle % 360) + 360) % 360;
  emitMill();
  state.direction = run.saved.direction;
  spindleOff();
  setRpm(run.saved.rpm);
  resetCutSweep();
  events.machineChanged();
  events.poseChanged();
}

function fail(code, text, line = run?.step?.line ?? 0) {
  alarm = { code: String(code), line, message: text, hint: HINTS[code] ?? '' };
  release();
  lock.quietStop = Math.abs(state.currentRPM) >= MIN_CUT_RPM;
  setMode('alarm', `Line ${line + 1}: ${text}`);
}

function finish() {
  release();
  setMode('done', 'Program finished.');
}

export function reset() {
  if (run) release();
  run = null;
  if (state.collisionActive) backOff();
  alarm = program.alarms[0] ?? null;
  setMode(alarm ? 'alarm' : program.steps.length ? 'ready' : 'idle', alarm?.message ?? '');
}

export function hold() {
  if (mode !== 'running') return;
  if (run.current?.type === 'thread') run.holdPending = true;    // the pass finishes first
  else setMode('hold', 'Feed hold.');
}

export function runToLine(line) {
  if (mode !== 'running' && mode !== 'hold') start();
  if (!run) return;
  const later = program.steps.slice(run.index).map((s) => s.line).filter((l) => l >= line);
  run.until = later.length ? Math.min(...later) : null;
  if (mode === 'hold') start();
}

export function start() {
  if (mode === 'running') return;
  if (mode === 'hold') {
    if (state.estop) return;
    setMode('running');
    return;
  }
  if (source === null) return;
  if (run) release();
  run = null;
  if (state.estop) return setMode('stopped', 'Release the E-stop, then press Cycle Start.');
  // The last part was cut off this bar: a program that names its stock gets a new one
  if (partedOff() && STOCK_COMMENT.test(source)) {
    applyStockComment(source, true);
    events.notify('New blank mounted for the program');
  }
  build();                        // stock, offsets or options may have changed
  if (mode !== 'ready') return emit();
  if (state.interlock && state.guardOpen) return setMode('ready', 'Close the chuck guard first.');

  clearCollisionToast();
  stopFeed();
  // Every program starts in turn mode with a turning tool in the post
  state.live.on = false;
  if (state.live.cutter) selectTool(state.mountedTool);
  applyCLock(false);
  if (state.carvingMode !== 'mounted') {
    setCarvingMode('mounted');
    events.notify('Switched to the toolpost for the program');
  }
  squareCompound();
  // Tailstock out of the way, tool at the program start point
  const work = program.settings.workOffsets[program.settings.startOffset];
  const at = poseAt(cfg.start.x + work.x, cfg.start.z + work.z);
  teleportTo(resolvePose({
    carriageX: Math.min(travel.carriageZ.max, at.carriageX),
    carriageZ: Math.min(travel.crossSlideRadius.max, at.carriageZ),
    tailstockSlide: travel.tailstockSlide.max,
    quillExt: travel.quill.min
  }));

  run = {
    index: 0, step: null, block: null, current: null, offset: { x: work.x, z: work.z },
    spindle: { mode: 'rpm', value: 0, max: cfg.maxRpm, direction: 0 }, gear: null,
    powered: false, waiting: false, dwell: 0, toolMove: null, station: '', until: null,
    holdPending: false, resumed: false, elapsed: 0, feed: 0, feedMode: 'rev',
    saved: { collision: state.collisionEnabled, direction: state.direction, rpm: state.targetRPM }
  };
  acc = 0;
  spindleOff();
  state.collisionEnabled = true;
  groupEdits(true);
  lock.busy = true;
  lock.quietStop = false;
  setMode('running');
}

export function setOption(name, value) {
  if (!(name in options)) return;
  options[name] = !!value;
  if (name === 'blockSkip' && source !== null && !isBusy()) {
    run = null;
    build();
  }
  emit();
}

export function setOverride(name, percent) {
  const def = cfg.overrides[name];
  if (!def || !Number.isFinite(percent)) return;
  const [lo, hi] = def.steps ? [Math.min(...def.steps), Math.max(...def.steps)] : [def.min, def.max];
  overrides[name] = Math.min(hi, Math.max(lo, percent));
  emit();
}

export function setSpeed(mult) {
  if (!(mult >= 0)) return;
  speed = mult;
  emit();
}

export function setZeroHere(name = user.startOffset) {
  if (isBusy()) return;
  const station = program.steps.find((s) => s.type === 'tool')?.offset;
  const offsetZ = getSettings().tools[station]?.offsetZ ?? 0;
  setSettings({ workOffsets: { [name]: { z: +(tip().z - offsetZ).toFixed(3) } } });
  events.notify('Work Z zero set at the tool');
}

export function status() {
  const machine = tip();
  const startName = program.settings?.startOffset ?? user.startOffset;
  const offset = run?.offset ?? program.settings?.workOffsets[startName] ?? getSettings().workOffsets[startName];
  const to = run?.current?.to && { x: run.current.to.x + run.current.offset.x, z: run.current.to.z + run.current.offset.z };
  return {
    state: mode,
    line: alarm ? alarm.line : run?.step?.line ?? 0,
    block: run?.step?.block ?? 0,
    message,
    alarm,
    position: {
      work: { x: machine.x - offset.x, z: machine.z - offset.z },
      machine,
      toGo: to && isBusy() ? { x: to.x - machine.x, z: to.z - machine.z } : { x: 0, z: 0 }
    },
    spindle: Math.round(Math.abs(state.currentRPM)),
    feed: run?.feed ?? 0,
    feedMode: run?.feedMode ?? 'rev',
    tool: run?.station ?? '',
    elapsed: run?.elapsed ?? 0,
    estimated,
    options: { ...options },
    overrides: { ...overrides },
    speed
  };
}

// ---- the run -----------------------------------------------------------------

/** Writes what the program wants into the spindle controls. */
function driveSpindle() {
  if (state.spindleMode === 'mill') return;
  const s = run.spindle;
  const dia = Math.max(1, Math.abs(state.carriageZ * 20));
  const wanted = s.mode === 'css' ? (1000 * s.value) / (Math.PI * dia) : s.value;
  const rpm = Math.min(s.max, (wanted * overrides.spindle) / 100);
  const on = !!s.direction && rpm > 0;
  if (on) {
    const gear = run.gear ?? (rpm > gears.low.maxRpm || state.gear === 'high' ? 'high' : 'low');
    if (state.gear !== gear) setGear(gear);
    state.direction = s.direction;
    state.targetRPM = rpm;
  }
  if (on !== run.powered) {
    setPower(on);
    run.powered = on;
  }
}

const atSpeed = () => {
  const demand = getSpindleDemandRPM();
  return demand === 0 || Math.abs(state.currentRPM - demand) <= Math.max(15, Math.abs(demand) * 0.03);
};

/** Feed of a move in mm/min, and the value in mm/rev used for load and finish. */
function feedOf(s) {
  const rpm = Math.abs(state.currentRPM);
  if (s.type === 'rapid') {
    return { rate: (cfg.rapidMmMin * Math.max(5, overrides.rapid)) / 100, perRev: CONFIG.physics.feed.defaultRate };
  }
  if (s.type === 'thread') return { rate: s.pitch * rpm, perRev: s.pitch };
  const turning = state.spindleMode === 'mill' ? state.live.rpm : rpm;
  const perRev = s.feedMode === 'rev' ? s.feed : s.feed / Math.max(1, turning);
  if (options.dryRun) return { rate: cfg.dryRunMmMin, perRev };
  const rate = (s.feedMode === 'rev' ? s.feed * rpm : s.feed) * (overrides.feed / 100);
  return { rate, perRev: (perRev * overrides.feed) / 100 };
}

/**
 * Moves toward the end of step `s` for up to `time` seconds, checking and cutting on the way.
 * Returns {left, contact, moved}.
 */
function move(s, time) {
  const target = { x: s.to.x + s.offset.x, z: s.to.z + s.offset.z };
  let contact = null;
  let moved = false;
  while (time > 1e-9) {
    const at = tip();
    const c = state.cAngle;
    const turn = (s.to.c ?? c) - c;                                       // degrees
    // travel, not diameter; a C move counts as the arc at the tip
    const distance = Math.hypot((target.x - at.x) / 2, target.z - at.z, (turn * Math.PI * cArm(at.x, s.type)) / 180);
    if (distance < 1e-6) return { done: true, left: time, contact, moved };
    const { rate, perRev } = feedOf(s);
    if (!(rate > 0)) break;                                               // waiting for spindle or override
    const length = Math.min(distance, s.type === 'rapid' ? rapidPiece(getSliceSpacing(), PIECE) : PIECE, (rate / 60) * time);
    const t = length / (rate / 60);
    const k = length / distance;
    const before = readPose();
    if (turn) {
      state.cAngle = k >= 1 - 1e-9 ? s.to.c : c + turn * k;
      applySpindleAngle();
    }
    Object.assign(state, k >= 1 - 1e-9 ? poseAt(target.x, target.z)
      : poseAt(at.x + (target.x - at.x) * k, at.z + (target.z - at.z) * k));
    if (enforceCollisions()) {
      state.cAngle = c;
      return { crash: [912, document.getElementById('toast-msg').textContent] };
    }
    if (s.type === 'rapid' && toolOverlapsStock(readPose(), RAPID_TOLERANCE)) {
      teleportTo(before);
      state.cAngle = c;
      applySpindleAngle();
      return { crash: [911, 'Rapid move (G00) into the stock.'] };
    }
    setProgramCut({ feed: perRev, thread: s.type === 'thread' ? s.pitch / 10 : 0 });
    contact = updateCutting(t) ?? contact;
    moved = true;
    time -= t;
  }
  return { left: 0, contact, moved, done: false };
}

/** Before a tool swap: straight out of the work, at rapid. */
function toolClearMove() {
  const at = tip();
  const safe = Math.min(travel.crossSlideRadius.max * 20, stock.dia * 10 + program.settings.toolClearMm);
  const moves = [];
  let z = at.z;
  const spec = getMountedToolSpec();
  if (spec.internal || spec.live?.kind === 'axial') {
    z = Math.max(at.z, stock.len * 10 + program.settings.safeZMm);
    moves.push({ x: at.x, z });
  }
  moves.push({ x: Math.max(at.x, safe), z });
  return moves.map((to) => ({ type: 'rapid', to, offset: { x: 0, z: 0 } }));
}

function needsSwap(s) {
  const cutter = state.live.cutter;
  if (isLiveTool(s.tool)) {
    return cutter?.type !== s.tool || JSON.stringify(cutter.size) !== JSON.stringify(liveSize(s.tool, s.size));
  }
  if (cutter) return true;
  const size = s.size ?? toolDefinition(s.tool).defaultSize ?? undefined;
  return state.mountedTool !== s.tool || (size !== undefined && selectedSize(s.tool) !== size);
}

function swapTool(s) {
  if (isLiveTool(s.tool)) mountLive(s.tool, s.size);
  else selectTool(s.tool, s.size);
  resetCutSweep();
  if (getCollision(readPose())) teleportTo(resolvePose(readPose()));
  else teleportTo(readPose());
}

/** Holds before a new block when single block or run-to-line asks for it. */
function stopsBefore(s) {
  if (s.block === run.block) return false;
  const first = run.block === null;
  run.block = s.block;
  if (run.until !== null && s.line === run.until) {
    run.until = null;
    return 'Stopped before the chosen line.';
  }
  return !first && options.singleBlock ? 'Single block.' : false;
}

/** One fixed time step. */
function substep() {
  if (state.estop) {
    release();
    return setMode('stopped', 'E-stop pressed. Reset before running again.');
  }
  if (document.getElementById('cut-part-dialog')?.open) return;     // waiting for the answer
  if (run.powered && !state.powerOn) {
    if (!state.collisionActive) return fail(914, 'The spindle was switched off during the program.');
  }
  driveSpindle();
  stepSpindle(H);

  let time = mode === 'running' ? H : 0;
  let contact = null;
  let moved = false;
  if (time) run.elapsed += H;
  for (let guard = 0; time > 1e-9 && guard < 200 && mode === 'running' && !state.collisionActive; guard++) {
    if (run.waiting) {
      if (!atSpeed()) break;
      run.waiting = false;
    }
    if (run.dwell > 0) {
      const t = Math.min(run.dwell, time);
      run.dwell -= t;
      time -= t;
      continue;
    }
    if (run.toolMove) {
      const m = run.toolMove.moves[0];
      if (!m) {
        swapTool(run.toolMove.step);
        run.toolMove = null;
        continue;
      }
      run.current = m;
      const r = move(m, time);
      if (r.crash) return fail(...r.crash);
      moved ||= r.moved;
      time = r.left;
      if (r.done) run.toolMove.moves.shift();
      continue;
    }
    const s = program.steps[run.index];
    if (!s) return finish();
    const why = stopsBefore(s);
    if (why) {
      if (why !== 'Single block.') run.step = s;     // show the line that was asked for
      setMode('hold', why);
      break;
    }
    if (run.step?.line !== s.line) sinceEmit = 1;
    run.step = s;
    if (s.to) {
      run.current = s;
      run.offset = s.offset;
      run.feed = s.type === 'thread' ? s.pitch : s.feed;
      run.feedMode = s.feedMode;
      const r = move(s, time);
      if (r.crash) return fail(...r.crash);
      moved ||= r.moved;
      contact = r.contact ?? contact;
      time = r.left;
      if (!r.done) break;
      run.index++;
      if (run.holdPending && program.steps[run.index]?.type !== 'thread') {
        run.holdPending = false;
        setMode('hold', 'Feed hold.');
      }
      continue;
    }
    run.index++;
    run.current = null;
    if (s.type === 'cmode') {
      run.spindle = { ...run.spindle, direction: 0 };
      run.powered = false;
      applyCLock(s.on);
    } else if (s.type === 'live') {
      state.live.on = !!s.on;
      if (s.rpm > 0) {
        const { min, max } = CONFIG.physics.milling.rpm;
        state.live.rpm = Math.min(max, Math.max(min, s.rpm));
      }
      if (s.direction) state.live.direction = s.direction;
      emitMill();
    } else if (s.type === 'spindle') {
      if (state.spindleMode === 'mill' && s.direction && s.value > 0) {
        return fail(912, 'The spindle cannot run while the C axis is engaged.');
      }
      run.spindle = s;
      driveSpindle();
      run.waiting = true;
    } else if (s.type === 'gear') run.gear = s.gear;
    else if (s.type === 'coolant') state.coolant = s.on && !options.dryRun;
    else if (s.type === 'dwell') run.dwell = s.seconds;
    else if (s.type === 'tool') {
      run.station = `T${String(s.station).padStart(2, '0')}${String(s.offset).padStart(2, '0')}`;
      if (needsSwap(s)) run.toolMove = { step: s, moves: toolClearMove() };
    } else if (s.type === 'stop') {
      if (s.kind === 'M02' || s.kind === 'M30') return finish();
      if (s.kind === 'M00' || options.optionalStop) setMode('hold', `${s.kind}: press Cycle Start to continue.`);
    }
  }
  if (!run || !isBusy()) return;
  if (!moved) contact = updateCutting(H);
  applySpindleAngle();
  updateLoad(H, contact);
  if (state.collisionActive) {
    const stall = document.getElementById('toast-title').textContent === 'MOTOR STALL';
    fail(stall ? 913 : 912, document.getElementById('toast-msg').textContent);
  }
}

/** Advances the run by one frame. Returns true when it has done this frame's simulation. */
export function frame(dt) {
  if (debug.manual) return isBusy();
  return tick(dt);
}

export function tick(dt) {
  if (!isBusy()) return false;
  const wasMode = mode;
  let n = 0;
  if (speed) {
    acc += dt * speed;
    while (acc >= H - 1e-9 && n++ < 600 && isBusy()) {
      substep();
      acc -= H;
    }
    if (acc > H) acc = 0;           // a slow machine runs slower instead of falling behind
  } else {
    // As fast as possible: substeps until this frame's time budget is used. Nothing is owed to the next frame.
    const until = performance.now() + FRAME_BUDGET_MS;
    while (n++ < 600 && isBusy() && performance.now() < until) substep();
    acc = 0;
  }
  events.poseChanged();
  sinceEmit += dt;
  if (mode === wasMode && sinceEmit >= 0.1) emit();
  return true;
}

/** For tests: with manual = true only tick() advances the run. */
export const debug = { manual: false };
