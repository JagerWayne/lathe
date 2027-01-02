// Feeds the procedural audio engine from the machine state.
import { CONFIG } from './config.js';
import { state } from './state.js';
import { createLatheAudio } from './modules/audio.js';
import { materialDef } from './kit.js';
import { keepSetting } from './project/keep.js';

export const audio = createLatheAudio(CONFIG.audio);
audio.setMuted(state.muted);

// The one sound switch is in Settings
const button = document.getElementById('btn-sound');
const text = CONFIG.ui.settings;
function showMute() {
  button.textContent = `${text.sound}: ${state.muted ? text.off : text.on}`;
  button.classList.toggle('active', !state.muted);
}
button.addEventListener('click', () => {
  state.muted = !state.muted;
  keepSetting('muted', state.muted);
  audio.setMuted(state.muted);
  showMute();
});
showMute();

// Browsers only start audio from a user gesture
for (const type of ['pointerdown', 'keydown']) window.addEventListener(type, () => audio.resume(), { passive: true });

export function updateSound() {
  audio.update({
    rpm: state.currentRPM,
    liveRpm: state.live.on ? state.live.rpm : 0,
    loadPct: state.load,
    doc_mm: state.cutDepth,
    materialClass: materialDef(state.material).materialClass,
    interrupted: state.interrupted,
    chatter: state.chatter > CONFIG.physics.chatter.threshold,
    sandGrit: CONFIG.physics.sanding.grits.findIndex((g) => g.id === state.sanding)
  });
}
