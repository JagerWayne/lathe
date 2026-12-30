// The Settings tab: the switches that were spread over floating buttons and widget menus,
// the recent messages, and "Reset all settings". Texts: config/ui.json "settings" and "messages".
import { CONFIG } from '../config.js';
import { state } from '../state.js';
import { keepSetting, leaving } from '../project/keep.js';
import { RESET_KEYS } from '../modules/prefs.js';
import { ask } from './ask.js';
import { recentMessages } from './toast.js';
import { openWidgetMenu } from './widgets.js';
import { savePart } from '../project/part-save.js';

const text = CONFIG.ui.settings;
const on = (id, fn) => document.getElementById(id).addEventListener('click', fn);

// Vibration: a collision buzzes the phone. Off when the phone asks for less motion, until chosen
const vibrateButton = document.getElementById('btn-vibrate');
function showVibrate() {
  vibrateButton.textContent = `${text.vibration}: ${state.vibrate ? text.on : text.off}`;
  vibrateButton.classList.toggle('active', state.vibrate);
}
on('btn-vibrate', () => {
  state.vibrate = !state.vibrate;
  keepSetting('vibrate', state.vibrate);
  showVibrate();
});
showVibrate();

on('btn-open-widgets', openWidgetMenu);

// The last messages, filled when the box is opened
const box = document.getElementById('msg-history-box');
const list = document.getElementById('msg-history');
box.addEventListener('toggle', () => {
  if (!box.open) return;
  const items = recentMessages();
  const empty = CONFIG.ui.messages.historyEmpty;
  list.replaceChildren(...(items.length ? items : [empty]).map((m) => Object.assign(document.createElement('li'), { textContent: m })));
});

// Reset: asks first. Only the keys in RESET_KEYS go; the part, the program and the tool table stay.
on('btn-reset-all', async () => {
  const answer = await ask(text.reset.title, text.reset.text, [
    { label: text.reset.cancel, value: false, primary: true },
    { label: text.reset.confirm, value: true }
  ]);
  if (answer !== true) return;
  await savePart();              // the cut part is written before the reload
  leaving.resetting = true;      // the camera is not written back on the way out
  for (const key of RESET_KEYS) {
    try { localStorage.removeItem(key); } catch { /* storage blocked: nothing to clear */ }
  }
  location.reload();
});

