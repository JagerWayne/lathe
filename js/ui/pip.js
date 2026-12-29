// Top-down picture-in-picture render and its 2D overlay.
import { CONFIG } from '../config.js';
import { SPINDLE_Y } from '../constants.js';
import { state, getToolWorldX } from '../state.js';
import { renderer, scene, pipCam } from '../scene/renderer.js';
import { pipFrame } from '../input/carve.js';
import { profileRadii, innerRadii, sliceIndexAt } from '../workpiece/profile.js';
import { getDrill, getTailTipWorldX } from '../machine/tailstock.js';
import { getMountedToolSpec, getChiselSpec } from '../sim/tools.js';
import { drawBlueprintOverlay } from '../project/blueprint.js';

const style = CONFIG.view.pip;
const pipHudCanvas = document.getElementById('pip-hud');
const pipCtx = pipHudCanvas.getContext('2d');

export function renderPiP() {
  if (state.pipMode === 'off') return;
  const rect = pipFrame.getBoundingClientRect();
  if (rect.width < 10 || rect.height < 10) return;

  const manual = state.carvingMode === 'manual';
  const focusX = manual ? state.manualWorldX : getToolWorldX();
  const activeZ = manual ? state.manualWorldZ : state.carriageZ;
  const halfH = state.pipMode === 'split' ? style.splitHalfHeight : style.halfHeight;
  const halfW = halfH * (rect.width / rect.height);
  // Slide the view so the tip stays clear of the footer on large stock
  const focusZ = Math.max(style.focusZ, activeZ - halfH * 0.2);

  pipCam.left = -halfW;
  pipCam.right = halfW;
  pipCam.top = halfH;
  pipCam.bottom = -halfH;
  pipCam.position.set(focusX, style.cameraHeight, focusZ);
  pipCam.lookAt(focusX, SPINDLE_Y, focusZ);
  pipCam.updateProjectionMatrix();

  const glLeft = Math.round(rect.left);
  const glBottom = Math.round(window.innerHeight - rect.bottom);
  const glWidth = Math.round(rect.width);
  const glHeight = Math.round(rect.height);
  renderer.setScissorTest(true);
  renderer.setViewport(glLeft, glBottom, glWidth, glHeight);
  renderer.setScissor(glLeft, glBottom, glWidth, glHeight);
  renderer.clearDepth();
  renderer.render(scene, pipCam);
  renderer.setScissorTest(false);

  // 2D overlay: ruler, centerline, blueprint, tool outline and readout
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

  const toX = (wx) => (wx - (focusX - halfW)) * (rect.width / (halfW * 2));
  const toY = (wz) => (wz - (focusZ - halfH)) * (rect.height / (halfH * 2));

  pipCtx.strokeStyle = style.gridColor;
  pipCtx.lineWidth = 1;
  for (let gx = Math.floor(focusX - halfW); gx <= Math.ceil(focusX + halfW); gx++) {
    pipCtx.beginPath();
    pipCtx.moveTo(toX(gx), 0);
    pipCtx.lineTo(toX(gx), rect.height);
    pipCtx.stroke();
    pipCtx.fillStyle = style.rulerColor;
    pipCtx.fillRect(toX(gx) - 0.5, rect.height - 30, 1, 8);
  }
  pipCtx.strokeStyle = style.centerlineColor;
  pipCtx.setLineDash([5, 4]);
  pipCtx.beginPath();
  pipCtx.moveTo(0, toY(0));
  pipCtx.lineTo(rect.width, toY(0));
  pipCtx.stroke();
  pipCtx.setLineDash([]);

  drawBlueprintOverlay(pipCtx, toX, toY);

  // Active tool outline, to scale (mm -> cm)
  const shape = (points) => {
    pipCtx.beginPath();
    points.forEach(([x, z], i) => pipCtx[i ? 'lineTo' : 'moveTo'](toX(x), toY(z)));
    pipCtx.closePath();
    pipCtx.fill();
    pipCtx.stroke();
  };
  const tool = manual ? getChiselSpec() : getMountedToolSpec();
  pipCtx.fillStyle = style.toolColor;
  pipCtx.globalAlpha = 0.6;
  pipCtx.strokeStyle = style.textColor;
  shape(tool.outline.map(([x, z]) => [focusX + x / 10, activeZ + z / 10]));
  const drill = getDrill();
  if (drill) {
    const tip = getTailTipWorldX();
    shape(drill.outline.map(([x, r]) => [tip + x / 10, r / 10]));
  }
  pipCtx.globalAlpha = 1;

  const tx = toX(focusX);
  const ty = toY(activeZ);
  pipCtx.strokeStyle = style.crosshairColor;
  pipCtx.lineWidth = 1.25;
  pipCtx.beginPath();
  pipCtx.moveTo(tx - 8, ty); pipCtx.lineTo(tx + 8, ty);
  pipCtx.moveTo(tx, ty - 8); pipCtx.lineTo(tx, ty + 8);
  pipCtx.stroke();

  const i = sliceIndexAt(focusX);
  let text = `Ø${(i >= 0 ? profileRadii[i] * 20 : 0).toFixed(1)}`;
  if (i >= 0 && innerRadii[i] > 0) text += ` ID${(innerRadii[i] * 20).toFixed(1)}`;
  text += `  W${(tool.profile.widthMm).toFixed(tool.profile.widthMm < 10 ? 1 : 0)}  DOC ${state.cutDepth.toFixed(2)}`;
  pipCtx.fillStyle = style.footerColor;
  pipCtx.fillRect(0, rect.height - 22, rect.width, 22);
  pipCtx.fillStyle = style.textColor;
  pipCtx.font = '700 10px ui-monospace, Menlo, monospace';
  pipCtx.fillText(text, 6, rect.height - 8);
  pipCtx.restore();
}

