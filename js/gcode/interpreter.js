/**
 * Fanuc lathe (G-code system A) interpreter. Pure: no DOM, no 3D, no config imports.
 *
 *   compile(source, settings) -> { steps, alarms, warnings, blocks }
 *
 * settings = {
 *   dialect: 'fanuc-a',
 *   tools: { station: { tool, size, offsetX, offsetZ, noseRadius, tip } },   // offsets in mm, X on diameter
 *   workOffsets: { G54: { x, z }, ... },     // mm; machine = program + offset
 *   start: { x, z },                         // program coordinates, x = diameter
 *   rapidMmMin, maxRpm, blockDelete,
 *   // optional: home {x,z} (machine, G28), limits {xMin,xMax,zMin,zMax} (machine),
 *   //           maxSteps, maxFeedMmMin, arcTolerance, threadPulloutLeads (G92)
 * }
 *
 * steps: flat list in execution order. Every step has `line` (0-based source line) and `block`
 * (running index into `blocks`, one per executed block; a whole cycle is one block, G70 gives one
 * per profile block). One of:
 *   {type:'rapid'|'feed'|'thread', from:{x,z}, to:{x,z}, feed, feedMode:'rev'|'min', pitch?, arc?, offset:{x,z}}
 *        x = diameter mm, z = mm, program coordinates; machine = program + offset (work + tool offset).
 *        Arcs are short 'feed' steps with arc:true. 'thread' has pitch (mm/rev).
 *   {type:'spindle', mode:'rpm'|'css', value, max, direction: 1|-1|0}
 *   {type:'tool', station, offset, tool, size}        offset = offset number
 *   {type:'coolant', on} {type:'dwell', seconds} {type:'stop', kind:'M00'|'M01'|'M02'|'M30'}
 *   {type:'gear', gear:'low'|'high'}
 * alarms: [{code, line, col, message, hint}] - if any, the program must not run past it
 *         (steps end before the first runtime alarm; syntax alarms of all lines are listed).
 * warnings: [{line, col, message}].
 * blocks: [{line, n}] executed blocks.
 */
import { Alarm } from './alarms.js';
import { parse } from './parser.js';
import { arcPoints } from './arcs.js';
import { turningCycle, facingCycle, threadCycle, multiThreadCycle, roughCycle, grooveCycle } from './cycles.js';

const INCH = 25.4;
const MOVES = { 0: 'rapid', 1: 'feed', 2: 'feed', 3: 'feed', 32: 'thread' };
const AXES = ['X', 'Z', 'U', 'W'];

class Machine {
  constructor(settings, blocks) {
    this.s = settings;
    this.parsed = blocks;
    this.steps = [];
    this.blocks = [];
    this.warnings = [];
    this.maxSteps = settings.maxSteps ?? 100000;
    this.work = { x: 0, z: 0, ...(settings.workOffsets?.G54 ?? {}) };
    this.toolOffset = { x: 0, z: 0 };
    this.shift = { x: 0, z: 0 };                 // G50 X Z
    this.station = 0;
    this.pos = { x: (settings.start?.x ?? 100) + this.work.x, z: (settings.start?.z ?? 50) + this.work.z };  // machine
    this.scale = 1;
    this.moved = false;
    this.motion = 0;
    this.cycle = null;                            // modal G90 / G92 / G94 data
    this.stored = {};                             // first lines of G71 / G72 / G75 / G76
    this.feed = 0;
    this.feedMode = 'rev';
    this.mode = 'rpm';
    this.rpm = 0;
    this.surface = 0;
    this.clamp = Infinity;
    this.direction = 0;
    this.spindleState = '';
    this.profileWork = 0;
    this.line = 0;
    this.index = -1;
    this.done = false;
    this.numbers = new Map();
    blocks.forEach((b, i) => {
      if (b.n !== null && !this.numbers.has(b.n)) this.numbers.set(b.n, i);
    });
    this.warned = new Set();
  }

  warn(message, col = 0, key) {
    if (key) {
      if (this.warned.has(key)) return;
      this.warned.add(key);
    }
    if (this.warnings.length < 100) this.warnings.push({ line: this.line, col, message });
  }

  emit(step) {
    if (this.steps.length >= this.maxSteps) throw new Alarm('903', `The program expands into more than ${this.maxSteps} steps.`);
    this.steps.push({ ...step, line: this.line, block: this.index });
  }

  newBlock(block) {
    if (this.blocks.length >= this.maxSteps) throw new Alarm('903', 'Too many blocks were executed.');
    this.line = block.line;
    this.index = this.blocks.push({ line: block.line, n: block.n }) - 1;
  }

  get offset() {
    return { x: this.work.x + this.toolOffset.x + this.shift.x, z: this.work.z + this.toolOffset.z + this.shift.z };
  }

  /** Current position in program coordinates. */
  get at() {
    const o = this.offset;
    return { x: this.pos.x - o.x, z: this.pos.z - o.z };
  }

  /** One straight move to program point `to`. */
  move(type, to, extra) {
    const from = this.at;
    const o = this.offset;
    if (Math.abs(to.x - from.x) < 1e-9 && Math.abs(to.z - from.z) < 1e-9) return;
    const machine = { x: to.x + o.x, z: to.z + o.z };
    const l = this.s.limits;
    if (l && (machine.x < l.xMin - 1e-6 || machine.x > l.xMax + 1e-6 || machine.z < l.zMin - 1e-6 || machine.z > l.zMax + 1e-6)) {
      throw new Alarm('902', `The move to X${+to.x.toFixed(3)} Z${+to.z.toFixed(3)} leaves the machine travel.`);
    }
    const step = { type, from, to: { x: to.x, z: to.z }, feed: this.feed, feedMode: this.feedMode, offset: o, ...extra };
    if (type === 'rapid') {
      step.feed = this.s.rapidMmMin ?? 3000;
      step.feedMode = 'min';
    } else if (type === 'thread') {
      this.checkThread();
      step.pitch = this.feed;
      step.feedMode = 'rev';
    } else {
      if (!(this.feed > 0)) throw new Alarm('011', 'No feed is programmed for this cut.');
      if (this.feedMode === 'rev' && !this.direction) throw new Alarm('901', 'Feed per revolution with the spindle stopped.');
    }
    this.emit(step);
    this.pos = machine;
    this.moved = true;
  }

  run(moves, extra) {
    for (const m of moves) this.move(m.type, m, extra);
  }

  get rpmLimit() {
    return Math.min(this.clamp, this.s.maxRpm ?? 3000);
  }

  checkThread() {
    if (!(this.feed > 0)) throw new Alarm('011', 'No thread lead F is programmed.');
    if (!this.direction) throw new Alarm('901', 'Threading with the spindle stopped.');
    if (this.mode === 'css') throw new Alarm('905', 'Threading while constant surface speed (G96) is active.');
    const speed = this.feed * Math.min(this.rpm, this.rpmLimit);
    const max = this.s.maxFeedMmMin ?? 24000;
    if (speed > max) throw new Alarm('906', `The thread needs ${Math.round(speed)} mm/min; the axis limit is ${max}.`);
  }

  spindle() {
    const value = this.mode === 'css' ? this.surface : Math.min(this.rpm, this.rpmLimit);
    const step = { type: 'spindle', mode: this.mode, value, max: this.rpmLimit, direction: this.direction };
    const state = JSON.stringify(step);
    if (state === this.spindleState) return;
    this.spindleState = state;
    this.emit(step);
  }

  tool(word) {
    if (!Number.isInteger(word.value) || word.value < 100 || word.value > 9999) {
      throw new Alarm('030', `T${word.raw} needs station and offset digits, for example T0101.`, word.col);
    }
    const station = Math.floor(word.value / 100);
    const number = word.value % 100;
    const entry = this.s.tools?.[station];
    if (!entry) throw new Alarm('030', `Tool station ${station} is not in the tool table.`, word.col);
    const offsets = number ? this.s.tools[number] : null;
    if (number && !offsets) throw new Alarm('030', `Offset ${number} is not in the tool table.`, word.col);
    this.toolOffset = { x: offsets?.offsetX ?? 0, z: offsets?.offsetZ ?? 0 };
    this.station = station;
    this.emit({ type: 'tool', station, offset: number, tool: entry.tool, size: entry.size });
  }

  /** End point of a block: X/Z absolute or U/W incremental from `base`. */
  target(words, base) {
    const out = { ...base };
    for (const [abs, inc, key] of [['X', 'U', 'x'], ['Z', 'W', 'z']]) {
      if (words[abs] && words[inc]) throw new Alarm('004', `${abs} and ${inc} cannot both be in one block.`, words[inc].col);
      const word = words[abs] ?? words[inc];
      if (!word) continue;
      out[key] = (words[abs] ? 0 : base[key]) + word.value * this.scale;
    }
    return out;
  }

  allow(words, letters, what) {
    for (const [letter, word] of Object.entries(words)) {
      if (!letters.includes(letter)) {
        if (letter === ',C' || letter === ',R') throw new Alarm('010', 'Automatic chamfer and corner radius (,C ,R) are not supported yet.', word.col);
        throw new Alarm('004', `${letter} has no meaning in ${what}.`, word.col);
      }
    }
  }

  // ---- one block -----------------------------------------------------------------------------

  execute(i) {
    const block = this.parsed[i];
    this.newBlock(block);
    if (block.errors.length) throw block.errors[0];
    for (const w of block.warnings) this.warn(w.message, w.col);
    const words = { ...block.words };
    const g = {};
    let once = null;
    let group1 = null;
    for (const { code } of block.g) {
      if (code === 20 || code === 21) {
        const scale = code === 20 ? INCH : 1;
        if (scale !== this.scale && this.moved) throw new Alarm('004', 'G20/G21 must come before the first move.');
        this.scale = scale;
      } else if (code === 98 || code === 99) {
        const mode = code === 98 ? 'min' : 'rev';
        if (mode !== this.feedMode) this.feed = 0;
        this.feedMode = mode;
      } else if (code === 96 || code === 97) g.speed = code;
      else if (code >= 54 && code <= 59) g.offset = code;
      else if ([4, 28, 50, 70, 71, 72, 75, 76].includes(code)) once = code;
      else if ([0, 1, 2, 3, 32, 90, 92, 94].includes(code)) group1 = code;
    }
    if (g.offset) this.selectOffset(g.offset);
    if (group1 !== null) {
      if (this.motion !== group1) this.cycle = null;
      this.motion = group1;
    }
    const col = block.g[0]?.col ?? 0;

    // Spindle, tool and coolant come before any movement of the same block.
    if (once === 50) this.g50(words);
    if (g.speed) {
      const mode = g.speed === 96 ? 'css' : 'rpm';
      if (mode !== this.mode && !words.S) {
        this.warn(`G${g.speed} without S: give a new S value.`, col);
        if (mode === 'css') this.surface = 0;
        else this.rpm = 0;
      }
      this.mode = mode;
      if (mode === 'css' && this.clamp === Infinity) this.warn('G96 without a G50 S speed limit.', col, 'g50');
    }
    let spindleChanged = !!g.speed || once === 50;
    if (words.S) {
      const s = words.S.value;
      if (s < 0) throw new Alarm('004', 'S must not be negative.', words.S.col);
      if (this.mode === 'css') this.surface = this.scale === 1 ? s : s * 0.3048;
      else {
        this.rpm = s;
        if (s > this.rpmLimit) this.warn(`S${s} is limited to ${this.rpmLimit} rpm.`, words.S.col);
      }
      delete words.S;
      spindleChanged = true;
    }
    let after = null;
    let coolant = null;
    let gear = null;
    for (const { code } of block.m) {
      if (code === 3 || code === 4) {
        this.direction = code === 3 ? 1 : -1;
        spindleChanged = true;
      } else if (code === 8) coolant = true;
      else if (code === 41 || code === 42) gear = code === 41 ? 'low' : 'high';
      else after = [...(after ?? []), code];
    }
    if (words.T) {
      this.tool(words.T);
      delete words.T;
    }
    if (gear) this.emit({ type: 'gear', gear });
    if (spindleChanged) this.spindle();
    if (coolant) this.emit({ type: 'coolant', on: true });

    // F is modal in every block except where the cycle reads it itself.
    if (words.F) {
      if (words.F.value < 0) throw new Alarm('011', 'F must not be negative.', words.F.col);
      this.feed = words.F.value * this.scale;
      delete words.F;
    }
    this.decimalCheck(words);

    let next = i + 1;
    if (once === 4) this.dwell(words);
    else if (once === 28) this.g28(words);
    else if (once === 70) this.g70(words, i);
    else if (once === 71 || once === 72) next = this.rough(once, words, i) ?? next;
    else if (once === 75) this.g75(words);
    else if (once === 76) this.g76(words);
    else if (once !== 50) this.motionBlock(words);

    for (const code of after ?? []) this.after(code);
    return next;
  }

  after(code) {
    if (code === 5) {
      this.direction = 0;
      this.spindle();
    } else if (code === 9) this.emit({ type: 'coolant', on: false });
    else {
      this.emit({ type: 'stop', kind: ['M00', 'M01', 'M02'][code] ?? 'M30' });
      if (code === 2 || code === 30) this.done = true;
    }
  }

  decimalCheck(words) {
    for (const letter of [...AXES, 'I', 'K', 'R']) {
      const w = words[letter];
      if (w && !w.point && w.value !== 0) {
        this.warn(`${letter}${w.raw} is read as ${w.raw} ${this.scale === 1 ? 'mm' : 'inch'}; some machines need a decimal point.`, w.col, 'decimal');
      }
    }
  }

  selectOffset(code) {
    const table = this.s.workOffsets ?? {};
    const entry = table[`G${code}`];
    if (!entry && (code !== 54 || Object.keys(table).length)) throw new Alarm('029', `Work offset G${code} is not set up.`);
    this.work = { x: 0, z: 0, ...entry };
  }

  g50(words) {
    this.allow(words, ['S', ...AXES, 'F'], 'G50');
    if (words.S) {
      if (!(words.S.value > 0)) throw new Alarm('004', 'G50 S needs a speed above zero.', words.S.col);
      this.clamp = words.S.value;
      delete words.S;
    }
    if (AXES.some((a) => words[a])) {
      // Old style work zero: the present position gets these values.
      const at = this.at;
      const to = this.target(words, at);
      this.shift = { x: this.shift.x + at.x - to.x, z: this.shift.z + at.z - to.z };
      this.warn('G50 X/Z moved the work zero. G54-G59 are safer.');
    }
  }

  dwell(words) {
    this.allow(words, ['X', 'U', 'P'], 'G04');
    const list = Object.values(words);
    if (list.length !== 1) throw new Alarm('004', 'G04 needs one of X, U or P.');
    const w = list[0];
    if (words.P && w.point) throw new Alarm('004', 'G04 P is in milliseconds without a decimal point.', w.col);
    const seconds = words.P ? w.value / 1000 : w.value;
    if (!(seconds >= 0 && seconds <= 3600)) throw new Alarm('004', 'The dwell time must be 0 to 3600 seconds.', w.col);
    this.emit({ type: 'dwell', seconds });
  }

  g28(words) {
    this.allow(words, AXES, 'G28');
    if (!AXES.some((a) => words[a])) throw new Alarm('004', 'G28 needs U0 and/or W0.');
    if (words.X?.value === 0 || words.Z?.value === 0) this.warn('G28 X0 or Z0 moves through work zero. Use G28 U0 W0.');
    const through = this.target(words, this.at);
    this.move('rapid', through);
    const home = this.s.home ?? { x: 200, z: 280 };
    const o = this.offset;
    const to = { ...through };
    if (words.X || words.U) to.x = home.x - o.x;
    if (words.Z || words.W) to.z = home.z - o.z;
    this.move('rapid', to);
  }

  motionBlock(words) {
    const code = this.motion;
    const hasAxis = AXES.some((a) => words[a]);
    if (code === 90 || code === 92 || code === 94) return this.singleCycle(code, words, hasAxis);
    const arc = code === 2 || code === 3;
    this.allow(words, arc ? [...AXES, 'I', 'K', 'R'] : AXES, `G0${code}`.replace('G032', 'G32'));
    if (!hasAxis && !words.I && !words.K && !words.R) return;
    const from = this.at;
    const to = this.target(words, from);
    if (!arc) return this.move(MOVES[code], to);
    this.arc(code, from, to, words).forEach((p) => this.move('feed', p, { arc: true }));
  }

  arc(code, from, to, words) {
    const opt = { cw: code === 2 };
    if (words.R) opt.r = words.R.value * this.scale;
    else if (words.I || words.K) {
      opt.i = (words.I?.value ?? 0) * this.scale;
      opt.k = (words.K?.value ?? 0) * this.scale;
    } else throw new Alarm('020', 'An arc needs R, or I and K.');
    return arcPoints(from, to, opt, { tolerance: this.s.arcTolerance ?? 0.02, maxPoints: this.maxSteps });
  }

  singleCycle(code, words, hasAxis) {
    this.allow(words, [...AXES, 'R'], `G${code}`);
    if (!hasAxis && !words.R) return;
    const at = this.at;
    const c = this.cycle ?? { x: at.x, z: at.z, r: 0 };
    const to = this.target(words, at);
    if (words.X || words.U) c.x = to.x;
    if (words.Z || words.W) c.z = to.z;
    if (words.R) c.r = words.R.value * this.scale;
    this.cycle = c;
    if (code === 90) this.run(turningCycle(at, c.x, c.z, c.r));
    else if (code === 94) this.run(facingCycle(at, c.x, c.z, c.r));
    else {
      this.checkThread();
      this.run(threadCycle(at, c.x, c.z, c.r, (this.s.threadPulloutLeads ?? 0) * this.feed));
    }
  }

  // ---- multiple repetitive cycles --------------------------------------------------------------

  /** Block indexes of the profile P..Q. */
  profileRange(words) {
    const { P, Q } = words;
    if (!P || !Q) throw new Alarm('061', 'P or Q is missing.');
    const first = this.numbers.get(P.value);
    if (first === undefined) throw new Alarm('063', `Block N${P.raw} is not in the program.`, P.col);
    const last = this.numbers.get(Q.value);
    if (last === undefined || last < first) throw new Alarm('063', `Block N${Q.raw} is not found after N${P.raw}.`, Q.col);
    this.profileWork += last - first + 1;
    if (this.profileWork > 100000) throw new Alarm('903', 'The cycles read too many profile blocks.');
    return [first, last];
  }

  /**
   * Walk the profile blocks from A. `visit(block, {code, points, words})` is called for each moving block.
   * Alarms name the profile line.
   */
  profile(first, last, a, visit) {
    let at = { ...a };
    let motion = null;
    const caller = this.line;
    for (let i = first; i <= last; i++) {
      const block = this.parsed[i];
      if (block.blockDelete && this.s.blockDelete) continue;
      this.line = block.line;
      if (block.errors.length) throw block.errors[0];
      for (const { code } of block.g) {
        if (code > 3 && code !== 40) throw new Alarm('066', `G${code} is not allowed inside a cycle profile.`);
        if (code <= 3) motion = code;
      }
      if (block.m.length || block.words.T) throw new Alarm('066', 'M and T codes are not allowed inside a cycle profile.');
      const words = { ...block.words };
      const f = words.F;
      delete words.F;
      delete words.S;
      if (i === first && motion !== 0 && motion !== 1) throw new Alarm('065', 'The first profile block must be G00 or G01.');
      const arc = motion === 2 || motion === 3;
      this.allow(words, arc ? [...AXES, 'I', 'K', 'R'] : AXES, 'a cycle profile');
      let points = [];
      if (Object.keys(words).length) {
        const to = this.target(words, at);
        points = arc ? this.arc(motion, at, to, words) : [to];
        at = to;
      }
      this.profileWork += points.length;
      if (this.profileWork > 1000000) throw new Alarm('903', 'The cycle profile is too large.');
      visit(block, { code: motion, points, words, f, first: i === first });
    }
    this.line = caller;
  }

  rough(code, words, i) {
    const name = `G${code}`;
    const letter = code === 71 ? 'U' : 'W';
    if (!words.P && !words.Q) {                   // first line: depth and retract
      this.allow(words, [letter, 'R'], `the first ${name} line`);
      this.stored[code] = {
        depth: words[letter] ? words[letter].value * this.scale : this.stored[code]?.depth,
        retract: words.R ? words.R.value * this.scale : this.stored[code]?.retract ?? 0.5
      };
      return null;
    }
    this.allow(words, ['P', 'Q', 'U', 'W'], `${name}`);
    const [first, last] = this.profileRange(words);
    if (!this.stored[code]?.depth) throw new Alarm('062', `${name} needs the line "${name} ${letter}(depth) R(retract)" first.`);
    const a = this.at;
    const contour = [];
    let entry = 'rapid';
    this.profile(first, last, a, (block, m) => {
      if (m.first) {
        const need = code === 71 ? ['X', 'U'] : ['Z', 'W'];
        const other = code === 71 ? ['Z', 'W'] : ['X', 'U'];
        if (!need.some((k) => m.words[k]) || other.some((k) => m.words[k])) {
          throw new Alarm('065', `The first ${name} profile block must move ${need[0]} only.`);
        }
        entry = m.code === 0 ? 'rapid' : 'feed';
      }
      for (const p of m.points) contour.push(p);
    });
    const moves = roughCycle(code === 71 ? 'z' : 'x', a, contour, {
      ...this.stored[code], entry,
      u: (words.U?.value ?? 0) * this.scale,
      w: (words.W?.value ?? 0) * this.scale
    });
    this.run(moves);
    return last > i ? last + 1 : null;            // carry on after the profile
  }

  g70(words) {
    this.allow(words, ['P', 'Q'], 'G70');
    const [first, last] = this.profileRange(words);
    const a = this.at;
    const caller = { line: this.line, feed: this.feed };
    this.profile(first, last, a, (block, m) => {
      this.newBlock(block);
      if (m.f) this.feed = m.f.value * this.scale;
      if (block.words.S) {
        if (this.mode === 'css') this.surface = block.words.S.value * (this.scale === 1 ? 1 : 0.3048);
        else this.rpm = block.words.S.value;
        this.spindle();
      }
      const arc = m.code === 2 || m.code === 3;
      for (const p of m.points) this.move(m.code === 0 ? 'rapid' : 'feed', p, arc ? { arc: true } : undefined);
    });
    this.line = caller.line;
    this.newBlock({ line: caller.line, n: null });
    this.move('rapid', a);
    this.feed = caller.feed;
  }

  /** A whole-number word in thousandths (microns), as used by G75 and G76. */
  microns(word) {
    if (!word) return 0;
    if (word.point || word.value < 0) throw new Alarm('062', `${word.letter ?? 'P/Q'} values here are whole microns without a decimal point (1000 = 1 mm).`, word.col);
    return word.value / 1000 * this.scale;
  }

  g75(words) {
    if (!AXES.some((a) => words[a])) {
      this.allow(words, ['R'], 'the first G75 line');
      this.stored[75] = (words.R?.value ?? 0) * this.scale;
      return;
    }
    this.allow(words, [...AXES, 'P', 'Q', 'R'], 'G75');
    const a = this.at;
    const to = this.target(words, a);
    const shift = this.microns(words.Q);
    const size = this.s.tools?.[this.station]?.size;
    if (size && shift > size) this.warn(`G75: the Z shift ${shift} mm is wider than the ${size} mm tool; ridges will stay.`, words.Q.col);
    this.run(grooveCycle(a, {
      x: to.x, z: to.z, peck: this.microns(words.P), shift,
      retract: this.stored[75] ?? 0.5, relief: (words.R?.value ?? 0) * this.scale
    }));
  }

  g76(words) {
    if (!AXES.some((a) => words[a])) {
      this.allow(words, ['P', 'Q', 'R'], 'the first G76 line');
      const P = words.P;
      if (!P || !/^\d{1,6}$/.test(P.raw)) throw new Alarm('062', 'G76 needs P with six digits, for example P010060.', P?.col);
      const digits = P.raw.padStart(6, '0');
      const angle = Number(digits.slice(4));
      if (![0, 29, 30, 55, 60, 80].includes(angle)) throw new Alarm('062', 'G76: the tool angle must be 00, 29, 30, 55, 60 or 80.', P.col);
      this.stored[76] = {
        finishPasses: Number(digits.slice(0, 2)),
        pullout: Number(digits.slice(2, 4)) / 10,
        angle,
        min: this.microns(words.Q),
        finish: (words.R?.value ?? 0) * this.scale
      };
      return;
    }
    this.allow(words, [...AXES, 'P', 'Q', 'R'], 'G76');
    if (!this.stored[76]) throw new Alarm('062', 'G76 needs the line "G76 P010060 Q100 R0.05" first.');
    this.checkThread();
    const a = this.at;
    const to = this.target(words, a);
    this.run(multiThreadCycle(a, {
      ...this.stored[76], x: to.x, z: to.z,
      pullout: this.stored[76].pullout * this.feed,
      taper: (words.R?.value ?? 0) * this.scale,
      height: this.microns(words.P),
      first: this.microns(words.Q)
    }));
  }
}

export function compile(source, settings = {}) {
  const parsed = parse(source);
  const skipped = (b) => b.blockDelete && settings.blockDelete;
  const machine = new Machine(settings, parsed);
  const alarms = [];
  const seen = new Set();
  const add = (alarm, line) => {
    if (seen.has(alarm) || alarms.length >= 100) return;
    seen.add(alarm);
    alarms.push(alarm.toJSON(line));
  };
  let runtime = null;
  try {
    for (let i = 0; i < parsed.length && !machine.done;) {
      i = skipped(parsed[i]) ? i + 1 : machine.execute(i);
    }
    if (!machine.done && parsed.length) machine.warn('The program has no M30 or M02 at the end.');
  } catch (error) {
    if (!(error instanceof Alarm)) throw error;
    runtime = { error, line: machine.line };
  }
  for (const b of parsed) if (!skipped(b)) for (const e of b.errors) add(e, b.line);
  if (runtime) add(runtime.error, runtime.line);
  alarms.sort((a, b) => a.line - b.line);
  return { steps: machine.steps, alarms, warnings: machine.warnings, blocks: machine.blocks };
}
