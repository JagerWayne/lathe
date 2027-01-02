// Part designer: one field of a card or form, the message under it, and the problem list at the top of the screen.
// The dialog (design-dialog.js) keeps the state; these only draw it. Texts: config/ui.json "designer".
const div = (cls) => Object.assign(document.createElement('div'), { className: cls });
const para = (text, cls) => Object.assign(document.createElement('p'), { className: cls, textContent: text });

/** t: the designer texts. btn: the dialog's button maker. sync(fn): fn refreshes the field after each change. */
export function createFields({ t, btn, fmt, sync }) {
  // A button that does not take the focus: a box losing it would redraw under the finger and the tap would be lost
  const fixButton = (label, onClick) => {
    const b = btn(label, () => { document.activeElement?.blur?.(); onClick(); }, 'btn primary');
    b.addEventListener('mousedown', (e) => e.preventDefault());
    return b;
  };
  let ids = 0;

  /**
   * One field: a select, or big − / + buttons with the typed value between them. fd: { key, label, options?, num?, int?,
   * step?, min?, next?, help? (a line saying what the size means) }. get() is the value now; set(v, final, text) takes a value (final: it is taken, not a passing
   * keystroke; text: what the box shows); done() runs when the box is left. state(): null, or
   * { message, text?, warn?, fixes: [{ label, run }] } for the line under the field; text is a refused entry, which
   * stays in the box. invalid(text): the box holds no usable number.
   */
  function fieldRow(fd, get, set, done, state = () => null, invalid = null) {
    const row = div('dz-field');
    row.dataset.key = fd.key;
    row.append(Object.assign(document.createElement('span'), { className: 'dz-label', textContent: fd.label }));
    const slot = Object.assign(div('dz-field-msg'), { id: `dz-msg-${fd.key}-${ids++}` });
    slot.setAttribute('aria-live', 'polite');
    const help = fd.help ? Object.assign(para(fd.help, 'dz-help'), { id: `${slot.id}-help` }) : null;
    let fixes = [];
    const showMessage = (control) => {
      const s = state();
      fixes = s?.fixes ?? [];
      const key = s ? JSON.stringify([s.message, !!s.warn, fixes.map((f) => f.label)]) : '';
      row.classList.toggle('bad', !!s && !s.warn);
      control.setAttribute('aria-invalid', String(!!s && !s.warn));
      const ids = [help?.id, s && slot.id].filter(Boolean).join(' ');
      if (ids) control.setAttribute('aria-describedby', ids);
      else control.removeAttribute('aria-describedby');
      if (slot.dataset.key === key) return s;   // unchanged: the buttons stay put under the finger
      slot.dataset.key = key;
      slot.classList.toggle('warn', !!s?.warn);
      const bar = div('dz-fixes');
      bar.append(...fixes.map((f, i) => fixButton(f.label, () => fixes[i]?.run())));
      slot.replaceChildren(...(s ? [para(s.message), ...(fixes.length ? [bar] : [])] : []));
      if (s && !s.warn) requestAnimationFrame(() => slot.scrollIntoView({ block: 'nearest' }));
      return s;
    };
    if (fd.options) {
      const s = document.createElement('select');
      s.className = 'dz-select';
      s.setAttribute('aria-label', fd.label);
      for (const [v, l] of fd.options) s.append(new Option(l, v));
      const num = fd.num ?? typeof fd.value === 'number';
      s.addEventListener('change', () => set(num ? Number(s.value) : s.value, true, s.value));
      sync(() => { s.value = String(showMessage(s)?.text ?? get()); });
      row.append(s, ...(help ? [help] : []), slot);
      return row;
    }
    const int = !!fd.int;
    const input = Object.assign(document.createElement('input'), { type: 'number', inputMode: 'decimal', step: int ? '1' : '0.5', min: String(fd.min ?? 0) });
    const shown = () => state()?.text ?? fmt(get());
    const bump = (dir) => {
      const from = Number(shown());
      const v = fd.next ? fd.next(from, dir) : Math.max(int ? 1 : 0, +(from + dir * fd.step).toFixed(2));
      const value = int ? Math.round(v) : v;
      set(value, true, fmt(value));
      input.value = shown();
    };
    const stepper = div('dz-stepper');
    const minus = btn('−', () => bump(-1), 'btn dz-step');
    const plus = btn('+', () => bump(1), 'btn dz-step');
    minus.setAttribute('aria-label', `${fd.label}: ${t.less}`);
    plus.setAttribute('aria-label', `${fd.label}: ${t.more}`);
    input.setAttribute('aria-label', fd.label);
    stepper.append(minus, input, plus);
    const read = () => {
      const v = Number(input.value);
      return input.value.trim() === '' || !Number.isFinite(v) || v < 0 ? null : v;   // never NaN: the old value stays
    };
    input.addEventListener('input', () => {
      const v = read();
      if (v !== null) set(int ? Math.round(v) : v, false, input.value);
    });
    // Leaving the box re-draws only when the value was taken: a refused value stays, with its message and buttons
    input.addEventListener('change', () => {
      if (read() === null && invalid) invalid(input.value);
      done();
    });
    input.addEventListener('blur', () => { input.value = shown(); });
    sync(() => {
      showMessage(input);
      if (document.activeElement !== input) input.value = shown();
    });
    row.append(stepper, ...(help ? [help] : []), slot);
    return row;
  }

  /** Rows for a list of { label, design, selection } fixes: the label, then a "Fix it" button. */
  function fixRows(list, run) {
    return list.slice(0, 2).map((fix) => {
      const row = div('dz-fixrow');
      row.append(Object.assign(document.createElement('span'), { textContent: fix.label }), fixButton(t.fixIt, () => run(fix)));
      return row;
    });
  }

  return { fieldRow, fixRows };
}
