// Tool picker dialog: category > tool > size, opened from #btn-tool-picker.
// Tools and sizes are read from CONFIG every time it draws, and a choice is
// applied by operating the panel controls, so both stay in step.
// Optional setting: config/ui.json "pickerChiselWidthsMm" (handheld blade widths).
import { CONFIG } from '../config.js';
import { state } from '../state.js';
import { toolDefinition, selectedSize } from '../sim/tools.js';
import { selectLiveCutter, removeLiveCutter } from '../sim/live.js';
import { notify } from './toast.js';
import { openMillingHelper } from './milling.js';
import { previewElement, previewStage, showPreview, closePreview } from './tool-preview.js';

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

function chiselWidths(def) {
  const { min, max, step } = CONFIG.physics.chisel.width;
  // Same rounding as the slider, so the highlighted width matches what gets applied
  const fit = (w) => Math.min(max, Math.max(min, min + Math.round((w - min) / step) * step));
  const listed = (def.widthsMm ?? CONFIG.ui.pickerChiselWidthsMm ?? DEFAULT_WIDTHS_MM).filter((w) => w >= min && w <= max);
  return [...new Set([...listed, def.widthMm].map(fit))].sort((a, b) => a - b);
}

// ---- The tree ----------------------------------------------------------------
// A node is { id, name, note, current, children() } or a leaf { ..., apply(), preview }.
// preview is what tool-preview.js draws; `preferred` is the child previewed for a
// tool that is not in use.

function mountedTools() {
  return CONFIG.ui.mountedTools.map(({ key, name, subtitle, use }) => {
    const def = toolDefinition(key);
    const current = !state.live.cutter && state.carvingMode === 'mounted' && state.mountedTool === key;
    const pick = () => {
      setMode('mounted');
      return press('mounted-tool-grid', 'tool', key);
    };
    const node = { id: key, name, note: subtitle, current, use };
    if (!def.sizes?.length) return { ...node, apply: pick, preview: { kind: 'mounted', key } };
    node.preferred = String(def.defaultSize);
    node.children = () => def.sizes.map((size, i) => {
      const label = def.labels?.[i] ?? `${size} ${def.unit ?? ''}`.trim();
      return {
        id: String(size),
        name: label,
        current: current && selectedSize(key) === size,
        preview: { kind: 'mounted', key, size },
        apply: () => pick() && press('tool-size-chips', 'value', size)
      };
    });
    return node;
  });
}

function handheldTools() {
  return CONFIG.ui.chisels.map(({ key, name, subtitle, use }) => {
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
        preview: { kind: 'chisel', key, grit: id },
        apply: () => pick() && press('grit-chips', 'value', id)
      }))
      : () => chiselWidths(def).map((mm) => ({
        id: String(mm),
        name: `${mm} mm`,
        current: current && state.chiselWidthMm === mm,
        preview: { kind: 'chisel', key, widthMm: mm },
        apply: () => {
          if (!pick()) return false;
          const slider = $('rng-chisel-w');
          slider.value = mm;
          slider.dispatchEvent(new Event('input', { bubbles: true }));
          return true;
        }
      }));
    const widths = chiselWidths(def);
    const usual = widths.reduce((a, b) => (Math.abs(b - def.widthMm) < Math.abs(a - def.widthMm) ? b : a));
    return { id: key, name, note: subtitle, current, use, children: variants, preferred: String(usual) };
  });
}

function tailstockTools() {
  const pick = (key) => {
    // Choosing the mounted tool again would needlessly pull the tailstock back
    if (state.tailTool === key) { $('tail-chips').click(); return true; }
    return press('tail-chips', 'value', key);
  };
  const live = { id: 'live', name: 'Live Center', note: 'Supports the free end', use: CONFIG.ui.liveCenterUse, current: state.tailTool === 'live', apply: () => pick('live'), preview: { kind: 'center' } };
  return [live, ...Object.entries(CONFIG.tools.tailstockTools).map(([key, def]) => {
    const current = state.tailTool === key;
    const sizes = def.sizes ?? (def.diaMm ? [def.diaMm] : []);
    const node = { id: key, name: def.name, current, use: def.use };
    if (!sizes.length) return { ...node, apply: () => pick(key), preview: { kind: 'drill', bit: key } };
    node.preferred = String(state.drillDia[key] ?? def.diaMm);
    node.children = () => sizes.map((dia, i) => {
      const chosen = current && (state.drillDia[key] ?? def.diaMm) === dia;
      return {
        id: String(dia),
        name: def.labels?.[i] ?? `Ø${dia} mm`,
        current: chosen,
        preview: { kind: 'drill', bit: key, dia },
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
    const node = { id: type, name: def.name, current, use: def.use };
    if (type === 'gear') {
      node.children = () => def.modules.map((module) => ({
        id: String(module),
        name: `Module ${module}`,
        current: current && cutter.size.module === module,
        children: () => [1, 2, 3, 4, 5, 6, 7, 8].map((number) => ({
          id: String(number),
          name: `No. ${number}`,
          current: current && cutter.size.module === module && cutter.size.number === number,
          preview: { kind: 'live', type, size: { module, number } },
          apply: mount(type, { module, number })
        }))
      }));
    } else {
      node.children = () => def.sizes.map((size) => ({
        id: String(size),
        name: `Ø${size} mm`,
        current: current && cutter.size === size,
        preview: { kind: 'live', type, size },
        apply: mount(type, size)
      }));
    }
    node.preferred = String(type === 'gear' ? def.defaultSize.module : def.defaultSize);
    return node;
  });
  const none = { id: 'none', name: 'No live cutter', note: 'Back to turning', current: !cutter,
    preview: { kind: 'mounted', key: state.mountedTool, size: selectedSize() },
    apply: () => { removeLiveCutter(); return true; } };
  // Not a tool: a link to the flat and gear helper in the Controls section
  const helper = { id: 'helper', name: 'Flat and gear helper', note: 'Sizes, steps and a program', helper: openMillingHelper };
  return [...types, none, helper];
}

const categories = () => [
  { id: 'mounted', name: 'Mounted', note: 'Toolpost tools', current: !state.live.cutter && state.carvingMode === 'mounted', children: mountedTools },
  { id: 'live', name: 'Live tools', note: 'Mills, drills, gear cutter', current: !!state.live.cutter, children: liveTools },
  { id: 'manual', name: 'Hand tools', note: 'Chisels and sandpaper', current: state.carvingMode === 'manual', children: handheldTools },
  // The tailstock holds its own tool alongside either of the others
  { id: 'tailstock', name: 'Tailstock', note: 'Centre and drill bits', current: state.tailTool !== 'live', children: tailstockTools }
];

// ---- Last picks --------------------------------------------------------------
// Each is the ids from the category down to the tool, kept between visits
const RECENT = 'lathe-recent-tools';
let recent = [];
try {
  const stored = JSON.parse(localStorage.getItem(RECENT));
  recent = Array.isArray(stored) ? stored.filter(Array.isArray) : [];
} catch { recent = []; }

/** The nodes along a list of ids from the top, or null if one of them is gone. */
function nodesAt(ids) {
  let items = categories();
  const nodes = [];
  for (const id of ids) {
    const node = items.find((n) => n.id === id);
    if (!node) return null;
    nodes.push(node);
    items = node.children?.() ?? [];
  }
  return nodes;
}

function remember(ids) {
  const key = ids.join('/');
  // One more than shown: the tool in use is left out of the row
  recent = [ids, ...recent.filter((r) => r.join('/') !== key)].slice(0, CONFIG.ui.recentToolCount + 1);
  try { localStorage.setItem(RECENT, JSON.stringify(recent)); } catch { /* storage blocked */ }
}

/** The ids, from the category down, of the hand tool in use now (null for none, or "No live cutter"). */
function inUseIds() {
  const ids = [];
  let items = categories();
  for (let node = items.find((n) => n.current && n.id !== 'tailstock'); node; node = items.find((n) => n.current)) {
    ids.push(node.id);
    items = node.children?.() ?? [];
  }
  return ids.at(-1) === 'none' || !ids.length ? null : ids;
}

// ---- The Tools button --------------------------------------------------------
// Short name of the tool in use, such as "HSS 4", under the button's word
const SHORT = Object.fromEntries([...CONFIG.ui.mountedTools, ...CONFIG.ui.chisels].map((t) => [t.key, t.short]));
const toolNow = $('tool-now');

function toolLabel() {
  const cutter = state.live.cutter;
  if (cutter) {
    const size = cutter.size;
    return `Live ${typeof size === 'object' ? `M${size.module}` : `Ø${size}`}`;
  }
  if (state.carvingMode === 'manual') return SHORT[state.manualChisel] ?? '';
  const size = selectedSize(state.mountedTool);
  // A knurl's size is a pattern code, not a number to show
  const shown = size === undefined || toolDefinition(state.mountedTool).knurl ? '' : ` ${size}`;
  return `${SHORT[state.mountedTool] ?? ''}${shown}`.trim();
}

export function updateToolButton() {
  const text = toolLabel();
  if (toolNow.textContent !== text) toolNow.textContent = text;
  toolNow.hidden = !text;
}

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
const recentRow = el('div', 'tp-recent');
const list = el('div', 'tp-list');
const previous = el('button', 'tp-step tp-prev', '‹');
previous.setAttribute('aria-label', 'Preview the previous one');
const next = el('button', 'tp-step tp-next', '›');
next.setAttribute('aria-label', 'Preview the next one');
previewStage.append(previous, next);

const body = el('div', 'tp-body');
body.append(previewElement, list);
dialog.append(head, crumbs, using, recentRow, body);
document.body.appendChild(dialog);

// ---- Preview -----------------------------------------------------------------
let shown = { items: [], index: 0, prefix: '' };

/** The leaf that stands for a node: the one in use, else its usual size. use: the line about the tool. */
function leafOf(node) {
  const names = [node.name];
  let use = node.use;
  while (node.children) {
    const kids = node.children();
    node = kids.find((c) => c.current) ?? kids.find((c) => c.id === node.preferred) ?? kids[0];
    names.push(node.name);
    use = node.use ?? use;
  }
  return { preview: node.preview, names, use };
}

/** Previews item `index` of the list (without choosing it). */
function peek(index) {
  const { items, prefix } = shown;
  shown.index = (index + items.length) % items.length;
  const { preview, names, use } = leafOf(items[shown.index]);
  if (preview) showPreview(preview, `${prefix}${names.join(' ')}`, use);
  [...list.children].forEach((card, i) => card.classList.toggle('tp-previewed', i === shown.index));
}

previous.addEventListener('click', () => peek(shown.index - 1));
next.addEventListener('click', () => peek(shown.index + 1));
dialog.addEventListener('close', closePreview);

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

  // The last tools picked, at the top level only
  const inUse = inUseIds()?.join('/');
  const picks = path.length ? [] : recent
    .filter((ids) => ids.join('/') !== inUse)
    .map((ids) => ({ ids, nodes: nodesAt(ids) }))
    .filter((p) => p.nodes)
    .slice(0, CONFIG.ui.recentToolCount);
  recentRow.hidden = !picks.length;
  recentRow.replaceChildren(el('span', '', 'Recent:'), ...picks.map(({ ids, nodes }) => {
    const button = el('button', 'tp-recent-item', nodes.slice(1).map((n) => n.name).join(' '));
    button.type = 'button';
    button.addEventListener('click', () => pickLeaf(nodes.at(-1), ids));
    return button;
  }));

  const sizes = path.length >= 2;
  list.className = sizes ? 'tp-list tp-sizes' : 'tp-list';
  list.replaceChildren(...items.map((node, index) => {
    const card = el('button', 'tp-item' + (node.current ? ' active' : ''));
    card.dataset.id = node.id;
    if (node.current) card.setAttribute('aria-current', 'true');
    const text = el('span', 'tp-text');
    text.append(el('strong', '', node.name));
    if (node.note) text.append(el('small', '', node.note));
    card.append(text);
    if (node.children) card.append(el('span', 'tp-more', '›'));
    card.addEventListener('click', () => choose(node));
    // Pointing at or tabbing to a card previews it; a tap still chooses at once
    if (path.length) {
      card.addEventListener('focus', () => peek(index));
      card.addEventListener('pointerenter', (e) => { if (e.pointerType === 'mouse') peek(index); });
    }
    return card;
  }));

  // Set before a card takes the focus below, which previews it
  shown = { items, index: 0, prefix: path.length > 1 ? `${trail.slice(1).map((n) => n.name).join(' ')} ` : '' };

  list.scrollTop = 0;
  const focus = [...list.children].find((c) => c.dataset.id === focusId)
    ?? list.querySelector('.active') ?? list.firstElementChild;
  focus?.focus({ preventScroll: true });
  focus?.scrollIntoView({ block: 'nearest' });

  previous.hidden = next.hidden = !path.length;
  if (path.length) {
    peek(Math.max(0, items.findIndex((c) => c.id === focus?.dataset.id)));
  } else {
    // Nothing opened yet: what is in the post (or in hand) now
    const now = items.find((c) => c.id === (state.live.cutter ? 'live' : state.carvingMode));
    const { preview, names, use } = leafOf(now);
    showPreview(preview, names.slice(1).join(' '), use);
  }
}

function goTo(depth) {
  const from = path[depth];
  path = path.slice(0, depth);
  render(from);
}

function choose(node) {
  if (node.helper) {
    dialog.close();
    node.helper();
    return;
  }
  if (node.children) {
    path.push(node.id);
    render();
    return;
  }
  pickLeaf(node, [...path, node.id]);
}

/** Uses the tool at the end of `ids`, then closes the picker. */
function pickLeaf(node, ids) {
  const category = ids[0];
  dialog.close();
  const outgoing = inUseIds();      // so one tap takes the last tool back
  if (!node.apply()) return notify(`${node.name} is not available`);
  if (outgoing) remember(outgoing);
  remember(ids);
  const chosen = selection(category);
  $('btn-tool-picker')?.setAttribute('title', `Tools: ${chosen}`);
  updateToolButton();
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
  body.prepend(previewElement);   // the design dialog may have taken it
  dialog.showModal();
  render();
});
updateToolButton();
