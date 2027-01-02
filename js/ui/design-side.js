// Part designer: the side view. Draws the profile and takes the gestures (corner drag, pan, pinch, wheel). The dialog
// (design-dialog.js) keeps the design; these read it and report changes. Math: js/modules/side-view.js.
import { profilePoints } from '../modules/design-common.js';
import { resize, selectionAt } from '../modules/design-edit.js';
import { fitView, geoFor, zoomAt, panBy, pinchView, snapPoint, lockAxis } from '../modules/side-view.js';

const SVG = 'http://www.w3.org/2000/svg';
const PAD = 26;                                   // px round the profile: room for the corner handles
const HIT = 30;                                   // px: a touch this close to a corner picks it
const MIN_LEN = 0.5;                              // mm
const MIN_R = 0;                                  // mm; 0 = a pointed or rounded nose
const fmt = (v) => (Number.isFinite(v) ? String(+v.toFixed(2)) : '');

/**
 * design(), selection(): what is on screen. locked(): no editing (the Add form). live(d): a drag's next design.
 * restore(d): put d back and redraw. commit(): keep the design as an undo step. select(sel). error(text).
 */
export function createSide(svg, { limits: LIMITS, design: getDesign, selection: getSelection, locked, live, restore, commit, select, error }) {
  let sideView = null;                             // the side view's transform (null: fit the part on the next draw)
  let sideFit = null;                               // the fit transform: zoom is limited against it
  let geo = null;                                   // the side view's frame last drawn
  let pointers = new Map();                         // side view: pointer id -> { x, y } in the svg, while down
  let gesture = { kind: 'idle' };                   // side view: idle | pan | drag | pinch | spent (ended; wait for fingers up)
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
    const out = [{ b: 0, z: 0, r: sections[0].r1, edits: (v) => [[sec(0), { r1: v }]] }];
    const lens = (b, z) => [[sec(b - 1), { len: z - Z[b - 1] }], [sec(b), { len: Z[b + 1] - z }]];
    for (let b = 1; b < n; b++) {
      const a = sections[b - 1];
      const c = sections[b];
      if (a.r2 === c.r1) out.push({ b, z: Z[b], r: a.r2, edits: (v, z) => [...lens(b, z), [sec(b - 1), { r2: v }], [sec(b), { r1: v }]] });
      else {
        out.push({ b, z: Z[b], r: a.r2, edits: (v, z) => [...lens(b, z), [sec(b - 1), { r2: v }]] });
        out.push({ b, z: Z[b], r: c.r1, edits: (v, z) => [...lens(b, z), [sec(b), { r1: v }]] });
      }
    }
    out.push({ b: n, z: Z[n], r: sections[n - 1].r2, edits: (v, z) => [[sec(n - 1), { len: z - Z[n - 1], r2: v }]] });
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

  function el(name, attrs, text) {
    const node = document.createElementNS(SVG, name);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
    if (text !== undefined) node.textContent = text;
    return node;
  }

  // Points of a profile as "x,y" pairs for an svg polygon: top half, then the bottom half mirrored
  const halfPoints = (g, pts) => pts.map((p) => `${g.x(p.z).toFixed(1)},${g.y(p.r).toFixed(1)}`);
  const mirrorPoints = (g, pts) => pts.map((p) => `${g.x(p.z).toFixed(1)},${(2 * g.cy - g.y(p.r)).toFixed(1)}`).reverse();

  function drawEditor() {
    const design = getDesign();
    const selection = getSelection();
    if (!design.sections.length) return svg.replaceChildren();
    const W = Math.round(svg.clientWidth);
    const H = Math.round(svg.clientHeight);
    if (W < 40 || H < 40) return;                  // hidden or not laid out yet
    const Z = cumulative();
    const total = Z.at(-1);
    sideFit = fitView(W, H, total, maxDia(), PAD);
    sideView ??= sideFit;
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
    if (selection?.kind === 'section') {
      const i = selection.index;
      nodes.push(el('rect', { x: g.x(Z[i + 1]), y: g.y(outer) - 4, width: g.x(Z[i]) - g.x(Z[i + 1]), height: bottom(outer) - g.y(outer) + 8, class: 'dz-sel' }));
    }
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
    nodes.push(
      ...design.sections.map((s, i) => el('text', { x: g.x(Z[i] + s.len / 2), y: H - 6, class: 'dz-len' }, `${fmt(s.len)}`)),
      ...handles().map((h) => {
        const group = el('g', {});
        const x = g.x(h.z);
        const y = g.y(h.r);
        group.append(el('circle', { cx: x, cy: y, r: 22, class: 'dz-hit' }), el('circle', { cx: x, cy: y, r: 9, class: 'dz-handle' }));
        return group;
      })
    );
    svg.replaceChildren(...nodes);
  }

  // Side view gestures. One finger on a corner drags it (locked to the dominant axis once it moves LOCK_PX); one
  // finger elsewhere pans, or picks a section if it does not move; two fingers pinch-zoom and pan; the wheel zooms at
  // the cursor. A second finger during a corner drag cancels it: the design goes back to where the drag began.
  const local = (e) => { const r = svg.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  const middle = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
  const spread = (a, b) => Math.max(1, Math.hypot(a.x - b.x, a.y - b.y));
  const bounded = (r) => Math.min(LIMITS.maxDiaMm / 2, Math.max(MIN_R, r));

  /** The corner under a point in the side view (within HIT px), or null. */
  function handleAt(p) {
    let best = null;
    let bestDist = HIT;
    for (const h of handles()) {
      const dist = Math.hypot(p.x - geo.x(h.z), p.y - geo.y(h.r));
      if (dist <= bestDist) { best = h; bestDist = dist; }
    }
    return best;
  }

  function startPinch() {
    if (gesture.kind === 'drag') restore(gesture.base);   // cancel the corner drag cleanly
    const ids = [...pointers.keys()].slice(0, 2);
    const [a, b] = ids.map((id) => pointers.get(id));
    gesture = { kind: 'pinch', ids, start: sideView, m0: middle(a, b), d0: spread(a, b) };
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
      gesture = { kind: 'drag', pid: e.pointerId, h, base: getDesign(), start: p, z0: h.z, r0: h.r, grab: { z: h.z - at.z, r: h.r - at.r }, lock: null, verts };
    } else gesture = { kind: 'pan', pid: e.pointerId, start: p, v0: sideView, moved: false };
  });
  svg.addEventListener('pointermove', (e) => {
    if (!pointers.has(e.pointerId)) return;
    const p = local(e);
    pointers.set(e.pointerId, p);
    if (gesture.kind === 'pinch' && gesture.ids.includes(e.pointerId)) {
      const [a, b] = gesture.ids.map((id) => pointers.get(id));
      sideView = pinchView(gesture.start, sideFit, gesture.m0, middle(a, b), spread(a, b) / gesture.d0);
      drawEditor();
    } else if (gesture.kind === 'pan' && e.pointerId === gesture.pid) {
      const dx = p.x - gesture.start.x;
      const dy = p.y - gesture.start.y;
      if (Math.hypot(dx, dy) > 8) gesture.moved = true;
      if (gesture.moved) { sideView = panBy(gesture.v0, dx, dy); drawEditor(); }
    } else if (gesture.kind === 'drag' && e.pointerId === gesture.pid) {
      const { h, base, start, grab, verts } = gesture;
      gesture.lock ??= lockAxis(p.x - start.x, p.y - start.y);
      const want = geo.toDesign(p.x, p.y);
      const at = snapPoint({ z: want.z + grab.z, r: want.r + grab.r }, verts, geo.s);
      const v = bounded(gesture.lock === 'z' ? gesture.r0 : at.r);
      const z = h.b ? clampZ(h.b, gesture.lock === 'r' ? gesture.z0 : at.z) : gesture.z0;
      const r = applyList(base, h.edits(v, z));
      if (r.error) { error(r.error); return; }
      live(r.design);
    }
  });
  function endPointer(e, cancelled = false) {
    if (!pointers.delete(e.pointerId)) return;
    if (gesture.kind === 'drag' && e.pointerId === gesture.pid) {
      const { base } = gesture;
      gesture = { kind: 'idle' };
      if (cancelled) restore(base);
      else if (JSON.stringify(getDesign()) !== JSON.stringify(base)) commit();
      else restore(getDesign());                              // the view keeps its zoom; the chips and status follow the part
    } else if (gesture.kind === 'pan' && e.pointerId === gesture.pid) {
      if (!gesture.moved && !cancelled) select(selectionAt(getDesign(), geo.toDesign(gesture.start.x, gesture.start.y).z, Math.abs(gesture.start.y - geo.cy) / geo.s));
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
    sideView = zoomAt(sideView, sideFit, local(e), Math.exp(-dy * 0.0015));
    drawEditor();
  }, { passive: false });

  /** A fresh view: the part fitted on the next draw. */
  function reset() {
    sideView = null;
    pointers.clear();
    gesture = { kind: 'idle' };
  }

  return { draw: drawEditor, reset };
}
