// Tool picker dialog: category > tool > size, opened from #btn-tool-picker.
// Tools and sizes are read from CONFIG every time it draws, and a choice is
// applied by operating the panel controls, so both stay in step.
// Optional setting: config/ui.json "pickerChiselWidthsMm" (handheld blade widths).
import { CONFIG } from '../config.js';
import { state } from '../state.js';
import { toolDefinition, selectedSize } from '../sim/tools.js';
import { selectLiveCutter, removeLiveCutter } from '../sim/live.js';
import { notify } from './toast.js';

const DEFAULT_WIDTHS_MM = [3, 6, 8, 10, 12, 15];

const $ = (id) => document.getElementById(id);

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  if (tag === 'button') node.type = 'button';
  return node;
}

/** Operates an existing panel control: the element under `root` whose data-`attr` is `value`. */
function press(root, attr, value) {
  const target = [...$(root).children].find((c) => c.dataset[attr] === String(value));
  target?.click();
  return !!target;
}

function setMode(mode) {
  if (state.live.cutter) removeLiveCutter();   // a turning tool takes its place
  if (state.carvingMode !== mode) $(`btn-mode-${mode}`).click();
}

function chiselWidths(toolWidth) {
  const { min, max, step } = CONFIG.physics.chisel.width;
  // Same rounding as the slider, so the highlighted width matches what gets applied
  const fit = (w) => Math.min(max, Math.max(min, min + Math.round((w - min) / step) * step));
  const listed = (CONFIG.ui.pickerChiselWidthsMm ?? DEFAULT_WIDTHS_MM).filter((w) => w >= min && w <= max);
  return [...new Set([...listed, toolWidth].map(fit))].sort((a, b) => a - b);
}

// ---- The tree ----------------------------------------------------------------
// A node is { id, name, note, current, children() } or a leaf { ..., apply() }.

function mountedTools() {
  return CONFIG.ui.mountedTools.map(({ key, name, subtitle }) => {
    const def = toolDefinition(key);
    const current = !state.live.cutter && state.carvingMode === 'mounted' && state.mountedTool === key;
    const pick = () => {
      setMode('mounted');
      return press('mounted-tool-grid', 'tool', key);
    };
    const node = { id: key, name, note: subtitle, current };
    if (!def.sizes?.length) return { ...node, apply: pick };
    node.children = () => def.sizes.map((size, i) => {
      const label = def.labels?.[i] ?? `${size} ${def.unit ?? ''}`.trim();
      return {
        id: String(size),
        name: label,
        current: current && selectedSize(key) === size,
        apply: () => pick() && press('tool-size-chips', 'value', size)
      };
    });
    return node;
  });
}

function handheldTools() {
  return CONFIG.ui.chisels.map(({ key, name, subtitle }) => {
    const def = CONFIG.tools.manualTools[key];
    const current = state.carvingMode === 'manual' && state.manualChisel === key;
    const pick = () => {
      setMode('manual');
      return press('manual-tool-grid', 'chisel', key);
    };
    const variants = def.abrasive
      ? () => CONFIG.physics.sanding.grits.map(({ id, label }) => ({
        id,
        name: /^\d+$/.test(label) ? `${label} grit` : label,
        current: current && state.grit === id,
        apply: () => pick() && press('grit-chips', 'value', id)
      }))
      : () => chiselWidths(def.widthMm).map((mm) => ({
        id: String(mm),
        name: `${mm} mm`,
        current: current && state.chiselWidthMm === mm,
        apply: () => {
          if (!pick()) return false;
          const slider = $('rng-chisel-w');
          slider.value = mm;
          slider.dispatchEvent(new Event('input', { bubbles: true }));
          return true;
        }
      }));
    return { id: key, name, note: subtitle, current, children: variants };
  });
}

function tailstockTools() {
  const pick = (key) => {
    // Choosing the mounted tool again would needlessly pull the tailstock back
    if (state.tailTool === key) { $('tail-chips').click(); return true; }
    return press('tail-chips', 'value', key);
  };
  const live = { id: 'live', name: 'Live Center', note: 'Supports the free end', current: state.tailTool === 'live', apply: () => pick('live') };
  return [live, ...Object.entries(CONFIG.tools.tailstockTools).map(([key, def]) => {
    const current = state.tailTool === key;
    const sizes = def.sizes ?? (def.diaMm ? [def.diaMm] : []);
    const node = { id: key, name: def.name, current };
    if (!sizes.length) return { ...node, apply: () => pick(key) };
    node.children = () => sizes.map((dia, i) => {
      const chosen = current && (state.drillDia[key] ?? def.diaMm) === dia;
      return {
        id: String(dia),
        name: def.labels?.[i] ?? `Ø${dia} mm`,
        current: chosen,
        apply: () => {
          if (chosen) return pick(key);
          return pick(key) && press('bit-chips', 'value', dia);
        }
      };
    });
    return node;
  })];
}

function liveTools() {
  const cutter = state.live.cutter;
  const mount = (type, size) => () => {
    if (state.carvingMode !== 'mounted') $('btn-mode-mounted').click();
    selectLiveCutter(type, size);
    return state.live.cutter?.type === type;
  };
  const types = Object.entries(CONFIG.tools.liveTools).filter(([, def]) => def.modules || Array.isArray(def.sizes)).map(([type, def]) => {
    const current = cutter?.type === type;
    const node = { id: type, name: def.name, current };
    if (type === 'gear') {
      node.children = () => def.modules.map((module) => ({
        id: String(module),
        name: `Module ${module}`,
        current: current && cutter.size.module === module,
        children: () => [1, 2, 3, 4, 5, 6, 7, 8].map((number) => ({
          id: String(number),
          name: `No. ${number}`,
          current: current && cutter.size.module === module && cutter.size.number === number,
          apply: mount(type, { module, number })
        }))
      }));
    } else {
      node.children = () => def.sizes.map((size) => ({
        id: String(size),
        name: `Ø${size} mm`,
        current: current && cutter.size === size,
        apply: mount(type, size)
      }));
    }
    return node;
  });
  const none = { id: 'none', name: 'No live cutter', note: 'Back to turning', current: !cutter,
    apply: () => { removeLiveCutter(); return true; } };
  return [...types, none];
}

const categories = () => [
  { id: 'mounted', name: 'Mounted', note: 'Toolpost tools', current: !state.live.cutter && state.carvingMode === 'mounted', children: mountedTools },
  { id: 'live', name: 'Live tools', note: 'Mills, drills, gear cutter', current: !!state.live.cutter, children: liveTools },
  { id: 'manual', name: 'Handheld', note: 'Chisels and sandpaper', current: state.carvingMode === 'manual', children: handheldTools },
  // The tailstock holds its own tool alongside either of the others
  { id: 'tailstock', name: 'Tailstock', note: 'Centre and drill bits', current: state.tailTool !== 'live', children: tailstockTools }
];

/** Breadcrumb names of what is in use now, for a category id. */
function selection(id) {
  const names = [];
  let node = categories().find((c) => c.id === id);
  while (node) {
    names.push(node.name);
    node = node.children?.().find((c) => c.current);
  }
  return names.join(' › ');
}

// ---- Dialog ------------------------------------------------------------------
const dialog = el('dialog');
dialog.id = 'tool-picker';
dialog.setAttribute('aria-labelledby', 'tool-picker-title');

const head = el('div', 'tp-head');
const back = el('button', 'btn tp-back', '‹ Back');
const title = el('h2', '', 'Tools');
title.id = 'tool-picker-title';
const close = el('button', 'btn tp-close', 'Close ✕');
head.append(back, title, close);

const crumbs = el('nav', 'tp-crumbs');
crumbs.setAttribute('aria-label', 'Breadcrumb');
const using = el('div', 'tp-using');
const list = el('div', 'tp-list');
dialog.append(head, crumbs, using, list);
document.body.appendChild(dialog);

let path = [];   // ids from the category down

function render(focusId) {
  // Walk the path; drop whatever no longer exists
  let items = categories();
  const trail = [];
  for (const id of path) {
    const node = items.find((n) => n.id === id);
    if (!node?.children) break;
    trail.push(node);
    items = node.children();
  }
  path = trail.map((n) => n.id);

  back.hidden = !path.length;
  crumbs.replaceChildren();
  ['All tools', ...trail.map((n) => n.name)].forEach((name, depth) => {
    if (depth) crumbs.append(el('span', 'tp-sep', '›'));
    const crumb = el('button', 'tp-crumb', name);
    if (depth === path.length) crumb.setAttribute('aria-current', 'page');
    crumb.addEventListener('click', () => goTo(depth));
    crumbs.append(crumb);
  });

  const hand = selection(state.live.cutter ? 'live' : state.carvingMode);
  using.textContent = `In use: ${hand}${state.tailTool === 'live' ? '' : ` · ${selection('tailstock')}`}`;

  const sizes = path.length >= 2;
  list.className = sizes ? 'tp-list tp-sizes' : 'tp-list';
  list.replaceChildren(...items.map((node) => {
    const card = el('button', 'tp-item' + (node.current ? ' active' : ''));
    card.dataset.id = node.id;
    if (node.current) card.setAttribute('aria-current', 'true');
    const text = el('span', 'tp-text');
    text.append(el('strong', '', node.name));
    if (node.note) text.append(el('small', '', node.note));
    card.append(text);
    if (node.children) card.append(el('span', 'tp-more', '›'));
    card.addEventListener('click', () => choose(node));
    return card;
  }));

  list.scrollTop = 0;
  const focus = [...list.children].find((c) => c.dataset.id === focusId)
    ?? list.querySelector('.active') ?? list.firstElementChild;
  focus?.focus({ preventScroll: true });
  focus?.scrollIntoView({ block: 'nearest' });
}

function goTo(depth) {
  const from = path[depth];
  path = path.slice(0, depth);
  render(from);
}

function choose(node) {
  if (node.children) {
    path.push(node.id);
    render();
    return;
  }
  const category = path[0];
  dialog.close();
  if (!node.apply()) return notify(`${node.name} is not available`);
  const chosen = selection(category);
  $('btn-tool-picker')?.setAttribute('title', `Tools: ${chosen}`);
  notify(`Selected: ${chosen}`);
}

back.addEventListener('click', () => goTo(path.length - 1));
close.addEventListener('click', () => dialog.close());
// A tap on the dimmed area around the box closes it
dialog.addEventListener('click', (e) => { if (e.target === dialog) dialog.close(); });
// Jog keys must not move the tool behind the dialog (Space stays the E-stop)
dialog.addEventListener('keydown', (e) => {
  if (e.code.startsWith('Arrow') || /^Key[WASD]$/.test(e.code)) e.stopPropagation();
});

$('btn-tool-picker')?.addEventListener('click', () => {
  if (dialog.open) return;
  path = [];
  dialog.showModal();
  render();
});
