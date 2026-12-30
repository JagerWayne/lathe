// Short informational messages. Long ones stay longer; the last few are kept for Settings.
import { CONFIG } from '../config.js';
import { messageMs } from '../modules/prefs.js';

const el = document.getElementById('info-toast');
const cfg = CONFIG.ui.messages;
const history = [];
let timer = 0;

export function notify(text) {
  el.textContent = text;
  el.classList.add('show');
  history.unshift(String(text));
  history.length = Math.min(history.length, cfg.historySize);
  clearTimeout(timer);
  timer = setTimeout(() => el.classList.remove('show'), messageMs(text, cfg));
}

/** The latest messages, newest first. */
export function recentMessages() {
  return [...history];
}
