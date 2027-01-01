// Names of designer parts: a typed name, the name kept with the draft, and when a save would replace another part.
// Texts and state live in js/ui/design-dialog.js and js/ui/part-cards.js.
export const NAME_MAX = 40;

/** A typed name: trimmed, at most NAME_MAX characters. '' when nothing is left. */
export const cleanName = (raw) => (typeof raw === 'string' ? raw.trim().slice(0, NAME_MAX) : '');

/** The part on screen, as kept with the draft: its name as typed, and the saved name it came from (or null). */
export function draftPart(raw) {
  return {
    name: typeof raw?.name === 'string' ? raw.name.slice(0, NAME_MAX) : '',
    savedAs: typeof raw?.savedAs === 'string' ? raw.savedAs : null
  };
}

/** True when saving as `n` would replace another saved part (one this part was not saved as). */
export const needsOverwrite = (list, n, savedAs) => n !== savedAs && list.some((e) => e.name === n);

/** The name shown for a part: its own name, or the word for an unnamed part. */
export const partLabel = (name, untitled) => cleanName(name) || untitled;
