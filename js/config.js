import { setTexts } from './modules/design-text.js';

// Loads every settings file in /config before the rest of the app starts.
// Importing modules wait on the top-level await, so CONFIG is always complete.

const FILES = {
  machine: ['stock', 'mesh', 'travel', 'chuck', 'workholding', 'carriage', 'tailstock', 'safety', 'reset', 'parting', 'gears'],
  physics: ['spindle', 'cutting', 'chisel', 'feed', 'threading', 'finish', 'sanding', 'heat', 'load', 'chatter'],
  appearance: ['theme', 'scene', 'environment', 'lights', 'surfaces', 'grid', 'collisionFlash', 'ghost'],
  view: ['camera', 'presets', 'pip'],
  ui: ['defaults', 'jogStepMm', 'microStepMm', 'handwheels', 'mountedTools', 'chisels', 'help'],
  tools: ['materials', 'mountedTools', 'manualTools', 'tailstockTools', 'workholding'],
  materials: ['materials', 'shader', 'blankShapes', 'chips', 'physics'],
  audio: ['materials', 'motor', 'cutting', 'clank'],
  blueprints: ['toleranceMm', 'blueprints'],
  gcode: ['rapidMmMin', 'limits', 'tools', 'workOffsets', 'samples'],
  version: ['version']
};

/** Full-page message for anything that stops the app from starting. */
export function showStartupError(title, detail) {
  if (document.getElementById('startup-error')) return;
  const box = document.createElement('div');
  box.id = 'startup-error';
  const h = document.createElement('h2');
  h.textContent = title;
  const pre = document.createElement('pre');
  pre.textContent = detail;
  box.append(h, pre);
  document.body.appendChild(box);
}

/** "line L, column C" plus the offending line, when the engine reports a position. */
function describeJsonError(text, err) {
  const pos = /position (\d+)/.exec(err.message);
  const lc = /line (\d+) column (\d+)/.exec(err.message);
  let line;
  let column;
  if (lc) {
    [line, column] = [Number(lc[1]), Number(lc[2])];
  } else if (pos) {
    const before = text.slice(0, Number(pos[1])).split('\n');
    [line, column] = [before.length, before[before.length - 1].length + 1];
  } else {
    return err.message;
  }
  return `${err.message}\n\nLine ${line}, column ${column}:\n${text.split('\n')[line - 1] ?? ''}`;
}

async function loadFile(name, requiredKeys) {
  const path = `config/${name}.json`;
  const url = new URL(`../${path}`, import.meta.url);
  let response;
  try {
    response = await fetch(url, { cache: 'no-cache' });
  } catch (err) {
    throw new Error(`${path}: could not be loaded (${err.message}). The app must be served over http(s), not opened as a file.`);
  }
  if (!response.ok) throw new Error(`${path}: could not be loaded (HTTP ${response.status}).`);
  const text = await response.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch (err) {
    throw new Error(`${path} is not valid JSON.\n${describeJsonError(text, err)}`);
  }
  const missing = requiredKeys.filter((key) => data?.[key] === undefined);
  if (missing.length) throw new Error(`${path} is missing: ${missing.join(', ')}`);
  return [name, data];
}

async function loadConfig() {
  try {
    return Object.fromEntries(await Promise.all(Object.entries(FILES).map(([n, k]) => loadFile(n, k))));
  } catch (err) {
    showStartupError('Settings file problem', err.message);
    throw err;
  }
}

export const CONFIG = await loadConfig();
setTexts(CONFIG.ui.designer?.problems);
