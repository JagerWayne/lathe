// Buttons on the right edge: hide/show the drawer, and the widget menu.
// (The third button, the tool picker, belongs to tool-picker.js.)
import { refitOnResize } from '../scene/fit.js';
import { openWidgetMenu } from './widgets.js';

const drawer = document.getElementById('btn-drawer');
document.getElementById('btn-widgets').addEventListener('click', openWidgetMenu);
