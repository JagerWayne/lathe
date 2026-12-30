// Side drawing of the part: outline, length and diameters to scale, saved as a PNG picture.
// Texts and sample count: config/ui.json "drawing". Corners come from js/modules/outline.js.
import { CONFIG } from '../config.js';
import { stock } from '../state.js';
import { events } from '../events.js';
import { profileRadii, innerRadii, getSliceSpacing } from '../workpiece/profile.js';
import { profileCorners, allCorners } from '../modules/outline.js';
import { download } from '../project/files.js';

const cfg = CONFIG.ui.drawing;
const caliper = CONFIG.ui.measure;
const $ = (id) => document.getElementById(id);
const canvas = $('drawing-canvas');
const g = canvas.getContext('2d');
const W = 1000;
const H = 560;
canvas.width = W;
canvas.height = H;
const INK = '#111827';
const FILL = '#e5e7eb';
const LINE = '#4b5563';

const mm = (cm) => cm * 10;
const dia = (r) => (r * 20).toFixed(1);

/** Draws the part to scale, in millimetres, with the dimensions. */
function draw() {
  const end = stock.end;
  const spacing = getSliceSpacing();
  // Sections run between outer-profile corners. The step's last slice of one section is its corner,
  // so a section's diameter is read just inside each end.
  const corners = profileCorners(profileRadii, end, caliper.edgeSlope, spacing);
  const samples = new Set(allCorners(profileRadii, innerRadii, end, caliper.edgeSlope, spacing));
  const every = Math.max(1, Math.round(end / cfg.sample));
  for (let i = 0; i <= end; i += every) samples.add(i);
  const idx = [...samples].sort((a, b) => a - b);

  let maxR = 0;
  let maxBore = 0;
  for (let i = 0; i <= end; i++) {
    maxR = Math.max(maxR, profileRadii[i]);
    maxBore = Math.max(maxBore, innerRadii[i]);
  }
  const length = mm(stock.len);
  const left = 90, right = 60, top = 170, bottom = 150;
  const s = Math.min((W - left - right) / length, (H - top - bottom) / mm(2 * maxR));   // px per mm
  const cy = top + (H - top - bottom) / 2;
  const x = (i) => left + mm(i * spacing) * s;
  const y = (r, sign) => cy + sign * mm(r) * s;

  g.fillStyle = '#fff';
  g.fillRect(0, 0, W, H);
  g.font = '26px system-ui, sans-serif';
  g.textBaseline = 'middle';
  g.textAlign = 'left';
  g.fillStyle = INK;
  g.fillText(cfg.title, 24, 34);
  if (maxBore > 0) {
    g.font = '24px system-ui, sans-serif';
    g.fillText(`${cfg.bore}${dia(maxBore)}`, 24, 72);
  }

  // Outline: the outer profile, filled; the bore is drawn white over it where it exists
  const shape = (profile, keep) => {
    const pts = idx.filter(keep);
    if (!pts.length) return false;
    g.beginPath();
    const up = pts.map((i) => [x(i), y(profile[i], -1)]);
    const down = pts.map((i) => [x(i), y(profile[i], 1)]).reverse();
    [...up, ...down].forEach(([px, py], k) => (k ? g.lineTo(px, py) : g.moveTo(px, py)));
    g.closePath();
    return true;
  };
  shape(profileRadii, () => true);
  g.fillStyle = FILL;
  g.fill();
  g.strokeStyle = INK;
  g.lineWidth = 3;
  g.stroke();
  if (shape(innerRadii, (i) => innerRadii[i] > 0)) {
    g.fillStyle = '#fff';
    g.fill();
    g.stroke();
  }

  // Centre line
  g.setLineDash([18, 8, 3, 8]);
  g.strokeStyle = LINE;
  g.lineWidth = 2;
  g.beginPath();
  g.moveTo(left - 30, cy);
  g.lineTo(x(end) + 30, cy);
  g.stroke();
  g.setLineDash([]);

  // Sections: a diameter dimension above the part (staggered), and a length below it
  g.strokeStyle = INK;
  g.fillStyle = INK;
  g.lineWidth = 2;
  g.font = '24px system-ui, sans-serif';
  g.textAlign = 'center';
  const topY = y(maxR, -1);
  const low = y(maxR, 1) + 46;
  const rows = corners.slice(0, -1).map((a, k) => {
    const b = corners[k + 1];
    const da = profileRadii[Math.min(a + 1, b)];
    const db = profileRadii[b];
    return { a, b, da, db, k };
  });
  for (const { a, b, da, db, k } of rows) {
    const label = dia(da) !== dia(db) ? `Ø ${dia(da)} ${cfg.to} ${dia(db)}` : `Ø ${dia(da)}`;
    const level = topY - 26 - (k % 2) * 40;
    const x0 = x(a), x1 = x(b);
    g.beginPath();
    g.moveTo(x0, level); g.lineTo(x1, level);
    g.moveTo(x0, level - 8); g.lineTo(x0, level + 8);
    g.moveTo(x1, level - 8); g.lineTo(x1, level + 8);
    g.moveTo(x0, y(profileRadii[a], -1)); g.lineTo(x0, level + 8);
    g.moveTo(x1, y(db, -1)); g.lineTo(x1, level + 8);
    g.stroke();
    g.textBaseline = 'bottom';
    g.fillText(label, (x0 + x1) / 2, level - 4);
    g.textBaseline = 'top';   // the section length under the part, in two staggered rows
    g.fillText(`${mm((b - a) * spacing).toFixed(1)} mm`, (x0 + x1) / 2, low + 2 + (k % 2) * 26);
  }

  // Overall length: a dimension line below the sections, with the chuck and the right end named on it
  const at = low + 66;
  g.beginPath();
  g.moveTo(x(0), at); g.lineTo(x(end), at);
  g.moveTo(x(0), at - 10); g.lineTo(x(0), at + 10);
  g.moveTo(x(end), at - 10); g.lineTo(x(end), at + 10);
  g.moveTo(x(0), y(profileRadii[0], 1)); g.lineTo(x(0), at + 10);
  g.moveTo(x(end), y(profileRadii[end], 1)); g.lineTo(x(end), at + 10);
  g.stroke();
  g.textBaseline = 'top';
  g.fillText(`${cfg.chuck}  ·  ${cfg.length} ${mm(stock.len).toFixed(1)} mm  ·  ${cfg.rightEnd}`, (x(0) + x(end)) / 2, at + 14);

  g.textAlign = 'left';
  g.fillStyle = LINE;
  g.fillText(cfg.note, 24, H - 36);
}

function save() {
  canvas.toBlob((blob) => {
    const file = `${CONFIG.ui.stlName.partDefault}-drawing.png`;
    download(blob, file, 'image/png');
    events.notify(cfg.saved.replace('{file}', file));
  }, 'image/png');
}

$('drawing-title').textContent = cfg.title;
$('drawing-save').textContent = cfg.save;
$('drawing-close').textContent = cfg.close;
$('btn-drawing').textContent = cfg.button;
$('btn-drawing').addEventListener('click', () => { draw(); $('drawing-dialog').showModal(); });
$('drawing-save').addEventListener('click', save);
$('drawing-close').addEventListener('click', () => $('drawing-dialog').close());
