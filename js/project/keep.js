// Values kept between visits: the settings that reset on reload, and whether a
// G-code program is one the user wrote. No imports, so node tests can load it.
export const SETTINGS_KEY = 'lathe-settings';
// Set just before a reset reloads the page, so the view is not written back over the reset
export const leaving = { resetting: false };
const PIP_MODES = ['off', 'compact', 'expanded', 'split'];
const TEXT_SIZES = ['normal', 'large'];

/** Keeps only saved values of the right type. Anything else falls back to the default. */
export function checkSettings(raw, materialIds, hand) {
  const out = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  if (materialIds.includes(raw.material)) out.material = raw.material;
  if (PIP_MODES.includes(raw.pipMode)) out.pipMode = raw.pipMode;
  if (TEXT_SIZES.includes(raw.textSize)) out.textSize = raw.textSize;
  for (const key of ['fingerGapPx', 'stopDiaMm']) {
    if (Number.isFinite(raw[key]) && raw[key] >= 0) out[key] = raw[key];
  }
  for (const key of ['muted', 'workLight', 'droDiameterMode', 'vibrate', 'fingerOffset', 'fineMove', 'straightLock']) {
    if (typeof raw[key] === 'boolean') out[key] = raw[key];
  }
  if (hand) checkHand(raw, hand, out);
  return out;
}

/** The hand tool choices. `hand`: tool and grit ids, and width/depth ranges. */
function checkHand(raw, { tools, grits, width, depth }, out) {
  const inRange = (v, r) => typeof v === 'number' && v >= r.min && v <= r.max;
  if (tools.includes(raw.chisel)) out.chisel = raw.chisel;
  if (grits.includes(raw.grit)) out.grit = raw.grit;
  if (typeof raw.handCut === 'boolean') out.handCut = raw.handCut;
  if (inRange(raw.chiselDepthMm, depth)) out.chiselDepthMm = raw.chiselDepthMm;
  if (raw.chiselSize && typeof raw.chiselSize === 'object') {
    out.chiselSize = Object.fromEntries(Object.entries(raw.chiselSize).filter(([k, v]) => tools.includes(k) && inRange(v, width)));
  }
}

export function readSettings(materialIds, hand) {
  try {
    return checkSettings(JSON.parse(localStorage.getItem(SETTINGS_KEY)), materialIds, hand);
  } catch {
    return {};
  }
}

/** Remembers one setting. A browser that refuses storage just forgets it at reload. */
export function keepSetting(key, value) {
  let all = {};
  try {
    const raw = JSON.parse(localStorage.getItem(SETTINGS_KEY));   // unreadable text is replaced, not kept
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) all = raw;
  } catch { /* not JSON: start again */ }
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({ ...all, [key]: value }));
  } catch { /* storage blocked */ }
}

/** A program the user wrote: not blank, and not a sample or the New template (`known`). */
export function isOwnProgram(text, known) {
  const source = String(text ?? '').replace(/\r\n?/g, '\n');
  return source.trim() !== '' && !known.includes(source);
}

// Saved setups: a name with the material, blank shape, holder and size. Kept under their own key.
export const SETUPS_KEY = 'lathe-setups';
export const SETUP_MAX = 12;

/** Keeps only well-formed setups whose choices and sizes exist in `limits` (ids, and dia/len ranges in cm). */
export function checkSetups(raw, limits) {
  if (!Array.isArray(raw)) return [];
  const inRange = (v, r) => typeof v === 'number' && v >= r.min && v <= r.max;
  const out = [];
  for (const s of raw) {
    if (!s || typeof s !== 'object') continue;
    const name = typeof s.name === 'string' ? s.name.trim().slice(0, 40) : '';
    if (!name || !limits.materialIds.includes(s.material) || !limits.shapeIds.includes(s.shape)
      || !limits.chuckIds.includes(s.chuck) || !inRange(s.dia, limits.dia) || !inRange(s.len, limits.len)) continue;
    if (out.some((o) => o.name === name)) continue;
    out.push({ name, material: s.material, shape: s.shape, chuck: s.chuck, dia: s.dia, len: s.len });
    if (out.length >= SETUP_MAX) break;
  }
  return out;
}

export function readSetups(limits) {
  try {
    return checkSetups(JSON.parse(localStorage.getItem(SETUPS_KEY)), limits);
  } catch {
    return [];
  }
}

/** Saves the list. A browser that refuses storage just forgets the setups at reload. */
export function writeSetups(list) {
  try {
    localStorage.setItem(SETUPS_KEY, JSON.stringify(list));
  } catch { /* storage blocked */ }
}

/** "HEX NUT M16" -> "hex-nut-m16": letters and digits joined by "-". */
export function titleSlug(title) {
  return String(title ?? '').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '');
}

/** The file name for a program: "O0007 (HEX NUT M16)" -> "O0007-hex-nut-m16"; "O0007" without a title. */
export function programFileName(source) {
  const m = /^[ \t]*O(\d+)(?:[ \t]*\(([^)]*)\))?/m.exec(String(source ?? ''));
  if (!m) return 'program';
  const slug = titleSlug(m[2]).slice(0, 60).replace(/-+$/, '');
  return slug ? `O${m[1]}-${slug}` : `O${m[1]}`;
}
