// Part designer versions of the sample programs in config/gcode.json, by sample id. Pure data: the stored form of
// design-common.js (diameters), opened through fromStored.
// Each design is the part the sample's G-code makes: its length is where the turned outside ends (or the parting
// position less the 3 mm blade, where the program states it), and its material is the sample's stock.
// Not here: "knob" (its finger cove is a face cut, not a shape the format has) and "pawn" (its undercut is a cut
// both ways, and the designer's dips are square-bottomed blade cuts). Differences from the G-code are in the docs.
const sec = (len, d1, d2 = d1, shape = 'line') => ({ len, d1, d2, shape });

export const SAMPLE_DESIGNS = {
  // Face, turn a step, 1 mm chamfer at the front. The G-code's 0.5 mm back chamfer is not here: a dip that narrow is
  // narrower than the 1 mm parting blade. The G-code parts at 31; the designer parts 3 mm past the part.
  'face-turn': {
    material: 'al6061', partOff: true,
    sections: [sec(1, 28, 30), sec(29, 30)],
    bore: [], features: []
  },
  // Radius pin: a convex R5 nose, a concave R3 shoulder. The bar beyond the shoulder is not part of it.
  arcs: {
    material: 'al6061', partOff: true,
    sections: [sec(5, 20, 30, 'convex'), sec(22, 30), sec(3, 30, 36, 'concave')],
    bore: [], features: []
  },
  // M24 x 2 thread on a 24 mm major, the G-code's lead-in chamfer, a 2 mm groove at 20.5 mm, then the R1 fillet,
  // a R3 concave shoulder and a 1 mm chamfer to 38 mm (the G-code's 39 mm would be too big for the parting blade). The thread runs into the groove: the G-code's thread stops 1 mm short
  // of it, and the designer needs clear air past a thread's end.
  'thread-pin': {
    material: 'al6061', partOff: true,
    sections: [
      sec(2, 15.8, 24), sec(26, 24), sec(2, 24), sec(1, 28, 30, 'convex'), sec(6, 30),
      sec(3, 30, 36, 'concave'), sec(1, 36, 38), sec(4, 38)
    ],
    bore: [],
    features: [
      { type: 'thread', side: 'out', at: 0, len: 28, pitch: 2 },
      { type: 'groove', side: 'out', at: 28, width: 2, dia: 20.5, relief: true }
    ]
  },
  // Hex nut M16 x 2 in brass: 30 degree chamfer on the outside, six flats across 24, a countersink and an
  // M16 x 2 thread cut in the 13.8 mm core. The G-code's bore runs through past the back face; here it is 13 mm.
  nut: {
    material: 'brass360', partOff: true,
    sections: [sec(1.07, 24, 27.7), sec(11.93, 27.7)],
    bore: [sec(1.1, 16, 13.8), sec(11.9, 13.8)],
    features: [
      { type: 'flats', at: 0, len: 13, sides: 6, across: 24 },
      { type: 'thread', side: 'in', at: 0, len: 13, pitch: 2 }
    ]
  },
  // Hex bolt M16 x 2 in brass: a 26 mm thread with a relief, a 24.2 mm head with six flats across 21 and a 45 degree
  // back chamfer. The G-code's relief is a face cut; here it is a 2 mm groove to 13.2 mm.
  bolt: {
    material: 'brass360', partOff: true,
    sections: [sec(1.25, 13.4, 16), sec(26.75, 16), sec(0.9, 21, 24.2), sec(9.6, 24.2), sec(1.5, 24.2, 21.2)],
    bore: [],
    features: [
      { type: 'thread', side: 'out', at: 0, len: 26, pitch: 2 },
      { type: 'groove', side: 'out', at: 26, width: 2, dia: 13.2, relief: true },
      { type: 'flats', at: 28, len: 12, sides: 6, across: 21 }
    ]
  },
  // Spacer bush in brass: 22 mm OD with a 1 mm chamfer at the front, 8 mm bore drilled through.
  spacer: {
    material: 'brass360', partOff: true,
    sections: [sec(1, 20, 22), sec(9, 22)],
    bore: [sec(10, 8)],
    features: []
  },
  // Stepped shaft in steel: 8, 10, 12, 14, 17 and 18 mm steps with chamfers, and a 4 x 2.5 mm keyway on the 14 mm step.
  shaft: {
    material: 'steel1018', partOff: true,
    sections: [
      sec(1, 8, 10), sec(9, 10), sec(1, 12, 14), sec(19, 14), sec(0.5, 17, 18), sec(14.5, 18)
    ],
    bore: [],
    features: [{ type: 'slot', at: 15, len: 10, width: 4, depth: 2.5, count: 1 }]
  },
  // Spur gear M1 Z20 in brass: 22 mm tip, 8 mm bore, teeth cut on the 16 mm width. The G-code's front chamfer is not here:
  // the gear cutter needs the full width at the tip diameter.
  gear: {
    material: 'brass360', partOff: true,
    sections: [sec(16, 22)],
    bore: [sec(16, 8)],
    features: [{ type: 'gear', at: 0, width: 16, module: 1, teeth: 20 }]
  },
  // V-belt pulley in aluminium: 36 mm OD, a 38 degree V groove traced as two flanks to 20 mm, 8 mm bore.
  pulley: {
    material: 'al6061', partOff: true,
    sections: [
      sec(1, 34, 36), sec(5.775, 36), sec(2.725, 36, 20), sec(2.727, 20, 36), sec(3.773, 36)
    ],
    bore: [sec(16, 8)],
    features: []
  },
  // Hexagon bar 17 AF in brass, 12 mm long, with a 30 degree chamfer at the front.
  hex: {
    material: 'brass360', partOff: true,
    sections: [sec(0.75, 17, 19.6), sec(11.25, 19.6)],
    bore: [],
    features: [{ type: 'flats', at: 0, len: 12, sides: 6, across: 17 }]
  },
  // Square drive 14 AF on the end of a brass bar, 10 mm long. The G-code leaves 16 mm of bar with a 20 mm tail behind the
  // square; the mill head cannot run its flats past a shoulder, so the square is the whole part here (flush at the back).
  'square-face': {
    material: 'brass360', partOff: true,
    sections: [sec(10, 19)],
    bore: [],
    features: [{ type: 'flats', at: 0, len: 10, sides: 4, across: 14 }]
  }
};
