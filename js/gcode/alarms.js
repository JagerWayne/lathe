// Alarm numbers and texts. 0xx follow Fanuc PS numbers; 9xx are the simulator's own checks.
export const ALARMS = {
  '004': 'Check the word: a letter or number is in the wrong place.',
  '005': 'Write a number directly after the letter.',
  '010': 'Remove the code or use a supported one.',
  '011': 'Program a feed, for example F0.2 (G99, mm/rev) or F100 (G98, mm/min).',
  '020': 'Check the end point, R or I and K.',
  '029': 'Use a work offset that is set up (G54-G59).',
  '030': 'Use a station and offset from the tool table, for example T0101.',
  '040': 'Turn G41 / G42 on in a G00 block that only moves to the approach point, and turn it off with G40.',
  '041': 'The nose would cut into the path at an inside corner: make the blocks longer or use a smaller nose radius.',
  '042': 'A concave arc is smaller than the nose radius: use a smaller nose radius or a larger arc.',
  '043': 'Cancel the nose compensation with G40 before a thread, drill, tool change or roughing cycle.',
  '061': 'A cycle needs both P (first block number) and Q (last block number).',
  '062': 'Check the cycle values (depth, pecks, finish stock, start point).',
  '063': 'P and Q must match N numbers in the program.',
  '064': 'Along the profile the cut axis (Z for G71, X for G72) goes one way. A pocket needs type II: the first block moves both axes, for example G00 X40. Z0.',
  '065': 'Start the profile with G00 or G01 and the axis the cycle steps in (X for G71, Z for G72).',
  '066': 'Keep only G00-G03, F and S between blocks P and Q.',
  '901': 'Start the spindle with M03 or M04 before cutting.',
  '902': 'Keep the move inside the machine travel; check the work offset.',
  '903': 'Make the program shorter or use larger depth, peck or radius values.',
  '905': 'Use G97 (fixed rpm) for threading.',
  '906': 'Lower the spindle speed or the thread lead.',
  '920': 'Engage the C axis (M154) before a live tool cuts.',
  '921': 'Release the C axis (M155) for turning, or select a live tool (T0909 ...).',
  '922': 'The main spindle cannot run while the C axis is engaged: program M155 first.',
  '923': 'Start the cutter with M133 P(rpm) before it cuts.',
  '924': 'C and H need the C axis: program M154 first.',
  '925': 'Program G98 (mm/min) and an F value for milling.',
  '926': 'Check the G12.1 / G07.1 block and the position before it.',
  '927': 'Check M98 P, the O number of the subprogram and its M99.'
};

export class Alarm extends Error {
  constructor(code, message, col = 0, hint) {
    super(message);
    this.code = code;
    this.col = col;
    this.hint = hint ?? ALARMS[code] ?? '';
  }
  toJSON(line) {
    return { code: this.code, line, col: this.col, message: this.message, hint: this.hint };
  }
}
