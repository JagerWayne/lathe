// Full screen. Browsers allow it only from a tap or key press. The welcome
// screen's start button calls enterFullscreen(); without a welcome screen the
// first tap does. After that the user's choice to leave is respected.
import { CONFIG } from '../config.js';

const root = document.documentElement;
const request = root.requestFullscreen ?? root.webkitRequestFullscreen;
const EVENTS = ['pointerup', 'keydown'];

export function enterFullscreen() {
  if (!request || document.fullscreenElement || document.webkitFullscreenElement) return;
  // A refusal leaves the app running in the normal window
  Promise.resolve(request.call(root, { navigationUI: 'hide' })).catch(() => {});
}

function firstTap(event) {
  if (event.key === 'Escape') return;
  for (const type of EVENTS) window.removeEventListener(type, firstTap, true);
  enterFullscreen();
}

if (CONFIG.ui.fullscreenOnFirstTap && !CONFIG.ui.splash.enabled) {
  for (const type of EVENTS) window.addEventListener(type, firstTap, true);
}
