// The bar above the menu in Hand Tools mode: tool, width or grit, depth, Undo.
// It holds no state: it shows state.js and works the drawer's own controls.
// It also keeps the hand tool choices between visits, whichever control made them.
import { CONFIG } from '../config.js';
import { state } from '../state.js';
import { keepSetting, leaving } from '../project/keep.js';
import { openDialog } from './widget-dialog.js';
import { peekTop } from './drawer.js';

const $ = (id) => document.getElementById(id);
const text = CONFIG.ui.text.handBar;
const tools = Object.fromEntries(CONFIG.ui.chisels.map((t) => [t.key, t]));
const drawer = $('drawer');

const bar = document.body.appendChild(document.createElement('div'));
bar.id = 'hand-bar';
bar.hidden = true;
bar.setAttribute('role', 'toolbar');
const use = bar.appendChild(document.createElement('p'));

function button(id, tap) {
  const node = bar.appendChild(document.createElement('button'));
  node.type = 'button';
  node.id = id;
  node.addEventListener('click', tap);
  const label = node.appendChild(document.createElement('span'));
  const value = node.appendChild(document.createElement('b'));
  return (name, shown) => {
    if (label.textContent !== name) label.textContent = name;
    if (value.textContent !== shown) value.textContent = shown;
    return node;
  };
}

/** A dialog slider that drives a drawer slider. */
// The shape guide's button sits beside the tool's line
{
  const chip = document.querySelector('.sg-chip');
  if (chip) $('hand-bar').querySelector('p').after(chip);
}

function openSlider(title, id) {
  const input = $(id);
  openDialog(title, () => [{ title, slider: {
    min: input.min, max: input.max, step: input.step, value: input.value, unit: ' mm',
    input: (v) => { input.value = v; input.dispatchEvent(new Event('input')); }
  } }]);
}

const abrasive = () => !!CONFIG.tools.manualTools[state.manualChisel].abrasive;

const showTool = button('hand-tool', () => $('btn-tool-picker').click());
const showSize = button('hand-size', () => {
  if (!abrasive()) return openSlider(text.width, 'rng-chisel-w');
  openDialog(text.grit, () => [{ items: [...$('grit-chips').children].map((chip) => ({
    label: chip.textContent, on: chip.classList.contains('active'), press: () => chip.click(), close: true
  })) }]);
});
const showDepth = button('hand-depth', () => openSlider(text.depth, 'rng-chisel-d'));
const showUndo = button('hand-undo', () => $('btn-undo').click());

const chosen = () => ({
  chisel: state.manualChisel, chiselSize: state.chiselSize, chiselDepthMm: state.chiselDepthMm,
  grit: state.grit, handCut: state.handCut
});
const last = Object.fromEntries(Object.entries(chosen()).map(([k, v]) => [k, JSON.stringify(v)]));
function keepChoices() {
  if (leaving.resetting) return;
  for (const [key, value] of Object.entries(chosen())) {
    const now = JSON.stringify(value);
    if (now === last[key]) continue;
    last[key] = now;
    keepSetting(key, value);
  }
}

/** Sits above the menu button (and above the view buttons where those are along the bottom), or left of an open side drawer. */
function place(panel, sidePanel, open) {
  const w = window.innerWidth;
  const h = window.innerHeight;
  let bottom = sidePanel ? 6 : Math.max(6, h - peekTop() + 4);
  const floating = $('float-bar').getBoundingClientRect();
  if (floating.top > h / 2 && floating.width > floating.height) bottom = Math.max(bottom, h - floating.top + 6);
  const side = $('side-bar').getBoundingClientRect();
  const right = open && sidePanel ? panel.left - 6 : side.width && side.left > w / 2 ? side.left - 6 : w - 8;
  // On its side a phone has the view buttons in a column down the left edge: start to their right
  const column = floating.height > floating.width && floating.bottom > h - bottom - bar.offsetHeight;
  const left = column ? floating.right + 6 : 8;
  bar.style.left = `${Math.round(left)}px`;
  bar.style.bottom = `max(calc(6px + var(--safe-bottom)), ${Math.round(bottom)}px)`;
  bar.style.width = `${Math.round(Math.min(440, right - left))}px`;
}

/** Call once per frame, before the widgets. */
export function updateHandBar() {
  keepChoices();
  const panel = drawer.getBoundingClientRect();   // closed, it is off the right edge, still this wide
  const sidePanel = panel.width < window.innerWidth * 0.6;
  const open = !document.body.classList.contains('drawer-hidden');
  // A full-width drawer would cover the bar; a drawer on the right leaves the bar on its left
  const covered = open && !sidePanel;
  const body = document.body.classList;
  bar.hidden = state.carvingMode !== 'manual' || state.measuring || covered || body.contains('gc-runview');
  if (bar.hidden) return;

  const tool = tools[state.manualChisel];
  if (use.textContent !== tool.for) use.textContent = tool.for;
  showTool('', tool.name);
  if (abrasive()) showSize(text.grit, $('grit-chips').querySelector('.active')?.textContent ?? state.grit);
  else showSize(text.width, `${state.chiselWidthMm} mm`);
  const cuts = !abrasive() && !CONFIG.tools.manualTools[state.manualChisel].texture;
  showDepth(text.depth, cuts ? `${state.chiselDepthMm} mm` : '–').disabled = !cuts;
  showUndo('↶', text.undo).disabled = $('btn-undo').disabled;
  place(panel, sidePanel, open);
}
