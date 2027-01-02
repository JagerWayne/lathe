// Hand sanding rules: grits work coarse to fine. DOM-free; settings are physics.json "sanding".
// A grit is its index in cfg.grits; a slice's mark is index + 1 of the finest grit finished on it.

/** Index of the grit a surface of this roughness needs next; -1 when nothing is left to do. */
export const nextGrit = (cfg, rough) => cfg.grits.findIndex((g) => rough > g.finish + cfg.tolerance);

/** The previous grit (if any) has done its work here. */
export const isPrepared = (cfg, k, rough) => k === 0 || rough <= cfg.grits[k - 1].finish + cfg.tolerance;

/** One step of grit k on a slice: the new roughness and mark. step: 0..1. */
export function sandSlice(cfg, k, rough, mark, step) {
  const grit = cfg.grits[k];
  const ready = isPrepared(cfg, k, rough);
  let target = grit.finish;
  if (!ready) {
    if (!grit.removal) return { rough, mark };           // wax does not shine a rough surface
    // Too fine for this surface: it never finishes the stage the surface is at
    target = Math.min(rough, cfg.grits[nextGrit(cfg, rough)].finish + cfg.unpreparedGap);
  }
  const next = rough + (target - rough) * step;
  return { rough: next, mark: ready && next <= grit.finish + cfg.tolerance ? k + 1 : mark };
}

/** Radius after sanding toward `want`: never grows, and `off` (cm taken so far) stays within the cap. */
export const sandRadius = (cfg, r, want, off) =>
  Math.min(r, Math.max(0, want, r - Math.max(0, cfg.maxRemovalMm / 20 - off)));   // cap is on diameter

/** The mark, if the surface still shows it (cutting or a coarser grit roughens it again). */
export const level = (cfg, rough, mark) =>
  (mark > 0 && rough <= cfg.grits[mark - 1].finish + cfg.tolerance ? mark : 0);

/** Finest grit reached anywhere (-1 none) and the share (%) of slices sanded at least that far. */
export function progress(cfg, levels) {
  const top = levels.reduce((a, b) => Math.max(a, b), 0);
  const done = top ? levels.filter((v) => v >= top).length : 0;
  return { top: top - 1, percent: done ? Math.max(1, Math.floor((done * 100) / levels.length)) : 0 };
}

/**
 * What to do after reaching grit `top` on `percent` of the part, the roughest slice being `rough`:
 * { keep } carry on with that grit, or { next } change to it (null when nothing is left).
 */
export function advice(cfg, top, percent, rough) {
  if (percent >= cfg.moveOnPercent) return { next: top + 1 < cfg.grits.length ? top + 1 : null };
  const need = nextGrit(cfg, rough);
  return need >= 0 && need < top ? { next: need } : { keep: top };
}
