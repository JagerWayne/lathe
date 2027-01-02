// Part designer: the side view. Draws the profile and takes the gestures (corner drag, pan, pinch, wheel). The dialog
// (design-dialog.js) keeps the design; these read it and report changes. Math: js/modules/side-view.js.
import { profilePoints, geometry, radiusAt, isFace, faceReach } from '../modules/design-common.js';
import { resize, selectionAt, spanOf } from '../modules/design-edit.js';
import { fitView, geoFor, zoomAt, panBy, pinchView, snapPoint, lockAxis, spreadPoints, gridStep } from '../modules/side-view.js';

const SVG = 'http://www.w3.org/2000/svg';
const PAD = 26;                                   // px round the profile: room for the corner handles
const HIT = 30;                                   // px: a touch this close to a handle picks it
const GAP = 40;                                   // px: handles are kept this far apart
const MIN_LEN = 0.5;                              // mm
const MIN_R = 0;                                  // mm; 0 = a pointed or rounded nose
const fmt = (v) => (Number.isFinite(v) ? String(+v.toFixed(2)) : '');
const LIST = { section: 'sections', bore: 'bore', feature: 'features' };

/**
 * design(), selection(): what is on screen. locked(): no editing (the Add form). live(d): a drag's next design.
 * restore(d): put d back and redraw. commit(): keep the design as an undo step. select(sel). error(text).
 * fitText: the Fit button. labels: the diameter labels, ['Ø{d}', 'Ø{a}→{b}'].
 */
export function createSide(svg, { limits: LIMITS, design: getDesign, selection: getSelection, locked, live, restore, commit, select, error, fitText, labels, dims, focused }) {
  let sideView = null;                             // the side view's transform (null: fit the part on the next draw)
  let sideFit = null;                               // the fit transform: zoom is limited against it
  let geo = null;                                   // the side view's frame last drawn
  let pointers = new Map();                         // side view: pointer id -> { x, y } in the svg, while down
  let gesture = { kind: 'idle' };                   // side view: idle | pan | drag | pinch | spent (ended; wait for fingers up)
  let adjusted = false;                             // the user panned or zoomed: a new size of the view keeps that
  let size = '';
  let offsets = new Map();                          // during a drag: handle key -> how far it is drawn from its corner
  const cumulative = () => {
    const Z = [0];
    for (const s of getDesign().sections) Z.push(Z[Z.length - 1] + s.len);
    return Z;
  };
  const maxDia = () => 2 * Math.max(0, ...profilePoints(getDesign()).map((p) => p.r));

  /** A cylinder (Start Ø = End Ø) changes as a whole: design-edit refuses one end alone, so both ends move. */
  function coupled(base, sel, patch) {
    if (sel.kind === 'feature' || !('r1' in patch || 'r2' in patch)) return patch;
    const item = base[LIST[sel.kind]][sel.index];
    if (!item || item.r1 !== item.r2) return patch;
    const v = 'r1' in patch ? patch.r1 : patch.r2;
    return { ...patch, r1: v, r2: v };
  }

  /** Corner handles in the side view. Each one knows which section patches move it (edits(v, z)). */
  function handles() {
    const { sections } = getDesign();
    const Z = cumulative();
    const n = sections.length;
    const sec = (i) => ({ kind: 'section', index: i });
    const out = [{ key: '0', b: 0, z: 0, r: sections[0].r1, edits: (v) => [[sec(0), { r1: v }]] }];
    const lens = (b, z) => [[sec(b - 1), { len: z - Z[b - 1] }], [sec(b), { len: Z[b + 1] - z }]];
    for (let b = 1; b < n; b++) {
      const a = sections[b - 1];
      const c = sections[b];
      if (a.r2 === c.r1) out.push({ key: `${b}`, b, z: Z[b], r: a.r2, edits: (v, z) => [...lens(b, z), [sec(b - 1), { r2: v }], [sec(b), { r1: v }]] });
      else {
        out.push({ key: `${b}a`, b, z: Z[b], r: a.r2, edits: (v, z) => [...lens(b, z), [sec(b - 1), { r2: v }]] });
        out.push({ key: `${b}b`, b, z: Z[b], r: c.r1, edits: (v, z) => [...lens(b, z), [sec(b), { r1: v }]] });
      }
    }
    out.push({ key: `${n}`, b: n, z: Z[n], r: sections[n - 1].r2, edits: (v, z) => [[sec(n - 1), { len: z - Z[n - 1], r2: v }]] });
    return out;
  }
  /** Applies a list of [sel, patch] to a design in turn. Returns { design } or { error }. */
  function applyList(base, list) {
    let d = base;
    for (const [sel, patch] of list) {
      const r = resize(d, sel, coupled(d, sel, patch), LIMITS);
      if (r.error) return r;
      d = r.design;
    }
    return { design: d };
  }
  function clampZ(b, z) {
    const Z = cumulative();
    const n = getDesign().sections.length;
    const lo = Z[b - 1] + MIN_LEN;
    const hi = b < n ? Z[b + 1] - MIN_LEN : Infinity;
    return Math.min(Math.max(z, lo), hi);
  }

  // ---- Side view (corner drag, pan, zoom) --------------------------------------------------------

  /** The handles with the screen point each is drawn at (cx, cy): kept apart, or held as they were when a drag began. */
  function placed(g) {
    const list = handles();
    const at = list.map((h) => ({ x: g.x(h.z), y: g.y(h.r) }));
    const drawn = gesture.kind === 'drag'
      ? at.map((p, i) => { const o = offsets.get(list[i].key); return { x: p.x + (o?.x ?? 0), y: p.y + (o?.y ?? 0) }; })
      : spreadPoints(at, GAP, adjusted ? null : { x0: 10, x1: svg.clientWidth - 10, y0: 10, y1: svg.clientHeight - 10 });
    return list.map((h, i) => ({ ...h, x: at[i].x, y: at[i].y, cx: drawn[i].x, cy: drawn[i].y }));
  }

  /** The labels that do not run into one already placed (first come, first kept): [{ x, y, text, cls }] as svg text. */
  function labelNodes(list) {
    const kept = [];
    for (const l of list) {
      const half = l.text.length * 3.7 + 2;        // 12px digits
      if (!kept.some((k) => Math.abs(k.x - l.x) < k.half + half && Math.abs(k.y - l.y) < 13)) kept.push({ ...l, half });
    }
    return kept.map((l) => el('text', { x: l.x, y: l.y, class: 'dz-len' }, l.text));
  }

  /** Length under the part, outside diameter over each section, hole diameter on the axis; the selected one first. */
  function sizeLabels(g, design, selection, H) {
    const dia = (s) => (s.r1 === s.r2 ? labels[0].replace('{d}', fmt(2 * s.r1)) : labels[1].replace('{a}', fmt(2 * s.r1)).replace('{b}', fmt(2 * s.r2)));
    const first = (kind) => (a, b) => (selection?.kind === kind ? (b.i === selection.index) - (a.i === selection.index) : 0);
    const of = (list, kind) => geometry(list).map((s, i) => ({ i, sec: list[i], x: g.x((s.s0 + s.s1) / 2) })).sort(first(kind));
    const outer = of(design.sections, 'section');
    return [
      ...labelNodes(outer.map((o) => ({ x: o.x, y: H - 6, text: fmt(o.sec.len) }))),
      ...labelNodes(outer.map((o) => ({ x: o.x, y: Math.max(12, g.y(Math.max(o.sec.r1, o.sec.r2, ...(o.sec.midR ?? []))) - 12), text: dia(o.sec) }))),
      ...labelNodes(of(design.bore, 'bore').map((o) => ({ x: o.x, y: g.cy + 4, text: dia(o.sec) })))
    ];
  }

  /** The selected item: a dashed box over a section, bore section or feature; a circle for a side hole. */
  function highlight(g, design, selection) {
    if (!selection) return [];
    const { kind, index } = selection;
    let s0, s1, r;
    if (kind === 'feature') {
      const f = design.features[index];
      if (!f) return [];
      if (isFace(f)) return [el('rect', { x: g.x(f.depth), y: g.y(Math.min(faceReach(f), maxDia() / 2)) - 4, width: g.x(0) - g.x(f.depth), height: 2 * (g.cy - g.y(Math.min(faceReach(f), maxDia() / 2))) + 8, class: 'dz-sel' })];
      if (f.type === 'crossHole') return [el('circle', { cx: g.x(f.at), cy: g.cy, r: Math.max(4, f.holeR * g.s), class: 'dz-sel' })];
      [s0, s1] = spanOf(f);
      const wall = f.side === 'in' && design.bore.length ? design.bore : design.sections;
      r = radiusAt(profilePoints({ sections: wall }), (s0 + s1) / 2) ?? maxDia() / 2;
    } else {
      const span = geometry(design[kind === 'bore' ? 'bore' : 'sections'])[index];
      if (!span) return [];
      ({ s0, s1 } = span);
      r = kind === 'bore' ? Math.max(design.bore[index].r1, design.bore[index].r2) : maxDia() / 2;
    }
    const w = Math.max(3, (s1 - s0) * g.s);
    return [el('rect', { x: g.x((s0 + s1) / 2) - w / 2, y: g.y(r) - 4, width: w, height: 2 * (g.cy - g.y(r)) + 8, class: 'dz-sel' })];
  }

  /** The snap grid, while a corner is held: GRID of length and of diameter, or coarser when zoomed out. */
  function gridNodes(g, W, H) {
    const step = gridStep(g.s);
    const a = g.toDesign(0, 0);
    const b = g.toDesign(W, H);
    let d = '';
    for (let z = Math.ceil(b.z / step) * step; z <= a.z; z += step) d += `M${g.x(z).toFixed(1)} 0V${H}`;
    for (let dia = Math.ceil((2 * b.r) / step) * step; dia <= 2 * a.r; dia += step) d += `M0 ${g.y(dia / 2).toFixed(1)}H${W}`;
    return el('path', { d, class: 'dz-grid' });
  }

  function el(name, attrs, text) {
    const node = document.createElementNS(SVG, name);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
    if (text !== undefined) node.textContent = text;
    return node;
  }

  // Points of a profile as "x,y" pairs for an svg polygon: top half, then the bottom half mirrored
  const halfPoints = (g, pts) => pts.map((p) => `${g.x(p.z).toFixed(1)},${g.y(p.r).toFixed(1)}`);
  const mirrorPoints = (g, pts) => pts.map((p) => `${g.x(p.z).toFixed(1)},${(2 * g.cy - g.y(p.r)).toFixed(1)}`).reverse();

  /** Face work, cut open along the axis: a socket at its flats (corners dashed), a slot end on, the top and bottom holes. */
  function faceNodes(g, design) {
    return design.features.filter(isFace).flatMap((f) => {
      const x0 = g.x(0), x1 = g.x(f.depth);
      // One opening between the radii lo and hi (either may be below the axis)
      const hole = (lo, hi, tip = 0) => el('path', {
        d: `M${x0} ${g.y(hi)}H${x1}${tip ? `L${g.x(f.depth + tip)} ${g.y((lo + hi) / 2)}` : ''}L${x1} ${g.y(lo)}H${x0}`,
        class: 'dz-cut', stroke: '#e5e7eb'
      });
      if (f.type === 'holeCircle') return [-1, 1].map((s) => hole(s * f.circleR - f.holeR, s * f.circleR + f.holeR, f.holeR * 0.6));
      const half = f.type === 'socket' ? f.across / 2 : f.width / 2;
      const corner = f.type === 'socket' ? faceReach(f) : half;
      return [hole(-half, half), ...(corner > half ? [-1, 1].map((s) => el('line', { x1: x0, x2: x1, y1: g.y(s * corner), y2: g.y(s * corner), class: 'dz-feat', 'stroke-dasharray': '3 3' })) : [])];
    });
  }

  /** The open card's dimension lines; the focused field's one is highlighted. */
  function dimNodes(g) {
    const focus = focused();
    const nodes = dims().map((d) => {
      let x0 = g.x(d.from.z), x1 = g.x(d.to.z);
      let y0 = g.y(d.from.r), y1 = g.y(d.to.r);
      if (d.from.r === d.to.r) { y0 -= 10; y1 -= 10; }
      else if (d.toward !== undefined) { const dx = Math.sign(g.x(d.toward) - x0) * 5; x0 += dx; x1 += dx; }
      const ticks = y0 === y1 ? `M${x0} ${y0 - 6}v12M${x1} ${y1 - 6}v12` : `M${x0 - 6} ${y0}h12M${x1 - 6} ${y1}h12`;
      return el('path', { d: `M${x0} ${y0}L${x1} ${y1}${ticks}`, class: `dz-dim${d.key === focus ? ' on' : ''}`, 'data-key': d.key });
    });
    return nodes.sort((a) => (a.classList.contains('on') ? 1 : -1));   // the highlighted one on top
  }

  function drawEditor() {
    const design = getDesign();
    const selection = getSelection();
    if (!design.sections.length) return svg.replaceChildren();
    const W = Math.round(svg.clientWidth);
    const H = Math.round(svg.clientHeight);
    if (W < 40 || H < 40) return;                  // hidden or not laid out yet
    const total = cumulative().at(-1);
    size = `${W}x${H}`;
    sideFit = fitView(W, H, total, maxDia(), PAD);
    sideView ??= sideFit;
    // A part that has outgrown a view the user never moved is fitted again (not under a held corner)
    const seen = geoFor(sideView, total);
    if (!adjusted && gesture.kind === 'idle' && (seen.x(total) < 0 || seen.x(0) > W || seen.y(maxDia() / 2) < 0)) sideView = sideFit;
    // Shown only while the view is off the fit (a pan, a zoom, or the part grew): else it would lie over the labels
    fit.hidden = ['s', 'tx', 'ty'].every((k) => Math.abs(sideView[k] - sideFit[k]) < 0.5);
    const g = geoFor(sideView, total);
    geo = g;
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    const profile = profilePoints(design);
    const bottom = (r) => 2 * g.cy - g.y(r);
    const outer = maxDia() / 2;
    const nodes = [
      el('line', { x1: g.x(total) - 12, x2: g.x(0) + 12, y1: g.cy, y2: g.cy, class: 'dz-axis' }),
      el('polygon', { points: [...halfPoints(g, profile), ...mirrorPoints(g, profile)].join(' '), class: 'dz-body' })
    ];
    // Grooves: outside, the metal above the groove bottom is cut away; inside, the centre is hollowed out
    for (const f of design.features) {
      if (f.type !== 'groove') continue;
      const x0 = g.x(f.at + f.width);
      const w = g.x(f.at) - x0;
      if (f.side === 'in') {
        nodes.push(el('rect', { x: x0, y: g.y(f.floorR), width: w, height: bottom(f.floorR) - g.y(f.floorR), class: 'dz-cut' }));
      } else {
        nodes.push(el('rect', { x: x0, y: g.y(outer), width: w, height: g.y(f.floorR) - g.y(outer), class: 'dz-cut' }));
        nodes.push(el('rect', { x: x0, y: bottom(f.floorR), width: w, height: bottom(outer) - bottom(f.floorR), class: 'dz-cut' }));
      }
      nodes.push(el('line', { x1: x0, x2: x0 + w, y1: g.y(f.floorR), y2: g.y(f.floorR), class: 'dz-feat' }));
      nodes.push(el('line', { x1: x0, x2: x0 + w, y1: bottom(f.floorR), y2: bottom(f.floorR), class: 'dz-feat' }));
    }
    // The bore: empty space inside the outside, with its edges drawn
    if (design.bore.length) {
      const bore = profilePoints({ sections: design.bore });
      nodes.push(el('polygon', { points: [...halfPoints(g, bore), ...mirrorPoints(g, bore)].join(' '), class: 'dz-cut' }));
      nodes.push(el('polyline', { points: halfPoints(g, bore).join(' '), class: 'dz-edge' }));
      nodes.push(el('polyline', { points: mirrorPoints(g, bore).reverse().join(' '), class: 'dz-edge' }));
    }
    nodes.push(...faceNodes(g, design));
    nodes.push(...highlight(g, design, selection));
    if (gesture.kind === 'drag') nodes.push(gridNodes(g, W, H));
    nodes.push(...sizeLabels(g, design, selection, H));
    nodes.push(...dimNodes(g));
    for (const h of placed(g)) {
      // A handle moved off its corner keeps a line to it
      if (Math.hypot(h.cx - h.x, h.cy - h.y) > 2) nodes.push(el('line', { x1: h.x, y1: h.y, x2: h.cx, y2: h.cy, class: 'dz-lead' }), el('circle', { cx: h.x, cy: h.y, r: 2.5, class: 'dz-corner' }));
      nodes.push(el('circle', { cx: h.cx, cy: h.cy, r: 9, class: 'dz-handle' }));
    }
    svg.replaceChildren(...nodes);
  }

  // Side view gestures. One finger on a corner drags it (locked to the dominant axis once it moves LOCK_PX); one
  // finger elsewhere pans, or picks a section if it does not move; two fingers pinch-zoom and pan; the wheel zooms at
  // the cursor. A second finger during a corner drag cancels it: the design goes back to where the drag began.
  const local = (e) => { const r = svg.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  const middle = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
  const spread = (a, b) => Math.max(1, Math.hypot(a.x - b.x, a.y - b.y));
  const bounded = (r) => Math.min(LIMITS.maxDiaMm / 2, Math.max(MIN_R, r));

  /** The handle under a point in the side view (within HIT px), or null. */
  function handleAt(p) {
    let best = null;
    let bestDist = HIT;
    for (const h of placed(geo)) {
      const dist = Math.hypot(p.x - h.cx, p.y - h.cy);
      if (dist <= bestDist) { best = h; bestDist = dist; }
    }
    return best;
  }

  function startPinch() {
    const dragged = gesture.kind === 'drag' ? gesture.base : null;
    const ids = [...pointers.keys()].slice(0, 2);
    const [a, b] = ids.map((id) => pointers.get(id));
    gesture = { kind: 'pinch', ids, start: sideView, m0: middle(a, b), d0: spread(a, b) };
    if (dragged) restore(dragged);                 // cancel the corner drag cleanly
  }

  svg.addEventListener('pointerdown', (e) => {
    if (!geo || locked() || !getDesign().sections.length) return;
    const p = local(e);
    pointers.set(e.pointerId, p);
    svg.setPointerCapture(e.pointerId);
    if (pointers.size === 2) return startPinch();
    if (pointers.size !== 1) return;
    e.preventDefault();
    const h = handleAt(p);
    if (h) {
      const at = geo.toDesign(p.x, p.y);
      const verts = handles().filter((o) => o.z !== h.z || o.r !== h.r);
      offsets = new Map(placed(geo).map((o) => [o.key, { x: o.cx - o.x, y: o.cy - o.y }]));
      gesture = { kind: 'drag', pid: e.pointerId, h, base: getDesign(), start: p, z0: h.z, r0: h.r, grab: { z: h.z - at.z, r: h.r - at.r }, lock: null, verts };
    } else gesture = { kind: 'pan', pid: e.pointerId, start: p, v0: sideView, moved: false };
  });
  svg.addEventListener('pointermove', (e) => {
    if (!pointers.has(e.pointerId)) return;
    const p = local(e);
    pointers.set(e.pointerId, p);
    if (gesture.kind === 'pinch' && gesture.ids.includes(e.pointerId)) {
      const [a, b] = gesture.ids.map((id) => pointers.get(id));
      adjusted = true;
      sideView = pinchView(gesture.start, sideFit, gesture.m0, middle(a, b), spread(a, b) / gesture.d0);
      drawEditor();
    } else if (gesture.kind === 'pan' && e.pointerId === gesture.pid) {
      const dx = p.x - gesture.start.x;
      const dy = p.y - gesture.start.y;
      if (Math.hypot(dx, dy) > 8) gesture.moved = true;
      if (gesture.moved) { adjusted = true; sideView = panBy(gesture.v0, dx, dy); drawEditor(); }
    } else if (gesture.kind === 'drag' && e.pointerId === gesture.pid) {
      const { h, base, start, grab, verts } = gesture;
      gesture.lock ??= lockAxis(p.x - start.x, p.y - start.y);
      if (!gesture.lock) return;                   // still a tap: nothing snaps yet
      const want = geo.toDesign(p.x, p.y);
      const at = snapPoint({ z: want.z + grab.z, r: want.r + grab.r }, verts, geo.s);
      const v = bounded(gesture.lock === 'z' ? gesture.r0 : at.r);
      const z = h.b ? clampZ(h.b, gesture.lock === 'r' ? gesture.z0 : at.z) : gesture.z0;
      const r = applyList(base, h.edits(v, z));
      if (r.error) { error(r.error); return; }
      live(r.design);
    }
  });
  /** The item at a point of the view, or null. */
  const at = (p) => selectionAt(getDesign(), geo.toDesign(p.x, p.y).z, Math.abs(p.y - geo.cy) / geo.s);
  function endPointer(e, cancelled = false) {
    if (!pointers.delete(e.pointerId)) return;
    if (gesture.kind === 'drag' && e.pointerId === gesture.pid) {
      const { base, lock, start } = gesture;
      gesture = { kind: 'idle' };
      if (cancelled) restore(base);
      else if (JSON.stringify(getDesign()) !== JSON.stringify(base)) commit();
      else restore(getDesign());                    // the view keeps its zoom; the chips and status follow the part
      // A tap on a handle picks what is under it: a short section is covered by its handles
      const tapped = !cancelled && !lock && at(start);
      if (tapped) select(tapped);                              // the view keeps its zoom; the chips and status follow the part
    } else if (gesture.kind === 'pan' && e.pointerId === gesture.pid) {
      if (!gesture.moved && !cancelled) select(at(gesture.start));
      gesture = { kind: 'idle' };
    } else if (gesture.kind === 'pinch') gesture = { kind: 'spent' };
    if (pointers.size === 0) gesture = { kind: 'idle' };
  }
  svg.addEventListener('pointerup', (e) => endPointer(e));
  svg.addEventListener('pointercancel', (e) => endPointer(e, true));
  svg.addEventListener('wheel', (e) => {
    if (!geo) return;
    e.preventDefault();
    const dy = e.deltaY * (e.deltaMode === 1 ? 16 : 1);
    adjusted = true;
    sideView = zoomAt(sideView, sideFit, local(e), Math.exp(-dy * 0.0015));
    drawEditor();
  }, { passive: false });

  /** A fresh view: the part fitted on the next draw. */
  function reset() {
    sideView = null;
    adjusted = false;
    pointers.clear();
    gesture = { kind: 'idle' };
  }

  const fit = Object.assign(document.createElement('button'), { type: 'button', className: 'btn dz-fit', textContent: fitText });
  fit.addEventListener('click', () => { reset(); drawEditor(); });
  svg.parentElement.append(fit);
  // The divider or the screen changed the view's size: fit again, unless the user chose the view
  new ResizeObserver(() => {
    if (gesture.kind !== 'idle' || size === `${Math.round(svg.clientWidth)}x${Math.round(svg.clientHeight)}`) return;
    if (!adjusted) sideView = null;
    drawEditor();
  }).observe(svg);

  return { draw: drawEditor, reset };
}
