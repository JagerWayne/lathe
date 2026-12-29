// Hand-held turning tool shown in manual carving mode.
import * as THREE from 'three';
import { scene } from '../scene/renderer.js';
import { state } from '../state.js';
import { hardware } from '../kit.js';
import { disposeHardware } from '../modules/hardware.js';

export const manualToolGroup = new THREE.Group();
manualToolGroup.visible = false;
scene.add(manualToolGroup);

let model = null;
export function rebuildChisel() {
  if (model) disposeHardware(model);
  model = hardware.createManualTool(state.manualChisel, { widthMm: state.chiselWidthMm });
  manualToolGroup.add(model);
}
export const getChiselModel = () => model;
