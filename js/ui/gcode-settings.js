// Tool table and work offsets editor.
import { CONFIG } from '../config.js';
import { isLiveTool, liveSize } from '../sim/tools.js';
import { insertOf, SHAPES, CLEARANCES, NOSE_RADII } from '../modules/insert.js';

const TOOL_FIELDS = [['size', 'Size mm'], ['offsetX', 'Offset X (Ø)'], ['offsetZ', 'Offset Z'], ['noseRadius', 'Nose R'], ['tip', 'Tip 0-9']];

function el(parent, tag, className, text) {
  const node = parent.appendChild(document.createElement(tag));
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function field(parent, label, value, set) {
  const wrap = el(parent, 'label', 'gc-field', label);
  const input = el(wrap, 'input', 'gc-lockable');
  input.type = 'number';
  input.step = 'any';
  input.inputMode = 'decimal';
  input.value = value ?? '';
  input.addEventListener('change', () => {
    const n = input.value === '' ? null : Number(input.value);
    if (n === null || Number.isFinite(n)) set(n);
  });
}

// A choice from a fixed list (an insert code); a value off the list is kept as an extra option
function choice(parent, label, options, value, set) {
  const wrap = el(parent, 'label', 'gc-field', label);
  const select = el(wrap, 'select', 'gc-lockable');
  for (const [v, text] of options) select.appendChild(new Option(text, String(v)));
  if (!options.some(([v]) => String(v) === String(value))) select.appendChild(new Option(String(value), String(value)));
  select.value = String(value);
  select.addEventListener('change', () => set(select.value));
}

const toolName = (key) => CONFIG.ui.mountedTools.find((t) => t.key === key)?.name ?? CONFIG.tools.liveTools[key]?.name ?? key;

/** get() -> settings, set(partial), zeroZ(name), defaults() */
export function createSettings(host, { get, set, zeroZ, defaults }) {
  const opened = new Set();      // stations the user opened, kept across redraws
  return function draw() {
    const { tools = {}, workOffsets = {} } = get() ?? {};
    const setup = CONFIG.ui.setup;
    const scroll = host.scrollTop;
    host.textContent = '';
    const offsets = el(host, 'div', 'card');
    el(offsets, 'div', 'card-title', 'Work offsets (mm)');
    el(offsets, 'div', 'hint', 'Machine position = program position + offset. Machine Z0 is the chuck face.');
    const startSelect = el(el(offsets, 'label', 'gc-toolhead', setup.startOffset), 'select');
    for (const name of Object.keys(workOffsets)) startSelect.appendChild(new Option(name, name));
    startSelect.value = get().startOffset ?? 'G54';
    startSelect.classList.add('gc-lockable');
    startSelect.addEventListener('change', () => { set({ startOffset: startSelect.value }); draw(); });
    const offsetList = el(offsets, 'div', 'gc-stations');
    for (const [name, value] of Object.entries(workOffsets)) {
      // Each offset folds like a station; a change redraws the summary with the new values
      const box = el(offsetList, 'details', 'gc-tool');
      box.open = opened.has(name);
      box.addEventListener('toggle', () => { if (box.open) opened.add(name); else opened.delete(name); });
      el(box, 'summary', '', `${name}   X ${value?.x ?? 0}   Z ${value?.z ?? 0}`);
      const row = el(box, 'div', 'gc-fields');
      for (const axis of ['x', 'z']) {
        // Read the offsets now: the other axis may have changed since this form was drawn
        field(row, axis.toUpperCase(), value?.[axis], (n) => {
          const now = get().workOffsets;
          set({ workOffsets: { ...now, [name]: { ...now[name], [axis]: n ?? 0 } } });
          draw();
        });
      }
      el(box, 'button', 'btn primary gc-lockable', setup.zeroHere).addEventListener('click', () => { zeroZ(name); draw(); });
    }
    el(offsets, 'div', 'hint', setup.zeroHint);

    const clear = el(host, 'div', 'card');
    el(clear, 'div', 'card-title', setup.clearances);
    const fields = el(clear, 'div', 'gc-fields wrap');
    for (const [key, label] of [['toolClearMm', setup.safe], ['safeZMm', setup.safeZ], ['drillClearanceMm', setup.drill], ['retractMm', setup.retract]]) {
      field(fields, label, get()[key], (n) => { set({ [key]: n }); draw(); });
    }
    const round = el(clear, 'label', 'gc-field', setup.roundBar);
    const check = el(round, 'input');
    check.type = 'checkbox';
    check.checked = !!get().roundBar;
    check.addEventListener('change', () => set({ roundBar: check.checked }));

    const table = el(host, 'div', 'card');
    el(table, 'div', 'card-title', 'Tool table (T0101 = station 1, offset 1)');
    const stations = el(table, 'div', 'gc-stations');
    for (const [station, entry] of Object.entries(tools)) {
      // One row per station, folded: the open ones stay open when the table is drawn again
      const box = el(stations, 'details', 'gc-tool');
      box.open = opened.has(station);
      box.addEventListener('toggle', () => { if (box.open) opened.add(station); else opened.delete(station); });
      el(box, 'summary', '', `T${station}  ${toolName(entry.tool)}`);
      const head = el(box, 'label', 'gc-toolhead', 'Tool');
      const select = el(head, 'select');
      for (const tool of CONFIG.ui.mountedTools) select.appendChild(new Option(tool.name, tool.key));
      for (const key of Object.keys(CONFIG.tools.liveTools).filter(isLiveTool)) {
        select.appendChild(new Option(CONFIG.tools.liveTools[key].name, key));
      }
      select.value = entry.tool;
      select.classList.add('gc-lockable');
      const put = (key, value) => {
        const now = get().tools;
        set({ tools: { ...now, [station]: { ...now[station], [key]: value } } });
      };
      // A size belongs to its tool type, so a new type starts with its default size
      select.addEventListener('change', () => {
        const now = get().tools;
        set({ tools: { ...now, [station]: { ...now[station], tool: select.value, size: null } } });
        draw();
      });
      const row = el(box, 'div', 'gc-fields wrap');
      const turning = entry.tool === 'turnRH' || entry.tool === 'turnLH';
      for (const [key, label] of TOOL_FIELDS) {
        if (turning && key === 'noseRadius') continue;   // the insert's row below has the nose radius
        if (key === 'size' && entry.tool === 'gear') {   // the size is {module, number}
          const gear = liveSize('gear', entry.size);
          field(row, 'Module', gear.module, (n) => { put(key, liveSize('gear', { ...gear, module: n })); draw(); });
          field(row, 'Cutter 1-8', gear.number, (n) => { put(key, liveSize('gear', { ...gear, number: n ?? undefined })); draw(); });
          continue;
        }
        field(row, label, entry[key], (n) => put(key, key === 'size' ? n : n ?? 0));
      }
      if (turning) {
        // ISO 1832 insert code and the holder's front and back angles (js/modules/insert.js)
        const ins = insertOf(entry);
        const shapes = Object.keys(SHAPES).map((k) => [k, SHAPES[k] ? `${k} ${SHAPES[k]}°` : 'R round']);
        choice(row, 'Insert', shapes, ins.shape, (v) => put('shape', v));
        choice(row, 'Clearance', Object.keys(CLEARANCES).map((k) => [k, `${k} ${CLEARANCES[k]}°`]), ins.clearance, (v) => put('clearance', v));
        choice(row, 'Nose R mm', NOSE_RADII.map((r) => [r, String(r)]), ins.nose, (v) => put('noseRadius', Number(v)));
        field(row, 'Holder front °', ins.front, (n) => put('holderFront', n ?? 0));
        field(row, 'Holder back °', ins.back, (n) => put('holderBack', n ?? 0));
      }
    }
    el(host, 'button', 'btn gc-lockable', 'Restore default tools and offsets').addEventListener('click', () => { defaults(); draw(); });
    host.scrollTop = scroll;
  };
}
