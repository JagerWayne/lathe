// Part designer: what the "+ Add" menu offers. Pure: no DOM. Format: design-common.js.
//
//   MENU = [{ group, items: [{ id, label, places: ['before','after','replace'] | ['on'] | ['edge'] }] }]
//     places: a shape goes before/after/replaces the selected section; a feature goes 'on' it;
//     chamfer/fillet go on one end of it ('edge').
//   fields(id, design, sel, limits) -> [{ key, label, type: 'number'|'select', value, step?, options?: [[value, label]] }]
//     already filled with values that work here.
//   build(id, values, design, sel, place, limits) -> { design, selection } | { error, fixes? }
//     place: 'before'|'after'|'replace'|'on'|'start'|'end' (start/end = which edge). fixes = [{label, design, selection}].
//     The screen shows the built design (new part selected) as the preview; Add keeps it as one undo step.
//   fixes(design, problem, limits) -> [{ label, design, selection }]   for a { section, feature, bore, message } problem
//   ownShape(design, sel) -> entry | null (plain JSON the screen stores); entries also work as build() ids: id 'own', values = entry
export {};
