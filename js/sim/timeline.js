// Timeline of the loaded program. The stock is saved when each run starts; seek() puts it back and replays the run
// at Max speed to a time, then holds there (Cycle Start carries on from it). Parts cut in the replay are not asked about again.
import * as exec from './executor.js';
import { snapshot, restore } from '../workpiece/profile.js';
import { events } from '../events.js';
import { state } from '../state.js';
import { applySpindleAngle } from './update.js';

let checkpoint = null;     // the stock (and C angle) when the last run started
let last = 'idle';
let replaying = false;     // a seek starts the run again: that is not a new run

/** Run time (s) at a share of the run (0..1), and the share at a run time. estimated = the run's estimated time. */
export const secondsAt = (share, estimated) => Math.min(Math.max(share, 0), 1) * estimated;
export const shareAt = (seconds, estimated) => (estimated > 0 ? Math.min(Math.max(seconds / estimated, 0), 1) : 0);

export const canSeek = () => checkpoint !== null;

exec.subscribe(() => {
  const now = exec.status().state;
  if (!replaying && now === 'running' && last !== 'running' && last !== 'hold') checkpoint = { ...snapshot(), cAngle: state.cAngle };
  last = now;
});

/** Rewinds the stock to the start of the last run and replays it to `seconds` of run time, then holds. */
export function seek(seconds) {
  if (!checkpoint) return false;
  const { speed } = exec.status();
  if (exec.isBusy()) exec.hold();
  exec.reset();
  restore(checkpoint);
  if (checkpoint.cAngle !== undefined) {
    state.cAngle = checkpoint.cAngle;
    applySpindleAngle();
  }
  events.partChanged();
  events.stockChanged();
  const keep = events.pieceCut;
  events.pieceCut = () => {};
  replaying = true;
  try {
    exec.setSpeed(1);                        // the same simulation steps as at 1x, run as fast as this loop goes
    exec.start();
    // a tick runs at most 600 steps (5 s): a shorter tick lands on the time asked for, to within one step
    for (let n = 0; exec.isBusy() && exec.status().elapsed < seconds && n < 1e6; n++) exec.tick(Math.min(seconds - exec.status().elapsed, 5));
  } finally {
    replaying = false;
    events.pieceCut = keep;
    exec.setSpeed(speed);
  }
  if (exec.isBusy()) exec.hold();
  return true;
}
