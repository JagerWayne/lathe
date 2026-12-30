// Buttons on the right edge: hide/show the drawer, and the widget menu.
// (The third button, the tool picker, belongs to tool-picker.js.)
import { refitOnResize } from '../scene/fit.js';
import { openWidgetMenu } from './widgets.js';

const drawer = document.getElementById('btn-drawer');
drawer.addEventListener('click', () => {
  const hidden = document.body.classList.toggle('drawer-hidden');
  drawer.querySelector('b').textContent = hidden ? '▲' : '▼';
  drawer.setAttribute('aria-pressed', !hidden);
  setTimeout(refitOnResize, 360); // after the drawer has slid
});
document.getElementById('btn-widgets').addEventListener('click', openWidgetMenu);
