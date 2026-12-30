// Fix-it offers for a few simple alarms. An offer is made only when the fixed text gives no alarm
// that the program did not already have, so a fix never hides a second problem.
const CUT_FEED = 'No feed is programmed for this cut.';

/** The program without comments, so that G words in a comment are not read. */
const bare = (source) => source.replace(/\([^)]*\)?|;.*$/gm, '');

/** Text before the first comment on a line, and the comment part after it. */
const split = (line) => {
  const at = line.search(/[(;]/);
  return at < 0 ? [line, ''] : [line.slice(0, at), line.slice(at)];
};

function feedFix(source, alarm, lines, cfg) {
  // F is the lead in a thread and an inch value under G20: only plain cuts in mm/rev
  const code = bare(source);
  if (!/G\s*99(?![\d.])/i.test(code) || /G\s*(98|20)(?![\d.])/i.test(code)) return null;
  const [words, comment] = split(lines[alarm.line]);
  if (!/G\s*0?[123](?![\d.])/i.test(words) || /F\s*[-+]?\d/i.test(words)) return null;
  const label = cfg.feedLabel.replace('{feed}', cfg.feedPerRev);
  const text = [...lines.slice(0, alarm.line), `${words.trimEnd()} F${cfg.feedPerRev}${comment ? ` ${comment}` : ''}`, ...lines.slice(alarm.line + 1)];
  return { label, text: text.join('\n') };
}

/** One candidate fix for an alarm, or null. */
function candidate(source, alarm, cfg) {
  const lines = source.split('\n');
  if (!Number.isInteger(alarm.line) || alarm.line < 0 || alarm.line >= lines.length) return null;
  if (alarm.message === CUT_FEED) return feedFix(source, alarm, lines, cfg);
  return null;
}

/**
 * The first fix that removes its alarm and adds none, as {label, text, alarm}; else null.
 * `check(text)` gives the alarms of a program text, without loading it into the machine.
 */
export function findFix(source, alarms, check, cfg) {
  const key = (a) => `${a.code}|${a.line}|${a.message}`;
  const before = new Set(alarms.map(key));
  for (const alarm of alarms) {
    const fix = candidate(source, alarm, cfg);
    if (!fix) continue;
    const after = check(fix.text);
    if (after.some((a) => !before.has(key(a)))) continue;
    if (after.some((a) => a.code === alarm.code && a.line === alarm.line)) continue;
    return { ...fix, alarm };
  }
  return null;
}
