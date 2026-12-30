// Buttons on the right edge: hide/show the drawer and the flywheels.
// (The third button, the tool picker, belongs to tool-picker.js.)
import { state } from '../state.js';
import { refitOnResize } from '../scene/fit.js';
import { toggleWheels } from './flywheels.js';
import { notify } from './toast.js';

const drawer = document.getElementById('btn-drawer');
const wheels = document.getElementById('btn-wheels');

drawer.addEventListener('click', () => {
  const hidden = document.body.classList.toggle('drawer-hidden');
  drawer.querySelector('b').textContent = hidden ? '▲' : '▼';
  drawer.setAttribute('aria-pressed', !hidden);
  setTimeout(refitOnResize, 360); // after the drawer has slid
});

wheels.addEventListener('click', () => {
  const on = toggleWheels();
  wheels.setAttribute('aria-pressed', on);
  if (on && !(state.powerOn && !state.estop)) notify('The dials appear when the machine is on');
});
