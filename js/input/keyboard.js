// Desktop keyboard controls.
import { jog, toggleEstop, doUndo, doRedo } from '../ui/panels.js';

const JOG = {
  ArrowLeft: ['carriage', -1], ArrowRight: ['carriage', 1], ArrowUp: ['cross', -1], ArrowDown: ['cross', 1],
  KeyA: ['carriage', -1], KeyD: ['carriage', 1], KeyW: ['cross', -1], KeyS: ['cross', 1]
};

/** True while the focus is somewhere that takes typed text. */
export const typing = (el) => !!el?.matches?.('textarea, [contenteditable]:not([contenteditable="false"]), ' +
  'input:not([type=range]):not([type=checkbox]):not([type=radio]):not([type=button]):not([type=file])');

window.addEventListener('keydown', (e) => {
  if (typing(e.target)) return;
  if (e.ctrlKey || e.metaKey) {
    const key = e.key.toLowerCase();
    if (key === 'z') { e.preventDefault(); (e.shiftKey ? doRedo : doUndo)(); }
    else if (key === 'y') { e.preventDefault(); doRedo(); }
    return;
  }
  if (e.code === 'Space') {
    e.preventDefault();
    if (!e.repeat) toggleEstop();
    return;
  }
  // Sliders and lists keep their own arrow-key behaviour
  if (e.target.matches?.('input, select, textarea')) return;
  if (document.querySelector('dialog[open]')) return;
  const move = JOG[e.code];
  if (!move || e.altKey) return;
  e.preventDefault();
  jog(move[0], move[1], e.shiftKey || undefined);
});
// Space must not also "click" a focused button
window.addEventListener('keyup', (e) => { if (e.code === 'Space' && !typing(e.target)) e.preventDefault(); });
