// Movable on-screen controls: square dials, levers and buttons. They rest on
// top of the drawer. Tap or drag to use one, hold it for its settings, drag its
// label to move it. The widget menu turns each on or off; a control with a
// widget that is on is left out of the drawer. Mounted, handheld and tailstock
// work each keep their own set and positions. Settings: config/ui.json "widgets".
import { CONFIG } from '../config.js';
import { state, dro } from '../state.js';
import { nudge, setRpm } from './panels.js';
import { stopFeed } from '../sim/feed.js';
import { notify } from './toast.js';
import { openDialog } from './widget-dialog.js';

const cfg = CONFIG.ui.widgets;
const { minRpm, maxRpm } = CONFIG.physics.spindle;
const root = document.getElementById('widgets');
const sheet = document.getElementById('bottom-sheet');
const sideBar = document.getElementById('side-bar');
const $ = (id) => document.getElementById(id);

const load = (key) => {
  try { return JSON.parse(localStorage.getItem(key)) ?? {}; } catch { return {}; }
};
const save = (key, value) => {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* storage blocked */ }
};
const POSITIONS = 'lathe-widget-positions';
const SWITCHES = 'lathe-widgets-on';
const ENVS = { mounted: 'Mounted', handheld: 'Handheld', tailstock: 'Tailstock' };
const moved = load(POSITIONS);    // env -> id -> { x, rise }: left edge, height above the drawer
const switches = load(SWITCHES);  // env -> id -> true/false, only where the user chose
for (const env in ENVS) {
  moved[env] ??= {};
  switches[env] ??= {};
}

const items = new Map(cfg.items.map((item) => [item.id, item]));
/** An item is offered where "on" names the environment; the value is its default. */
const offered = (id, env) => items.get(id)?.on[env] !== undefined;
const isOn = (id, env) => offered(id, env) && (switches[env][id] ?? items.get(id).on[env]);

// Which work the user is doing: the last tool they picked decides
let drilling = state.tailTool !== 'live';
const environment = () => {
  if (drilling && state.tailTool !== 'live') return 'tailstock';
  return state.carvingMode === 'manual' ? 'handheld' : 'mounted';
};
for (const [id, value] of [['tail-chips', true], ['bit-chips', true], ['mounted-tool-grid', false],
  ['tool-size-chips', false], ['btn-mode-mounted', false], ['btn-mode-manual', false]]) {
  $(id).addEventListener('click', () => { drilling = value; });
}
let env = environment();

let baseline = 0;               // screen y the bottom row stands on
const widgets = [];
const running = () => state.powerOn && !state.estop;
const dialogOpen = () => !!document.querySelector('dialog[open]');

function el(parent, tag, className, text) {
  const node = parent.appendChild(document.createElement(tag));
  node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

/**
 * A movable box. opts: cols/rows in widget units,
 * moving (blocked during E-stop), control (element that is operated),
 * drag(event, grab), tap(event), settings() for the hold modal.
 */
function createWidget(id, kind, opts) {
  const box = el(root, 'div', `widget ${kind}`);
  box.id = id;
  const widget = { id, box, cols: 1, rows: 1, ...opts };
  widgets.push(widget);
  widget.label = el(box, 'div', 'w-label');

  let grab = null;
  const end = () => {
    if (grab) clearTimeout(grab.timer);
    grab = null;
  };
  const showSettings = () => {
    openDialog(items.get(id).label, () => [
      ...(widget.settings?.() ?? []),
      { title: 'Widget', items: [
        { label: 'Put back in place', press: () => { delete moved[env][id]; save(POSITIONS, moved); }, close: true },
        { label: 'Hide widget', press: () => setOn(id, env, false), close: true }
      ] }
    ]);
  };
  box.addEventListener('contextmenu', (e) => e.preventDefault());
  box.addEventListener('pointerdown', (e) => {
    if (grab || dialogOpen()) return;
    box.setPointerCapture(e.pointerId);
    const r = box.getBoundingClientRect();
    const onControl = !!widget.control && widget.control.contains(e.target);
    grab = {
      id: e.pointerId, onControl, moved: false, held: false, rest: 0,
      x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY,
      dx: e.clientX - r.left, dy: e.clientY - r.top
    };
    const mine = grab;
    mine.timer = setTimeout(() => {
      if (grab !== mine || mine.moved) return;
      mine.held = true;
      showSettings();
    }, cfg.longPressMs);
  });
  box.addEventListener('pointermove', (e) => {
    if (!grab || e.pointerId !== grab.id || grab.held) return;
    if (!grab.moved) {
      if (Math.hypot(e.clientX - grab.x0, e.clientY - grab.y0) < cfg.moveSlopPx) return;
      grab.moved = true;
      clearTimeout(grab.timer);
    }
    if (!grab.onControl) {
      moved[env][id] = { x: e.clientX - grab.dx, rise: baseline - (e.clientY - grab.dy + box.offsetHeight) };
      updateWidgets();
    } else if (dialogOpen() || (widget.moving && state.estop)) {
      end();
      return;
    } else {
      widget.drag?.(e, grab);
    }
    if (grab) { grab.x = e.clientX; grab.y = e.clientY; }
  });
  box.addEventListener('pointerup', (e) => {
    if (grab?.id !== e.pointerId) return;
    const { held, moved: dragged, onControl } = grab;
    end();
    if (dragged && !onControl) save(POSITIONS, moved);
    if (!held && !dragged && onControl && !dialogOpen() && !(widget.moving && state.estop)) widget.tap?.(e);
  });
  box.addEventListener('pointercancel', end);
  return widget;
}

// ---- Dials ----------------------------------------------------------------

const SVG = 'http://www.w3.org/2000/svg';
function svg(parent, tag, attrs, text) {
  const node = parent.appendChild(document.createElementNS(SVG, tag));
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  if (text !== undefined) node.textContent = text;
  return node;
}

/** A graduated collar: 100 marks, numbered every 10, under a fixed index. */
function dialFace(parent) {
  const face = svg(parent, 'svg', { viewBox: '-50 -50 100 100', class: 'w-control w-face' });
  svg(face, 'circle', { r: 49, class: 'rim' });
  const scale = svg(face, 'g', {});
  for (let n = 0; n < 100; n++) {
    const long = n % 10 === 0 ? 10 : n % 5 === 0 ? 8 : 5;
    // Numbers run anticlockwise, so turning the scale clockwise reads upwards
    svg(scale, 'line', { x1: 0, y1: -47, x2: 0, y2: -47 + long, transform: `rotate(${-n * 3.6})` });
    if (n % 10 === 0) svg(scale, 'text', { y: -28, transform: `rotate(${-n * 3.6})` }, n);
  }
  svg(face, 'circle', { r: 21, class: 'hub' });
  svg(face, 'path', { d: 'M -5 -50 L 5 -50 L 0 -39 Z', class: 'index' });
  const value = svg(face, 'text', { y: 1, class: 'value' });
  const unit = svg(face, 'text', { y: 12, class: 'unit' });
  return { face, scale, value, unit };
}

/**
 * vertical: swipe up/down, otherwise left/right; up and right count as more.
 * turn(clicks, step) does the work, read() gives the number on the dial.
 */
function createDial(id, opts) {
  const { vertical, steps, start, turn } = opts;
  let step = start;
  const widget = createWidget(id, 'dial', {
    ...opts,
    moving: true,
    drag(e, grab) {
      grab.rest += vertical ? grab.y - e.clientY : e.clientX - grab.x;
      const clicks = Math.trunc(grab.rest / cfg.pxPerStep);
      if (!clicks) return;
      grab.rest -= clicks * cfg.pxPerStep;
      turn(clicks, step);
    },
    settings: () => [
      { title: opts.stepTitle ?? 'Step per click (mm)', items: steps.map((value) => ({
        label: String(value), on: value === step, press: () => { step = value; }, close: true
      })) },
      ...(opts.more?.() ?? [])
    ]
  });
  const dial = dialFace(widget.box);
  widget.control = dial.face;
  widget.refresh = () => {
    const n = opts.read();
    setText(widget.label, `⠿ ${opts.name()} ${vertical ? '↕' : '↔'}`);
    setText(dial.value, opts.format(n));
    setText(dial.unit, `×${step}`);
    const turnDeg = `rotate(${(((n / step) * 3.6) % 360).toFixed(1)})`;
    if (dial.scale.getAttribute('transform') !== turnDeg) dial.scale.setAttribute('transform', turnDeg);
  };
  return widget;
}

/** Moves a carriage or tailstock axis by hand. */
function move(key, cm) {
  if (state.threading.engaged && key === 'carriageX') return notify('Disengage the half-nut first');
  // A hand move takes over from power feed on the same axis
  if (state.feed.dir && key === (state.feed.axis === 'z' ? 'carriageX' : 'carriageZ')) stopFeed('Feed stopped');
  nudge(key, cm);
}
const press = (id) => () => $(id).click();
const xScale = () => (dro.diameterMode ? 20 : 10);

createDial('w-position', {
  vertical: false, steps: cfg.stepsMm, start: cfg.defaultStepMm,
  name: () => 'Z', read: () => (state.carriageX - dro.zeroZ) * 10, format: (n) => n.toFixed(2),
  turn: (clicks, mm) => move('carriageX', (clicks * mm) / 10),
  more: () => [{ title: 'Readout', items: [{ label: 'Zero Z here', press: press('btn-zero-z'), close: true }] }]
});
createDial('w-diameter', {
  vertical: true, steps: cfg.stepsMm, start: cfg.defaultStepMm,
  name: () => (dro.diameterMode ? 'Ø' : 'R'), read: () => (state.carriageZ - dro.zeroX) * xScale(), format: (n) => n.toFixed(2),
  // A diameter step moves the tool by half as far as the number says
  turn: (clicks, mm) => move('carriageZ', (clicks * mm) / xScale()),
  more: () => [{ title: 'Readout', items: [
    { label: 'Diameter Ø', on: dro.diameterMode, press: () => { if (!dro.diameterMode) $('btn-dro-mode').click(); } },
    { label: 'Radius R', on: !dro.diameterMode, press: () => { if (dro.diameterMode) $('btn-dro-mode').click(); } },
    { label: 'Zero X here', press: press('btn-zero-x'), close: true }
  ] }]
});

const swivelSlider = $('rng-compound');
function swivelTo(deg) {
  swivelSlider.value = deg;                    // the slider clamps to its limits
  swivelSlider.dispatchEvent(new Event('input'));
}
createDial('w-swivel', {
  vertical: false, steps: cfg.swivelStepsDeg, start: cfg.swivelStepsDeg[0],
  stepTitle: 'Step per click (degrees)',
  name: () => '∠', read: () => state.compoundAngle, format: (n) => `${n}°`,
  turn: (clicks, deg) => swivelTo(state.compoundAngle + clicks * deg),
  more: () => [{ title: 'Angle', items: [{ label: 'Set 0°', press: () => swivelTo(0), close: true }] }]
});
createDial('w-quill', {
  vertical: false, steps: cfg.stepsMm, start: cfg.defaultStepMm === 0.1 ? 1 : cfg.defaultStepMm,
  name: () => 'Quill', read: () => state.quillExt * 10, format: (n) => n.toFixed(1),
  turn: (clicks, mm) => move('quillExt', (clicks * mm) / 10)
});
createDial('w-tailstock', {
  vertical: false, steps: cfg.stepsMm, start: 1,
  // Distance of the tailstock from the chuck end of its travel
  name: () => 'Tail', read: () => state.tailstockSlide * 10, format: (n) => n.toFixed(1),
  turn: (clicks, mm) => move('tailstockSlide', (clicks * mm) / 10)
});

// ---- Levers ---------------------------------------------------------------

function createLever(id, opts) {
  const widget = createWidget(id, 'lever', { cols: 0.5, ...opts });
  const track = el(widget.box, 'div', 'w-control w-track');
  const knob = el(track, 'div', 'w-knob');
  const readout = el(widget.box, 'div', 'w-value');
  widget.control = track;
  /** 0 at the bottom of the track, 1 at the top. */
  widget.at = (e) => {
    const r = track.getBoundingClientRect();
    const pad = knob.offsetHeight / 2;
    return 1 - Math.min(1, Math.max(0, (e.clientY - r.top - pad) / (r.height - 2 * pad)));
  };
  widget.show = (at, text) => {
    setStyle(knob, '--at', at.toFixed(3));
    setText(readout, text);
  };
  return widget;
}

const spindleSettings = () => [
  { title: 'Direction', items: [{ label: $('btn-dir').textContent, press: press('btn-dir') }] },
  { title: 'Gear', items: [{ label: $('btn-gear').textContent, press: press('btn-gear') }] },
  { title: 'Coolant', items: [{ label: $('btn-coolant').textContent, press: press('btn-coolant') }] }
];

const speed = createLever('w-speed', {
  settings: () => [
    { title: 'Speed (RPM)', items: cfg.speedPresetsRpm.map((rpm) => ({
      label: String(rpm), on: state.targetRPM === rpm, press: () => setRpm(rpm), close: true
    })) },
    ...spindleSettings()
  ]
});
speed.drag = speed.tap = (e) => setRpm(minRpm + speed.at(e) * (maxRpm - minRpm));
speed.refresh = () => {
  setText(speed.label, '⠿ RPM');
  speed.show((state.targetRPM - minRpm) / (maxRpm - minRpm), String(state.targetRPM));
};

const feed = createLever('w-feed', {
  moving: true,
  settings: () => [
    { title: 'Axis', items: [{ label: $('btn-feed-axis').textContent, press: press('btn-feed-axis') }] },
    { title: 'Feed rate (mm per turn)', items: [...document.querySelectorAll('#feed-chips .chip')].map((chip) => ({
      label: chip.textContent, on: chip.classList.contains('active'), press: () => chip.click()
    })) }
  ]
});
// Three positions: it stays where it is put, like the lever on a real lathe
feed.drag = feed.tap = (e) => {
  const at = feed.at(e);
  const dir = at > 0.67 ? 1 : at < 0.33 ? -1 : 0;
  if (dir !== state.feed.dir) document.querySelector(`[data-feed="${dir}"]`).click();
};
feed.refresh = () => {
  const z = state.feed.axis === 'z';
  setText(feed.label, `⠿ Feed ${z ? 'Z' : 'X'}`);
  const names = z ? ['◀ Left', 'Stop', 'Right ▶'] : ['▲ In', 'Stop', '▼ Out'];
  feed.show((state.feed.dir + 1) / 2, names[state.feed.dir + 1]);
};

/** A lever that drives one of the drawer sliders. */
function createSliderLever(id, slider, name, format) {
  const input = $(slider);
  const lever = createLever(id);
  lever.drag = lever.tap = (e) => {
    const min = Number(input.min);
    input.value = min + lever.at(e) * (Number(input.max) - min);   // snaps to the slider step
    input.dispatchEvent(new Event('input'));
  };
  lever.refresh = () => {
    const min = Number(input.min);
    setText(lever.label, `⠿ ${name}`);
    lever.show((Number(input.value) - min) / (Number(input.max) - min), format(Number(input.value)));
  };
}
createSliderLever('w-depth', 'rng-chisel-d', 'Depth', (mm) => mm.toFixed(2));
createSliderLever('w-width', 'rng-chisel-w', 'Width', (mm) => `${mm}`);

// ---- Buttons --------------------------------------------------------------

const power = createWidget('w-power', 'button', { cols: 0.5, rows: 0.5, settings: spindleSettings });
power.control = el(power.box, 'div', 'w-control w-push');
power.tap = press('btn-power');
power.refresh = () => {
  setText(power.label, '⠿');
  setText(power.control, running() ? 'ON' : 'OFF');
  power.box.classList.toggle('lit', running());
};

// ---- Switching and the menu -------------------------------------------------

/** Leaves a control out of the drawer while its widget is on. */
function syncDrawer() {
  for (const node of document.querySelectorAll('[data-widget]')) {
    node.classList.toggle('in-widget', isOn(node.dataset.widget, env));
  }
}

function setOn(id, where, on) {
  switches[where][id] = on;
  save(SWITCHES, switches);
  syncDrawer();
}

function resetPositions(where) {
  moved[where] = {};
  save(POSITIONS, moved);
}

export function openWidgetMenu() {
  let tab = env;
  openDialog('Widgets', () => {
    const list = cfg.items.filter((item) => offered(item.id, tab));
    return [
      { title: 'Setup for', items: Object.entries(ENVS).map(([key, label]) => ({
        label, on: tab === key, press: () => { tab = key; }
      })) },
      { title: 'Press and hold a widget for its settings.', list: true, items: list.map((item) => ({
        label: item.label, on: isOn(item.id, tab), press: () => setOn(item.id, tab, !isOn(item.id, tab))
      })) },
      { items: [
        { label: 'Hide all', press: () => list.forEach((item) => setOn(item.id, tab, false)) },
        { label: 'Defaults', press: () => { switches[tab] = {}; save(SWITCHES, switches); syncDrawer(); } },
        { label: 'Reset positions', press: () => resetPositions(tab) }
      ] }
    ];
  });
}

$('btn-reset-widgets').addEventListener('click', () => {
  for (const where in ENVS) resetPositions(where);
  notify('Widgets are back in their places');
});
syncDrawer();

// ---- Layout -----------------------------------------------------------------

const setText = (node, text) => { if (node.textContent !== text) node.textContent = text; };
const setStyle = (node, name, value) => {
  if (node.style.getPropertyValue(name) !== value) node.style.setProperty(name, value);
};

/** Default places: left to right along the bottom, then in rows above. */
function defaults(shown, size, width) {
  const gap = 6;
  const places = {};
  let x = gap;
  let rise = 0;
  let tallest = 0;
  for (const widget of shown) {
    const w = widget.cols * size;
    if (x > gap && x + w > width) {
      x = gap;
      rise += tallest + gap;
      tallest = 0;
    }
    places[widget.id] = { x, rise };
    x += w + gap;
    tallest = Math.max(tallest, widget.rows * size);
  }
  return places;
}

/** Call once per frame: the widgets follow the drawer, also while it slides. */
export function updateWidgets() {
  if (env !== environment()) {
    env = environment();
    syncDrawer();
    notify(`${ENVS[env]} widgets`);
  }
  const drawerHidden = document.body.classList.contains('drawer-hidden');
  root.hidden = !drawerHidden && sheet.classList.contains('snap-full');
  if (root.hidden) return;

  const w = window.innerWidth;
  const h = window.innerHeight;
  const drawer = sheet.getBoundingClientRect();
  const sidePanel = drawer.width < w * 0.6;      // wide screens: the drawer is on the right
  baseline = sidePanel ? h - 18 : Math.min(drawer.top, h - 10) - 2;

  const usable = sideBar.getBoundingClientRect().left - 6;
  const size = Math.round(Math.min(cfg.maxSizePx, Math.max(cfg.minSizePx, (usable - 24) / 2.5)));
  setStyle(root, '--s', `${size}px`);

  const shown = [];
  for (const widget of widgets) {
    const visible = isOn(widget.id, env);
    widget.box.hidden = !visible;
    widget.box.classList.toggle('blocked', !!widget.moving && state.estop);
    if (!visible) continue;
    widget.refresh();
    shown.push(widget);
  }
  // Screen order follows the settings file
  const order = cfg.items.map((item) => item.id);
  shown.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
  const places = defaults(shown, size, usable);
  for (const widget of shown) {
    const { x, rise } = moved[env][widget.id] ?? places[widget.id];
    const height = widget.rows * size;
    const left = Math.min(Math.max(4, x), w - widget.cols * size - 4);
    const top = Math.min(Math.max(64, baseline - rise - height), h - height - 4);
    setStyle(widget.box, 'left', `${Math.round(left)}px`);
    setStyle(widget.box, 'top', `${Math.round(top)}px`);
  }
}
