// Lets the simulation tell the UI about changes without importing it.
export const events = {
  /** The simulation moved a slider-controlled position (collision block, Back Off...). */
  poseChanged() {},
  /** Feed, threading or power changed from inside the simulation. */
  machineChanged() {},
  /** The workpiece was replaced, severed, restored or loaded. */
  stockChanged() {},
  /** The part changed in a way worth saving (a cut, undo, load, material). */
  partChanged() {},
  /** A piece was parted off: {piece, cap (captureSlices), length, dia} (mm). */
  pieceCut(_cut) {},
  /** Short informational message. */
  notify(_text) {},
  /** A crash, stall or other halt was raised. */
  halted() {},
  /** The project file was saved. */
  projectSaved() {},
  /** A project file was loaded with its G-code program text. */
  projectProgram(_text) {}
};
