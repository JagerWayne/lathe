// Pooled chips and sparks (InstancedMesh).
import * as THREE from 'three';
import { CONFIG } from './config.js';
import { state } from './state.js';
import { scene } from './scene/renderer.js';

const settings = CONFIG.physics.particles;
const MAX_PARTICLES = settings.max;
const pGeo = new THREE.BoxGeometry(0.18, 0.08, 0.34);
const pMatWood = new THREE.MeshStandardMaterial({ color: settings.wood.color, roughness: 0.8 });
const pMatSpark = new THREE.MeshBasicMaterial({ color: settings.metal.color });
const particleMesh = new THREE.InstancedMesh(pGeo, pMatWood, MAX_PARTICLES);
particleMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
scene.add(particleMesh);

const particles = Array.from({ length: MAX_PARTICLES }, () => ({
  active: false, life: 0, maxLife: 0.5,
  x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, rx: 0, ry: 0, rz: 0
}));
let pCursor = 0;
const dummyObj = new THREE.Object3D();

export function spawnParticles(wx, wy, wz, count, isMetal) {
  particleMesh.material = isMetal ? pMatSpark : pMatWood;
  const speedBoost = Math.min(2.2, Math.abs(state.currentRPM) / 900);
  for (let n = 0; n < count; n++) {
    const p = particles[pCursor];
    pCursor = (pCursor + 1) % MAX_PARTICLES;
    p.active = true;
    p.life = 0;
    const [minLife, maxLife] = (isMetal ? settings.metal : settings.wood).life;
    p.maxLife = minLife + Math.random() * (maxLife - minLife);
    p.x = wx + (Math.random() - 0.5) * 0.3;
    p.y = wy + (Math.random() - 0.5) * 0.3;
    p.z = wz + (Math.random() - 0.5) * 0.2;
    const dirY = state.direction > 0 ? 1 : -1;
    p.vx = (Math.random() - 0.5) * (isMetal ? 18 : 10);
    p.vy = (dirY * (6 + Math.random() * 14) + 6) * speedBoost;
    p.vz = (4 + Math.random() * 12) * speedBoost;
    p.rx = Math.random() * 6; p.ry = Math.random() * 6; p.rz = Math.random() * 6;
  }
}

export function updateParticles(dt) {
  for (let i = 0; i < MAX_PARTICLES; i++) {
    const p = particles[i];
    if (!p.active) {
      dummyObj.position.set(0, -100, 0);
      dummyObj.scale.setScalar(0.001);
      dummyObj.updateMatrix();
      particleMesh.setMatrixAt(i, dummyObj.matrix);
      continue;
    }
    p.life += dt;
    if (p.life >= p.maxLife || p.y < 0.1) {
      p.active = false;
      continue;
    }
    p.vy -= settings.gravity * dt;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.z += p.vz * dt;
    p.rx += 9 * dt;
    p.ry += 7 * dt;
    const s = 1 - p.life / p.maxLife;
    dummyObj.position.set(p.x, p.y, p.z);
    dummyObj.rotation.set(p.rx, p.ry, p.rz);
    dummyObj.scale.set(s, s, s * settings[state.material].stretch);
    dummyObj.updateMatrix();
    particleMesh.setMatrixAt(i, dummyObj.matrix);
  }
  particleMesh.instanceMatrix.needsUpdate = true;
}
