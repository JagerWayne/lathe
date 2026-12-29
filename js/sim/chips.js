// Chips, dust and sparks (pools defined in config/materials.json).
import { scene } from '../scene/renderer.js';
import { kit } from '../kit.js';

export const chips = kit.createChipSystem(scene);
