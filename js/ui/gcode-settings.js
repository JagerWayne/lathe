// Tool table and work offsets editor.
import { CONFIG } from '../config.js';
import { isLiveTool, liveSize } from '../sim/tools.js';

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

/** get() -> settings, set(partial), zeroZ(), defaults() */
export function createSettings(host, { get, set, zeroZ, defaults }) {
  return function draw() {
    const { tools = {}, workOffsets = {} } = get() ?? {};
    host.textContent = '';
    const offsets = el(host, 'div', 'card');
    el(offsets, 'div', 'card-title', 'Work offsets (mm)');
    el(offsets, 'div', 'hint', 'Machine position = program position + offset. Machine Z0 is the chuck face.');
    for (const [name, value] of Object.entries(workOffsets)) {
      const row = el(offsets, 'div', 'gc-fields');
      el(row, 'b', '', name);
      for (const axis of ['x', 'z']) {
        // Read the offsets now: the other axis may have changed since this form was drawn
        field(row, axis.toUpperCase(), value[axis], (n) => {
          const now = get().workOffsets;
          set({ workOffsets: { ...now, [name]: { ...now[name], [axis]: n ?? 0 } } });
        });
      }
    }
    el(offsets, 'button', 'btn primary gc-lockable', 'Set Z zero here').addEventListener('click', () => { zeroZ(); draw(); });
    el(offsets, 'div', 'hint', 'Puts program Z0 where the tool tip is now.');

    const table = el(host, 'div', 'card');
    el(table, 'div', 'card-title', 'Tool table (T0101 = station 1, offset 1)');
    for (const [station, entry] of Object.entries(tools)) {
      const box = el(table, 'div', 'gc-tool');
      const head = el(box, 'label', 'gc-toolhead', `T${station}`);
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
      for (const [key, label] of TOOL_FIELDS) {
        if (key === 'size' && entry.tool === 'gear') {   // the size is {module, number}
          const gear = liveSize('gear', entry.size);
          field(row, 'Module', gear.module, (n) => { put(key, liveSize('gear', { ...gear, module: n })); draw(); });
          field(row, 'Cutter 1-8', gear.number, (n) => { put(key, liveSize('gear', { ...gear, number: n ?? undefined })); draw(); });
          continue;
        }
        field(row, label, entry[key], (n) => put(key, key === 'size' ? n : n ?? 0));
      }
    }
    el(host, 'button', 'btn gc-lockable', 'Restore default tools and offsets').addEventListener('click', () => { defaults(); draw(); });
  };
}
