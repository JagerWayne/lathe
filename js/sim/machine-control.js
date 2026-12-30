// What a running program shares with the manual controls: a lock that the single
// entry points of manual movement, tooling and stock changes ask first.
import { events } from '../events.js';

export const lock = {
  busy: false,
  /** Set after a program alarm: the spindle running down must not report over it. */
  quietStop: false,
  /** True (with a message) when a program owns the machine. */
  blocked() {
    if (lock.busy) events.notify('Locked while a program runs. Press Reset to stop it.');
    return lock.busy;
  }
};
