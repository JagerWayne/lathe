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
import './ui/drawer.js';
import { splashActive, updateSplash } from './ui/splash.js';
import './ui/cut-part.js';
import './ui/parts-list.js';
import './ui/photo.js';
import './ui/sidebar.js';
import './project/part-save.js';
import './ui/offline.js';
import './ui/settings.js';
import './ui/problems.js';
import './ui/whats-new.js';
import { updateToolButton } from './ui/tool-picker.js';
import { drawPreview } from './ui/tool-preview.js';
import { updateMilling } from './ui/milling.js';
import { restoreView, refitOnResize, followWork } from './scene/fit.js';
import { initPanels } from './ui/panels.js';
import { updateScore, loadProjectText } from './ui/project.js';
import './ui/stl-import-dialog.js';
import { updateShapeGuide } from './ui/shape-guide.js';
import { updateHud } from './ui/hud.js';
import { updateLesson } from './ui/help.js';
import { updateWidgets } from './ui/widgets.js';
import { updateHandBar } from './ui/hand-bar.js';
import { renderPiP } from './ui/pip.js';
import { quality, updateQuality } from './scene/quality.js';
import { batchMachine } from './machine/batch.js';
import { updateMeasure, measureAt } from './input/measure.js';
import './ui/drawing.js';
import './ui/design-dialog.js';
import './ui/part-cards.js';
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
batchMachine();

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
  getCollision, readPose, backOff, currentScore, quality, stlBuffer, projectText, loadProjectText, measureAt, executor, live, gearmath
};

const timer = typeof THREE.Timer === 'function' ? new THREE.Timer() : null;
let fallbackLast = performance.now();
let frame = 0;

function handleResize() {
  const w = window.innerWidth;
  const h = window.innerHeight;
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  renderer.setPixelRatio(quality.pixelRatio());
  renderer.setSize(w, h, false);
  refitOnResize();
}
window.addEventListener('resize', handleResize);
quality.onChange = handleResize;
window.addEventListener('orientationchange', () => setTimeout(handleResize, 120));

// Resting (view.json "rest"): any touch, key, scroll or resize wakes the view at once
let lastWake = -Infinity;
for (const type of ['pointerdown', 'pointermove', 'pointerup', 'wheel', 'keydown', 'touchstart', 'input', 'change', 'resize']) {
  window.addEventListener(type, () => { lastWake = performance.now(); }, { capture: true, passive: true });
}
const seenCamera = new Float64Array(7);
let restFrame = 0;
/** True while something may be changing on screen. A dialog (the picker, a question) counts as busy. */
function busy(now) {
  if (splashActive || now - lastWake < CONFIG.view.rest.afterMs) return true;
  if (state.powerOn || state.currentRPM > 0 || state.live.on || state.feed.dir || state.collisionActive) return true;
  if (executor.isBusy() || document.querySelector('dialog[open]')) return true;
  const p = camera.position;
  const q = camera.quaternion;
  const now7 = [p.x, p.y, p.z, q.x, q.y, q.z, q.w];
  let moved = false;
  for (let i = 0; i < 7; i++) {
    if (now7[i] !== seenCamera[i]) moved = true;
    seenCamera[i] = now7[i];
  }
  return moved;
}

function animate(now) {
  requestAnimationFrame(animate);

  let dt = 0.016;
  if (timer) {
    timer.update(now);
    dt = Math.max(0, Math.min(timer.getDelta(), 0.05));   // the first frame can be negative
  } else {
    dt = Math.max(0, Math.min((now - fallbackLast) * 0.001, 0.05));
    fallbackLast = now;
  }

  if (splashActive) updateSplash(dt);
  else controls.update();
  updateMachineTransforms(dt, executor.frame(dt));
  if (!splashActive) followWork();   // Work view: after the machine has moved

  // Resting: nothing moving and no touch for a moment. The picture is then drawn every few frames
  const resting = !busy(now);
  restFrame++;
  const draw = !resting || restFrame % CONFIG.view.rest.every === 0;
  updateQuality(now, !splashActive && !resting);

  if (draw) {
    drawPreview(now);   // the picker's 3D view; drawn first, as the main view covers it
    renderer.setScissorTest(false);
    renderer.setViewport(0, 0, window.innerWidth, window.innerHeight);
    renderer.clear();
    renderer.render(scene, camera);
    if (!splashActive) renderPiP();
  }

  // Readouts and widgets at half the frame rate: they cost more than they need to
  if (frame % 2 === 0) {
    updateHud();
    updateHandBar();   // before the widgets, which stand on it
    updateWidgets();
    updateMilling();
    updateToolButton();
  }
  updateSound();
  if (frame++ % 20 === 0) {
    updateScore();
    updateShapeGuide();
    updateMeasure();
    updateLesson();
  }
}

// Frame the start view once the parts are in their places
updateMachineTransforms(0);
restoreView();
requestAnimationFrame(animate);
