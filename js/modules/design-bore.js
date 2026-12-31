// Part designer: bores. Pure: no DOM. Format: design-common.js.
export function check(design) {
  return design.bore?.length ? [{ section: null, feature: null, message: 'Bores are not built yet.' }] : [];
}

/** G-code blocks for design-program.js. ctx: see designProgram. failed: write no program at all. */
export function lines() {
  return { lines: [], warnings: [], failed: false };
}

/** Extra bar (mm) these cuts need past the part's back face. */
export function overrunMm() {
  return 0;
}
