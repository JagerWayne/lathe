// Switches to full screen on the first tap or key press. Browsers refuse the
// request without one. After that the user's choice to leave is respected.
import { CONFIG } from '../config.js';

const root = document.documentElement;
const request = root.requestFullscreen ?? root.webkitRequestFullscreen;
const EVENTS = ['pointerup', 'keydown'];

function enter(event) {
  if (event.key === 'Escape') return;
  for (const type of EVENTS) window.removeEventListener(type, enter, true);
  if (document.fullscreenElement || document.webkitFullscreenElement) return;
  // A refusal leaves the app running in the normal window
  Promise.resolve(request.call(root, { navigationUI: 'hide' })).catch(() => {});
}

if (CONFIG.ui.fullscreenOnFirstTap && request) {
  for (const type of EVENTS) window.addEventListener(type, enter, true);
}
