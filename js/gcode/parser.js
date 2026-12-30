// Words -> blocks with G codes, M codes and address values; checks codes and modal groups.
import { Alarm } from './alarms.js';
import { lex } from './lexer.js';

export const G_GROUPS = {
  0: 'motion', 1: 'motion', 2: 'motion', 3: 'motion', 32: 'motion', 90: 'motion', 92: 'motion', 94: 'motion',
  4: 'once', 7.1: 'once', 12.1: 'once', 13.1: 'once', 112: 'once', 113: 'once', 28: 'once', 50: 'once', 70: 'once', 71: 'once', 72: 'once', 75: 'once', 76: 'once',
  96: 'speed', 97: 'speed', 98: 'feedMode', 99: 'feedMode', 20: 'units', 21: 'units',
  40: 'comp', 80: 'drill', 83: 'drill', 87: 'drill', 17: 'plane', 18: 'plane', 19: 'plane',
  54: 'offset', 55: 'offset', 56: 'offset', 57: 'offset', 58: 'offset', 59: 'offset'
};
export const M_CODES = [0, 1, 2, 3, 4, 5, 8, 9, 30, 41, 42, 98, 99];
/** C axis and live tool M codes differ between machine builders; these are the Haas numbers. */
export const MILL_M_CODES = { cOn: 154, cOff: 155, liveForward: 133, liveReverse: 134, liveStop: 135 };
const ADDRESSES = new Set(['X', 'Z', 'U', 'W', 'I', 'K', 'R', 'F', 'S', 'T', 'P', 'Q', ',C', ',R',
  'C', 'H', 'J', 'L']);
const REASONS = {
  41: 'Tool nose radius compensation (G41) is not supported yet.',
  42: 'Tool nose radius compensation (G42) is not supported yet.',
  73: 'The pattern repeat cycle G73 is not supported yet.', 74: 'The face grooving cycle G74 is not supported yet.'
};

/** Returns [{line, blockDelete, n, o, g:[{code,col}], m:[{code,col}], words:{X:{value,col,point}}, errors, warnings}]. */
export function parse(source, millCodes = MILL_M_CODES) {
  const known = new Set([...M_CODES, ...Object.values({ ...MILL_M_CODES, ...millCodes })]);
  return lex(source).map((raw) => {
    const block = {
      line: raw.line, blockDelete: raw.blockDelete, n: null, o: null,
      g: [], m: [], words: {}, errors: raw.errors, warnings: []
    };
    const groups = {};
    const fail = (code, message, col) => block.errors.push(new Alarm(code, message, col));
    for (const w of raw.words) {
      const { letter, value, col, point, raw: text } = w;
      if (letter === 'N' || letter === 'O') {
        const key = letter.toLowerCase();
        if (block[key] !== null || !/^\d+$/.test(text)) fail('004', `Bad ${letter} number.`, col);
        else block[key] = value;
      } else if (letter === 'G') {
        const group = G_GROUPS[value];
        if (!group) fail('010', REASONS[value] ?? `G${text} is not supported.`, col);
        else if (groups[group]) fail('004', `G${groups[group]} and G${text} cannot be in the same block.`, col);
        else {
          groups[group] = text;
          block.g.push({ code: value, col });
        }
      } else if (letter === 'M') {
        if (!known.has(value)) fail('010', `M${text} is not supported.`, col);
        else block.m.push({ code: value, col });
      } else if (!ADDRESSES.has(letter)) {
        fail('010', `The address ${letter} is not supported.`, col);
      } else if (block.words[letter]) {
        fail('004', `${letter} appears twice in one block.`, col);
      } else {
        block.words[letter] = { value, col, point, raw: text };
      }
    }
    // G00 G28 is common and harmless; any other motion code with a one-shot code is ambiguous.
    const once = block.g.find((g) => G_GROUPS[g.code] === 'once');
    const motion = block.g.find((g) => G_GROUPS[g.code] === 'motion');
    if (once && motion && !(once.code === 28 && motion.code === 0)) {
      fail('004', `G${motion.code} and G${once.code} cannot be in the same block.`, once.col);
    }
    if (block.m.length > 1) block.warnings.push({ col: block.m[1].col, message: 'More than one M code in a block; many machines allow only one.' });
    return block;
  });
}
