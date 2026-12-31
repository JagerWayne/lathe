// Part designer: milled features. Pure: no DOM. Format: design-common.js.
const TYPES = ['flats', 'slot', 'crossHole', 'gear'];
export function check(design) {
  return (design.features ?? []).flatMap((f, i) => (TYPES.includes(f.type)
    ? [{ section: null, feature: i, message: 'Milled features are not built yet.' }] : []));
}

/** G-code blocks for design-program.js. ctx: see designProgram. failed: write no program at all. */
export function lines() {
  return { lines: [], warnings: [], failed: false };
}

/** Extra bar (mm) these cuts need past the part's back face. */
export function overrunMm() {
  return 0;
}
