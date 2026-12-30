// Full screen. Browsers allow it only from a tap or key press. The welcome
// screen's start button calls enterFullscreen(); without a welcome screen the
// first tap does. After that the user's choice to leave is respected, and the
// Full screen button in Settings switches it on and off.
import { CONFIG } from '../config.js';

const root = document.documentElement;
const request = root.requestFullscreen ?? root.webkitRequestFullscreen;
const EVENTS = ['pointerup', 'keydown'];
const button = document.getElementById('btn-fullscreen');
const text = CONFIG.ui.settings;

const isFull = () => !!(document.fullscreenElement || document.webkitFullscreenElement);

export function enterFullscreen() {
  if (!request || isFull()) return;
  // A refusal leaves the app running in the normal window
  Promise.resolve(request.call(root, { navigationUI: 'hide' })).catch(() => {});
}

function leaveFullscreen() {
  const exit = document.exitFullscreen ?? document.webkitExitFullscreen;
  if (exit && isFull()) Promise.resolve(exit.call(document)).catch(() => {});
}

function firstTap(event) {
  if (event.key === 'Escape') return;
  for (const type of EVENTS) window.removeEventListener(type, firstTap, true);
  enterFullscreen();
}

if (CONFIG.ui.fullscreenOnFirstTap && !CONFIG.ui.splash.enabled) {
  for (const type of EVENTS) window.addEventListener(type, firstTap, true);
}

// Settings button. Hidden where the browser has no full screen (iPhone Safari)
function showState() {
  const on = isFull();
  button.textContent = `${text.fullscreen}: ${on ? text.on : text.off}`;
  button.classList.toggle('active', on);
}
if (button) {
  button.hidden = !request;
  button.addEventListener('click', () => { if (isFull()) leaveFullscreen(); else enterFullscreen(); });
  for (const type of ['fullscreenchange', 'webkitfullscreenchange']) document.addEventListener(type, showState);
  showState();
}
