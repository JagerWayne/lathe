// Stage 1 of the 3D part designer: a side profile to G-code for the app's own lathe. Pure: no DOM.
// Sections run from the free end (z = 0) towards the chuck. The program uses the sample cycles:
// G71 rough, G70 finish, G02/G03 arcs and the parting blade. G71/G70 cut the running maximum of the outside
// (it never gets smaller towards the chuck); where the outside falls under that maximum (a neck, the far side
// of a ball) the parting blade cuts it afterwards (design-groove.js dipLines). The format is in design-common.js.
// Bores, grooves, threads and milling are in their own modules, each exporting check(design, limits),
// lines(design, ctx) and overrunMm(design).
import { pickStation, toolWord } from '../gcode/mill-program.js';
import { insertOf, flankProblems } from './insert.js';
import { SHAPES, lengthOf as total, geometry, profilePoints, radiusAt, envelopeOf, expandSmooth } from './design-common.js';
import * as boreOp from './design-bore.js';
import * as grooveOp from './design-groove.js';
import * as knurlOp from './design-knurl.js';
import * as threadOp from './design-thread.js';
import * as millOp from './design-mill.js';
import * as faceOp from './design-face.js';
import { problem, say } from './design-text.js';
import { compile } from '../gcode/interpreter.js';

export { profilePoints };
// Cutting order: bore before the outside, then grooves, threads and milling; part-off stays last
const BEFORE = [boreOp];
const AFTER = [grooveOp, knurlOp, threadOp, millOp, faceOp];
const OPS = [...BEFORE, ...AFTER];

// Bar allowances in mm. The blank length is facing + part + blade + clearance + chuck grip.
export const BLANK = { facingMm: 1, bladeMm: 3, clearanceMm: 2, gripMm: 20, allowMm: 2, maxLenMm: 250 };
const EPS = 1e-6;
const n3 = (v) => v.toFixed(3);                  // program numbers (mm, mm/rev)
const maxDia = (sections) => 2 * Math.max(0, ...expandSmooth(sections).map((s) => Math.max(s.r1, s.r2)));   // the bar is sized across
const blankDia = (design) => maxDia(design.sections) + BLANK.allowMm;
// An operation that runs past the back face (drill point, cutter radius) asks for more bar
const overrun = (design, limits) => Math.max(0, ...OPS.map((op) => op.overrunMm?.(design, limits) ?? 0));
const blankLen = (design, facingMm, limits) => facingMm + total(design.sections) + overrun(design, limits) + BLANK.bladeMm + BLANK.clearanceMm + BLANK.gripMm;

/** Problems with a design (design-text.js problem()); section, feature and bore are null for the whole part. Empty = OK. */
export function checkDesign(design, limits) {
  const sections = design?.sections ?? [];
  if (!sections.length) return [problem('noSections')];
  const out = [];
  const sectionMax = limits.maxDiaMm - BLANK.allowMm;   // the bar is a little over the largest section
  sections.forEach((s, i) => {
    const n = i + 1;
    const add = (code, field, use) => out.push(problem(code, { n, max: sectionMax }, { section: i, field, use }));
    const wider = (r) => 2 * r > sectionMax;
    if (!(s.len > 0)) add('sectionLength', 'len');
    if (!(s.r1 >= 0 && s.r2 >= 0)) add('sectionNegative', s.r1 >= 0 ? 'r2' : 'r1', 0);
    else if (wider(s.r1) || wider(s.r2)) add('sectionTooWide', wider(s.r1) ? 'r1' : 'r2', sectionMax / 2);
    else if (!(Math.max(s.r1, s.r2) > 0)) add('sectionNoDiameter', 'r1');
    if (!SHAPES.includes(s.shape) && s.shape !== 'spline') add('sectionShape');
    if (s.shape !== 'spline') return;
    const low = s.midR.findIndex((m) => !(m >= 0));
    const high = s.midR.findIndex((m) => 2 * m > sectionMax + EPS);
    if (low >= 0) add('middleNegative', `mid${low}`, 0);
    else if (high >= 0) add('middleTooWide', `mid${high}`, sectionMax / 2);
  });
  const whole = (code, vars) => out.push(problem(code, vars));
  const len = total(sections);
  if (len > limits.maxLenMm) whole('partTooLong', { len: len.toFixed(1), max: limits.maxLenMm });
  if (blankDia({ sections }) > limits.maxDiaMm) whole('barTooWide', { dia: blankDia({ sections }).toFixed(1), max: limits.maxDiaMm });
  if (blankLen(design, BLANK.facingMm, limits) > BLANK.maxLenMm) whole('barTooLong', { max: BLANK.maxLenMm });
  const groove = limits.groove;
  if (!out.length && groove) {
    // Dips under the running maximum: the parting blade must fit them and reach their floor
    const narrow = Math.min(...groove.bladesMm);
    for (const d of envelopeOf(sections).dips) {
      const width = d.b - d.a;
      const depth = d.topR - d.lowR;
      const s = sections[d.section];
      const where = { section: d.section, field: s.r1 < s.r2 ? 'r1' : 'r2' };
      const vars = { n: d.section + 1, width: width.toFixed(1), min: narrow, depth: depth.toFixed(1), reach: groove.reachMm, dia: +(2 * (d.topR - groove.reachMm)).toFixed(2) };
      if (width < narrow - EPS) out.push(problem('dipNarrow', vars, where));
      else if (depth > groove.reachMm + EPS) out.push(problem('dipDeep', vars, { ...where, use: d.topR - groove.reachMm }));
    }
  }
  if (!out.length) for (const op of OPS) out.push(...op.check(design, limits));
  return out;
}

/** The turning entry that cuts the outside: the smallest-nose turning station, as designProgram finishes with it. */
export function finishEntry(tools) {
  const turns = Object.values(tools ?? {}).filter((t) => t.tool === 'turnRH' || t.tool === 'turnLH');
  return turns.sort((a, b) => b.noseRadius - a.noseRadius).at(-1) ?? null;
}

/**
 * Back-flank warning for the outside profile (insert.js), or null. Warns only: the program is still written.
 * section: the straight section whose slope it is (the card's length field cures it), else null.
 * shortcut: a curved section is judged by its chords, and a shoulder between sections is a flat wall.
 */
export function flankProblem(design, tools) {
  const secs = geometry(expandSmooth(design.sections ?? []));
  const walls = [];
  secs.forEach((s, i) => {
    // insert.js is shared with the G-code side and takes diameters
    walls.push({ z0: s.s0, d0: 2 * s.r1, z1: s.s1, d1: 2 * s.r2, card: s.shape === 'line' && design.sections[s.card].shape === 'line' ? s.card : null });
    if (secs[i + 1] && secs[i + 1].r1 !== s.r2) walls.push({ z0: s.s1, d0: 2 * s.r2, z1: s.s1, d1: 2 * secs[i + 1].r1 });
  });
  const bad = flankProblems(walls, insertOf(finishEntry(tools) ?? {}))[0];
  if (!bad) return null;
  const vars = { at: (Math.round((bad.wall.z0 + bad.wall.z1) * 5) / 10 + 0).toFixed(1), limit: Math.floor(bad.limit ?? 0) };   // + 0: no -0.0
  if (bad.face) return problem('flankShoulder', vars);
  const section = bad.wall.card ?? null;
  return { ...problem('flankSlope', vars, { section, ...(section !== null && { field: 'len' }) }), limit: bad.limit };
}
export const flankWarning = (design, tools) => flankProblem(design, tools)?.message ?? null;

/** The bar the program needs, in mm. `limits` is part of the agreed interface and not needed here. */
/** A size rounded up to the first standard bar at least that big (the size itself if none is); `sizes` null = no rounding. */
const standard = (v, sizes) => (sizes?.find((s) => s >= v - EPS) ?? v);

export function blankFor(design, limits, std = null) {
  return { diaMm: standard(blankDia(design), std?.diaMm), lenMm: standard(blankLen(design, BLANK.facingMm, limits), std?.lenMm) };
}

/**
 * The G-code for the design. tools: the user's tool table. cfg: the "designProgram" block of
 * config/gcode.json. faceZ: the facing allowance (config facingAllowanceMm). live: the live cutters (config/tools.json liveTools).
 * materialClass: the design material's class (config/materials.json); cfg.classes[materialClass] overrides the speeds and feeds.
 * toolpost: the machine's toolpost ('front' or 'rear', config/gcode.json), which sets the G41 / G42 side.
 * Returns { text, toolsToAdd, warnings, tools }. toolsToAdd holds the cutters the table lacks, by free station.
 * The outside and the bore finish with nose compensation. If the interpreter alarms on that, the op is written
 * without it and a warning says so; the program is not dropped for it.
 */
export function designProgram(design, opts) {
  const none = buildProgram(design, opts, { outside: false, bore: false });
  if (!none.text || alarmsOf(none, opts).length) return none;
  const hasBore = (design.bore ?? []).length > 0;
  const tries = [{ outside: true, bore: hasBore }];
  if (hasBore) tries.push({ outside: true, bore: false }, { outside: false, bore: true });
  let reason = null;
  for (const comp of tries) {
    const r = buildProgram(design, opts, comp);
    const alarms = r.text ? alarmsOf(r, opts) : [];
    if (r.text && !alarms.length) {
      if (comp.outside && (comp.bore || !hasBore)) return r;
      return { ...r, warnings: [...r.warnings, noseOff(!comp.outside, hasBore && !comp.bore, reason)] };
    }
    reason ??= (alarms[0]?.message ?? 'the nose cannot cut this path').replace(/\.$/, '');
  }
  return { ...none, warnings: [...none.warnings, noseOff(true, hasBore, reason)] };
}

const noseOff = (outside, hole, reason) => say(outside && hole ? 'noseOffBoth' : outside ? 'noseOffOutside' : 'noseOffHole', { reason });

// The interpreter's alarms for a built program: nose compensation that cannot cut the path shows up here
function alarmsOf(p, opts) {
  return compile(p.text, {
    dialect: 'fanuc-a', tools: p.tools, workOffsets: { G54: { x: 0, z: 0 } }, start: { x: 150, z: 50 },
    rapidMmMin: 3000, maxRpm: 3000, blockDelete: false, toolpost: opts.toolpost ?? 'front'
  }).alarms;
}

// comp: { outside, bore }, which finish passes run with nose compensation
function buildProgram(design, { tools, cfg: base, faceZ, live, materialClass, roundBar = false, toolpost = 'front' }, comp) {
  const cfg = { ...base, ...base.classes?.[materialClass] };
  const outG = toolpost === 'rear' ? 'G41' : 'G42';    // outside: the centre on the air side of the cut
  const boreG = toolpost === 'rear' ? 'G42' : 'G41';   // bore: the centre on the air side, inside the hole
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
    return { text: '', toolsToAdd, warnings: [say('fullTurning')] };
  }

  const std = roundBar ? cfg.standardBar : null;
  const dia = standard(blankDia(design), std?.diaMm);
  const len = standard(blankLen(design, faceZ, { live, mill: cfg.mill }), std?.lenMm);
  const secs = geometry(design.sections);
  const T = total(design.sections);
  const x = (v) => n3(v);                            // an X word from a size that is a diameter (bar, park, clearance)
  const xr = (r) => n3(2 * r);                       // an X word from a model radius
  const z = (s) => n3(-s);
  // Profile: start point A is (dia + 2, 2). Its last block steps out to A's diameter at the back face.
  const profile = [];
  let label = 100;
  const put = (code) => {
    profile.push(`N${label} ${code}`);
    label += 10;
  };
  put(`G00 X${xr(secs[0].r1)}`);
  put(`G01 Z${z(0)} F${cfg.finishFeed}`);
  // The running maximum (envelopeOf): a flat where the outside dips, the arc split where it rises through the maximum
  const env = envelopeOf(design.sections);
  let at = secs[0].r1;
  for (const p of env.pieces) {
    if (Math.abs(p.r0 - at) > EPS / 2) put(`G01 X${xr(p.r0)}`);
    if (!p.arc) put(`G01 X${xr(p.r1)} Z${z(p.s1)}`);
    else put(`${p.arc.convex ? 'G03' : 'G02'} X${xr(p.r1)} Z${z(p.s1)} R${n3(p.arc.R)}`);
    at = p.r1;
  }
  put(`G01 X${x(dia + 2)} Z${z(T)}`);
  const first = 100;
  const last = label - 10;

  const outside = profilePoints(design);
  const inside = design.bore?.length ? profilePoints({ sections: design.bore }) : [];
  const ctx = {
    cfg, faceZ, live, tools: table, barDia: dia, length: T, x, xr, z,
    station: place,                                   // (tool, size, entry) -> station or null (table full)
    nose: comp.bore ? boreG : null,                   // the bore's compensation code, or null
    radiusAt: (at) => radiusAt(outside, at) ?? 0,     // turned outside radius
    boreAt: (at) => radiusAt(inside, at) ?? 0
  };
  let failed = false;
  const run = (ops) => ops.flatMap((op) => {
    const r = op.lines(design, ctx);
    warnings.push(...r.warnings);
    if (r.failed) failed = true;
    return r.lines;
  });
  const before = run(BEFORE);
  const after = run(AFTER);
  const dipped = grooveOp.dipLines(env.dips, design, ctx);   // dips under the running maximum, after the finish
  warnings.push(...dipped.warnings);
  if (dipped.failed) failed = true;
  if (failed) return { text: '', toolsToAdd, warnings };
  const flank = flankWarning(design, tools);
  if (flank) warnings.push(flank);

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
    ...before,
    toolWord(rough),
    `G00 X${aX} Z${n3(cfg.startZ)}`,
    `G96 S${cfg.roughCss} M03`,
    `G71 U${n3(cfg.roughDepthMm)} R${n3(cfg.roughRetractMm)}`,
    `G71 P${first} Q${last} U${n3(cfg.finishUMm)} W${n3(cfg.finishWMm)} F${cfg.roughFeed}`,
    ...profile,
    `G00 X${x(cfg.parkX)} Z${n3(cfg.parkZ)}`,
    toolWord(finish),
    `G96 S${cfg.finishCss} M03`,
    // The approach is the nose's G00 start and the retract its G40 (neither when the outside is not compensated)
    `${comp.outside ? `${outG} ` : ''}G00 X${aX} Z${n3(cfg.startZ)}`,
    `G70 P${first} Q${last}`,
    `${comp.outside ? 'G40 ' : ''}G00 X${x(cfg.parkX)} Z${n3(cfg.parkZ)}`,
    ...dipped.lines,
    ...after
  );
  if (design.partOff && dia > cfg.partOffMaxDiaMm) {
    warnings.push(say('partOffTooWide', { dia: n3(dia), max: cfg.partOffMaxDiaMm }));
  } else if (design.partOff && part === null) {
    warnings.push(say('partOffFull'));
  } else if (design.partOff) {
    // The kerf is the blade's width just past the back face, clear of the chuck grip
    cut.push(
      toolWord(part),
      `G97 S${cfg.partOffRpm} M03`,
      'M08',
      `G00 X${x(dia + 4)}`,                            // out, then along: a diagonal rapid could clip
      `G00 Z${z(T + BLANK.bladeMm)}`,
      `G01 X-1.000 F${cfg.partOffFeed}`,
      `G00 X${x(dia + 4)}`,
      `G00 X${x(cfg.parkX)} Z${n3(cfg.parkZ)}`
    );
  }
  cut.push('M09', 'M05', 'M30', '%');
  return { text: dropSameTool(cut, `G00 X${x(cfg.parkX)} Z${n3(cfg.parkZ)}`).join('\n'), toolsToAdd, warnings, tools: table };
}

// A tool word for the tool already in the spindle changes nothing: drop it, and the park move just before it
function dropSameTool(lines, park) {
  const out = [];
  let held = null;
  for (const line of lines) {
    if (/^T\d{4}$/.test(line)) {
      if (line === held) {
        if (out[out.length - 1] === park) out.pop();
        continue;
      }
      held = line;
    }
    out.push(line);
  }
  return out;
}
