// Part designer: editing actions on a design (format: design-common.js). Pure: no DOM.
//
// selection = null | { kind: 'section'|'bore'|'feature', index }
// Every action returns { design, selection } (a new design; the input is not changed) or { error }.
// limits = the dialog's LIMITS (maxDiaMm, maxLenMm, groove, bore, mill, live).
//
//   insert(design, sel, 'before'|'after', limits)   before = the free-end side
//   duplicate(design, sel, limits)      remove(design, sel, limits)
//   resize(design, sel, patch, limits)  patch = { len?, d1?, d2?, shape? } (section or bore)
//   setFeature(design, index, patch, limits)
//   addFeature(design, sel, type, limits)   on the selected section; type may be 'groove', 'thread', ...
//   addBore(design, limits)             toNeck(design, sel, limits)        flip(design, limits)
//   createHistory(design) -> { current(), push(design), undo(), redo(), canUndo(), canRedo() }
//   STARTERS = [{ id, label, design }]
//   selectionAt(design, z, radius) -> selection   z mm from the free end, radius mm of the point tapped
export {};
