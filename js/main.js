// Entry point: applies the theme, builds the machine and runs the frame loop.
import * as THREE from 'three';
import { CONFIG } from './config.js';
import { state, stock, dro, getToolWorldX } from './state.js';
import { renderer, scene, camera, controls } from './scene/renderer.js';
import './machine/frame.js';
import { buildWorkpieceMesh, workpieceMesh, markWorkpieceDirty } from './workpiece/mesh.js';
import { profileRadii, sliceIndexAt } from './workpiece/profile.js';
import { updateParticles } from './particles.js';
import { getCollision, readPose, backOff } from './sim/collision.js';
import { updateMachineTransforms } from './sim/update.js';
import './ui/sheet.js';
import { initPanels } from './ui/panels.js';
import { updateDro } from './ui/dro.js';
import { renderPiP } from './ui/pip.js';

for (const [name, value] of Object.entries(CONFIG.appearance.theme)) {
  document.documentElement.style.setProperty(`--${name}`, value);
}

buildWorkpieceMesh();
initPanels();

// Handle for tests, debugging and add-ons
window.latheSim = {
  config: CONFIG, state, stock, dro, camera, controls, scene,
  profileRadii,
  get workpieceMesh() { return workpieceMesh; },
  markWorkpieceDirty,
  getCollision, readPose, backOff
};

const timer = typeof THREE.Timer === 'function' ? new THREE.Timer() : null;
let fallbackLast = performance.now();

const hudRpm = document.getElementById('hud-rpm');
const hudDia = document.getElementById('hud-dia');

function handleResize() {
  const w = window.innerWidth;
  const h = window.innerHeight;
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, CONFIG.appearance.scene.maxPixelRatio));
  renderer.setSize(w, h, false);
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

  controls.update();
  updateMachineTransforms(dt);
  updateParticles(dt);

  // Main 3D viewport render
  const w = window.innerWidth;
  const h = window.innerHeight;
  renderer.setScissorTest(false);
  renderer.setViewport(0, 0, w, h);
  renderer.clear();
  renderer.render(scene, camera);

  // Secondary Top-Down Orthographic PiP render
  renderPiP();

  // Update compact Top HUD readouts
  hudRpm.textContent = `${Math.round(Math.abs(state.currentRPM))}${state.direction < 0 && state.currentRPM !== 0 ? 'R' : ''}`;
  const activeX = state.carvingMode === 'manual' ? state.manualWorldX : getToolWorldX();
  const idx = sliceIndexAt(activeX);
  hudDia.textContent = `${(idx >= 0 ? profileRadii[idx] * 20 : stock.dia * 10).toFixed(1)}mm`;
  updateDro();
}

requestAnimationFrame(animate);
