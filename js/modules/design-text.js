// Part designer: the texts of problems and refusals, from config/ui.json "designer.problems" ("What is wrong. What to
// do."). Pure: no DOM. config.js hands them over with setTexts; without them a message is just its code.
let texts = {};
export const setTexts = (table) => { texts = table ?? {}; };

/** The text of a code with {name} filled from vars. */
export const say = (code, vars = {}) => (texts[code] ?? code).replace(/\{(\w+)\}/g, (m, k) => vars[k] ?? m);

/**
 * A problem: a stable code (fixes key on it, never on the words), the filled message, and where it is. where:
 * section | feature | bore (index), field (the card's field key), use (a value for that field that cures it,
 * in model units).
 */
export const problem = (code, vars = {}, where = {}) => ({ section: null, feature: null, ...where, code, message: say(code, vars) });
