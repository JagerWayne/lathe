// Entry point: applies the theme, builds the machine and runs the frame loop.
import * as THREE from 'three';
import { CONFIG } from './config.js';
import { state, stock, dro } from './state.js';
import { renderer, scene, camera, controls } from './scene/renderer.js';
import './machine/frame.js';
import { buildWorkpieceMesh, workpieceMesh, markWorkpieceDirty, flushWorkpieceGeometry } from './workpiece/mesh.js';
import { profileRadii, innerRadii, roughness, knurl, thread, gapLo, gapHi } from './workpiece/profile.js';
import * as profile from './workpiece/profile.js';
import { getCollision, readPose, backOff } from './sim/collision.js';
import { updateMachineTransforms } from './sim/update.js';
import { history } from './sim/history.js';
import { currentScore } from './project/blueprint.js';
import { stlBuffer, projectText } from './project/files.js';
import './ui/sheet.js';
import { splashActive, updateSplash } from './ui/splash.js';
import './ui/cut-part.js';
import './ui/sidebar.js';
import './ui/tool-picker.js';
import { drawPreview } from './ui/tool-preview.js';
import { updateMilling } from './ui/milling.js';
import { applyPreset, refitOnResize } from './scene/fit.js';
import { initPanels } from './ui/panels.js';
import { updateScore, loadProjectText } from './ui/project.js';
import { updateHud } from './ui/hud.js';
import { updateWidgets } from './ui/widgets.js';
import { renderPiP } from './ui/pip.js';
import { updateMeasure, measureAt } from './input/measure.js';
import './input/handwheels.js';
import './input/keyboard.js';
import * as executor from './sim/executor.js';
import * as live from './sim/live.js';
import * as gearmath from './sim/gearmath.js';
import { updateSound, audio } from './sound.js';
import { events } from './events.js';

for (const [name, value] of Object.entries(CONFIG.appearance.theme)) {
  document.documentElement.style.setProperty(`--${name}`, value);
}

buildWorkpieceMesh();
initPanels();

const showHalt = events.halted;
events.halted = () => {
  showHalt();
  audio.clank();
};

// Handle for tests, debugging and add-ons
window.latheSim = {
  config: CONFIG, state, stock, dro, camera, controls, scene, renderer, history,
  profile, profileRadii, innerRadii, roughness, knurl, thread, gapLo, gapHi,
  get workpieceMesh() { return workpieceMesh; },
  markWorkpieceDirty, flushWorkpieceGeometry,
  getCollision, readPose, backOff, currentScore, stlBuffer, projectText, loadProjectText, measureAt, executor, live, gearmath
};

const timer = typeof THREE.Timer === 'function' ? new THREE.Timer() : null;
let fallbackLast = performance.now();
let frame = 0;

function handleResize() {
  const w = window.innerWidth;
  const h = window.innerHeight;
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, CONFIG.appearance.scene.maxPixelRatio));
  renderer.setSize(w, h, false);
  refitOnResize();
}
window.addEventListener('resize', handleResize);
window.addEventListener('orientationchange', () => setTimeout(handleResize, 120));

function animate(now) {
  requestAnimationFrame(animate);

  let dt = 0.016;
  if (timer) {
    timer.update(now);
    dt = Math.min(timer.getDelta(), 0.05);
  } else {
    dt = Math.min((now - fallbackLast) * 0.001, 0.05);
    fallbackLast = now;
  }

  if (splashActive) updateSplash(dt);
  else controls.update();
  updateMachineTransforms(dt, executor.frame(dt));

  drawPreview(now);   // the picker's 3D view; drawn first, as the main view covers it

  renderer.setScissorTest(false);
  renderer.setViewport(0, 0, window.innerWidth, window.innerHeight);
  renderer.clear();
  renderer.render(scene, camera);
  if (!splashActive) renderPiP();

  updateHud();
  updateWidgets();
  updateMilling();
  updateSound();
  if (frame++ % 20 === 0) {
    updateScore();
    updateMeasure();
  }
}

// Frame the start view once the parts are in their places
updateMachineTransforms(0);
applyPreset(CONFIG.view.camera.startPreset);
requestAnimationFrame(animate);
