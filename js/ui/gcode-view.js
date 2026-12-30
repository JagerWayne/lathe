// 2D check view: stock outline and toolpath, machine mm (x is a diameter). Chuck on the left.
const COLOURS = { rapid: '#64748b', feed: '#22d3ee', thread: '#f59e0b' };

/** data() -> { path, stock: {dia, len} mm, line, tool: {x, z}|null, all } */
export function createView(canvas, data, onPick) {
  const ctx = canvas.getContext('2d');
  let map = null;

  function draw() {
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    if (!w || !h) return;
    const dpr = window.devicePixelRatio || 1;
    if (canvas.width !== Math.round(w * dpr)) canvas.width = Math.round(w * dpr);
    if (canvas.height !== Math.round(h * dpr)) canvas.height = Math.round(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const { path, stock, line, tool, all } = data();
    const r = stock.dia / 2;
    let [z0, z1, x0, x1] = [0, stock.len, 0, r];
    for (const m of path) {
      if (!all && m.type === 'rapid') continue;
      for (const p of [m.from, m.to]) {
        z0 = Math.min(z0, p.z); z1 = Math.max(z1, p.z);
        x0 = Math.min(x0, p.x / 2); x1 = Math.max(x1, p.x / 2);
      }
    }
    const pad = 14;
    x0 = Math.min(x0, -r * 0.15);
    x1 = Math.max(x1, r * 1.3);
    z1 += (z1 - z0) * 0.06;
    const k = Math.min((w - 2 * pad) / (z1 - z0), (h - 2 * pad) / (x1 - x0));
    const left = (w - (z1 - z0) * k) / 2;
    const top = (h - (x1 - x0) * k) / 2;
    const at = (p) => [left + (p.z - z0) * k, top + (x1 - p.x / 2) * k];
    map = { at, path };

    const [sx, sy] = at({ z: 0, x: stock.dia });
    ctx.fillStyle = 'rgba(148,163,184,0.18)';
    ctx.strokeStyle = '#94a3b8';
    ctx.lineWidth = 1;
    ctx.fillRect(sx, sy, stock.len * k, r * k);
    ctx.strokeRect(sx, sy, stock.len * k, r * k);
    ctx.setLineDash([8, 3, 2, 3]);
    ctx.beginPath();
    ctx.moveTo(0, at({ z: 0, x: 0 })[1]);
    ctx.lineTo(w, at({ z: 0, x: 0 })[1]);
    ctx.stroke();
    ctx.fillStyle = '#475569';                                 // chuck face
    ctx.fillRect(sx - 6, sy - 6, 6, r * k + 6);

    const stroke = (m, colour, width) => {
      ctx.strokeStyle = colour;
      ctx.lineWidth = width;
      ctx.setLineDash(m.type === 'rapid' ? [4, 4] : []);
      ctx.beginPath();
      ctx.moveTo(...at(m.from));
      ctx.lineTo(...at(m.to));
      ctx.stroke();
    };
    for (const m of path) stroke(m, COLOURS[m.type] ?? COLOURS.feed, 1.4);
    for (const m of path) if (m.line === line) stroke(m, '#facc15', 3.5);
    ctx.setLineDash([]);
    if (tool) {
      ctx.fillStyle = '#ef4444';
      // A tool far off the part sits on the nearest edge, so it does not move the part or vanish
      const [tx, ty] = at(tool);
      ctx.beginPath();
      ctx.arc(Math.min(w - 4, Math.max(4, tx)), Math.min(h - 4, Math.max(4, ty)), 4, 0, 2 * Math.PI);
      ctx.fill();
    }
  }

  if (onPick) {
    canvas.addEventListener('click', (e) => {
      if (!map) return;
      const box = canvas.getBoundingClientRect();
      const x = e.clientX - box.left;
      const y = e.clientY - box.top;
      let best = null;
      let reach = 16;
      for (const m of map.path) {
        const [ax, ay] = map.at(m.from);
        const [bx, by] = map.at(m.to);
        const length = (bx - ax) ** 2 + (by - ay) ** 2;
        const t = length ? Math.max(0, Math.min(1, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / length)) : 0;
        const d = Math.hypot(x - ax - t * (bx - ax), y - ay - t * (by - ay));
        // A cut wins over a rapid lying on it
        const rank = d + (m.type === 'rapid' ? 3 : 0);
        if (rank < reach) { reach = rank; best = m; }
      }
      if (best) onPick(best.line);
    });
  }
  new ResizeObserver(draw).observe(canvas);
  return { draw, /** For tests: screen point of the middle of a move. */
    pointOf(m) { if (!map) return null; const a = map.at(m.from); const b = map.at(m.to); return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]; } };
}
