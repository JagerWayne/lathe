// Top-down picture-in-picture render and its 2D overlay.
import { CONFIG } from '../config.js';
import { SPINDLE_Y } from '../constants.js';
import { state, getToolWorldX } from '../state.js';
import { renderer, scene, pipCam } from '../scene/renderer.js';
import { pipFrame } from '../input/carve.js';
import { profileRadii, sliceIndexAt } from '../workpiece/profile.js';

const style = CONFIG.view.pip;

const pipHudCanvas = document.getElementById('pip-hud');
const pipCtx = pipHudCanvas.getContext('2d');

export function renderPiP() {
  if (state.pipMode === 'off') return;

  const rect = pipFrame.getBoundingClientRect();
  if (rect.width < 10 || rect.height < 10) return;

  const w = window.innerWidth;
  const h = window.innerHeight;
  const aspect = rect.width / rect.height;

  // Focus PiP overhead on active tool tip
  const focusX = state.carvingMode === 'manual' ? state.manualWorldX : getToolWorldX();
  const focusZ = style.focusZ;
  const halfH = state.pipMode === 'split' ? style.splitHalfHeight : style.halfHeight;
  const halfW = halfH * aspect;

  pipCam.left = -halfW;
  pipCam.right = halfW;
  pipCam.top = halfH;
  pipCam.bottom = -halfH;
  pipCam.position.set(focusX, style.cameraHeight, focusZ);
  pipCam.lookAt(focusX, SPINDLE_Y, focusZ);
  pipCam.updateProjectionMatrix();

  // Convert CSS rect to WebGL bottom-left coordinates
  const glLeft = Math.round(rect.left);
  const glBottom = Math.round(h - rect.bottom);
  const glWidth = Math.round(rect.width);
  const glHeight = Math.round(rect.height);

  renderer.setScissorTest(true);
  renderer.setViewport(glLeft, glBottom, glWidth, glHeight);
  renderer.setScissor(glLeft, glBottom, glWidth, glHeight);
  renderer.clearDepth();
  renderer.render(scene, pipCam);
  renderer.setScissorTest(false);

  // Draw crisp 2D precision HUD overlay (ruler, crosshair, Ø, DOC, tool silhouette)
  const dpr = Math.min(window.devicePixelRatio || 1, CONFIG.appearance.scene.maxPixelRatio);
  const cw = Math.round(rect.width * dpr);
  const ch = Math.round(rect.height * dpr);
  if (pipHudCanvas.width !== cw || pipHudCanvas.height !== ch) {
    pipHudCanvas.width = cw;
    pipHudCanvas.height = ch;
  }

  pipCtx.save();
  pipCtx.scale(dpr, dpr);
  pipCtx.clearRect(0, 0, rect.width, rect.height);

  const pxPerCmX = rect.width / (halfW * 2);
  const pxPerCmZ = rect.height / (halfH * 2);

  const worldToHudX = (wx) => (wx - (focusX - halfW)) * pxPerCmX;
  const worldToHudY = (wz) => (wz - (focusZ - halfH)) * pxPerCmZ;

  // Subtle 1 cm grid + top millimeter ruler
  pipCtx.strokeStyle = style.gridColor;
  pipCtx.lineWidth = 1;
  const xStart = Math.floor(focusX - halfW);
  const xEnd = Math.ceil(focusX + halfW);
  for (let gx = xStart; gx <= xEnd; gx++) {
    const px = worldToHudX(gx);
    pipCtx.beginPath();
    pipCtx.moveTo(px, 0);
    pipCtx.lineTo(px, rect.height);
    pipCtx.stroke();
    // Bottom cm ruler ticks
    pipCtx.fillStyle = style.rulerColor;
    pipCtx.fillRect(px - 0.5, rect.height - 8, 1, 8);
  }

  // Spindle centerline (Z = 0)
  const clY = worldToHudY(0);
  pipCtx.strokeStyle = style.centerlineColor;
  pipCtx.setLineDash([5, 4]);
  pipCtx.beginPath();
  pipCtx.moveTo(0, clY);
  pipCtx.lineTo(rect.width, clY);
  pipCtx.stroke();
  pipCtx.setLineDash([]);

  // Active tool crosshair & silhouette
  const activeX = focusX;
  const activeZ = state.carvingMode === 'manual' ? state.manualWorldZ : state.carriageZ;
  const tx = worldToHudX(activeX);
  const ty = worldToHudY(activeZ);

  pipCtx.strokeStyle = style.crosshairColor;
  pipCtx.lineWidth = 1.25;
  pipCtx.beginPath();
  pipCtx.moveTo(tx - 10, ty); pipCtx.lineTo(tx + 10, ty);
  pipCtx.moveTo(tx, ty - 10); pipCtx.lineTo(tx, ty + 10);
  pipCtx.stroke();

  // Tool tip silhouette
  pipCtx.fillStyle = style.toolColor;
  pipCtx.beginPath();
  pipCtx.moveTo(tx, ty);
  pipCtx.lineTo(tx - 5, ty + 12);
  pipCtx.lineTo(tx + 5, ty + 12);
  pipCtx.closePath();
  pipCtx.fill();

  // Readout footer inside PiP
  const idx = sliceIndexAt(activeX);
  const curDiaMm = idx >= 0 ? profileRadii[idx] * 20 : 0;
  pipCtx.fillStyle = style.footerColor;
  pipCtx.fillRect(0, rect.height - 22, rect.width, 22);
  pipCtx.fillStyle = style.textColor;
  pipCtx.font = '700 10px ui-monospace, Menlo, monospace';
  pipCtx.fillText(`Ø ${curDiaMm.toFixed(1)}mm  DOC ${state.lastDOC.toFixed(2)}mm`, 6, rect.height - 8);

  pipCtx.restore();
}
