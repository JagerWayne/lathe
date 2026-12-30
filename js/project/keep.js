// Values kept between visits: the settings that reset on reload, and whether a
// G-code program is one the user wrote. No imports, so node tests can load it.
export const SETTINGS_KEY = 'lathe-settings';
const PIP_MODES = ['off', 'compact', 'expanded', 'split'];

/** Keeps only saved values of the right type. Anything else falls back to the default. */
export function checkSettings(raw, materialIds) {
  const out = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  if (materialIds.includes(raw.material)) out.material = raw.material;
  if (PIP_MODES.includes(raw.pipMode)) out.pipMode = raw.pipMode;
  for (const key of ['muted', 'workLight', 'droDiameterMode']) {
    if (typeof raw[key] === 'boolean') out[key] = raw[key];
  }
  return out;
}

export function readSettings(materialIds) {
  try {
    return checkSettings(JSON.parse(localStorage.getItem(SETTINGS_KEY)), materialIds);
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
