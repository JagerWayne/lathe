// Gives the designer modules their texts, as js/config.js does in the app.
import { readFileSync } from 'node:fs';
import { setTexts } from '../js/modules/design-text.js';

export const TEXTS = JSON.parse(readFileSync(new URL('../config/ui.json', import.meta.url))).designer.problems;
setTexts(TEXTS);
