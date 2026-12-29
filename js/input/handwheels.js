// Drag the 3D handwheels and operate the headstock control panel.
import * as THREE from 'three';
import { CONFIG } from '../config.js';
import { state } from '../state.js';
import { canvas, camera, controls } from '../scene/renderer.js';
import { crossWheel, apron, carriageGroup } from '../machine/carriage.js';
import { tailHandwheel } from '../machine/tailstock.js';
import { controlPanel } from '../machine/extras.js';
import { nudge, setPower, setRpm, toggleGear } from '../ui/panels.js';

const { handwheels } = CONFIG.ui;
const viewport = document.getElementById('viewport');
const raycaster = new THREE.Raycaster();
const centre = new THREE.Vector3();

// Generous invisible touch targets around each wheel
function hitDisc(parent, radius) {
  const m = new THREE.Mesh(new THREE.SphereGeometry(radius, 12, 8), new THREE.MeshBasicMaterial());
  m.visible = false;
  parent.add(m);
}
const wheels = [
  { object: crossWheel, key: 'carriageZ', perRev: -handwheels.crossCmPerRev, radius: 1.9 },
  { object: apron.userData.wheel, key: 'carriageX', perRev: -handwheels.carriageCmPerRev, radius: 2.2 },
  { object: tailHandwheel, key: 'quillExt', perRev: handwheels.quillCmPerRev, radius: 3.8 }
];
for (const w of wheels) hitDisc(w.object, w.radius);

let drag = null;

function screenPoint(object) {
  object.getWorldPosition(centre).project(camera);
  const rect = canvas.getBoundingClientRect();
  return { x: rect.left + ((centre.x + 1) / 2) * rect.width, y: rect.top + ((1 - centre.y) / 2) * rect.height };
}

function pick(e) {
  const rect = canvas.getBoundingClientRect();
  raycaster.setFromCamera(new THREE.Vector2(
    ((e.clientX - rect.left) / rect.width) * 2 - 1,
    -((e.clientY - rect.top) / rect.height) * 2 + 1
  ), camera);
  const targets = [...controlPanel.userData.pickables, tailHandwheel];
  if (carriageGroup.visible) targets.push(crossWheel, apron.userData.wheel);
  const hit = raycaster.intersectObjects(targets, true)[0];
  if (!hit) return null;
  for (let o = hit.object; o; o = o.parent) {
    if (o.userData.action) return { action: o.userData.action };
    const wheel = wheels.find((w) => w.object === o);
    if (wheel) return { wheel };
  }
  return null;
}

// Capture on the parent so the orbit controls and carving never see these drags
viewport.addEventListener('pointerdown', (e) => {
  if (state.measuring || drag) return;
  const target = pick(e);
  if (!target) return;
  e.stopPropagation();
  if (target.action === 'start') return setPower(true);
  if (target.action === 'stop') return setPower(false);
  if (target.action === 'gear') return toggleGear();
  controls.enabled = false;
  viewport.setPointerCapture(e.pointerId);
  if (target.action === 'speed') {
    drag = { id: e.pointerId, speed: true, x: e.clientX, y: e.clientY, rpm: state.targetRPM };
    return;
  }
  const c = screenPoint(target.wheel.object);
  drag = { id: e.pointerId, wheel: target.wheel, c, angle: Math.atan2(e.clientY - c.y, e.clientX - c.x) };
}, { capture: true });

viewport.addEventListener('pointermove', (e) => {
  if (!drag || e.pointerId !== drag.id) return;
  if (drag.speed) {
    setRpm(drag.rpm + ((e.clientX - drag.x) - (e.clientY - drag.y)) * 10);
    return;
  }
  const angle = Math.atan2(e.clientY - drag.c.y, e.clientX - drag.c.x);
  let delta = angle - drag.angle;
  delta -= Math.PI * 2 * Math.round(delta / (Math.PI * 2));
  drag.angle = angle;
  // Screen angles run clockwise; clockwise feeds in / forward
  nudge(drag.wheel.key, (delta / (Math.PI * 2)) * drag.wheel.perRev);
});

function release(e) {
  if (!drag || e.pointerId !== drag.id) return;
  drag = null;
  controls.enabled = true;
}
viewport.addEventListener('pointerup', release);
viewport.addEventListener('pointercancel', release);
