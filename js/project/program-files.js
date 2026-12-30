// G-code program storage: samples, autosave, .nc files and renumbering.
import { CONFIG } from '../config.js';
import { programFileName } from './keep.js';

const PROGRAM = 'lathe-gcode-program';

export const GCODE = CONFIG.gcode;

export const sampleText = (sample) => sample.lines.join('\n');

const read = (key) => { try { return localStorage.getItem(key); } catch { return null; } };
const write = (key, value) => { try { localStorage.setItem(key, value); } catch { /* storage blocked */ } };

export const loadAutosave = () => read(PROGRAM);

// The user's own program, kept while a sample or a file takes its place. One slot.
const PREVIOUS = 'lathe-gcode-previous';
export const loadPrevious = () => read(PREVIOUS);
/** False when the browser refuses to keep it: the program must then stay where it is. */
export function keepPrevious(source) {
  try { localStorage.setItem(PREVIOUS, source); return true; } catch { return false; }
}
export function dropPrevious() {
  try { localStorage.removeItem(PREVIOUS); } catch { /* storage blocked */ }
}

// Set while the program on screen came from a sample or New, even after edits: it is not the user's own
const FROM_SAMPLE = 'lathe-gcode-from-sample';
export const isFromSample = () => read(FROM_SAMPLE) === '1';
export function setFromSample(on) {
  try { if (on) localStorage.setItem(FROM_SAMPLE, '1'); else localStorage.removeItem(FROM_SAMPLE); } catch { /* storage blocked */ }
}
export const autosave = (source) => write(PROGRAM, source);

// Programs the user named and kept on this phone (My programs). Its own key: the autosave and the backup stay as they are.
const SAVED = 'lathe-gcode-saved';
export function loadSaved() {
  try {
    const list = JSON.parse(read(SAVED));
    return Array.isArray(list) ? list.filter((p) => typeof p?.name === 'string' && typeof p?.text === 'string') : [];
  } catch { return []; }
}
/** False when the browser refuses to keep the list: the list is then not changed. */
export function storeSaved(list) {
  try { localStorage.setItem(SAVED, JSON.stringify(list)); return true; } catch { return false; }
}
/** True when the text is exactly a program already kept under My programs. */
export const isSavedText = (text) => loadSaved().some((p) => p.text === text);

export function saveProgramFile(source) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([source], { type: 'text/plain' }));
  link.download = `${programFileName(source)}.nc`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

/** Splits a line into comments (odd parts) and code (even parts). */
const parts = (line) => line.split(/(\([^)]*\)?)/);
const mapCode = (line, fn) => parts(line).map((p, i) => (i % 2 ? p : fn(p))).join('');

/** Numbers every block N10, N20... and moves the P and Q of G70-G73 with them. */
export function renumber(source, step = 10) {
  const lines = source.split('\n');
  const map = new Map();
  let n = 0;
  const numbered = lines.map((line) => {
    const code = parts(line).filter((_, i) => !(i % 2)).join('').trim();
    if (!code || /^[%O]/i.test(code)) return line;
    n += step;
    const skip = /^\s*\/\s*/.exec(line)?.[0] ?? '';
    let rest = line.slice(skip.length);
    const old = /^\s*N\s*(\d+)[ \t]*/i.exec(rest);
    if (old) {
      if (!map.has(Number(old[1]))) map.set(Number(old[1]), n);
      rest = rest.slice(old[0].length);
    }
    return `${skip}N${n} ${rest.trimStart()}`;
  });
  return numbered.map((line) => {
    const code = parts(line).filter((_, i) => !(i % 2)).join('');
    if (!/G\s*7[0-3](?!\d)/i.test(code)) return line;
    return mapCode(line, (p) => p.replace(/([PQ])(\s*)(\d+)/gi,
      (all, letter, gap, value) => (map.has(Number(value)) ? `${letter}${gap}${map.get(Number(value))}` : all)));
  }).join('\n');
}
