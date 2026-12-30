// Two on-screen flywheels, shown while the machine is on: an upright one for
// the diameter (cross slide) and a flat one for the position (carriage).
// Settings: config/ui.json "flywheels".
import { CONFIG } from '../config.js';
import { state, dro } from '../state.js';
import { nudge } from './panels.js';
import { stopFeed } from '../sim/feed.js';
import { notify } from './toast.js';

const cfg = CONFIG.ui.flywheels;
const root = document.getElementById('flywheels');

function setup(id, key, vertical) {
  const box = document.getElementById(id);
  const wheel = box.querySelector('.fly-wheel');
  const chips = box.querySelector('.fly-steps');
  let step = cfg.defaultStepMm;
  for (const mm of cfg.stepsMm) {
    const chip = document.createElement('button');
    chip.textContent = mm;
    chip.setAttribute('aria-pressed', mm === step);
    chip.addEventListener('click', () => {
      step = mm;
      for (const c of chips.children) c.setAttribute('aria-pressed', c === chip);
    });
    chips.appendChild(chip);
  }

  let drag = null; // { id, last, rest }
  let rolled = 0;  // stripe offset, kept between drags
  wheel.addEventListener('pointerdown', (e) => {
    if (drag) return;
    wheel.setPointerCapture(e.pointerId);
    drag = { id: e.pointerId, last: vertical ? e.clientY : e.clientX, rest: 0 };
  });
  wheel.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    // E-stop, stall, power off, mode change or an open dialog: let go of the dial
    if (!state.powerOn || state.estop || state.carvingMode !== 'mounted' || document.querySelector('dialog[open]')) {
      drag = null;
      return;
    }
    const at = vertical ? e.clientY : e.clientX;
    const moved = at - drag.last;
    drag.last = at;
    rolled += moved;
    wheel.style.setProperty('--roll', `${rolled}px`);
    // Up and right count as positive
    drag.rest += vertical ? -moved : moved;
    const clicks = Math.trunc(drag.rest / cfg.pxPerStep);
    if (!clicks) return;
    drag.rest -= clicks * cfg.pxPerStep;
    // A diameter step moves the tool by half as far as the number says
    const cmPerMm = vertical && dro.diameterMode ? 1 / 20 : 1 / 10;
    if (state.threading.engaged && key === 'carriageX') return notify('Disengage the half-nut first');
    // A hand move takes over from power feed on the same axis
    if (state.feed.dir && key === (state.feed.axis === 'z' ? 'carriageX' : 'carriageZ')) stopFeed('Feed stopped');
    nudge(key, clicks * step * cmPerMm);
  });
  const release = (e) => { if (drag?.id === e.pointerId) drag = null; };
  wheel.addEventListener('pointerup', release);
  wheel.addEventListener('pointercancel', release);
}

setup('fly-diameter', 'carriageZ', true);
setup('fly-position', 'carriageX', false);

let wanted = true;
/** Shows or hides the wheels; returns the new setting. */
export function toggleWheels() {
  wanted = !wanted;
  return wanted;
}

const diameterLabel = document.querySelector('#fly-diameter .fly-label');

export function updateFlywheels() {
  root.hidden = !(wanted && state.powerOn && !state.estop && state.carvingMode === 'mounted');
  const text = dro.diameterMode ? 'Ø mm' : 'R mm';
  if (diameterLabel.textContent !== text) diameterLabel.textContent = text;
}
