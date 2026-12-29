// Shared instances of the materials kit and the hardware factory.
import { CONFIG } from './config.js';
import { createMaterialsKit } from './modules/materials.js';
import { createHardware } from './modules/hardware.js';
import * as surf from './scene/surfaces.js';

export const kit = createMaterialsKit(CONFIG.materials);

export const hardware = createHardware(CONFIG.tools, {
  materials: {
    red: surf.matRed, yellow: surf.matYellow, black: surf.matBlack, anodized: surf.matAnodized,
    steel: surf.matSteel, darkSteel: surf.matDarkSteel, brass: surf.matBrass,
    carbide: surf.matCarbide, handleWood: surf.matHandleWood
  }
});

const stockMaterials = new Map();
/** Cached workpiece material for a materials.json id. */
export function stockMaterial(id) {
  if (!stockMaterials.has(id)) stockMaterials.set(id, kit.createStockMaterial(id));
  return stockMaterials.get(id);
}

export const materialDef = (id) => kit.getMaterialDef(id);
export const isWood = (id) => ['wood', 'soft'].includes(materialDef(id).materialClass);
export const isMetal = (id) => materialDef(id).materialClass.startsWith('metal');
