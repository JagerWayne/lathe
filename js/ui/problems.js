// Problems after loading: the 3D graphics dropped (with a Reload button), and a
// report the user can copy. Texts: config/ui.json "settings.problem".
import { CONFIG } from '../config.js';
import { canvas } from '../scene/renderer.js';
import { quality } from '../scene/quality.js';
import { savePart } from '../project/part-save.js';
import { notify } from './toast.js';

const text = CONFIG.ui.settings.problem;
const dialog = document.getElementById('problem-dialog');
const details = document.getElementById('problem-text');
const lost = document.getElementById('graphics-lost');
const errors = [];   // the last few, for the report

function remember(what) {
  errors.push(String(what).slice(0, 200));
  if (errors.length > 5) errors.shift();
}
window.addEventListener('error', (e) => { if (e.message) remember(e.message); });
window.addEventListener('unhandledrejection', (e) => remember(e.reason?.message ?? e.reason));

function reportText() {
  const graphics = localStorage.getItem('lathe-graphics') ?? CONFIG.view.graphics.default;
  return [
    `Lathe Sim ${CONFIG.version.version}`,
    `Browser: ${navigator.userAgent}`,
    `Screen: ${innerWidth} x ${innerHeight} at ${devicePixelRatio}x`,
    `Graphics: ${graphics} (level ${quality.level})`,
    `Time: ${new Date().toISOString()}`,
    ...(errors.length ? ['Errors:', ...errors.map((e) => `- ${e}`)] : ['Errors: none']),
    '',
    text.hint
  ].join('\n');
}

export function openProblemReport() {
  details.value = reportText();
  if (!dialog.open) dialog.showModal();
}

document.getElementById('problem-copy').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(details.value);
    notify(text.copied);
  } catch {
    details.focus();
    details.select();
    notify(text.copyFailed);
  }
});
document.getElementById('problem-close').addEventListener('click', () => dialog.close());
document.getElementById('problem-title').textContent = text.title;
document.getElementById('problem-copy').textContent = text.copy;
document.getElementById('problem-close').textContent = text.close;
document.getElementById('btn-problem').addEventListener('click', openProblemReport);

// A lost 3D context does not come back by itself here: offer a reload, after keeping the part
document.getElementById('graphics-lost-title').textContent = text.lostTitle;
document.getElementById('graphics-lost-text').textContent = text.lostText;
const reload = document.getElementById('graphics-lost-reload');
reload.textContent = text.lostReload;
reload.addEventListener('click', async () => {
  await savePart();
  location.reload();
});
canvas.addEventListener('webglcontextlost', (e) => {
  e.preventDefault();
  remember('The 3D graphics were lost');
  lost.hidden = false;
});
