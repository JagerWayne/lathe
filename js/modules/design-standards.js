// Part designer: standard sizes the simulator's cutters can make. Pure: no DOM.
//
//   THREADS = [{ id: 'M10', label, dia, pitch, sides: ['out','in'], relief: {width, dia} (outside), bore (inside tapping bore mm) }]
//   GROOVES = [{ id, label, kind: 'oring'|'circlip'|'relief', forDia, width, dia }]
//   HEADS = [{ id, label, sides: 4|6, across }]   spanner sizes
//
// Sources: circlip grooves from DIN 471 table 1 (copy: westfieldfasteners.co.uk/Standards/Clip-CircExt.pdf),
// shaft d1 = dia, groove d2 = dia, m = width. Hex across flats from ISO 272:1982 as listed at en.wikipedia.org/wiki/Wrench_size
// (M10 16 and M12 18 are the ISO values; the older DIN 931 values 17 and 19 are not used).
// Tap drills (the bore of an inside thread) are standard values, not looked up.
// Inside threads need a bore of 9 mm or more (design-thread.js), so the smaller sizes are outside only.
// Not added: thread relief grooves (DIN 76) and O-ring grooves: no verified dimensions yet.
export const THREADS = [
  { id: 'M6', label: 'M6 x 1', dia: 6, pitch: 1, sides: ['out'], bore: 5 },
  { id: 'M8', label: 'M8 x 1.25', dia: 8, pitch: 1.25, sides: ['out'], bore: 6.8 },
  { id: 'M10', label: 'M10 x 1.5', dia: 10, pitch: 1.5, sides: ['out'], bore: 8.5 },
  { id: 'M12', label: 'M12 x 1.75', dia: 12, pitch: 1.75, sides: ['out', 'in'], bore: 10.2 },
  { id: 'M16', label: 'M16 x 2', dia: 16, pitch: 2, sides: ['out', 'in'], bore: 14 },
  { id: 'M20', label: 'M20 x 2.5', dia: 20, pitch: 2.5, sides: ['out', 'in'], bore: 17.5 },
  { id: 'M24', label: 'M24 x 3', dia: 24, pitch: 3, sides: ['out', 'in'], bore: 21 }
];
export const GROOVES = [
  { id: 'circlip8', label: 'Circlip DIN 471, shaft 8', kind: 'circlip', forDia: 8, width: 0.9, dia: 7.6 },
  { id: 'circlip10', label: 'Circlip DIN 471, shaft 10', kind: 'circlip', forDia: 10, width: 1.1, dia: 9.6 },
  { id: 'circlip12', label: 'Circlip DIN 471, shaft 12', kind: 'circlip', forDia: 12, width: 1.1, dia: 11.5 },
  { id: 'circlip16', label: 'Circlip DIN 471, shaft 16', kind: 'circlip', forDia: 16, width: 1.1, dia: 15.2 },
  { id: 'circlip20', label: 'Circlip DIN 471, shaft 20', kind: 'circlip', forDia: 20, width: 1.3, dia: 19 },
  { id: 'circlip25', label: 'Circlip DIN 471, shaft 25', kind: 'circlip', forDia: 25, width: 1.3, dia: 23.9 }
];
export const HEADS = [
  { id: 'hex6', label: 'Hex M6 (10 mm)', sides: 6, across: 10 },
  { id: 'hex8', label: 'Hex M8 (13 mm)', sides: 6, across: 13 },
  { id: 'hex10', label: 'Hex M10 (16 mm)', sides: 6, across: 16 },
  { id: 'hex12', label: 'Hex M12 (18 mm)', sides: 6, across: 18 },
  { id: 'hex16', label: 'Hex M16 (24 mm)', sides: 6, across: 24 },
  { id: 'hex20', label: 'Hex M20 (30 mm)', sides: 6, across: 30 },
  { id: 'hex24', label: 'Hex M24 (36 mm)', sides: 6, across: 36 }
];
