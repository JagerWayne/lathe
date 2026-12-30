// Source text -> blocks of words. Never throws: problems are kept on the block.
import { Alarm } from './alarms.js';

const NUMBER = /[+-]?(?:\d+(?:\.\d*)?|\.\d+)/y;

/**
 * Returns blocks [{line, blockDelete, words:[{letter, value, raw, col, point}], comments, errors}].
 * `%` lines are dropped; the second `%` ends the program. `;` also ends a block.
 */
export function lex(source) {
  const blocks = [];
  const lines = String(source).split(/\r\n|\r|\n/);
  let percent = 0;
  for (let line = 0; line < lines.length && percent < 2; line++) {
    const text = lines[line];
    if (text.trim().startsWith('%')) { percent++; continue; }
    let block = null;
    let deleted = false;
    const open = () => block ??= { line, blockDelete: deleted, words: [], comments: [], errors: [] };
    const close = () => { if (block) blocks.push(block); block = null; };
    const fail = (code, message, col) => open().errors.push(new Alarm(code, message, col));
    let i = 0;
    while (i < text.length) {
      const c = text[i];
      if (c === ' ' || c === '\t' || c === '\uFEFF') { i++; continue; }
      if (c === ';') { close(); i++; continue; }          // block delete covers the whole line
      if (c === '(') {
        const end = text.indexOf(')', i + 1);
        if (end < 0) { fail('004', 'A comment is not closed with ")".', i); break; }
        open().comments.push(text.slice(i + 1, end));
        i = end + 1;
        continue;
      }
      if (c === '/' && !block && !deleted) { deleted = true; i++; continue; }
      const col = i;
      let letter = c.toUpperCase();
      if (c === ',') {
        letter = ',' + (text[++i] ?? '').toUpperCase();
        if (letter !== ',C' && letter !== ',R') { fail('004', 'A comma must be followed by C or R.', col); break; }
      } else if (letter < 'A' || letter > 'Z') {
        fail('004', `Unexpected character "${c}".`, col);
        break;
      }
      i++;
      while (text[i] === ' ' || text[i] === '\t') i++;
      NUMBER.lastIndex = i;
      const match = NUMBER.exec(text);
      if (!match) { fail('005', `The letter ${letter} has no number.`, col); break; }
      const value = Number(match[0]);
      i = NUMBER.lastIndex;
      if (!(Math.abs(value) <= 1e8)) { fail('004', `The number after ${letter} is too large.`, col); break; }
      open().words.push({ letter, value, raw: match[0], col, point: match[0].includes('.') });
    }
    close();
  }
  return blocks;
}
