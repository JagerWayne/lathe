// Stage 1 of the 3D part designer: a side profile to G-code for the app's own lathe. Pure: no DOM.
// Sections run from the free end (z = 0) towards the chuck. The program uses the sample cycles:
// G71 rough, G70 finish, G02/G03 arcs and the parting blade. Diameter may never shrink towards the chuck.
import { pickStation, toolWord } from '../gcode/mill-program.js';

// Bar allowances in mm. The blank length is facing + part + blade + clearance + chuck grip.
export const BLANK = { facingMm: 1, bladeMm: 3, clearanceMm: 2, gripMm: 20, allowMm: 2, maxLenMm: 250 };
const EPS = 1e-6;
const SHAPES = ['line', 'convex', 'concave'];
const n3 = (v) => v.toFixed(3);                  // program numbers (mm, mm/rev)
const total = (sections) => sections.reduce((t, s) => t + s.len, 0);
const maxDia = (sections) => Math.max(0, ...sections.map((s) => Math.max(s.d1, s.d2)));
const blankDia = (design) => maxDia(design.sections) + BLANK.allowMm;
const blankLen = (design, facingMm) => facingMm + total(design.sections) + BLANK.bladeMm + BLANK.clearanceMm + BLANK.gripMm;

/** Problems with a design, as [{section, message}]; section is the index or null for the whole part. Empty = OK. */
export function checkDesign(design, limits) {
  const sections = design?.sections ?? [];
  if (!sections.length) return [{ section: null, message: 'Draw at least one section.' }];
  const out = [];
  const sectionMax = limits.maxDiaMm - BLANK.allowMm;   // the bar is a little over the largest section
  let prev = null;
  sections.forEach((s, i) => {
    const n = i + 1;
    const add = (message) => out.push({ section: i, message: `Section ${n}: ${message}` });
    if (!(s.len > 0)) add('length must be above zero.');
    if (!(s.d1 >= 0 && s.d2 >= 0)) add('diameter cannot be negative.');
    else if (s.d1 > sectionMax || s.d2 > sectionMax) add(`diameter is more than ${sectionMax} mm.`);
    else if (!(Math.max(s.d1, s.d2) > 0)) add('give it a diameter.');
    else if (s.d2 < s.d1 - EPS || (prev !== null && s.d1 < prev - EPS)) {
      add('the diameter gets smaller towards the chuck. Necks and grooves come in the next stage.');
    }
    if (!SHAPES.includes(s.shape)) add('shape must be line, convex or concave.');
    prev = s.d2;
  });
  const whole = (message) => out.push({ section: null, message });
  const len = total(sections);
  if (len > limits.maxLenMm) whole(`the part is ${len.toFixed(1)} mm long; the lathe takes ${limits.maxLenMm} mm.`);
  if (blankDia({ sections }) > limits.maxDiaMm) {
    whole(`the bar would be ${blankDia({ sections }).toFixed(1)} mm across; the largest bar is ${limits.maxDiaMm} mm.`);
  }
  if (blankLen({ sections }, BLANK.facingMm) > BLANK.maxLenMm) whole(`the bar would be longer than ${BLANK.maxLenMm} mm.`);
  return out;
}

/** The bar the program needs, in mm. `limits` is part of the agreed interface and not needed here. */
export function blankFor(design, limits) {
  return { diaMm: blankDia(design), lenMm: blankLen(design, BLANK.facingMm) };
}

// Sections with their start and end distance from the free end (mm).
function geometry(sections) {
  let s = 0;
  return sections.map((sec) => {
    const s0 = s;
    s += sec.len;
    return { ...sec, s0, s1: s };
  });
}

// One-way arc through both ends: a quarter circle or less, or it would turn back on itself and G71
// could not rough it. The longer of the two sides (length, radius step) decides where the centre is.
function arcOf(sec) {
  const ds = sec.len;
  const dr = (sec.d2 - sec.d1) / 2;
  if (sec.shape === 'line' || !(dr > EPS)) return null;
  const convex = sec.shape === 'convex';
  const R = (ds * ds + dr * dr) / (2 * Math.min(ds, dr));
  let c;
  if (convex) c = dr >= ds ? { s: sec.s0 + R, r: sec.d1 / 2 } : { s: sec.s1, r: sec.d2 / 2 - R };
  else c = ds >= dr ? { s: sec.s0, r: sec.d1 / 2 + R } : { s: sec.s1 - R, r: sec.d2 / 2 };
  return { convex, R, c };
}

/** Polyline of the outside, [{z, d}] in mm; z = distance from the free end, d = diameter. Arcs are sampled. */
export function profilePoints(design) {
  const pts = [];
  for (const sec of geometry(design.sections)) {
    const last = pts[pts.length - 1];
    if (!last || last.z !== sec.s0 || last.d !== sec.d1) pts.push({ z: sec.s0, d: sec.d1 });
    const arc = arcOf(sec);
    if (arc) {
      const { c, R } = arc;
      const a1 = Math.atan2(sec.d1 / 2 - c.r, sec.s0 - c.s);
      let sweep = Math.atan2(sec.d2 / 2 - c.r, sec.s1 - c.s) - a1;
      if (sweep > Math.PI) sweep -= 2 * Math.PI;
      if (sweep < -Math.PI) sweep += 2 * Math.PI;
      const n = Math.max(2, Math.ceil(R * Math.abs(sweep) / 0.2));
      for (let i = 1; i < n; i++) {
        const a = a1 + sweep * i / n;
        pts.push({ z: c.s + R * Math.cos(a), d: 2 * (c.r + R * Math.sin(a)) });
      }
    }
    pts.push({ z: sec.s1, d: sec.d2 });
  }
  return pts;
}

/**
 * The G-code for the design. tools: the user's tool table. cfg: the "designProgram" block of
 * config/gcode.json. faceZ: the facing allowance (config facingAllowanceMm).
 * Returns { text, toolsToAdd, warnings }. toolsToAdd holds the cutters the table lacks, by free station.
 */
export function designProgram(design, { tools, cfg, faceZ }) {
  const warnings = [];
  const toolsToAdd = {};
  const table = { ...tools };
  const free = () => {
    for (let n = 1; n <= 99; n++) if (!table[n]) return n;
    return null;
  };
  const addTool = (entry) => {
    const n = free();
    if (n !== null) {
      table[n] = entry;
      toolsToAdd[n] = entry;
    }
    return n;
  };
  const place = (tool, size, entry) => {
    const hit = pickStation(table, tool, size);
    if (!hit) return null;
    if (hit.add) {
      table[hit.station] = entry;
      toolsToAdd[hit.station] = entry;
    }
    return hit.station;
  };
  // Rough with the larger nose, finish with the smaller one; one turning tool serves both
  const turns = Object.entries(tools).filter(([, t]) => t.tool === 'turnRH' || t.tool === 'turnLH')
    .map(([k, t]) => ({ station: Number(k), nose: t.noseRadius }))
    .sort((a, b) => b.nose - a.nose);
  const turn = (nose) => ({ tool: 'turnRH', size: null, offsetX: 0, offsetZ: 0, noseRadius: nose, tip: 3 });
  const rough = turns[0]?.station ?? addTool(turn(0.8));
  const finish = turns.length > 1 ? turns[turns.length - 1].station : (turns[0]?.station ?? addTool(turn(0.4)));
  const face = place('facing', null, { tool: 'facing', size: null, offsetX: 0, offsetZ: 0, noseRadius: 0.8, tip: 3 });
  const part = design.partOff ? place('parting', BLANK.bladeMm, {
    tool: 'parting', size: BLANK.bladeMm, offsetX: 0, offsetZ: 1.5, noseRadius: 0.1, tip: 3
  }) : null;
  // A station that is not there would run some other cutter: write no program instead
  if ([rough, finish, face].includes(null)) {
    return { text: '', toolsToAdd, warnings: ['The tool table is full. Free a station for the turning and facing tools.'] };
  }

  const dia = blankDia(design);
  const len = blankLen(design, faceZ);
  const secs = geometry(design.sections);
  const T = total(design.sections);
  const x = (v) => n3(v);
  const z = (s) => n3(-s);
  // Profile: start point A is (dia + 2, 2). Its last block steps out to A's diameter at the back face.
  const profile = [];
  let label = 100;
  const put = (code) => {
    profile.push(`N${label} ${code}`);
    label += 10;
  };
  put(`G00 X${x(secs[0].d1)}`);
  put(`G01 Z${z(0)} F${cfg.finishFeed}`);
  secs.forEach((sec, i) => {
    if (i && Math.abs(sec.d1 - secs[i - 1].d2) > EPS) put(`G01 X${x(sec.d1)}`);
    const arc = arcOf(sec);
    if (!arc) put(`G01 X${x(sec.d2)} Z${z(sec.s1)}`);
    else put(`${arc.convex ? 'G03' : 'G02'} X${x(sec.d2)} Z${z(sec.s1)} R${n3(arc.R)}`);
  });
  put(`G01 X${x(dia + 2)} Z${z(T)}`);
  const first = 100;
  const last = label - 10;

  const cut = [];
  const aX = x(dia + 2);
  cut.push(
    '%',
    `O0001 (DESIGN, ${design.sections.length} SECTION${design.sections.length > 1 ? 'S' : ''})`,
    `(STOCK D${n3(dia)} L${n3(len)}${design.material ? ` ${design.material.toUpperCase()}` : ''})`,
    'G21 G40 G80 G99',
    'G18 G97 G54',
    toolWord(face),
    'G50 S2500',
    `G96 S${cfg.faceCss} M03`,
    'M08',
    `G00 X${x(dia + 4)} Z0.000`,
    `G01 X-1.600 F${cfg.faceFeed}`,
    `G00 Z${n3(cfg.startZ)}`,
    `G00 X${x(dia + 4)}`,
    toolWord(rough),
    `G00 X${aX} Z${n3(cfg.startZ)}`,
    `G96 S${cfg.roughCss} M03`,
    `G71 U${n3(cfg.roughDepthMm)} R${n3(cfg.roughRetractMm)}`,
    `G71 P${first} Q${last} U${n3(cfg.finishUMm)} W${n3(cfg.finishWMm)} F${cfg.roughFeed}`,
    ...profile,
    `G00 X${x(cfg.parkX)} Z${n3(cfg.parkZ)}`,
    toolWord(finish),
    `G96 S${cfg.finishCss} M03`,
    `G00 X${aX} Z${n3(cfg.startZ)}`,
    `G70 P${first} Q${last}`,
    `G00 X${x(cfg.parkX)} Z${n3(cfg.parkZ)}`
  );
  if (design.partOff && dia > cfg.partOffMaxDiaMm) {
    warnings.push(`Part-off skipped: the bar is ${n3(dia)} mm across and the parting blade reaches ${cfg.partOffMaxDiaMm} mm. Cut it off by hand.`);
  } else if (design.partOff && part === null) {
    warnings.push('Part-off skipped: the tool table is full. Free a station for the parting blade.');
  } else if (design.partOff) {
    // The kerf is the blade's width just past the back face, clear of the chuck grip
    cut.push(
      toolWord(part),
      `G97 S${cfg.partOffRpm} M03`,
      'M08',
      `G00 X${x(dia + 4)} Z${z(T + BLANK.bladeMm / 2)}`,
      `G01 X-1.000 F${cfg.partOffFeed}`,
      `G00 X${x(dia + 4)}`,
      `G00 X${x(cfg.parkX)} Z${n3(cfg.parkZ)}`
    );
  }
  cut.push('M09', 'M05', 'M30', '%');
  return { text: cut.join('\n'), toolsToAdd, warnings };
}
