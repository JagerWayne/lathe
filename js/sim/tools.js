// Active tool shapes, from config/tools.json through the hardware factory.
import { CONFIG } from '../config.js';
import { state } from '../state.js';
import { hardware } from '../kit.js';
import { makeProfile } from '../modules/hardware.js';
import { cutterProfile, discDia } from './gearmath.js';

const { tools } = CONFIG;
const cache = new Map();
const SHANK_MM = 200;                            // how far a swivelled tool's body is taken to run

/**
 * Body of a swivelled tool before turning: everything above the front cutting edge
 * across the tool width, running back along the tool axis.
 */
function solidOutline({ outline, profile }) {
  const xs = [...new Set(outline.map((p) => p[0]))].sort((a, b) => a - b);
  return [...xs.map((x) => [x, profile.edgeOffset(x)]), [profile.xMax, SHANK_MM], [profile.xMin, SHANK_MM]];
}

export function toolDefinition(key) {
  const k = tools.mountedToolAliases?.[key] ?? key;
  const def = tools.mountedTools[k];
  return def.mirrorOf ? { ...tools.mountedTools[def.mirrorOf], ...def } : def;
}

export function selectedSize(key = state.mountedTool) {
  const def = toolDefinition(key);
  if (!def.sizes?.length) return undefined;
  const chosen = state.mountedSize[key];
  return def.sizes.includes(chosen) ? chosen : def.defaultSize ?? def.sizes[0];
}

// ---- Live (powered) cutters ----------------------------------------------------
export const isLiveTool = (key) => !!tools.liveTools[key]?.kind;

/** A valid size for a live cutter: mm, or {module, number} for the gear cutter. */
export function liveSize(type, size) {
  const def = tools.liveTools[type];
  if (def.kind !== 'gear') return def.sizes.includes(size) ? size : def.defaultSize;
  const m = typeof size === 'number' ? size : size?.module;
  const number = Math.round(size?.number ?? def.defaultSize.number);
  return { module: def.modules.includes(m) ? m : def.defaultSize.module, number: Math.min(8, Math.max(1, number)) };
}

/** Cutting geometry of a live cutter (cm). The reference point is the tip on the axis. */
function liveShape(type, size) {
  const def = tools.liveTools[type];
  const live = tools.liveTools;
  if (def.kind === 'gear') {
    const p = cutterProfile(size.module, size.number);
    const Rc = discDia(size.module) / 20;
    return {
      kind: 'gear', Rc, rc: Rc, flute: p.depth / 10, module: size.module, number: size.number,
      halfWidth: (d) => p.halfWidth(d * 10) / 10, maxHalfWidth: p.maxHalfWidth / 10, depth: p.depth / 10
    };
  }
  const flute = Math.min(live.fluteMaxMm, Math.max(live.fluteMinMm, size * live.fluteDias)) / 10;
  return { kind: def.kind, drill: !!def.drill, dia: size, rc: size / 20, flute, k: Math.tan((live.drillPointDeg * Math.PI) / 360) };
}

/** Holder, motor and post position of a live cutter; same fields as a turning tool. */
function liveSpec(type, size) {
  const def = tools.liveTools[type];
  const shape = liveShape(type, size);
  const { rc, flute: L, Rc } = shape;
  const { radius: mr, length: ml } = tools.liveTools.motor;
  const setback = CONFIG.machine.carriage.toolpostSetback;
  const box = (x0, x1, z0, z1) => [[x0, z0], [x1, z0], [x1, z1], [x0, z1]];
  let outline;                                     // cm, turned into mm below
  let motor;
  let reach;
  let postOffset = 0;
  if (def.kind === 'gear') {
    reach = 2 * Rc + 0.2;
    outline = Array.from({ length: 48 }, (_, i) => {
      const a = (i / 48) * Math.PI * 2;
      return [Rc * Math.sin(a), Rc - Rc * Math.cos(a)];
    });
    motor = box(-mr, mr, Rc - mr, reach);
  } else if (def.kind === 'radial') {
    reach = L + ml;
    outline = box(-rc, rc, 0, L);
    motor = box(-mr, mr, L, reach);
  } else {
    reach = setback;
    postOffset = L + ml / 2;
    outline = box(0, L, -rc, rc);
    motor = box(L, L + ml, -mr, setback);
  }
  const x = outline.map((p) => p[0] * 10);
  const xMin = Math.min(...x);
  const xMax = Math.max(...x);
  return {
    key: type, size, live: shape, internal: false, angle: 0, shift: 0,
    postCentre: { x: postOffset, z: CONFIG.tools.compound.position[2] + reach - setback },
    knurl: false, threading: false, boxes: [], motorBoxes: [motor], extension: null,
    name: def.name,
    outline: outline.map(([a, b]) => [a * 10, b * 10]),
    profile: { xMin, xMax, widthMm: xMax - xMin, edgeOffset: () => Infinity },
    finish: 0.3, reach, postOffset, bodyLow: 0, maxStep: 0
  };
}

export function getLiveSpec(type, size) {
  const id = `live:${type}:${JSON.stringify(size)}`;
  if (!cache.has(id)) cache.set(id, liveSpec(type, size));
  return cache.get(id);
}

/** Active mounted tool: outline, cutting profile and mounting data. */
export function getMountedToolSpec() {
  const cutter = state.live.cutter;
  if (cutter) return getLiveSpec(cutter.type, cutter.size);
  const key = state.mountedTool;
  const angle = toolDefinition(key).internal ? 0 : state.compoundAngle;   // bars stay parallel to the bed
  return toolSpec(key, selectedSize(key), angle);
}

/** Spec of a turning tool at a size and compound angle (no state read: the path check uses it too). */
export function toolSpec(key, size, angle) {
  const id = `${key}:${size}:${angle}`;
  if (!cache.has(id)) {
    const def = toolDefinition(key);
    const shape = hardware.getMountedToolShape(key, { size });
    const internal = !!def.internal;
    const reach = def.reachCm ?? CONFIG.machine.carriage.toolpostSetback;
    const postOffset = def.postOffsetCm ?? 0;

    // Swivel the tool about the vertical axis through its tip (same sense as rotation.y),
    // then push it back so that its deepest point is still at the tip radius.
    const a = angle * Math.PI / 180;
    const cos = Math.cos(a);
    const sin = Math.sin(a);
    const turn = ([x, z]) => [x * cos + z * sin, z * cos - x * sin];
    let { outline, profile } = shape;
    let shiftMm = 0;
    if (angle) {
      const turned = outline.map(turn);
      shiftMm = -Math.min(...turned.map((p) => p[1]));
      outline = turned.map(([x, z]) => [x, z + shiftMm]);
      // Width keeps the value of the unturned cutting edge (load and readouts)
      profile = makeProfile(outline, { internal, knurl: !!def.knurl, widthMm: shape.profile.widthMm });
      if (!internal && !def.knurl) {
        // Upper side of the body, so it can reach in under the skin (undercuts)
        const solid = solidOutline(shape).map(turn).map(([x, z]) => [x, z + shiftMm]);
        profile.upperOffset = makeProfile(solid, { internal: true }).edgeOffset;   // highest Z at dx
      }
    }
    const body = hardware.getMountedToolBody(key, { size, setback: CONFIG.machine.carriage.toolpostSetback });
    const boxes = body.boxes.map(([x0, x1, z0, z1]) =>
      [[x0, z0], [x1, z0], [x1, z1], [x0, z1]].map((p) => turn(p)).map(([x, z]) => [x, z + shiftMm / 10]));
    // Compound / tool post centre relative to the tip (cm)
    const extra = reach - CONFIG.machine.carriage.toolpostSetback;
    const [px, pz] = turn([postOffset, CONFIG.tools.compound.position[2] + extra]);

    cache.set(id, {
      key, size, internal, angle,
      shift: shiftMm / 10,
      postCentre: { x: px, z: pz + shiftMm / 10 },
      knurl: !!def.knurl,
      boxes,                       // holder and extension corners [x, z] in cm
      extension: body.extension,
      threading: key.startsWith('thread'),
      name: def.name,
      outline,
      profile,
      finish: def.finish ?? 0.5,
      reach,
      postOffset,
      // Lowest point of a bar below its tip (cm), for the bore fit check
      bodyLow: -Math.min(...shape.outline.map((p) => p[1])) / 10,
      maxStep: CONFIG.physics.cutting.mountedMaxDepthPerPass
    });
  }
  return cache.get(id);
}

const chiselCache = new Map();
export function getChiselSpec() {
  const key = state.manualChisel;
  const id = `${key}:${state.chiselWidthMm}`;
  if (!chiselCache.has(id)) {
    const shape = hardware.getManualToolShape(key, { widthMm: state.chiselWidthMm });
    const def = tools.manualTools[key];
    chiselCache.set(id, {
      key,
      name: def.name,
      outline: shape.outline,
      profile: shape.profile,
      abrasive: !!def.abrasive,
      texture: def.texture,
      finish: def.finish ?? 0.5
    });
  }
  return chiselCache.get(id);
}

/**
 * Calls fn(i, radius, upper) for each slice under an external profile whose tip is at
 * (localX, tipR). `upper` is where the tool body ends above the edge (Infinity: it
 * reaches the outside).
 */
export function forEachToolSlice(profile, localX, tipR, spacing, first, last, fn) {
  const lo = Math.max(first, Math.ceil((localX + profile.xMin / 10) / spacing - 1e-6));
  const hi = Math.min(last, Math.floor((localX + profile.xMax / 10) / spacing + 1e-6));
  const near = Math.round(localX / spacing);
  const visit = (i) => {
    const dx = Math.min(profile.xMax, Math.max(profile.xMin, (i * spacing - localX) * 10));
    const off = profile.edgeOffset(dx);
    if (!Number.isFinite(off)) return;
    const top = profile.upperOffset?.(dx) ?? Infinity;
    fn(i, tipR + off / 10, Number.isFinite(top) ? tipR + top / 10 : Infinity);
  };
  for (let i = lo; i <= hi; i++) visit(i);
  if ((near < lo || near > hi) && near >= first && near <= last) visit(near);
}
