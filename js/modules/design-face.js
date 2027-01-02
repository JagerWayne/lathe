// Part designer: work on the open end face with the axial cutters: a socket (hex for an Allen key, or square), a
// screwdriver slot (straight or cross) and a circle of holes. Pure: no DOM. Format: design-common.js.
// A socket is drilled first, then its walls are traced with an end mill (C axis, G12.1); a round cutter cannot make
// a sharp inside corner, so it steps out to touch each one and a sharp key seats. Slots and holes need only C indexing
// (G12.1 cannot cross the centre line).
import { toolWord } from '../gcode/mill-program.js';
import { shapeAt, lengthOf, isFace } from './design-common.js';
import { coreDia } from './design-thread.js';
import { problem, say } from './design-text.js';

export const SOCKET_SIZES = [1.5, 2, 2.5, 3, 4, 5, 6, 8, 10, 12];   // across flats, mm (Allen keys)
const EPS = 1e-6;
const WALL = 0.5;               // mm of metal left beside a cut (the simulator breaks walls under 0.4)
const CLEAR_MM = 2;             // in front of the face, between cuts
const COT = 1 / Math.tan(59 * Math.PI / 180);   // drill point: mm of depth per mm of radius
const n3 = (v) => v.toFixed(3);
const down = (v) => Math.floor(v * 10 + EPS) / 10;
const flute = (live, size) => Math.min(live.fluteMaxMm, Math.max(live.fluteMinMm, size * live.fluteDias));
const no = (code, field, use, vars = {}) => ({ code, field, use, vars });
const largest = (list, max) => list.filter((d) => d <= max + EPS).at(-1) ?? null;
const nearest = (list, v) => list.reduce((a, b) => (Math.abs(b - v) < Math.abs(a - v) ? b : a));

/** The Allen key size a socket head screw of this head diameter takes (near ISO 4762). */
export const socketFor = (headDia) => largest(SOCKET_SIZES, 0.52 * headDia) ?? SOCKET_SIZES[0];

// The part as it stands without the face work: the least radius outside, and the widest hole, between the face and `depth`
function roomFor(design, depth) {
  const bare = { ...design, features: (design.features ?? []).filter((f) => !isFace(f)) };
  const threads = bare.features.filter((f) => f.type === 'thread' && f.side !== 'in');
  const cache = {};
  const zs = [];
  for (let z = 0; z < depth - EPS; z += 0.25) zs.push(z);
  zs.push(depth);
  return {
    outer(theta) {
      return Math.min(...zs.map((z) => Math.min(shapeAt(bare, z, theta, cache).outer,
        ...threads.filter((t) => z >= t.at - EPS && z <= t.at + t.len + EPS).map((t) => coreDia(2 * shapeAt(bare, z, theta, cache).outer, t.pitch) / 2))));
    },
    inner: () => Math.max(...zs.map((z) => shapeAt(bare, z, 0, cache).inner))
  };
}
// The deepest the drill point's cone may start (mm, at most `depth`) with a wall left all round it: past the floor
// the part may step down under the point. off: the hole's distance from the axis; angles (degrees) where it can break out
function pointRoom(design, depth, radius, off, angles) {
  const bare = { ...design, features: (design.features ?? []).filter((f) => !isFace(f)) };
  const cache = {};
  const tip = radius * COT;
  const fits = (d) => {
    for (let s = 0; s <= tip + EPS; s += tip / 8) {
      const need = off + radius * (1 - s / tip) + WALL;
      if (angles.some((a) => shapeAt(bare, d + s, (a * Math.PI) / 180, cache).outer < need - EPS)) return false;
    }
    return true;
  };
  if (fits(depth)) return depth;
  for (let d = down(depth - 0.1); d > 0; d = down(d - 0.1)) if (fits(d)) return d;
  return 0;
}
const ALL_ROUND = Array.from({ length: 24 }, (_, k) => 15 * k);
const round = (room) => Math.min(...Array.from({ length: 72 }, (_, k) => room.outer((2 * Math.PI * k) / 72)));

function planSocket(design, live, T, f) {
  const { sides, across, depth } = f;
  if (sides !== 6 && sides !== 4) return no('faceShape', 'sides', 6);
  const mills = live.endAxial.sizes;
  const drills = live.drillAxial.sizes;
  const half = Math.PI / sides;
  // The end mill: at most half the socket (a third for a square, whose corners it misses by more), 4 mm at most
  const D = largest(mills, Math.min(4, across / (sides === 6 ? 2 : 3))) ?? mills[0];
  const drill = largest(drills, across);
  if (drill === null || !(across / 2 - D / 2 > 0.05)) return no('faceSmall', 'across', SOCKET_SIZES[0]);
  if (!(depth > 0)) return no('featureDepth', 'depth');
  const tip = depth + (drill / 2) * COT;
  const maxDepth = down(Math.min(flute(live, D), flute(live, drill) - (drill / 2) * COT, T - (drill / 2) * COT - WALL));
  if (depth > maxDepth + EPS) return no('faceTooDeep', 'depth', maxDepth > 0 ? maxDepth : undefined, { max: maxDepth });
  const room = roomFor(design, depth);
  if (room.inner() > EPS) return no('faceClash', undefined, undefined, { other: say('faceBore') });
  const limit = round(room) - WALL;
  const reach = across / 2 / Math.cos(half);
  if (reach > limit + EPS) {
    const fit = largest(SOCKET_SIZES, 2 * limit * Math.cos(half));
    return no('faceTooWide', 'across', fit ?? undefined);
  }
  const clear = pointRoom(design, depth, drill / 2, 0, ALL_ROUND);
  if (clear < depth) return no('faceTooDeep', 'depth', clear || undefined, { max: clear });
  // Passes from the walls inwards until what is left lies inside the drilled hole
  const rc = D / 2;
  const passes = [across / 2 - rc];
  while (Math.max(0, passes.at(-1) - rc) / Math.cos(half) > drill / 2 - 0.05) passes.push(Math.max(0.1, passes.at(-1) - 1.6 * rc));
  return { plan: { type: 'socket', sides, across, depth, D, drill, tip, passes, reach } };
}

function planSlot(design, live, T, f) {
  const { arms, width, depth } = f;
  if (arms !== 2 && arms !== 4) return no('faceShape', 'arms', 2);
  const sizes = live.endAxial.sizes;
  if (!sizes.includes(width)) return no('faceSize', 'width', nearest(sizes, width), { sizes: sizes.join(', ') });
  if (!(depth > 0)) return no('featureDepth', 'depth');
  const maxDepth = down(Math.min(flute(live, width), T - WALL));
  if (depth > maxDepth + EPS) return no('faceTooDeep', 'depth', maxDepth > 0 ? maxDepth : undefined, { max: maxDepth });
  const dia = 2 * round(roomFor(design, depth));
  if (width > dia - 2 * WALL + EPS) return no('faceTooWide', 'width', largest(sizes, dia - 2 * WALL) ?? undefined);
  return { plan: { type: 'screwSlot', arms, width, depth, D: width } };
}

function planHoles(design, live, T, f) {
  const { count, holeR, circleR, depth } = f;
  const dia = 2 * holeR;
  const sizes = live.drillAxial.sizes;
  if (!sizes.includes(dia)) return no('faceSize', 'holeR', nearest(sizes, dia) / 2, { sizes: sizes.join(', ') });
  if (!(Number.isInteger(count) && count >= 1 && count <= 36)) return no('countOne', 'count', count > 36 ? 36 : 1);
  if (!(depth > 0)) return no('featureDepth', 'depth');
  const point = holeR * COT;
  const maxDepth = down(Math.min(flute(live, dia) - point, T - point - WALL));
  if (depth > maxDepth + EPS) return no('faceTooDeep', 'depth', maxDepth > 0 ? maxDepth : undefined, { max: maxDepth });
  if (!(circleR > 0)) return no('faceNoCircle', 'circleR');
  const apart = count > 1 ? (holeR + WALL / 2) / Math.sin(Math.PI / count) : 0;   // the smallest circle the holes fit on
  if (circleR < apart - EPS) return no('faceCrowded', 'circleR', Math.ceil(apart * 4) / 4);
  const angles = Array.from({ length: count }, (_, k) => (360 * k) / count);
  const room = roomFor(design, depth);
  const limit = Math.min(...angles.map((a) => room.outer((a * Math.PI) / 180))) - WALL - holeR;
  const inside = room.inner() > 0 ? room.inner() + WALL + holeR : 0;
  if (circleR > limit + EPS) {
    const use = Math.floor(limit * 4 + EPS) / 4;
    return no('faceTooWide', 'circleR', use >= Math.max(apart, inside) && use > 0 ? use : undefined);
  }
  if (circleR < inside - EPS) {
    const use = Math.ceil(inside * 4 - EPS) / 4;
    return no('faceClash', 'circleR', use <= limit ? use : undefined, { other: say('faceBore') });
  }
  const clear = pointRoom(design, depth, holeR, circleR, angles);
  if (clear < depth) return no('faceTooDeep', 'depth', clear || undefined, { max: clear });
  return { plan: { type: 'holeCircle', angles, dia, circleR, depth, tip: depth + point, D: dia } };
}

// Whether two face cuts meet (or leave too thin a wall). a, b: plans
function meet(a, b) {
  const holes = (p) => p.angles.map((deg) => ({ x: p.circleR * Math.cos((deg * Math.PI) / 180), y: p.circleR * Math.sin((deg * Math.PI) / 180), r: p.dia / 2 }));
  if (a.type === 'holeCircle' && b.type === 'holeCircle') {
    return holes(a).some((p) => holes(b).some((q) => Math.hypot(p.x - q.x, p.y - q.y) < p.r + q.r + WALL - EPS));
  }
  const [h, o] = a.type === 'holeCircle' ? [a, b] : [b, a];
  if (h.type !== 'holeCircle') return true;                       // sockets and slots share the centre
  if (o.type === 'socket') return h.circleR - h.dia / 2 < o.reach + WALL - EPS;
  return holes(h).some(({ x, y, r }) => Array.from({ length: o.arms }, (_, k) => (2 * Math.PI * k) / o.arms).some((phi) => {
    const along = x * Math.cos(phi) + y * Math.sin(phi);
    const off = Math.abs(y * Math.cos(phi) - x * Math.sin(phi));
    return (along > 0 ? off : Math.hypot(x, y)) < o.width / 2 + r + WALL - EPS;
  }));
}

const PLAN = { socket: planSocket, screwSlot: planSlot, holeCircle: planHoles };

/** Plans every face feature. limits: { live }. Returns { plans, errors: design-text.js problems }. */
export function planAll(design, limits = {}) {
  const T = lengthOf(design.sections ?? []);
  const plans = [];
  const errors = [];
  (design.features ?? []).forEach((f, i) => {
    if (!isFace(f)) return;
    const fail = (r) => errors.push(problem(r.code, { n: i + 1, name: say(`name.${f.type}`), ...r.vars }, { feature: i, field: r.field, use: r.use }));
    if (!limits.live) return fail(no('noCutters'));
    if (f.at > EPS) return fail(no('faceNotFree'));
    const r = PLAN[f.type](design, limits.live, T, f);
    if (r.code) return fail(r);
    const other = plans.find((p) => meet(p, r.plan));
    if (other) return fail(no('faceClash', undefined, undefined, { other: say(`type.${other.type}`) }));
    plans.push(r.plan);
  });
  return { plans, errors };
}

export const check = (design, limits) => planAll(design, limits).errors;

/** The cutter centre's path round one pass: [[u, v]] in mm, from and back to (p, 0). p: the walls' offset. */
export function socketPath(plan, p) {
  const { sides, across, D } = plan;
  const half = Math.PI / sides;
  const at = (r, a) => [r * Math.cos(a), r * Math.sin(a)];
  const out = [[p, 0]];
  for (let k = 0; k < sides; k++) {
    const a = (2 * k + 1) * half;
    out.push(at(p / Math.cos(half), a));
    // The wall pass steps out until the cutter's edge touches the sharp corner
    if (p === plan.passes[0]) out.push(at(across / 2 / Math.cos(half) - D / 2, a), at(p / Math.cos(half), a));
  }
  out.push([p, 0]);
  return out;
}

/** G-code blocks for design-program.js. failed: write no program at all. */
export function lines(design, ctx) {
  const m = ctx.cfg.mill;
  const { plans, errors } = planAll(design, { live: ctx.live });
  if (errors.length) return { lines: [], warnings: errors.map((e) => e.message), failed: true };
  const { x, xr, z } = ctx;
  const clear = n3(CLEAR_MM);
  const out = [];
  let failed = false;
  const job = (name, size, rpm, blocks) => {
    const station = ctx.station(name, size, { tool: name, size, offsetX: 0, offsetZ: 0, noseRadius: 0, tip: 0 });
    if (station === null) { failed = true; return; }
    out.push(...(out.length ? [] : ['M09', 'M05', 'G97']), toolWord(station), 'M154', 'G28 H0', `M133 P${rpm}`, 'G98', 'G28 U0', 'G28 W0', ...blocks, 'M135', 'M155', 'G99', 'G28 U0 W0');
  };
  const drillAt = (X, C, depth) => [`G00 X${X} Z${clear} C${n3(C)}`, `G01 Z${z(depth)} F${m.drill.feed}`, `G00 Z${clear}`];
  for (const p of plans) {
    if (p.type === 'socket') {
      job('drillAxial', p.drill, m.drill.rpm, drillAt(x(0), 0, p.tip));
      job('endAxial', p.D, m.cutter.rpm, p.passes.slice().reverse().flatMap((pass) => [   // the wall pass last
        `G00 X${xr(pass)} Z${clear} C${n3(0)}`, 'G17', 'G12.1', `G01 Z${z(p.depth)} F${m.cutter.approachFeed}`,
        ...socketPath(p, pass).slice(1).map(([u, v]) => `G01 X${xr(u)} C${n3(v)} F${m.cutter.cutFeed}`),
        `G01 Z${clear} F${m.cutter.cutFeed}`, 'G13.1', 'G18'
      ]));
    } else if (p.type === 'holeCircle') {
      job('drillAxial', p.D, m.drill.rpm, p.angles.flatMap((a) => drillAt(xr(p.circleR), a, p.tip)));
    } else {
      const start = x(ctx.barDia + p.D + 2);          // clear of the bar all round
      job('endAxial', p.D, m.cutter.rpm, Array.from({ length: p.arms }, (_, k) => [
        `G00 X${start} Z${clear} C${n3((360 * k) / p.arms)}`, `G00 Z${z(p.depth)}`,
        `G01 X${x(0)} F${m.cutter.cutFeed}`, `G01 X${start}`, `G00 Z${clear}`
      ]).flat());
    }
  }
  if (failed) return { lines: [], warnings: [say('fullMill')], failed: true };
  return { lines: out, warnings: [], failed: false };
}
