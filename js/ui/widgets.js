// Movable on-screen controls: square dials, levers and buttons. They rest on
// top of the drawer. Tap or drag to use one, hold it for its settings. To move
// one, choose "Reposition" there; it snaps to the widgets near it. The widget menu turns each on or off; a control with a
// widget that is on is left out of the drawer. Mounted, handheld and tailstock
// work each keep their own set and positions. Settings: config/ui.json "widgets".
import { CONFIG } from '../config.js';
import { state, dro } from '../state.js';
import { nudge, setRpm, moveAlong, toolAxis, recRpmFraction, rpmOutOfRec } from './panels.js';
import { stopFeed } from '../sim/feed.js';
import {
  setCLock, indexBy, zeroC, cDisplayAngle, setLiveMotor, setLiveRpm, setDivide, indexNext, millingStatus, millFeedMmPerMin
} from '../sim/live.js';
import { notify } from './toast.js';
import { openDialog } from './widget-dialog.js';
import { peekTop, openDrawer } from './drawer.js';

const cfg = CONFIG.ui.widgets;
const { minRpm, maxRpm } = CONFIG.physics.spindle;
const LIVE_RPM = CONFIG.physics.milling.rpm;
const root = document.getElementById('widgets');
const loadMeter = document.getElementById('load-meter');   // lowest part of the top bar
const GAP = 4;
const SIDEWAYS = '(orientation: landscape) and (max-height: 500px) and (min-width: 560px) and (max-width: 1000px)';
const drawerPanel = document.getElementById('drawer');
const sideBar = document.getElementById('side-bar');
const $ = (id) => document.getElementById(id);

const obj = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
const load = (key) => {
  try { return obj(JSON.parse(localStorage.getItem(key))); } catch { return {}; }
};
const save = (key, value) => {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* storage blocked */ }
};
const POSITIONS = 'lathe-widget-positions';
const SWITCHES = 'lathe-widgets-on';
const TIP = 'lathe-widget-tip';   // the hold-for-settings tip, shown once
const ENVS = { mounted: 'Mounted', handheld: 'Handheld', tailstock: 'Tailstock', milling: 'Milling', program: 'Program' };
const moved = load(POSITIONS);    // env -> id -> { x, rise }: left edge, height above the drawer
const switches = load(SWITCHES);  // env -> id -> true/false, only where the user chose
for (const env in ENVS) {
  moved[env] = obj(moved[env]);
  switches[env] = obj(switches[env]);
}
let tipSeen = load(TIP).seen === true;
// Phones and short screens: the G-code tab's full height, and fewer widgets start on
const smallScreen = () => window.innerWidth < 820 || window.innerHeight <= 500;

// Layouts saved before the phone defaults keep the widgets they had
const PHONE_DEFAULTS = 'lathe-widgets-phone';
if (!load(PHONE_DEFAULTS).done) {
  const stored = (key) => { try { return localStorage.getItem(key) !== null; } catch { return false; } };
  if (['lathe-widget-positions', SWITCHES, 'lathe-widget-sizes', 'lathe-widgets-locked', 'lathe-widgets-pinned'].some(stored)) {
    for (const [env, ids] of Object.entries(cfg.offOnSmallScreen)) {
      for (const id of ids) switches[env][id] ??= true;
    }
    save(SWITCHES, switches);
  }
  save(PHONE_DEFAULTS, { done: true });
}

// env -> { all, <id> }: size as a factor. A widget's own size beats "all".
const SIZES = 'lathe-widget-sizes';
const sizes = load(SIZES);
for (const env in ENVS) sizes[env] = obj(sizes[env]);
const clampScale = (k) => Math.min(cfg.maxScale, Math.max(cfg.minScale, Number(k) || 1));
const scaleOf = (id, env) => clampScale(sizes[env][id] ?? sizes[env].all ?? 1);
const sizeSlider = (value, set) => ({
  slider: { min: cfg.minScale * 100, max: cfg.maxScale * 100, step: 5, value: Math.round(value * 100),
    input: (percent) => { set(percent / 100); save(SIZES, sizes); } }
});

const LOCK = 'lathe-widgets-locked';
let locked = load(LOCK).on === true;
// While locked, "env orientation" -> id -> { x, rise } holds widgets the user never dragged
const PINS = 'lathe-widgets-pinned';
let pins = load(PINS);
const spot = (p) => (Number.isFinite(p?.x) && Number.isFinite(p?.rise) ? p : null);

const items = new Map(cfg.items.map((item) => [item.id, item]));
/** An item is offered where "on" names the environment; the value is its default. */
const offered = (id, env) => items.get(id)?.on[env] !== undefined;
const defaultOn = (id, env) => items.get(id).on[env] && !(smallScreen() && cfg.offOnSmallScreen[env]?.includes(id));
let hiddenAll = false;            // the Hide button: this visit only, the saved choices stay
const isOn = (id, env) => !hiddenAll && offered(id, env) && (switches[env][id] ?? defaultOn(id, env));

// Which work the user is doing: the last tool they picked decides
let drilling = state.tailTool !== 'live';
let programMode = () => false;     // true while a G-code program is in use
export function setProgramMode(test) { programMode = test; }
let lastCutter = null;
const environment = () => {
  // Mounting a live cutter counts as picking a tool
  const cutter = state.live.cutter;
  if (cutter !== lastCutter) {
    lastCutter = cutter;
    if (cutter) drilling = false;
  }
  if (programMode()) return 'program';
  if (drilling && state.tailTool !== 'live') return 'tailstock';
  if (cutter) return 'milling';
  return state.carvingMode === 'manual' ? 'handheld' : 'mounted';
};
for (const [id, value] of [['tail-chips', true], ['bit-chips', true], ['mounted-tool-grid', false],
  ['tool-size-chips', false], ['manual-tool-grid', false], ['grit-chips', false], ['btn-mode-mounted', false], ['btn-mode-manual', false]]) {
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
export function createWidget(id, kind, opts) {
  const box = el(root, 'div', `widget ${kind}`);
  box.id = id;
  const widget = { id, box, cols: 1, rows: 1, active: false, touched: 0, ...opts };
  widgets.push(widget);
  widget.label = el(box, 'div', 'w-label');

  let grab = null;
  const end = () => {
    if (grab) clearTimeout(grab.timer);
    grab = null;
    widget.active = false;
    widget.touched = performance.now();
  };
  const showSettings = () => {
    openDialog(items.get(id).label, () => [
      ...(widget.settings?.() ?? []),
      { title: 'Size (%)', ...sizeSlider(scaleOf(id, env), (k) => { sizes[env][id] = k; }) },
      { title: 'Widget', items: [
        ...(locked ? [] : [{ label: 'Reposition', press: () => startReposition(widget), close: true }]),
        ...(locked ? [] : [{ label: 'Put back in place', press: () => { delete moved[env][id]; save(POSITIONS, moved); }, close: true }]),
        { label: 'Hide widget', press: () => setOn(id, env, false), close: true }
      ] }
    ]);
  };
  box.addEventListener('contextmenu', (e) => e.preventDefault());
  box.addEventListener('pointerdown', (e) => {
    if (grab || dialogOpen() || (placing && placing !== widget)) return;
    box.setPointerCapture(e.pointerId);
    widget.active = true;
    const r = box.getBoundingClientRect();
    const onControl = placing !== widget && !!widget.control && (widget.control.contains(e.target) || !!widget.tapArea?.contains(e.target));
    grab = {
      id: e.pointerId, onControl, on: e.target, moved: false, held: false, rest: 0,
      x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY,
      dx: e.clientX - r.left, dy: e.clientY - r.top
    };
    if (placing === widget) return;
    const mine = grab;
    mine.timer = setTimeout(() => {
      if (grab !== mine || mine.moved || dialogOpen() || box.hidden) return;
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
      if (placing === widget) place(widget, e.clientX - grab.dx, e.clientY - grab.dy);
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
    const { held, moved: dragged, onControl, on } = grab;
    end();
    if (placing === widget) {
      showGuides();
      save(POSITIONS, moved);
      return;
    }
    if (!held && !tipSeen) {
      tipSeen = true;
      save(TIP, { seen: true });
      notify(cfg.holdTip);
    }
    if (!held && !dragged && onControl && !dialogOpen() && !(widget.moving && state.estop)) widget.tap?.(e, on);
  });
  box.addEventListener('pointercancel', () => {
    end();
    showGuides();
    if (placing) save(POSITIONS, moved);
  });
  return widget;
}

// ---- Reposition and snapping ------------------------------------------------

let placing = null;             // the widget being repositioned
let anchors = [];               // the widgets it is snapped to
const done = el(root, 'button', 'w-done', 'Done');
done.type = 'button';
done.hidden = true;
done.addEventListener('click', () => stopReposition());
const guides = ['v', 'h'].map((way) => el(root, 'div', `w-guide ${way}`));
function showGuides(x, y) {
  [x, y].forEach((at, i) => {
    guides[i].hidden = at === undefined;
    if (at !== undefined) guides[i].style[i ? 'top' : 'left'] = `${Math.round(at)}px`;
  });
}
showGuides();

function startReposition(widget) {
  openDrawer(false);   // the drawer would cover the widget being moved
  placing = widget;
  widget.box.classList.add('placing');
  done.hidden = false;
}

function stopReposition() {
  // What the widget was snapped to stays beside it
  if (placing) {
    for (const other of anchors) {
      const r = other.box.getBoundingClientRect();
      if (!r.width) continue;                           // hidden, also with the whole layer
      moved[env][other.id] = { x: Math.round(r.left), rise: Math.round(baseline - r.bottom) };
    }
    save(POSITIONS, moved);
  }
  anchors = [];
  placing?.box.classList.remove('placing');
  placing = null;
  done.hidden = true;
  done.style.top = '';
  showGuides();
}

/**
 * The nearest snap along one axis. a is the moving box's start, size its length,
 * others [start, length] of the boxes close by. Returns [start, guide line].
 */
function snap(a, size, others) {
  let best = [a, undefined];
  let reach = cfg.snapPx;
  for (const [b, length] of others) {
    for (const [to, line] of [
      [b, b],                                             // near sides level
      [b + length - size, b + length],                    // far sides level
      [b + (length - size) / 2, b + length / 2],          // centres level
      [b + length + GAP, b + length + GAP / 2],           // just after
      [b - size - GAP, b - GAP / 2]                       // just before
    ]) {
      if (Math.abs(to - a) <= reach) {
        reach = Math.abs(to - a);
        best = [to, line];
      }
    }
  }
  return best;
}

function place(widget, left, top) {
  const own = widget.box.getBoundingClientRect();
  const near = widgets.filter((other) => other !== widget && !other.box.hidden)
    .map((other) => other.box.getBoundingClientRect())
    .filter((r) => Math.max(r.left - (left + own.width), left - r.right) <= cfg.snapRangePx
      && Math.max(r.top - (top + own.height), top - r.bottom) <= cfg.snapRangePx);
  const [x, lineX] = snap(left, own.width, near.map((r) => [r.left, r.width]));
  const [y, lineY] = snap(top, own.height, near.map((r) => [r.top, r.height]));
  moved[env][widget.id] = { x: Math.round(x), rise: Math.round(baseline - y - own.height) };
  updateWidgets();
  showGuides(lineX, lineY);
  done.style.top = y < window.innerHeight / 4 ? '45%' : '';
  const level = (line, a, size) => line !== undefined && [a, a + size / 2, a + size, a - GAP / 2, a + size + GAP / 2]
    .some((at) => Math.abs(at - line) < 1);
  anchors = widgets.filter((other) => other !== widget && !other.box.hidden && near.some((r) => {
    const now = other.box.getBoundingClientRect();
    return Math.abs(now.left - r.left) < 1 && Math.abs(now.top - r.top) < 1
      && (level(lineX, r.left, r.width) || level(lineY, r.top, r.height));
  }));
}

// ---- Dials ----------------------------------------------------------------

const SVG = 'http://www.w3.org/2000/svg';
function svg(parent, tag, attrs, text) {
  const node = parent.appendChild(document.createElementNS(SVG, tag));
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  if (text !== undefined) node.textContent = text;
  return node;
}

/**
 * A flat graduated drum, like a feed thimble seen from the front. The scale
 * follows the finger under a fixed index line; a long mark every 5 steps.
 */
const scales = new WeakMap();                  // node -> {key, ticks, at}
const SPARE = 25;                              // ticks drawn beyond the ends, to slide over

function drawScale(node, vertical, value, step) {
  const w = node.clientWidth;
  const h = node.clientHeight;
  const key = `${w},${h},${value},${step}`;
  if (!w || node.dataset.drawn === key) return;
  node.dataset.drawn = key;
  const length = vertical ? h : w;
  const pitch = cfg.tickPx;
  const at = value / step;
  const reach = Math.ceil(length / 2 / pitch) + 2;
  const base = Math.round(vertical ? w * 0.16 : 2);
  const long = Math.round(vertical ? w * 0.23 : h * 0.23);
  const size = `${w},${h},${step}`;
  let scale = scales.get(node);
  // The ticks are built once around a value and then slid as one group
  if (!scale || scale.key !== size || Math.abs(at - scale.at) > SPARE - 1) {
    const decimals = (String(step).split('.')[1] ?? '').length;
    const minor = Math.round(vertical ? w * 0.12 : h * 0.12);
    node.setAttribute('viewBox', `0 0 ${w} ${h}`);
    node.textContent = '';
    svg(node, 'line', vertical ? { x1: base, y1: 0, x2: base, y2: h } : { x1: 0, y1: base, x2: w, y2: base });
    const ticks = svg(node, 'g', {});
    const mid = Math.round(at);
    for (let n = mid - reach - SPARE; n <= mid + reach + SPARE; n++) {
      const tick = n % 5 === 0 ? long : minor;
      // Swiping up or right raises the value, so higher marks come from below or the left
      const p = length / 2 + (vertical ? n - mid : mid - n) * pitch;
      svg(ticks, 'line', vertical ? { x1: base, y1: p, x2: base + tick, y2: p } : { x1: p, y1: base, x2: p, y2: base + tick });
      if (n % 10 === 0) {
        const label = String(Number((n * step).toFixed(decimals)));
        const x = vertical ? base + long + 10 : p;
        const y = vertical ? p : base + long + 11;
        svg(ticks, 'text', vertical ? { x, y, transform: `rotate(-90 ${x} ${y})` } : { x, y }, label);
      }
    }
    svg(node, 'line', vertical
      ? { x1: 0, y1: h / 2, x2: base + long, y2: h / 2 }
      : { x1: w / 2, y1: 0, x2: w / 2, y2: base + long });
    scales.set(node, scale = { key: size, ticks, at: mid });
  }
  const move = (vertical ? scale.at - at : at - scale.at) * pitch;
  scale.ticks.setAttribute('transform', vertical ? `translate(0 ${move})` : `translate(${move} 0)`);
}

/**
 * vertical: swipe up/down, otherwise left/right; up and right count as more.
 * turn(clicks, step) does the work, read() gives the number on the dial.
 */
function createDial(id, opts) {
  const { vertical, steps, start, turn } = opts;
  let step = start;
  // Tall (2:1) for up/down dials, wide (1:2) for left/right ones
  const widget = createWidget(id, vertical ? 'dial tall' : 'dial wide', {
    ...opts,
    cols: vertical ? 0.65 : 1.3,
    rows: vertical ? 1.3 : 0.65,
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
  const size = el(widget.box, 'div', 'w-step');
  const drum = svg(widget.box, 'svg', { class: 'w-control w-drum' });
  const readout = el(widget.box, 'div', 'w-value');
  widget.control = drum;
  // Tapping the step label moves to the next step (the hold menu lists the same ones)
  widget.tapArea = size;
  widget.tap = (e, target) => {
    if (!size.contains(target)) return;
    step = steps[(steps.indexOf(step) + 1) % steps.length];
    widget.refresh();
  };
  widget.refresh = () => {
    const n = opts.read();
    setText(widget.label, `${opts.name()} ${vertical ? '↕' : '↔'}`);
    setText(size, `D = ${step}${opts.unit === '°' ? '°' : ' mm'}`);
    setText(readout, `${opts.format(n)}${opts.unit === '°' ? '' : ' mm'}`);
    drawScale(drum, vertical, n, step);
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

// Distance along the tool from the zero point, positive into the work
let alongZero = null;
const zeroAlong = () => { alongZero = [state.carriageX, state.carriageZ]; };
createDial('w-along', {
  vertical: true, steps: cfg.stepsMm, start: cfg.defaultStepMm,
  name: () => 'Tool', format: (n) => n.toFixed(2),
  read: () => {
    if (!alongZero) zeroAlong();
    const [x, z] = toolAxis();
    const mm = ((state.carriageX - alongZero[0]) * x + (state.carriageZ - alongZero[1]) * z) * 10;
    return Math.round(mm * 1000) / 1000 || 0;                  // no "-0.00"
  },
  turn: (clicks, mm) => moveAlong((clicks * mm) / 10),
  more: () => [{ title: 'Readout', items: [{ label: 'Zero here', press: zeroAlong, close: true }] }]
});

const swivelSlider = $('rng-compound');
function swivelTo(deg) {
  swivelSlider.value = deg;                    // the slider clamps to its limits
  swivelSlider.dispatchEvent(new Event('input'));
}
createDial('w-swivel', {
  vertical: false, steps: cfg.swivelStepsDeg, start: cfg.swivelStepsDeg[0],
  stepTitle: 'Step per click (degrees)', unit: '°',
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

export function createLever(id, opts) {
  const widget = createWidget(id, 'lever', { cols: 0.5, ...opts });
  const track = el(widget.box, 'div', 'w-control w-track');
  const knob = el(track, 'div', 'w-knob');
  const readout = el(widget.box, 'div', 'w-value');
  widget.control = track;
  /** 0 at the bottom of the track, 1 at the top. */
  widget.at = (e) => {
    const r = track.getBoundingClientRect();
    const pad = knob.getBoundingClientRect().height / 2;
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
// The recommended range, marked on the lever; the readout turns amber outside it
const speedBand = el(speed.control, 'div', 'w-band');
speedBand.hidden = true;
speed.control.prepend(speedBand);
speed.refresh = () => {
  setText(speed.label, 'RPM');
  speed.show((state.targetRPM - minRpm) / (maxRpm - minRpm), String(state.targetRPM));
  const frac = recRpmFraction();
  speedBand.hidden = !frac;
  if (frac) {
    setStyle(speedBand, '--a', frac[0].toFixed(3));
    setStyle(speedBand, '--b', frac[1].toFixed(3));
  }
  speed.box.querySelector('.w-value').classList.toggle('out-of-range', rpmOutOfRec(state.targetRPM));
};

const feed = createLever('w-feed', {
  moving: true,
  settings: () => [
    { title: 'Axis', items: [{ label: $('btn-feed-axis').textContent, press: press('btn-feed-axis') }] },
    { title: state.spindleMode === 'mill' ? 'Feed rate (mm/min)' : 'Feed rate (mm per turn)', items: chipItems('feed-chips') }
  ]
});
// Three positions: it stays where it is put, like the lever on a real lathe
feed.drag = feed.tap = (e) => {
  const at = feed.at(e);
  const dir = at > 0.67 ? 1 : at < 0.33 ? -1 : 0;
  // Stop also ends threading, which leaves feed.dir at 0
  if (dir !== state.feed.dir || (!dir && state.threading.engaged)) document.querySelector(`[data-feed="${dir}"]`).click();
};
feed.refresh = () => {
  const z = state.feed.axis === 'z';
  setText(feed.label, `Feed ${z ? 'Z' : 'X'}`);
  const names = z ? ['◀ Left', 'Stop', 'Right ▶'] : ['▲ In', 'Stop', '▼ Out'];
  feed.show((state.feed.dir + 1) / 2, names[state.feed.dir + 1]);
};

// Snaps to the rates the drawer offers
const rate = createLever('w-feedrate', {
  settings: () => [{ title: state.spindleMode === 'mill' ? 'Feed rate (mm/min)' : 'Feed rate (mm per turn)',
    items: chipItems('feed-chips', true) }]
});
rate.drag = rate.tap = (e) => {
  const chips = document.querySelectorAll('#feed-chips .chip');
  const chip = chips[Math.round(rate.at(e) * (chips.length - 1))];
  if (chip && !chip.classList.contains('active')) chip.click();
};
rate.refresh = () => {
  const rates = CONFIG.physics.feed.ratesMmPerRev;
  const mill = state.spindleMode === 'mill';
  setText(rate.label, mill ? 'mm/min' : 'mm/rev');
  rate.show(Math.max(0, rates.indexOf(state.feed.rate)) / Math.max(1, rates.length - 1),
    String(mill ? millFeedMmPerMin() : state.feed.rate));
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
    setText(lever.label, `${name}`);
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
  setText(power.label, 'Power');
  setText(power.control, running() ? 'ON' : 'OFF');
  power.box.classList.toggle('lit', running());
};

/** A small square button standing in for a drawer button. view() -> { label, text, lit }. */
export function createButton(id, { target, view, ...opts }) {
  const widget = createWidget(id, 'button', { cols: 0.5, rows: 0.5, ...opts });
  widget.control = el(widget.box, 'button', 'w-control w-push');
  widget.control.type = 'button';
  // Pointer taps are handled by the widget; this is for the keyboard
  widget.control.addEventListener('click', (e) => { if (!e.detail) widget.tap(); });
  widget.tap = () => {
    if (!(widget.moving && state.estop)) document.querySelector(target).click();
  };
  widget.refresh = () => {
    const { label, text, lit } = view();
    setText(widget.label, `${label}`);
    setText(widget.control, text);
    widget.box.classList.toggle('lit', !!lit);
  };
  return widget;
}

const chipItems = (row, close) => [...document.querySelectorAll(`#${row} .chip`)].map((chip) => ({
  label: chip.textContent, on: chip.classList.contains('active'), press: () => chip.click(), close
}));

createButton('w-halfnut', {
  target: '#btn-halfnut',
  view: () => ({ label: '½ nut', text: state.threading.engaged ? 'IN' : 'OUT', lit: state.threading.engaged }),
  settings: () => [{ title: 'Thread pitch (mm)', items: chipItems('pitch-chips') }]
});

const compoundSettings = () => [{ title: 'Swivel angle', items: cfg.swivelPresetsDeg.map((deg) => ({
  label: `${deg}°`, on: state.compoundAngle === deg, press: () => swivelTo(deg)
})) }];
for (const [id, dir, text] of [['w-compound-in', -1, 'IN'], ['w-compound-back', 1, 'BACK']]) {
  createButton(id, {
    target: `[data-compound="${dir}"]`, moving: true, settings: compoundSettings,
    view: () => ({ label: `${state.compoundAngle}°`, text })
  });
}

createButton('w-coolant', {
  target: '#btn-coolant',
  view: () => ({ label: 'Cool', text: state.coolant ? 'ON' : 'OFF', lit: state.coolant })
});
createButton('w-dir', {
  target: '#btn-dir',
  view: () => ({ label: 'Dir', text: state.direction > 0 ? 'FWD' : 'REV', lit: state.direction < 0 })
});
createButton('w-gear', {
  target: '#btn-gear',
  view: () => ({ label: 'Gear', text: CONFIG.machine.gears[state.gear].label })
});

const zeroSettings = () => [{ title: 'Readout', items: [
  { label: $('btn-dro-mode').textContent, press: press('btn-dro-mode') },
  { label: 'Clear zeros', press: press('btn-dro-abs'), close: true }
] }];
for (const [id, axis] of [['w-zero-x', 'X'], ['w-zero-z', 'Z']]) {
  createButton(id, {
    target: `#btn-zero-${axis.toLowerCase()}`, settings: zeroSettings,
    view: () => ({ label: 'Zero', text: axis, lit: dro[`zero${axis}`] !== 0 })
  });
}

// ---- Milling (C axis and live tools) ----------------------------------------

createDial('w-c-angle', {
  vertical: false, steps: cfg.cStepsDeg, start: cfg.cStepsDeg[1],
  stepTitle: 'Step per click (degrees)', unit: '°',
  name: () => 'C', read: () => cDisplayAngle(), format: (n) => `${n.toFixed(1)}°`,
  turn: (clicks, deg) => indexBy(clicks * deg),
  more: () => [{ title: 'Angle', items: [{ label: 'Zero C here', press: () => zeroC(), close: true }] }]
});

/** A button that calls the milling functions directly. view() -> { label, text, lit }. */
function actionButton(id, view, tap, opts = {}) {
  const widget = createButton(id, { view, ...opts });
  widget.tap = () => { if (!(widget.moving && state.estop)) tap(); };
  return widget;
}
actionButton('w-c-lock',
  () => ({ label: 'C axis', text: millingStatus().locked ? 'LOCKED' : 'FREE', lit: millingStatus().locked }),
  () => setCLock(!millingStatus().locked));
actionButton('w-live-motor',
  () => ({ label: 'Cutter', text: state.live.on ? 'ON' : 'OFF', lit: state.live.on }),
  () => setLiveMotor(!state.live.on), { moving: true });

const liveRpm = createLever('w-live-rpm', {
  moving: true,
  settings: () => [{ title: 'Cutter speed (RPM)', items: cfg.liveRpm.presets.map((rpm) => ({
    label: String(rpm), on: state.live.rpm === rpm, press: () => setLiveRpm(rpm), close: true
  })) }]
});
liveRpm.drag = liveRpm.tap = (e) => {
  const { min, max } = LIVE_RPM;
  setLiveRpm(Math.round((min + liveRpm.at(e) * (max - min)) / cfg.liveRpm.step) * cfg.liveRpm.step);
};
liveRpm.refresh = () => {
  const { min, max } = LIVE_RPM;
  setText(liveRpm.label, 'Cutter');
  liveRpm.show(Math.min(1, Math.max(0, (state.live.rpm - min) / (max - min))), String(state.live.rpm));
};

const divideSettings = () => {
  const now = millingStatus().divide || 0;
  const change = (by) => () => setDivide(Math.min(cfg.divide.max, Math.max(cfg.divide.min, (now || cfg.divide.min) + by)));
  return [
    { title: `Divisions: ${now || 'not set'}`, items: cfg.divide.presets.map((n) => ({
      label: String(n), on: now === n, press: () => setDivide(n), close: true
    })) },
    { items: [{ label: '− 1', press: change(-1) }, { label: '+ 1', press: change(1) }] }
  ];
};
const divide = actionButton('w-divide', () => {
  const { divide: n, tooth } = millingStatus();
  return n ? { label: `Tooth ${tooth} of ${n}`, text: 'DIVIDE ▸' } : { label: 'Divide', text: 'SET' };
}, () => {
  if (millingStatus().divide) indexNext();
  else openDialog('Divide', divideSettings);
}, { cols: 1, moving: true, settings: divideSettings });

// ---- Switching and the menu -------------------------------------------------

/** Leaves a control out of the drawer while its widget is on. */
function syncDrawer() {
  for (const node of document.querySelectorAll('[data-widget]')) {
    const on = isOn(node.dataset.widget, env);
    node.classList.toggle('in-widget', on);
    if (!drawerNotes.has(node)) drawerNotes.set(node, drawerNote(node));
    drawerNotes.get(node).hidden = !on;
  }
}

// The control's line in the drawer: says where it went, and brings it back
const drawerNotes = new Map();
function drawerNote(node) {
  const id = node.dataset.widget;
  const name = (items.get(id)?.label ?? id).replace(/ (button|dial|lever)$/, '');
  const note = document.createElement('div');
  note.className = 'drawer-note';
  el(note, 'span', 'drawer-note-text', cfg.drawerNote.replace('{name}', name));
  el(note, 'button', 'drawer-note-btn', cfg.drawerNoteButton).type = 'button';
  note.lastChild.addEventListener('click', () => setOn(id, env, false));
  // Above the row or grid it sits in, so the line does not squeeze the other controls
  (node.closest('.row, .dro-grid') ?? node).before(note);
  return note;
}

function setOn(id, where, on) {
  switches[where][id] = on;
  if (on) hiddenAll = false;      // turning one on shows the widgets again
  save(SWITCHES, switches);
  syncDrawer();
}

function resetPositions(where) {
  stopReposition();
  moved[where] = {};
  save(POSITIONS, moved);
}

export function openWidgetMenu() {
  stopReposition();
  let tab = env;
  openDialog('Widgets', () => {
    const list = cfg.items.filter((item) => offered(item.id, tab));
    return [
      { title: 'Setup for', items: Object.entries(ENVS).map(([key, label]) => ({
        label, on: tab === key, press: () => { tab = key; }
      })) },
      { items: [
        { label: locked ? '🔒 Positions locked' : '🔓 Positions unlocked', on: locked, press: () => {
          locked = !locked;
          if (!locked) {
            pins = {};
            save(PINS, pins);
          }
          save(LOCK, { on: locked });
        } }
      ] },
      { title: 'Size of all widgets (%)', ...sizeSlider(clampScale(sizes[tab].all), (k) => { sizes[tab] = { all: k }; }) },
      { title: 'Press and hold a widget for its settings.', list: true, items: list.map((item) => ({
        label: item.label, on: isOn(item.id, tab), press: () => setOn(item.id, tab, !isOn(item.id, tab))
      })) },
      { items: [
        { label: 'Hide all', press: () => list.forEach((item) => setOn(item.id, tab, false)) },
        { label: 'Defaults', press: () => {
          switches[tab] = {}; sizes[tab] = {};
          save(SWITCHES, switches); save(SIZES, sizes); syncDrawer();
        } },
        ...(locked ? [] : [{ label: 'Reset positions', press: () => resetPositions(tab) }])
      ] }
    ];
  });
}

$('btn-reset-widgets').addEventListener('click', () => {
  if (locked) return notify('Unlock the widget positions first');
  for (const where in ENVS) resetPositions(where);
  notify('Widgets are back in their places');
});
// One tap hides every widget, and the drawer gets its controls back; tap again to show them
const hideButton = $('btn-hide-widgets');
const hideLabel = hideButton.querySelector('span');
hideButton.addEventListener('click', () => {
  stopReposition();
  hiddenAll = !hiddenAll;
  syncDrawer();
});
root.style.setProperty('--idle-opacity', String(cfg.idleOpacity));
syncDrawer();

// ---- Layout -----------------------------------------------------------------

export const setText = (node, text) => { if (node.textContent !== text) node.textContent = text; };
const setStyle = (node, name, value) => {
  if (node.style.getPropertyValue(name) !== value) node.style.setProperty(name, value);
};

/**
 * Default places: each widget goes to the lowest, then leftmost, free spot, so
 * small ones stack beside large ones. What does not fit goes on a further page.
 * Spots avoid the blocked boxes (float bar, PiP, banner). A widget too large for
 * an empty page still gets one. keepFree: the pager's box.
 */
function defaults(shown, sizeOf, width, height, blocked, keepFree, home) {
  const places = {};
  const pages = [];
  const clear = (used, x, y, w, h) => used.every((u) => x + w <= u.x || u.x + u.w <= x || y + h <= u.y || u.y + u.h <= y);
  // First, whatever still fits where it was keeps that spot
  for (const widget of home ? shown : []) {
    const at = home[widget.id];
    const { w, h } = sizeOf(widget);
    const used = pages[at.page] ??= [...blocked, ...(keepFree ? [keepFree] : [])];
    if (!clear(used, at.x, at.rise, w, h)) continue;
    used.push({ x: at.x, y: at.rise, w, h });
    places[widget.id] = at;
  }
  for (const widget of shown) {
    const { w, h } = sizeOf(widget);
    for (let page = 0; !places[widget.id]; page++) {
      const empty = !pages[page];
      const used = pages[page] ??= [...blocked, ...(keepFree ? [keepFree] : [])];
      const ours = blocked.length + (keepFree ? 1 : 0);
      const xs = [GAP, ...used.map((u) => u.x + u.w + GAP)].filter((x) => x >= GAP).sort((a, b) => a - b);
      const ys = [0, ...used.map((u) => u.y + u.h + GAP)].filter((y) => y >= 0).sort((a, b) => a - b);
      let spot;
      for (const y of ys) {
        const x = xs.find((x) => x + w <= width && y + h <= height && clear(used, x, y, w, h));
        if (x !== undefined) { spot = { x, y }; break; }
      }
      if (!spot && (empty || used.length === ours)) spot = { x: GAP, y: 0 };
      if (!spot) continue;
      used.push({ ...spot, w, h });
      places[widget.id] = { x: spot.x, rise: spot.y, page };
    }
  }
  return { places, pages: Math.max(0, ...Object.values(places).map((p) => p.page + 1)) };
}

let page = 0;
let layout;
let layoutKey = '';
let layoutBase = '';
const pager = el(root, 'button', 'w-pager');
pager.type = 'button';
pager.addEventListener('click', () => { page++; });

/** Call once per frame: the widgets follow the drawer, also while it slides. */
export function updateWidgets() {
  if (env !== environment()) {
    stopReposition();
    env = environment();
    syncDrawer();
    if (env !== 'program') notify(`${ENVS[env]} widgets`);    // it would cover the G-code tab
  }
  const w = window.innerWidth;
  const h = window.innerHeight;
  const panel = drawerPanel.getBoundingClientRect();   // closed, it is off the right edge, still this wide
  const sidePanel = panel.width < w * 0.6;             // a drawer on the right, not a full-width one
  const open = !document.body.classList.contains('drawer-hidden');
  root.hidden = open && !sidePanel;                    // a full-width drawer covers the widgets
  if (placing && (root.hidden || placing.box.hidden && !isOn(placing.id, env))) stopReposition();
  if (root.hidden) return;
  baseline = sidePanel ? h - 18 : peekTop() - 2;

  // The run view's program strip is below the widgets; on a phone on its side it is a column on the right
  const strip = $('gc-strip').getBoundingClientRect();
  const stripColumn = strip.height && strip.left > w / 2;
  if (strip.height && !stripColumn) baseline = Math.min(baseline, strip.top - GAP);

  const handBar = $('hand-bar').getBoundingClientRect();   // js/ui/hand-bar.js
  if (handBar.height) baseline = Math.min(baseline, handBar.top - GAP);

  // Left of the menu button (hidden while the drawer is open), or of a side drawer that is open
  const buttons = sideBar.getClientRects().length ? sideBar.getBoundingClientRect().left : w;
  const usable = Math.min(open && sidePanel ? panel.left : buttons, stripColumn ? strip.left : Infinity) - 6;
  // A phone on its side (same query as css/landscape.css): smaller widgets, kept to the bottom edge
  const sideways = matchMedia(SIDEWAYS).matches;
  const size = Math.round(Math.min(cfg.maxSizePx, Math.max(cfg.minSizePx, (usable - 24) / 2.5)) * (sideways ? 0.68 : 1));
  setStyle(root, '--s', `${size}px`);

  const shown = [];
  const now = performance.now();
  setText(hideLabel, hiddenAll ? 'Show' : 'Hide');
  hideButton.setAttribute('aria-pressed', String(hiddenAll));
  for (const widget of widgets) {
    const visible = isOn(widget.id, env);
    widget.box.hidden = !visible;
    widget.box.classList.toggle('locked', locked);
    widget.box.classList.toggle('blocked', !!widget.moving && state.estop);
    // Untouched for a while: see-through, so the machine shows behind it
    const idle = !widget.active && now - widget.touched > cfg.idleMs && placing !== widget
      && !widget.box.classList.contains('gc-readout');
    widget.box.classList.toggle('idle', idle);
    if (!visible) continue;
    widget.refresh();
    shown.push(widget);
  }
  // Screen order follows the settings file
  const order = cfg.items.map((item) => item.id);
  shown.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
  const ceiling = Math.round(loadMeter.getBoundingClientRect().bottom) + GAP;
  const sizeOf = (widget) => {
    const k = scaleOf(widget.id, env);
    return { w: widget.cols * size * k, h: widget.rows * size * k };
  };
  const roomH = baseline - ceiling;
  // Keep clear of the other floating controls
  const blocked = ['float-bar', 'pip-frame', 'carve-banner', 'mill-line', 'sand-line']
    .map((id) => $(id).getBoundingClientRect())
    .filter((r) => r.width && r.height)
    .map((r) => ({ x: Math.round(r.left), y: Math.round(baseline - r.bottom), w: Math.round(r.width), h: Math.round(r.height) }));
  // Widgets with a place of their own are left out of the automatic layout, which goes round them
  const tag = `${env} ${w > h ? 'wide' : 'tall'}`;
  const held = locked ? (pins[tag] = obj(pins[tag])) : {};
  const ownPlace = (widget) => spot(moved[env][widget.id]) ?? spot(held[widget.id]);
  const loose = shown.filter((widget) => !ownPlace(widget));
  // Sideways: the default widgets stay in the bottom two rows, so the machine above them is clear
  // With the hand bar below them they stand at the right instead, clear of the stock
  if (sideways) blocked.push(handBar.height ? { x: 0, y: 0, w: Math.round(usable * 0.65), h: roomH }
    : { x: 0, y: Math.round(0.65 * size) + 2 * GAP, w: usable, h: roomH });
  const fixedFrom = blocked.length;
  for (const widget of shown) {
    const fixed = ownPlace(widget);
    if (fixed) blocked.push({ x: fixed.x, y: fixed.rise, ...sizeOf(widget) });
  }
  const key = JSON.stringify([env, usable, roomH, size, blocked, loose.map((wd) => [wd.id, scaleOf(wd.id, env)])]);
  // While one widget is being repositioned the others stay where the layout had them
  const base = JSON.stringify([env, usable, roomH, size]);
  if (key !== layoutKey && !(placing && base === layoutBase)) {
    layoutKey = key;
    layoutBase = base;
    // Where every unpinned widget would be if none had been moved: moving one leaves the rest there
    const free = shown.filter((widget) => !spot(held[widget.id]));
    const half = size / 2;
    const arrange = (list, avoid, home) => {
      const first = defaults(list, sizeOf, usable, roomH, avoid, undefined, home);
      return first.pages > 1 ? defaults(list, sizeOf, usable, roomH, avoid, { x: usable - half, y: 0, w: half, h: half }, home) : first;
    };
    layout = arrange(loose, blocked, arrange(free, blocked.slice(0, fixedFrom)).places);
  }
  page %= Math.max(1, layout.pages);
  pager.hidden = layout.pages < 2;
  if (!pager.hidden) {
    setText(pager, `${cfg.pagerLabel} ▸`);
    pager.setAttribute('aria-label', 'Show more widgets');
    setStyle(pager, 'left', `${Math.round(usable - size / 2)}px`);
    setStyle(pager, 'top', `${Math.round(baseline - size / 2)}px`);
  }
  for (const widget of shown) {
    const own = ownPlace(widget);
    const { x, rise } = own ?? layout.places[widget.id];
    // A widget with a place of its own stays on every page
    widget.box.hidden = !own && layout.places[widget.id].page !== page;
    const { w: boxW, h: boxH } = sizeOf(widget);
    const left = Math.max(4, Math.min(x, w - boxW - 4));
    const top = Math.max(ceiling, Math.min(baseline - rise - boxH, h - boxH - 4));
    setStyle(widget.box, '--k', String(scaleOf(widget.id, env)));
    if (locked && !own && !widget.box.hidden) {
      held[widget.id] = { x: Math.round(left), rise: Math.round(baseline - top - boxH) };
      save(PINS, pins);
    }
    setStyle(widget.box, 'left', `${Math.round(left)}px`);
    setStyle(widget.box, 'top', `${Math.round(top)}px`);
  }
}
