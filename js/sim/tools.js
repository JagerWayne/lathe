// Active tool shapes, from config/tools.json through the hardware factory.
import { CONFIG } from '../config.js';
import { state } from '../state.js';
import { hardware } from '../kit.js';
import { makeProfile } from '../modules/hardware.js';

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

/** Active mounted tool: outline, cutting profile and mounting data. */
export function getMountedToolSpec() {
  const key = state.mountedTool;
  const size = selectedSize(key);
  const angle = toolDefinition(key).internal ? 0 : state.compoundAngle;   // bars stay parallel to the bed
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
