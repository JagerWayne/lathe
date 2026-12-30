// Sample programs as cards: a picture of the tool path, the material, the run time and the level.
import { GCODE, sampleText } from '../project/program-files.js';
import { sampleFacts } from '../sim/executor.js';

const dialog = document.getElementById('samples-dialog');
const list = document.getElementById('samples-list');
const facts = new Map();   // a sample's facts are the same every time: worked out once
let drawn = false;
let choose = null;   // what a card does, set by each openSamples call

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

function card(sample) {
  const f = factsOf(sample);
  const item = document.createElement('li');
  item.className = 'sample-card';
  const meta = [f.material, `run time ${clock(f.seconds)} at 1×`, sample.level].filter(Boolean).join(' · ');
  const text = document.createElement('div');
  text.innerHTML = picture(f);   // numbers from the program only
  const body = document.createElement('div');
  body.className = 'sample-text';
  const name = Object.assign(document.createElement('h3'), { textContent: sample.name });
  const info = Object.assign(document.createElement('p'), { className: 'sample-meta', textContent: meta });
  const about = Object.assign(document.createElement('p'), { textContent: sample.about ?? '' });
  const use = Object.assign(document.createElement('button'), { className: 'btn', type: 'button', textContent: 'Use this sample' });
  use.addEventListener('click', () => { dialog.close(); choose(sample); });
  body.append(name, info, about, use);
  item.append(text.firstElementChild, body);
  return item;
}

/** Shows the sample cards. `pick(sample)` runs when one is chosen, after the cards close. */
export function openSamples(pick) {
  choose = pick;
  if (!drawn) {
    drawn = true;
    const groups = new Map();
    for (const sample of GCODE.samples) {
      if (!groups.has(sample.group)) groups.set(sample.group, []);
      groups.get(sample.group).push(sample);
    }
    for (const [group, samples] of groups) {
      const head = Object.assign(document.createElement('h2'), { className: 'sample-group', textContent: group });
      const ul = document.createElement('ul');
      ul.className = 'sample-list';
      ul.append(...samples.map((s) => card(s)));
      list.append(head, ul);
    }
  }
  dialog.showModal();
}
document.getElementById('samples-close').addEventListener('click', () => dialog.close());
