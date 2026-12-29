// Active tool shapes, from config/tools.json through the hardware factory.
import { CONFIG } from '../config.js';
import { state } from '../state.js';
import { hardware } from '../kit.js';

const { tools } = CONFIG;
const cache = new Map();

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
  const id = `${key}:${size}`;
  if (!cache.has(id)) {
    const def = toolDefinition(key);
    const shape = hardware.getMountedToolShape(key, { size });
    const internal = !!def.internal;
    cache.set(id, {
      key, size, internal,
      knurl: !!def.knurl,
      threading: key.startsWith('thread'),
      name: def.name,
      outline: shape.outline,
      profile: shape.profile,
      finish: def.finish ?? 0.5,
      reach: def.reachCm ?? CONFIG.machine.carriage.toolpostSetback,
      postOffset: def.postOffsetCm ?? 0,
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

/** Calls fn(i, radius) for each slice under an external profile whose tip is at (localX, tipR). */
export function forEachToolSlice(profile, localX, tipR, spacing, first, last, fn) {
  const lo = Math.max(first, Math.ceil((localX + profile.xMin / 10) / spacing - 1e-6));
  const hi = Math.min(last, Math.floor((localX + profile.xMax / 10) / spacing + 1e-6));
  const near = Math.round(localX / spacing);
  const visit = (i) => {
    const dx = Math.min(profile.xMax, Math.max(profile.xMin, (i * spacing - localX) * 10));
    const off = profile.edgeOffset(dx);
    if (Number.isFinite(off)) fn(i, tipR + off / 10);
  };
  for (let i = lo; i <= hi; i++) visit(i);
  if ((near < lo || near > hi) && near >= first && near <= last) visit(near);
}
