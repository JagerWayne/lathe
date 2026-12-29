// Procedural textures and shared materials.
import * as THREE from 'three';
import { CONFIG } from '../config.js';

function createWoodTexture() {
  const c = document.createElement('canvas');
  c.width = 512; c.height = 512;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#c9935b';
  ctx.fillRect(0, 0, 512, 512);
  for (let y = 0; y < 512; y++) {
    const wave = Math.sin(y * 0.09) * 14 + Math.sin(y * 0.025) * 24;
    const shade = 185 + Math.sin((y + wave) * 0.18) * 28 + (Math.random() - 0.5) * 8;
    ctx.fillStyle = `rgb(${Math.min(255, shade + 24)}, ${Math.min(255, shade - 22)}, ${Math.max(40, shade - 78)})`;
    ctx.fillRect(0, y, 512, 1);
  }
  ctx.globalAlpha = 0.16;
  for (let i = 0; i < 180; i++) {
    ctx.fillStyle = i % 2 ? '#5c3317' : '#e8c396';
    ctx.fillRect(0, Math.random() * 512, 512, 1 + Math.random() * 2);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createBrushedMetalTexture() {
  const c = document.createElement('canvas');
  c.width = 256; c.height = 256;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#d4dbe4';
  ctx.fillRect(0, 0, 256, 256);
  for (let y = 0; y < 256; y++) {
    const v = 192 + Math.floor((Math.random() - 0.5) * 42);
    ctx.fillStyle = `rgb(${v},${v + 4},${v + 10})`;
    ctx.fillRect(0, y, 256, 1);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// End faces: growth rings (wood) or facing-cut swirl (metal), used with planar cap UVs
function createEndFaceTexture(isWood) {
  const c = document.createElement('canvas');
  c.width = 512; c.height = 512;
  const ctx = c.getContext('2d');
  ctx.fillStyle = isWood ? '#d3a46c' : '#d4dbe4';
  ctx.fillRect(0, 0, 512, 512);
  const step = isWood ? 11 : 3;
  for (let r = 4; r < 370; r += step) {
    const v = 170 + Math.floor(Math.random() * 70);
    ctx.strokeStyle = isWood
      ? `rgba(110, 62, 28, ${0.25 + Math.random() * 0.45})`
      : `rgb(${v},${v + 4},${v + 10})`;
    ctx.lineWidth = isWood ? 1.5 + Math.random() * 4 : 1.5;
    ctx.beginPath();
    ctx.arc(256 + (isWood ? 7 : 0), 256, r + (isWood ? Math.random() * 3 : 0), 0, Math.PI * 2);
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

const woodTex = createWoodTexture();
const metalTex = createBrushedMetalTexture();

const surface = (name, extra = {}) => new THREE.MeshStandardMaterial({ ...CONFIG.appearance.surfaces[name], ...extra });

export const matRed = surface('red');
export const matYellow = surface('yellow');
export const matBlack = surface('black');
export const matAnodized = surface('anodized');
export const matSteel = surface('steel', { map: metalTex });
export const matDarkSteel = surface('darkSteel');
export const matBrass = surface('brass');
export const matCarbide = surface('carbide');
export const matHandleWood = surface('handleWood', { map: woodTex });
export const matBench = surface('bench');

// [side, end caps] material pairs, indexed by state.material
export const STOCK_MATERIALS = {
  wood: [surface('stockWood', { map: woodTex }), surface('stockWoodEnd', { map: createEndFaceTexture(true) })],
  metal: [surface('stockMetal', { map: metalTex }), surface('stockMetalEnd', { map: createEndFaceTexture(false) })]
};
