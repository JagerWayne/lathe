// G-code for milling a flat or a gear on the bar in the chuck. The blocks follow the hex and
// gear samples (config/gcode.json), so the app's own interpreter runs them. Pure: the caller
// gives the tool station, the cutter size and the config's "millProgram" block.
import { gearData } from '../sim/gearmath.js';

const word = (v) => +v.toFixed(3);   // program numbers, no float noise
// An index step is repeated up to 120 times, so it keeps more digits (360 / 77 drifts at 3)
const index = (v) => +v.toFixed(6);
const pad = (n) => String(n).padStart(2, '0');

/** Tool word for a tool-table station: T09 is station 9, the tool and its offset. */
export const toolWord = (station) => `T${pad(station)}${pad(station)}`;

/**
 * Flats across `across` mm (the cutter centre is at X = across), `length` mm from the end face,
 * on a bar `barDia` mm across. The subprogram cuts one flat and the H word indexes the next.
 */
export function flatProgram({ sides, across, length, barDia, station, size, cfg }) {
  const p = cfg.flat;
  const approach = word(barDia + p.approachMm);
  return [
    '%',
    `O0001 (${sides} FLAT${sides > 1 ? 'S' : ''}, ${word(across)} AF, ${word(length)} LONG)`,
    'G21 G40 G80 G99',
    'G18 G97 G54',
    `(FLATS, ${size} MM END MILL)`,
    'M09',
    'M05',
    toolWord(station),
    'M154',
    'G28 H0',
    `M133 P${p.rpm}`,
    'G98',
    `G00 X${approach} Z${p.clearanceMm} C0`,
    `M98 P${sides}0010`,
    'M135',
    'M155',
    'G18',
    'G28 U0 W0',
    'G99',
    'M30',
    `O0010 (ONE FLAT)`,
    `G01 X${word(across)} F${p.approachFeed}`,
    `Z${word(-length)} F${p.cutFeed}`,
    `G00 X${approach}`,
    `Z${p.clearanceMm}`,
    ...(sides > 1 ? [`H${index(360 / sides)}`] : []),
    'M99',
    '%'
  ].join('\n');
}

/** True when the gear's retract (outside Ø plus clearance) is inside the X travel, in mm. */
export const gearFits = ({ module, teeth }, cfg, xMax) => gearData(module, teeth).outsideDia + cfg.gear.retractMm <= xMax;

/**
 * One tooth space per call, `teeth` calls (the cutter's number is `number`). `width` mm face
 * width. Starts and ends past each face by the overtravel plus a margin: at the overtravel alone
 * the disc only just clears the blank, and the app's rapid check counts that as a crash.
 */
export function gearProgram({ module, teeth, width, station, number, cfg }) {
  const g = gearData(module, teeth);
  const p = cfg.gear;
  const out = g.overtravel + p.clearanceMm;
  const clearance = word(out);
  const retract = word(g.outsideDia + p.retractMm);
  return [
    '%',
    `O0001 (GEAR M${module} Z${teeth}, ${word(width)} WIDE)`,
    'G21 G40 G80 G99',
    'G18 G97 G54',
    `(TEETH, GEAR CUTTER M${module} NO.${number})`,
    'M09',
    'M05',
    toolWord(station),
    'M154',
    'G28 H0',
    `M133 P${p.rpm}`,
    'G98',
    `G00 X${retract} Z${clearance} C0`,
    `M98 P${teeth}0010`,
    'M135',
    'M155',
    'G18',
    'G28 U0 W0',
    'G99',
    'M30',
    'O0010 (ONE TOOTH SPACE)',
    `G00 X${word(g.cutterX)}`,
    `G01 Z${word(-(width + out))} F${p.feed}`,
    `G00 X${retract}`,
    `Z${clearance}`,
    `H${index(g.indexDeg)}`,
    'M99',
    '%'
  ].join('\n');
}
