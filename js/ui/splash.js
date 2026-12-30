// Welcome screen: title and version over the slowly turning lathe. The start
// button enters full screen and removes it. Settings: config/ui.json "splash".
import * as THREE from 'three';
import { CONFIG } from '../config.js';
import { camera, controls, scene } from '../scene/renderer.js';
import { restoreView } from '../scene/fit.js';
import { latheGroup } from '../machine/parts.js';
import { enterFullscreen } from './immersive.js';
import { offerTips } from './help.js';

const cfg = CONFIG.ui.splash;
const root = document.getElementById('splash');
const start = document.getElementById('splash-start');

export let splashActive = cfg.enabled;
let markStarted;
/** Resolves once the welcome screen is gone. */
export const started = new Promise((resolve) => { markStarted = resolve; });

const rad = THREE.MathUtils.degToRad;
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
const seenTips = (() => { try { return localStorage.getItem(CONFIG.ui.help.seenKey) === '1'; } catch { return false; } })();
let azimuth = rad(cfg.startAzimuthDeg);
let saved = null;   // scene settings to restore on leaving
let centre;
let radius;

/** Orbits the whole lathe; call once per frame instead of controls.update(). */
export function updateSplash(dt) {
  if (!saved) {
    const box = new THREE.Box3().setFromObject(latheGroup);
    const size = box.getSize(new THREE.Vector3());
    centre = box.getCenter(new THREE.Vector3());
    radius = Math.hypot(size.x, size.z) / 2;
    saved = { far: camera.far, fog: scene.fog };
    scene.fog = null;          // the camera stands far back on upright screens
    camera.clearViewOffset();
  }
  azimuth += rad(reduceMotion ? 0 : cfg.rotateDegPerSec) * dt;   // still placed, just not turning
  // Far enough that the longest side stays on screen at every angle
  const half = Math.atan(Math.tan(rad(camera.fov) / 2) * Math.min(1, camera.aspect));
  const distance = radius / Math.tan(half) * cfg.distanceFactor;
  const elevation = rad(cfg.elevationDeg);
  camera.position.set(
    centre.x + Math.sin(azimuth) * Math.cos(elevation) * distance,
    centre.y + Math.sin(elevation) * distance,
    centre.z + Math.cos(azimuth) * Math.cos(elevation) * distance);
  camera.lookAt(centre);
  camera.far = Math.max(saved.far, distance * 2);
  camera.updateProjectionMatrix();
}

function leave() {
  if (!splashActive) return;
  splashActive = false;
  markStarted();
  if (saved) {
    camera.far = saved.far;
    scene.fog = saved.fog;
  }
  if (CONFIG.ui.fullscreenOnFirstTap) enterFullscreen();
  root.remove();
  document.body.classList.remove('splash');
  offerTips();
  controls.enabled = true;
  restoreView();
  window.removeEventListener('keydown', holdKeys, true);
}

/** No machine shortcuts behind the welcome screen. */
function holdKeys(e) {
  if (e.key === 'Tab' || e.key === 'F5' || e.ctrlKey || e.metaKey) return;
  e.stopImmediatePropagation();
  e.preventDefault();
  if (e.key === 'Enter' || e.key === ' ') leave();
}

if (splashActive) {
  document.getElementById('splash-welcome').textContent = cfg.welcome;
  document.getElementById('splash-title').textContent = cfg.title;
  document.getElementById('splash-version').textContent = `${cfg.versionLabel} ${CONFIG.version.version}`;
  document.getElementById('splash-author').textContent = cfg.author;
  start.textContent = cfg.start;
  start.disabled = false;
  start.addEventListener('click', leave);
  // After the first visit one tap anywhere starts the app (the first visit keeps the button, so it is read)
  if (seenTips) root.addEventListener('click', leave);
  window.addEventListener('keydown', holdKeys, true);
} else {
  markStarted();
  root.remove();
  document.body.classList.remove('splash');
  offerTips();
}
