// Sample programs as cards: a picture of the tool path, the material, the run time and the level.
// The G-code dialog and Parts and files both list them (drawSamples). Names and buttons show at once;
// the pictures are worked out one card per tick, so a phone does not stall when the list opens.
import { GCODE, sampleText } from '../project/program-files.js';
import { sampleFacts } from '../sim/executor.js';

const dialog = document.getElementById('samples-dialog');
const dialogList = document.getElementById('samples-list');
const facts = new Map();   // a sample's facts are the same every time: worked out once
const drawn = new WeakSet();   // containers already listed
const queue = [];          // cards still waiting for their picture
let timer = 0;
let choose = null;   // what a card does in the dialog, set by each openSamples call

const factsOf = (sample) => {
  if (!facts.has(sample.id)) facts.set(sample.id, sampleFacts(sampleText(sample)));
  return facts.get(sample.id);
};

/**
 * The blank (dashed) and the moves over it, drawn as the lathe sees the bar: Z along, diameter up.
 * The frame fits the cuts and the blank; the rapids to the park position are clipped.
 */
function picture(f) {
  const stock = f.stock ?? { dia: 0, len: 0 };
  const pts = f.path.filter((s) => s.type !== 'rapid').flatMap((s) => [s.from, s.to]);
  const z0 = Math.min(-stock.len, ...pts.map((p) => p.z), 0);
  const z1 = Math.max(0, ...pts.map((p) => p.z));
  const top = Math.max(stock.dia, ...pts.map((p) => p.x), 1);
  const px = (p) => `${(p.z - z0).toFixed(2)} ${(top - p.x).toFixed(2)}`;
  const line = (type) => f.path.filter((s) => (s.type === 'rapid') === (type === 'rapid'))
    .map((s) => `M${px(s.from)} L${px(s.to)}`).join(' ');
  return `<svg class="sample-pic" viewBox="0 0 ${(z1 - z0).toFixed(2)} ${top.toFixed(2)}" preserveAspectRatio="xMidYMid meet" role="img" aria-label="Tool path of the program">
    <rect x="${(-stock.len - z0).toFixed(2)}" y="${(top - stock.dia).toFixed(2)}" width="${stock.len}" height="${stock.dia}" class="blank"/>
    <path d="${line('rapid')}" class="rapid"/><path d="${line('cut')}" class="cut"/></svg>`;
}

const clock = (seconds) => `${Math.floor(seconds / 60)}:${String(Math.round(seconds % 60)).padStart(2, '0')}`;

// One card's picture and meta: numbers from the program only
function fill({ sample, info, pic }) {
  const f = factsOf(sample);
  info.textContent = [f.material, `run time ${clock(f.seconds)} at 1×`, sample.level].filter(Boolean).join(' · ');
  pic.innerHTML = picture(f);
}
function fillLater(job) {
  queue.push(job);
  if (!timer) timer = setTimeout(runQueue, 0);
}
function runQueue() {
  timer = 0;
  const job = queue.shift();
  if (!job) return;
  fill(job);
  if (queue.length) timer = setTimeout(runQueue, 0);
}

/** A card. actions(sample) -> [{ label, run, primary }] are its buttons. */
function card(sample, actions, about) {
  const item = document.createElement('li');
  item.className = 'sample-card';
  const pic = document.createElement('div');
  pic.className = 'sample-picture';
  const body = document.createElement('div');
  body.className = 'sample-text';
  const name = Object.assign(document.createElement('h3'), { textContent: sample.name });
  const info = Object.assign(document.createElement('p'), { className: 'sample-meta' });
  const buttons = document.createElement('div');
  buttons.className = 'sample-actions';
  buttons.append(...actions(sample).map((a) => {
    const b = Object.assign(document.createElement('button'), { className: a.primary ? 'btn primary' : 'btn', type: 'button', textContent: a.label });
    b.addEventListener('click', a.run);
    return b;
  }));
  body.append(name, info);
  if (about) body.append(Object.assign(document.createElement('p'), { textContent: sample.about ?? '' }));
  body.append(buttons);
  item.append(pic, body);
  fillLater({ sample, info, pic });
  return item;
}

/**
 * Lists the samples in `container`, grouped, once per container. actions(sample) gives each card its buttons;
 * about: also show the sample's note (the dialog).
 */
export function drawSamples(container, actions, { about = false } = {}) {
  if (drawn.has(container)) return;
  drawn.add(container);
  container.classList.add('sample-groups');
  const groups = new Map();
  for (const sample of GCODE.samples) {
    if (!groups.has(sample.group)) groups.set(sample.group, []);
    groups.get(sample.group).push(sample);
  }
  for (const [group, samples] of groups) {
    const head = Object.assign(document.createElement('h2'), { className: 'sample-group', textContent: group });
    const ul = document.createElement('ul');
    ul.className = 'sample-list';
    ul.append(...samples.map((s) => card(s, actions, about)));
    container.append(head, ul);
  }
}

/** Shows the sample cards in the dialog. `pick(sample)` runs when one is chosen, after the cards close. */
export function openSamples(pick) {
  choose = pick;
  drawSamples(dialogList, (sample) => [{ label: 'Use this sample', run: () => { dialog.close(); choose(sample); } }], { about: true });
  dialog.showModal();
}
document.getElementById('samples-close').addEventListener('click', () => dialog.close());
