// What a tapped G-code word means, in short plain English.
const G = {
  0: 'Rapid move (no cutting)', 1: 'Straight cut at feed F', 2: 'Arc, clockwise', 3: 'Arc, counter-clockwise',
  4: 'Dwell (wait)', 18: 'XZ plane', 20: 'Units: inch', 21: 'Units: mm', 28: 'Go to machine home',
  32: 'Thread cut, one pass', 40: 'Nose radius compensation off', 50: 'Speed limit S, or set work zero',
  54: 'Work offset 1', 55: 'Work offset 2', 56: 'Work offset 3', 57: 'Work offset 4', 58: 'Work offset 5', 59: 'Work offset 6',
  70: 'Finishing cycle: cuts the profile P to Q', 71: 'Roughing cycle along Z', 72: 'Facing (roughing) cycle along X',
  75: 'Grooving cycle with pecks', 76: 'Threading cycle, many passes', 80: 'Drill cycle off', 90: 'Turning cycle',
  92: 'Threading cycle, one pass', 94: 'Facing cycle', 96: 'Constant surface speed (S = m/min)',
  97: 'Fixed spindle speed (S = rpm)', 98: 'Feed in mm per minute', 99: 'Feed in mm per turn'
};
const M = {
  0: 'Program stop', 1: 'Optional stop', 2: 'Program end', 3: 'Spindle on, forward', 4: 'Spindle on, reverse',
  5: 'Spindle stop', 8: 'Coolant on', 9: 'Coolant off', 30: 'Program end and rewind', 41: 'Low gear', 42: 'High gear'
};
const LETTERS = {
  X: 'X position (diameter, mm)', Z: 'Z position (along the bed, mm)', U: 'X move from here (diameter, mm)',
  W: 'Z move from here (mm)', R: 'Radius, or retract amount in a cycle', I: 'Arc centre in X (radius, mm)',
  K: 'Arc centre in Z (mm)', F: 'Feed, or thread lead', S: 'Spindle speed', T: 'Tool station and offset',
  N: 'Block number', O: 'Program number', P: 'Cycle value: first block, depth or time', Q: 'Cycle value: last block or depth'
};

export function meaning(word) {
  const m = /^,?([A-Z])\s*([+-]?[\d.]*)$/i.exec(word);
  if (!m) return { '/': 'Block skip: line is skipped when Block Skip is on', '%': 'Start or end of the file', ';': 'End of block' }[word] ?? '';
  const letter = m[1].toUpperCase();
  const value = Number(m[2]);
  if (word.startsWith(',')) return letter === 'C' ? 'Chamfer (not supported yet)' : 'Corner radius (not supported yet)';
  if (letter === 'G') return `G${m[2]}: ${G[value] ?? 'not supported'}`;
  if (letter === 'M') return `M${m[2]}: ${M[value] ?? 'not supported'}`;
  if (letter === 'T' && m[2].length >= 3) return `T${m[2]}: station ${Math.floor(value / 100)}, offset ${value % 100}`;
  return LETTERS[letter] ? `${letter}${m[2]}: ${LETTERS[letter]}` : `${letter}: not supported`;
}

// ---- Run state texts (pure, so the tests can read them) ----

/** Why Start is off in this state, from config/gcode.json "texts"; '' when Start is on. */
export function startWhy(state, texts) {
  return ['idle', 'alarm', 'stopped', 'running'].includes(state) ? texts[state] : '';
}

/** The state name, then the engine's message only when it says more than the name. */
export function stateLine(name, message) {
  if (!message) return name;
  const key = (s) => s.toLowerCase().replace(/[^a-z ]/g, '').trim();
  return key(message).includes(key(name)) ? name : `${name} · ${message}`;
}
