// Renderer, scene, cameras, reflections and fixed lights.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { CONFIG } from '../config.js';
import { SPINDLE_Y } from '../constants.js';

const { appearance: look, view } = CONFIG;
const lights = look.lights;

export const canvas = document.getElementById('gl-canvas');
export let renderer;
try {
  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  } catch {
    // Firefox has no software fallback: a plain context can work where this one is refused
    renderer = new THREE.WebGLRenderer({ canvas, antialias: false });
  }
} catch (err) {
  document.getElementById('webgl-fallback').style.display = 'flex';
  throw err;
}

renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, view.graphics.levels[0].pixelRatio));
renderer.setSize(window.innerWidth, window.innerHeight, false);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = look.scene.exposure;
renderer.autoClear = false;

export const scene = new THREE.Scene();
scene.background = new THREE.Color(look.scene.background);
scene.fog = new THREE.Fog(look.scene.background, look.scene.fogNear, look.scene.fogFar);

// Main Perspective Camera
export const camera = new THREE.PerspectiveCamera(view.camera.fov, window.innerWidth / window.innerHeight, view.camera.near, view.camera.far);
const startView = view.presets[view.camera.startPreset];
camera.position.fromArray(startView.position);

export const controls = new OrbitControls(camera, canvas);
controls.target.fromArray(startView.target);
controls.enableDamping = true;
controls.dampingFactor = view.camera.damping;
controls.minDistance = view.camera.minDistance;
controls.maxDistance = view.camera.maxDistance;
controls.maxPolarAngle = THREE.MathUtils.degToRad(view.camera.maxPolarAngleDeg);
controls.update();

// Secondary Top-Down Orthographic Camera (PiP)
// The near plane hides the lamp and anything else hanging above the work
export const pipCam = new THREE.OrthographicCamera(-10, 10, 7.5, -7.5, view.pip.cameraHeight - view.pip.clipAboveY, 80);
pipCam.position.set(0, view.pip.cameraHeight, 0);
pipCam.up.set(0, 0, -1);
pipCam.lookAt(0, SPINDLE_Y, 0);

// Image-based reflections for the PBR metals
const pmrem = new THREE.PMREMGenerator(renderer);
const roomEnv = new RoomEnvironment();
scene.environment = pmrem.fromScene(roomEnv, look.environment.blur).texture;
scene.environmentIntensity = look.environment.intensity;
roomEnv.dispose();
pmrem.dispose();

// Lighting (dimmed to leave headroom for the environment)
const hemiLight = new THREE.HemisphereLight(lights.hemisphere.sky, lights.hemisphere.ground, lights.hemisphere.intensity);
scene.add(hemiLight);

export const keyLight = new THREE.DirectionalLight(lights.key.color, lights.key.intensity);
keyLight.position.fromArray(lights.key.position);
keyLight.castShadow = true;
keyLight.shadow.mapSize.set(lights.key.shadowMapSize, lights.key.shadowMapSize);
keyLight.shadow.camera.near = 10;
keyLight.shadow.camera.far = 120;
const d = 42;
keyLight.shadow.camera.left = -d;
keyLight.shadow.camera.right = d;
keyLight.shadow.camera.top = d;
keyLight.shadow.camera.bottom = -d;
keyLight.shadow.bias = -0.0005;
keyLight.shadow.normalBias = lights.key.shadowNormalBias;
scene.add(keyLight);

const rimLight = new THREE.DirectionalLight(lights.rim.color, lights.rim.intensity);
rimLight.position.fromArray(lights.rim.position);
scene.add(rimLight);
