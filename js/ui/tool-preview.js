// 3D preview of a tool head for the tool picker, built by the same factory as the
// tools on the machine. It is drawn with the main renderer into a corner of the page's
// canvas and copied into the dialog before the frame is drawn over it, so it needs no
// second WebGL context and costs nothing while the picker is closed.
import * as THREE from 'three';
import { CONFIG } from '../config.js';
import { renderer, scene as machineScene } from '../scene/renderer.js';
import { hardware } from '../kit.js';
import { disposeHardware } from '../modules/hardware.js';
import { getLiveSpec, liveSize, toolDefinition } from '../sim/tools.js';
import { liveCenter } from '../machine/tailstock.js';
import { shapeAt } from '../modules/design-common.js';

const FOV = 30;
const SPIN = 0.6;                              // rad/s
// Cm from the tip framed as the head: the blade or bit, not the shank. Internal tools are longer.
const REACH = 2.6;
const INTERNAL_REACH = 3.2;

const clamp = THREE.MathUtils.clamp;
const mm = (v) => `${+v.toFixed(2)} mm`;

// Surface of a design part: radii from shapeAt over z (cut at every edge) and 48 angles, outer and inner walls and
// both end faces. Units: cm (mm / 10), as the other tools. The geometry is freed by disposeHardware.
function sampledPart(design, total) {
  const cache = {};
  const cuts = [0, total];
  let end = 0;
  for (const sec of design.sections) cuts.push(end += sec.len);
  for (const f of design.features ?? []) cuts.push(f.at, ...(isFace(f) ? [f.at + f.depth, f.at + f.depth + 0.01] : [f.at + (f.len ?? f.width ?? 0)]));
  for (let z = 0; z < total; z += Math.max(total / 200, 0.25)) cuts.push(z);
  const zs = [...new Set(cuts.filter((z) => z >= 0 && z <= total).map((z) => +z.toFixed(4)))].sort((a, b) => a - b);
  const M = 48;
  const pos = [];
  const idx = [];
  const wall = (inner) => {
    const base = pos.length / 3;
    for (const z of zs) {
      for (let j = 0; j <= M; j++) {
        const th = (2 * Math.PI * j) / M;
        const r = shapeAt(design, z, th, cache);
        const rad = (inner ? r.inner : r.outer) / 10;
        pos.push(rad * Math.cos(th), z / 10, rad * Math.sin(th));
      }
    }
    for (let i = 0; i < zs.length - 1; i++) {
      for (let j = 0; j < M; j++) {
        const a = base + i * (M + 1) + j;
        const c = a + M + 1;
        idx.push(a, c, a + 1, a + 1, c, c + 1);
      }
    }
    return base;
  };
  const outer = wall(false);
  const inner = wall(true);
  for (const i of [0, zs.length - 1]) {        // end faces: the ring between the walls
    for (let j = 0; j < M; j++) {
      const o = outer + i * (M + 1) + j;
      const n = inner + i * (M + 1) + j;
      idx.push(o, o + 1, n, o + 1, n + 1, n);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geometry.setIndex(idx);
  geometry.computeVertexNormals();
  return geometry;
}

// ---- Models --------------------------------------------------------------------
// Each returns {model, tip, reach (cm of head to frame), dims, shared}

const builders = {
  mounted({ key, size }) {
    const def = toolDefinition(key);
    const { outline, profile } = hardware.getMountedToolShape(key, { size });
    const width = profile.widthMm;
    const dims = [];
    if (def.internal) dims.push(['Reach', mm(Math.max(...outline.map((p) => p[0])))]);
    else dims.push(['Width', mm(width)]);
    if (def.unit === 'R') dims.push(['Nose radius', mm(size)]);
    if (def.shape === 'round') dims.push(['Nose radius', mm((size ?? width) / 2)]);
    if (def.includedAngle) dims.push(['Angle', `${def.includedAngle}°`]);
    if (def.model?.startsWith('thread')) dims.push(['Pitch', mm(size)]);
    if (def.knurl && size) dims.push(['Pitch', mm(Math.round((size % 1) * 1000) / 100)]);
    return {
      model: hardware.createMountedTool(key, { size }),
      tip: new THREE.Vector3(),
      reach: def.internal ? INTERNAL_REACH : REACH,
      dims
    };
  },
  live({ type, size }) {
    const spec = getLiveSpec(type, liveSize(type, size));
    const shape = spec.live;
    const gear = shape.kind === 'gear';
    const dims = gear
      ? [['Module', shape.module], ['Cutter', `No. ${shape.number}`], ['Diameter', mm(shape.Rc * 20)],
        ['Width', mm(shape.maxHalfWidth * 20)]]
      : [['Diameter', mm(shape.dia)], ['Flute length', mm(shape.flute * 10)]];
    if (shape.drill) dims.push(['Point', `${CONFIG.tools.liveTools.drillPointDeg}°`]);
    return {
      model: hardware.createLiveTool(spec),
      tip: new THREE.Vector3(0, 0, gear ? shape.Rc : 0),
      reach: gear ? shape.Rc * 1.4 : clamp(shape.flute * 0.8, 1.2, 2.6),
      dims
    };
  },
  drill({ bit, dia }) {
    const def = CONFIG.tools.tailstockTools[bit];
    const model = hardware.createDrillChuck({ bit, diaMm: dia });
    const { tipX, diaMm, lengthMm } = model.userData;
    const dims = [['Diameter', mm(diaMm)]];
    if (def.pointAngle) dims.push(['Point', `${def.pointAngle}°`]);
    if (def.countersinkAngle) dims.push(['Countersink', `${def.countersinkAngle}°`]);
    dims.push(['Length', mm(lengthMm)]);
    return { model, tip: new THREE.Vector3(tipX, 0, 0), reach: clamp(diaMm / 8, REACH, 4), dims };
  },
  center() {
    const model = liveCenter.clone();          // shares the machine's geometry
    model.position.set(0, 0, 0);
    model.visible = true;
    return { model, tip: new THREE.Vector3(-3.2, 0, 0), reach: 3.4, dims: [['Point', '60°']], shared: true };
  },
  // A turned part from the design dialog: outside, bore and features sampled with shapeAt (Y is the lathe axis)
  part({ design, total, maxDia }) {
    const material = new THREE.MeshStandardMaterial({ color: '#c9a46a', roughness: 0.55, side: THREE.DoubleSide });
    material.userData.owned = true;   // freed with the geometry by disposeHardware
    const mesh = new THREE.Mesh(sampledPart(design, total), material);
    mesh.rotation.z = -Math.PI / 2;   // the lathe axis lies along X, free end to the right
    mesh.position.x = -total / 20;
    const model = new THREE.Group();
    model.add(mesh);
    return {
      model,
      tip: new THREE.Vector3(),
      reach: 100,                       // frame the whole part
      dims: [['Length', mm(total)], ['Max Ø', mm(maxDia)]]
    };
  },
  chisel({ key, widthMm }) {
    const def = CONFIG.tools.manualTools[key];
    const width = widthMm ?? def.widthMm;
    const dims = [['Width', mm(width)]];
    if (def.skewAngle) dims.push(['Skew', `${def.skewAngle}°`]);
    if (def.front === 'vee') dims.push(['Point', `${Math.round((2 * Math.atan(1 / def.slope) * 180) / Math.PI)}°`]);
    if (def.front === 'ellipse') dims.push(['Nose', mm((width / 2) * def.noseRatio)]);
    if (def.thickness) dims.push(['Thickness', mm(def.thickness * 10)]);
    if (def.wheelRadius) dims.push(['Wheel', `Ø${mm(def.wheelRadius * 20)}`]);
    return {
      model: hardware.createManualTool(key, { widthMm: width }),
      tip: new THREE.Vector3(),
      reach: REACH,
      dims
    };
  }
};

// ---- View ----------------------------------------------------------------------
export const previewElement = document.createElement('div');
previewElement.className = 'tp-preview';
const stage = document.createElement('div');
stage.className = 'tp-stage';
const canvas = document.createElement('canvas');
canvas.setAttribute('role', 'img');
const caption = document.createElement('div');
caption.className = 'tp-caption';
const useLine = document.createElement('div');   // what the tool is for, and which way to feed
useLine.className = 'tp-use';
const dimLine = document.createElement('div');
dimLine.className = 'tp-dims';
stage.append(canvas);
previewElement.append(caption, useLine, stage, dimLine);
export const previewStage = stage;

let view = null;                               // scene and camera, made on first use
let current = null;                            // {id, model, centre, distance, shared}
let yaw = 0;
let pitch = 0;
let zoom = 1;
let last = 0;
let held = 0;                                  // time before which it does not turn by itself

function makeView() {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#1b212c');
  const light = new THREE.DirectionalLight('#ffffff', 1.6);
  scene.add(new THREE.HemisphereLight('#dbeafe', '#30343c', 1.1), light);
  return { scene, light, camera: new THREE.PerspectiveCamera(FOV, 1, 0.05, 400) };
}

function drop() {
  if (!current) return;
  // A cloned model uses the machine's own geometry, which must not be freed
  if (current.shared) current.model.removeFromParent();
  else disposeHardware(current.model);
  current = null;
}

/** Shows the tool described by `spec` ({kind, ...}); name is the caption, use one line about it. */
export function showPreview(spec, name, use = '') {
  caption.textContent = name;
  useLine.textContent = use;
  useLine.hidden = !use;
  canvas.setAttribute('aria-label', `3D view of ${name}`);
  const id = JSON.stringify(spec);
  if (current?.id === id) return;
  view ??= makeView();
  view.scene.environment = machineScene.environment;
  view.scene.environmentIntensity = machineScene.environmentIntensity;
  const before = current?.kind;
  drop();
  dimLine.replaceChildren();
  let built;
  try {
    built = builders[spec.kind](spec);
  } catch (err) {
    console.warn('No preview', err);
    caption.textContent = `${name} (no preview)`;
    return;
  }
  const { model, tip, reach, dims, shared } = built;
  view.scene.add(model);
  model.updateMatrixWorld(true);
  // Frame the head: the part of the model near the tip
  const box = new THREE.Box3().setFromObject(model);
  const near = new THREE.Box3(tip.clone().subScalar(reach), tip.clone().addScalar(reach)).intersect(box);
  const head = near.isEmpty() ? box : near;
  const radius = head.getSize(new THREE.Vector3()).length() / 2;
  current = {
    id, model, shared, kind: spec.kind,
    centre: head.getCenter(new THREE.Vector3()),
    distance: (radius * 1.05) / Math.sin(THREE.MathUtils.degToRad(FOV / 2))
  };
  if (before !== spec.kind) {                  // a new kind of tool: back to the usual view
    yaw = spec.kind === 'drill' || spec.kind === 'center' ? -0.9 : 2.5;
    pitch = 0.6;
    zoom = 1;
  }
  for (const [label, value] of dims) {
    const item = document.createElement('span');
    const b = document.createElement('b');
    b.textContent = value;
    item.append(`${label} `, b);
    dimLine.append(item);
  }
}

export function closePreview() {
  drop();
  last = 0;
  pointers.clear();
}

/** Called each frame before the main view is drawn; does nothing while the picker is closed. */
export function drawPreview(now) {
  if (!current) return;
  const dt = last ? Math.min((now - last) / 1000, 0.05) : 0;
  last = now;
  if (!pointers.size && now > held) yaw += SPIN * dt;
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  if (w < 10 || h < 10) return;
  const ratio = renderer.getPixelRatio();
  const cw = Math.floor(w * ratio);
  const ch = Math.floor(h * ratio);
  if (canvas.width !== cw || canvas.height !== ch) {
    canvas.width = cw;
    canvas.height = ch;
  }
  const { scene, camera, light } = view;
  const d = current.distance / zoom;
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  camera.position.set(Math.cos(pitch) * Math.sin(yaw), Math.sin(pitch), Math.cos(pitch) * Math.cos(yaw))
    .multiplyScalar(d).add(current.centre);
  camera.lookAt(current.centre);
  light.position.copy(camera.position).sub(current.centre);
  light.position.y += d * 0.6;

  renderer.setViewport(0, 0, w, h);
  renderer.setScissor(0, 0, w, h);
  renderer.setScissorTest(true);
  renderer.clear();
  renderer.render(scene, camera);
  renderer.setScissorTest(false);
  const ctx = canvas.getContext('2d');
  ctx.drawImage(renderer.domElement, 0, renderer.domElement.height - ch, cw, ch, 0, 0, cw, ch);
}

// ---- Turn and zoom ---------------------------------------------------------------
const pointers = new Map();

canvas.addEventListener('pointerdown', (e) => {
  canvas.setPointerCapture(e.pointerId);
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
});
canvas.addEventListener('pointermove', (e) => {
  const p = pointers.get(e.pointerId);
  if (!p) return;
  const spread = () => {
    const [a, b] = [...pointers.values()];
    return Math.hypot(a.x - b.x, a.y - b.y);
  };
  if (pointers.size > 1) {
    const was = spread();
    p.x = e.clientX;
    p.y = e.clientY;
    if (was > 10) zoom = clamp((zoom * spread()) / was, 0.25, 4);
  } else {
    yaw -= (e.clientX - p.x) * 0.012;
    pitch = clamp(pitch + (e.clientY - p.y) * 0.012, -1.45, 1.45);
    p.x = e.clientX;
    p.y = e.clientY;
  }
});
const release = (e) => {
  pointers.delete(e.pointerId);
  held = performance.now() + 1500;
};
canvas.addEventListener('pointerup', release);
canvas.addEventListener('pointercancel', release);
canvas.addEventListener('wheel', (e) => {
  e.preventDefault();
  zoom = clamp(zoom * Math.exp(-clamp(e.deltaY * (e.deltaMode === 1 ? 16 : 1), -200, 200) * 0.002), 0.25, 4);
}, { passive: false });
