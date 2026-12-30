// Program editor: a textarea over a coloured copy with line numbers, plus the G-code keypad.
import { meaning } from './gcode-words.js';

const TOKEN = /(\([^)]*\)?)|(,?[A-Za-z][ \t]*[+-]?(?:\d+\.?\d*|\.\d+)?)|([%/;])/g;
const KIND = { G: 'g', M: 'm', X: 'xz', Z: 'xz', U: 'xz', W: 'xz', I: 'xz', K: 'xz', R: 'xz', F: 'fst', S: 'fst', T: 'fst', N: 'n', O: 'n' };
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
const span = (kind, text) => `<span class="gc-t-${kind}">${esc(text)}</span>`;

function colour(line) {
  let out = '';
  let last = 0;
  for (const m of line.matchAll(TOKEN)) {
    out += esc(line.slice(last, m.index));
    last = m.index + m[0].length;
    if (m[1]) out += span('c', m[0]);
    else if (m[2]) out += span(KIND[m[0].replace(',', '')[0].toUpperCase()] ?? 'pq', m[0]);
    else out += span('n', m[0]);
  }
  return out + esc(line.slice(last));
}

const KEY_TEXT = { space: '␣', backspace: '⌫', newline: '⏎' };
const KEY_NAME = { space: 'Space', backspace: 'Delete', newline: 'New line' };

/** host: empty element. onChange(text), onCursor(line), onWord(meaning). */
export function createEditor(host, { keypad, onChange, onCursor, onWord }) {
  host.innerHTML = '<div class="gc-scroll"><div class="gc-code"><div class="gc-lines" aria-hidden="true"></div>'
    + '<textarea aria-label="G-code program" wrap="off" spellcheck="false" autocapitalize="characters" autocomplete="off" autocorrect="off" inputmode="none"></textarea></div></div>';
  const scroll = host.firstChild;
  const lines = scroll.querySelector('.gc-lines');
  const area = scroll.querySelector('textarea');
  const marks = { current: -1, error: -1 };
  let cursor = 0;

  const lineOfCursor = () => area.value.slice(0, area.selectionStart).split('\n').length - 1;

  function mark() {
    const rows = lines.children;
    for (let i = 0; i < rows.length; i++) {
      rows[i].classList.toggle('current', i === marks.current);
      rows[i].classList.toggle('error', i === marks.error);
      rows[i].classList.toggle('cursor', i === cursor);
    }
  }

  function draw() {
    lines.innerHTML = area.value.split('\n')
      .map((line, i) => `<div class="gc-line"><i>${i + 1}</i><code>${colour(line)}</code></div>`).join('');
    mark();
  }

  function reveal(line) {
    const row = lines.children[line];
    if (!row || !scroll.clientHeight) return;
    const top = row.offsetTop;
    if (top < scroll.scrollTop || top + row.offsetHeight > scroll.scrollTop + scroll.clientHeight) {
      scroll.scrollTop = top - scroll.clientHeight / 3;
    }
    scroll.scrollLeft = 0;
  }

  function moved() {
    const line = lineOfCursor();
    if (line === cursor) return;
    cursor = line;
    mark();
    onCursor(line);
  }

  function changed() {
    draw();
    cursor = lineOfCursor();
    mark();
    onChange(area.value);
  }
  area.addEventListener('input', changed);
  area.addEventListener('keyup', moved);
  area.addEventListener('click', () => {
    moved();
    onCursor(cursor);
    const at = area.selectionStart;
    if (at !== area.selectionEnd) return;
    const start = area.value.lastIndexOf('\n', at - 1) + 1;
    const end = area.value.indexOf('\n', at);
    const line = area.value.slice(start, end < 0 ? undefined : end);
    const hit = [...line.matchAll(TOKEN)].find((m) => at - start >= m.index && at - start <= m.index + m[0].trimEnd().length);
    onWord(!hit ? '' : hit[1] ? 'Comment: ignored by the machine' : meaning(hit[0].trim()));
  });

  /** Replaces the selection, keeping the textarea's own undo history. */
  function insert(text) {
    if (area.readOnly) return;
    area.focus({ preventScroll: true });
    const done = text ? document.execCommand('insertText', false, text) : document.execCommand('delete');
    if (!done) {
      let [a, b] = [area.selectionStart, area.selectionEnd];
      if (!text && a === b) a = Math.max(0, a - 1);
      area.setRangeText(text, a, b, 'end');
      changed();
    }
    reveal(cursor);
  }

  function press(key) {
    if (key === 'backspace') return insert('');
    if (key === 'space') return insert(' ');
    if (key === 'newline') return insert('\n');
    // A new word gets its own space
    const before = area.value[area.selectionStart - 1] ?? '';
    insert(/[A-Z(/]/.test(key) && /[\d.)]/.test(before) ? ` ${key}` : key);
  }

  // Keypad: one page of 7-key rows at a time, and a bottom row with the page switch and the control keys
  const pad = document.createElement('div');
  pad.className = 'gc-keypad';
  const keyButton = (key, parent) => {
    const b = parent.appendChild(document.createElement('button'));
    b.type = 'button';
    b.textContent = KEY_TEXT[key] ?? key;
    b.setAttribute('aria-label', KEY_NAME[key] ?? key);
    b.addEventListener('pointerdown', (e) => e.preventDefault());   // the text keeps the focus
    b.addEventListener('click', () => press(key));
  };
  const pages = keypad.map((page) => {
    const box = pad.appendChild(document.createElement('div'));
    box.className = 'gc-page';
    for (const keys of page.rows) {
      const row = box.appendChild(document.createElement('div'));
      row.className = 'gc-keyrow';
      for (const key of keys) keyButton(key, row);
    }
    return box;
  });
  let shown = 0;
  const switcher = document.createElement('div');
  switcher.className = 'gc-keyrow gc-keyctl';
  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.className = 'gc-page-switch';
  toggle.addEventListener('pointerdown', (e) => e.preventDefault());
  toggle.addEventListener('click', () => showPage((shown + 1) % pages.length));
  switcher.appendChild(toggle);
  for (const key of ['space', 'backspace', 'newline']) keyButton(key, switcher);
  pad.appendChild(switcher);
  function showPage(i) {
    shown = i;
    pages.forEach((box, j) => { box.hidden = j !== i; });
    toggle.textContent = keypad[(i + 1) % pages.length].name;
    toggle.setAttribute('aria-label', `Show the ${toggle.textContent} keys`);
  }
  showPage(0);

  return {
    pad,
    get text() { return area.value; },
    get cursor() { return cursor; },
    /** Loads text; undoable: Undo brings the old program back. */
    replace(text) {
      if (area.offsetParent && !area.readOnly) {
        area.focus({ preventScroll: true });
        area.select();
        insert(text);
      }
      if (area.value !== text) {
        area.value = text;
        changed();
      }
      area.setSelectionRange(0, 0);
      scroll.scrollTop = 0;
      moved();
      area.blur();
    },
    goto(line) {
      const rows = area.value.split('\n');
      const n = Math.max(0, Math.min(rows.length - 1, line));
      const start = rows.slice(0, n).reduce((sum, r) => sum + r.length + 1, 0);
      area.setSelectionRange(start, start);
      cursor = n;
      mark();
      reveal(n);
      onCursor(n);
    },
    find(query) {
      const q = query.toLowerCase();
      if (!q) return false;
      const text = area.value.toLowerCase();
      let at = text.indexOf(q, area.selectionEnd);
      if (at < 0) at = text.indexOf(q);
      if (at < 0) return false;
      area.focus({ preventScroll: true });
      area.setSelectionRange(at, at + q.length);
      moved();
      reveal(cursor);
      return true;
    },
    undo() { area.focus({ preventScroll: true }); document.execCommand('undo'); },
    redo() { area.focus({ preventScroll: true }); document.execCommand('redo'); },
    keyboard(on) {
      area.inputMode = on ? 'text' : 'none';
      area.blur();
      if (on) area.focus({ preventScroll: true });
    },
    lock(on) { if (area.readOnly !== on) { area.readOnly = on; pad.classList.toggle('off', on); } },
    setMarks(current, error) {
      if (current === marks.current && error === marks.error) return;
      const follow = current !== marks.current && current >= 0;
      marks.current = current;
      marks.error = error;
      mark();
      if (follow) reveal(current);
    },
    reveal
  };
}
