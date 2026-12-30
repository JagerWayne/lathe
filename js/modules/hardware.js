/**
 * Lathe hardware, tooling and workholding models.
 *
 * All settings (tool definitions, dimensions, colours) come from config/tools.json:
 *   const hw = createHardware(toolsConfig, { materials });
 * Entries already present in `materials` are reused; missing ones are built from config.materials.
 *
 * Units: 1 world unit = 1 cm. Spindle axis along X at y = config.axisY. +Z faces the operator.
 * 2D outlines and cutting profiles are millimetres, [x, z], tool tip at [0, 0]
 * (+x toward the tailstock, +z toward the operator, i.e. down in the top-down overlay).
 */
import * as THREE from 'three';
import { toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';
import { roundSegments } from '../constants.js';

const DEG = Math.PI / 180;

/* ------------------------------------------------------------------ pure shape / profile helpers */

/**
 * profile.edgeOffset(dx): dx = mm along X from the tip; returns the cutting edge's Z offset (mm)
 * from the tip.
 *   external: offset >= 0, cut radius = tipRadius + offset; Infinity outside the tool
 *   internal: offset <= 0, bore radius = tipRadius + offset; -Infinity outside the tool
 */
export function makeProfile(outline, extra = {}) {
  const xs = outline.map((p) => p[0]);
  const xMin = Math.min(...xs);
  const xMax = Math.max(...xs);
  const internal = !!extra.internal;
  return {
    widthMm: xMax - xMin,
    xMin,
    xMax,
    ...extra,
    edgeOffset(dx) {
      let best = internal ? -Infinity : Infinity;
      if (dx < xMin - 1e-9 || dx > xMax + 1e-9) return best;
      const x = Math.min(xMax, Math.max(xMin, dx));
      for (let i = 0; i < outline.length; i++) {
        const [ax, az] = outline[i];
        const [bx, bz] = outline[(i + 1) % outline.length];
        if (x < Math.min(ax, bx) - 1e-9 || x > Math.max(ax, bx) + 1e-9) continue;
        const zs = Math.abs(bx - ax) < 1e-9 ? [az, bz] : [az + (bz - az) * ((x - ax) / (bx - ax))];
        for (const z of zs) best = internal ? Math.max(best, z) : Math.min(best, z);
      }
      return best;
    }
  };
}

/** Points along z = front(x) for x in [x0, x1]. */
function samples(front, x0, x1, n) {
  const pts = [];
  for (let i = 0; i <= n; i++) {
    const x = x0 + ((x1 - x0) * i) / n;
    pts.push([x, front(x)]);
  }
  return pts;
}

const mirrorX = (pts) => pts.map(([x, z]) => [-x, z]).reverse();

const OUTLINE_BUILDERS = {
  polygon: (d) => d.outline,
  blade: (d, w) => [[-w / 2, d.bladeLengthMm], [-w / 2, 0], [w / 2, 0], [w / 2, d.bladeLengthMm]],
  round: (d, w) => {
    const r = w / 2;
    return [[-r, d.lengthMm], ...samples((x) => r - Math.sqrt(Math.max(0, r * r - x * x)), -r, r, 32), [r, d.lengthMm]];
  },
  ground: (d, w) => {
    const h = w / 2;
    return [[-h, d.lengthMm], ...samples((x) => d.noseSag * h * Math.abs(x / h) ** 3, -h, h, 24), [h, d.lengthMm]];
  },
  vee: (d, w) => {
    const half = w / 2 + d.extraHalfWidthMm;
    const z = half / Math.tan((d.includedAngle / 2) * DEG);
    if (!d.internal) return [[-half, d.lengthMm], [-half, z], [0, 0], [half, z], [half, d.lengthMm]];
    // internal: the point faces +Z (bore wall); the bar runs toward +X
    const b = d.barWidthMm;
    return [[-half, -z - b], [-half, -z], [0, 0], [half, -z], [d.barLengthMm, -z], [d.barLengthMm, -z - b]];
  },
  rhombic: (d, r) => { // r = nose radius
    const half = d.halfWidthMm;
    const a = (d.includedAngle / 2) * DEG;
    const xt = r * Math.cos(a); // tangent point of nose radius and flank
    const zt = r * (1 - Math.sin(a));
    const front = (x) => {
      const ax = Math.abs(x);
      return ax <= xt ? r - Math.sqrt(r * r - ax * ax) : zt + (ax - xt) / Math.tan(a);
    };
    const nose = [0.25, 0.5, 0.75, 1].map((t) => t * xt);
    const xs = [-half, ...nose.map((x) => -x).reverse(), 0, ...nose, half];
    return [...xs.map((x) => [x, front(x)]), [0, front(half) * 2]];
  }
};

const FRONTS = {
  skew: (d, h) => ({ x0: 0, x1: 2 * h, f: (x) => x * Math.tan(d.skewAngle * DEG) }), // long point at the tip
  parabola: (d, h) => ({ x0: -h, x1: h, f: (x) => d.sag * h * (x / h) ** 2 }),
  ellipse: (d, h) => ({ x0: -h, x1: h, f: (x) => d.noseRatio * h * (1 - Math.sqrt(Math.max(0, 1 - (x / h) ** 2))) }),
  vee: (d, h) => ({ x0: -h, x1: h, f: (x) => Math.abs(x) * d.slope }),
  flat: (d, h) => ({ x0: -h, x1: h, f: () => 0 })
};

/* ------------------------------------------------------------------ geometry helpers */

function hwMesh(parent, geo, mat, x = 0, y = 0, z = 0) {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  m.castShadow = !mat.transparent;
  m.receiveShadow = true;
  parent.add(m);
  return m;
}

function hwBox(parent, mat, w, h, d, x, y, z) {
  return hwMesh(parent, new THREE.BoxGeometry(w, h, d), mat, x, y, z);
}

/** Cylinder with its axis baked into the geometry, so later rotations are clean spins. */
function hwCyl(parent, mat, axis, r1, r2, len, x, y, z, seg = 24) {
  const g = new THREE.CylinderGeometry(r1, r2, len, roundSegments(seg)); // r1 is at the + end of the axis
  if (axis === 'x') g.rotateZ(-Math.PI / 2);
  if (axis === 'z') g.rotateX(Math.PI / 2);
  return hwMesh(parent, g, mat, x, y, z);
}

function hwLatheX(pts, seg = 24) { // pts: [x, r] in cm, revolved about the X axis
  const g = new THREE.LatheGeometry(pts.map(([x, r]) => new THREE.Vector2(r, x)), roundSegments(seg));
  g.rotateZ(-Math.PI / 2);
  const smooth = toCreasedNormals(g, 40 * DEG);   // round surfaces smooth, steps sharp
  g.dispose();
  return smooth;
}

/** Hollow ring about the X axis, spanning x0..x1. */
function hwRingX(parent, mat, rIn, rOut, x0, x1, seg = 32) {
  return hwMesh(parent, hwLatheX([[x0, rIn], [x0, rOut], [x1, rOut], [x1, rIn], [x0, rIn]], seg), mat);
}

/** Extrude an [x,z] outline (mm) downward from y = yTop (cm), for thickness h (cm). */
function hwExtrude(parent, mat, outline, h, yTop = 0) {
  const shape = new THREE.Shape(outline.map(([x, z]) => new THREE.Vector2(x / 10, z / 10)));
  const g = new THREE.ExtrudeGeometry(shape, { depth: h, bevelEnabled: false });
  g.rotateX(Math.PI / 2); // shape Y -> +Z, extrusion -> -Y
  return hwMesh(parent, g, mat, 0, yTop, 0);
}

/** Gouge: crescent cross-section whose nose follows front(x), so the top view equals the outline. */
function hwGougeGeometry(front, halfW, depth, zEnd) {
  const N = 24;
  const t = Math.min(0.3 * halfW, 0.22); // wall thickness
  const pos = [];
  const surf = (i, inner) => {
    const phi = (i / N) * Math.PI;
    const c = -Math.cos(phi);
    const x = halfW * c * (inner ? 1 - t / halfW : 1);
    const y = -(inner ? Math.max(0, depth - t) : depth) * Math.sin(phi);
    return [x, y, front(halfW * c * 10) / 10];
  };
  const tri = (a, b, c) => pos.push(...a, ...b, ...c);
  const quad = (a, b, c, d) => { tri(a, b, c); tri(a, c, d); };
  const end = (p) => [p[0], p[1], zEnd];
  for (let i = 0; i < N; i++) {
    const o0 = surf(i, false), o1 = surf(i + 1, false), i0 = surf(i, true), i1 = surf(i + 1, true);
    quad(o0, end(o0), end(o1), o1);       // outside
    quad(i0, i1, end(i1), end(i0));       // flute
    quad(o0, o1, i1, i0);                 // ground nose bevel
    quad(end(o0), end(i0), end(i1), end(o1));
  }
  for (const i of [0, N]) {               // wing rims
    const o = surf(i, false), n = surf(i, true);
    if (i === 0) quad(o, n, end(n), end(o)); else quad(o, end(o), end(n), n);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.computeVertexNormals();
  return geo;
}

function hwCanvas(w, h) {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return { g: canvas.getContext('2d'), tex };
}

function hwOwned(mat) {
  mat.userData.owned = true;
  return mat;
}

/** Free the geometries (and factory-owned textures/materials) of a group built here. */
export function disposeHardware(group) {
  group.traverse((o) => {
    if (o.geometry) o.geometry.dispose();
    for (const m of [o.material].flat()) {
      if (m && m.userData.owned) {
        if (m.map) m.map.dispose();
        m.dispose();
      }
    }
  });
  group.removeFromParent();
}

/* ------------------------------------------------------------------ factory set */

export function createHardware(config, { materials = {} } = {}) {
  const AXIS_Y = config.axisY;
  const FACE_X = config.faceX;

  const mat = (key) => {
    if (!materials[key]) {
      const { doubleSide, ...p } = config.materials[key];
      materials[key] = new THREE.MeshStandardMaterial(doubleSide ? { ...p, side: THREE.DoubleSide } : p);
    }
    return materials[key];
  };

  /* ---------------------------------------------------------------- shapes */

  function mountedDef(key) {
    key = config.mountedToolAliases[key] ?? key;
    const d = config.mountedTools[key];
    if (!d) throw new Error(`Unknown mounted tool: ${key}`);
    return { key, def: d.mirrorOf ? { ...config.mountedTools[d.mirrorOf], ...d } : d };
  }

  /** opts.size = one of def.sizes (width mm, or nose radius mm for unit "R"). */
  function getMountedToolShape(key, opts = {}) {
    const { key: k, def } = mountedDef(key);
    let outline = OUTLINE_BUILDERS[def.shape](def, opts.size ?? def.defaultSize);
    if (def.mirrorOf) outline = mirrorX(outline);
    const extra = {};
    if (def.internal) extra.internal = true;
    if (def.knurl) extra.knurl = true;
    return { key: k, name: def.name, outline, profile: makeProfile(outline, extra) };
  }

  function getManualToolShape(key, opts = {}) {
    const def = config.manualTools[key];
    if (!def) throw new Error(`Unknown manual tool: ${key}`);
    const h = (opts.widthMm ?? def.widthMm) / 2;
    const { x0, x1, f } = FRONTS[def.front](def, h);
    const back = def.backMm ?? config.manual.bladeLengthMm;
    const outline = [[x0, back], ...samples(f, x0, x1, def.front === 'flat' ? 1 : 32), [x1, back]];
    const extra = {};
    if (def.abrasive) extra.abrasive = true;
    if (def.texture) extra.texture = def.texture;
    return { key, name: def.name, outline, profile: makeProfile(outline, extra), front: f };
  }

  /**
   * outline: [x, r] mm, tip at [0,0], +x toward the tailstock.
   * profile.edgeOffset(r): axial distance (mm) behind the tip of the cutting face at radius r.
   */
  function getDrillShape(bit = 'twist', diaMm) {
    const def = config.tailstockTools[bit];
    if (!def) throw new Error(`Unknown drill: ${bit}`);
    const d = THREE.MathUtils.clamp(diaMm ?? def.diaMm, def.minDiaMm, def.maxDiaMm);
    const R = d / 2;
    let half; // [x, r] for r >= 0
    let offset;
    if (bit === 'forstner') {
      const s = def.spurMm;
      const rim = def.rimDepthMm;
      half = [[0, 0], [rim, 1], [rim, R - 1], [s, R - 0.3], [s, R], [def.lengthMm, R]];
      offset = (r) => (r <= 1 ? rim * r : r <= R - 1 ? rim : s);
    } else {
      const k = Math.tan((def.pointAngle / 2) * DEG);
      if (bit === 'center') {
        const p = R * def.pilotRatio;
        const sink = Math.tan((def.countersinkAngle / 2) * DEG);
        const x1 = p / k;
        const x2 = x1 + p * 2;
        const x3 = x2 + (R - p) / sink;
        half = [[0, 0], [x1, p], [x2, p], [x3, R], [x3 + def.shankMm, R]];
        offset = (r) => (r <= p ? r / k : x2 + (r - p) / sink);
      } else {
        half = [[0, 0], [R / k, R], [def.baseLengthMm + d * def.lengthPerDia, R]];
        offset = (r) => r / k;
      }
    }
    const lengthMm = half[half.length - 1][0];
    const outline = [...half, ...half.slice(1).reverse().map(([x, r]) => [x, -r])];
    return {
      key: bit,
      name: def.name,
      diaMm: d,
      lengthMm,
      half,
      outline,
      profile: {
        widthMm: d,
        radiusMm: R,
        edgeOffset: (r) => (Math.abs(r) <= R + 1e-9 ? offset(Math.min(R, Math.abs(r))) : Infinity)
      }
    };
  }

  /* ---------------------------------------------------------------- mounted tools */

  /** Quick-change-post tool. Add to the mountedToolGroup: tip = origin, rake face at y = 0. */
  function createMountedTool(key, opts = {}) {
    const shape = getMountedToolShape(key, opts);
    const { def } = mountedDef(key);
    const g = new THREE.Group();
    g.name = `tool-${shape.key}`;
    const block = (w, h, z0, z1, x = 0, y = -h / 2, m = mat('darkSteel')) =>
      hwBox(g, m, w, h, z1 - z0, x, y, (z0 + z1) / 2);
    const shankBlock = (s) => block(s.width, s.height, s.from, s.to);
    const s = def.mirrorOf ? -1 : 1;

    switch (def.model) {
      case 'insertHolder': {
        hwExtrude(g, mat('darkSteel'), shape.outline, def.shankThickness);
        const insert = def.insert.map(([x, z]) => [s * x, z]);
        hwExtrude(g, mat('carbide'), insert, 0.24, 0.03);
        hwCyl(g, mat('steel'), 'y', 0.12, 0.12, 0.1, s * def.screw[0], 0.07, def.screw[1], 10);
        break;
      }
      case 'blade':
        hwExtrude(g, mat('hss'), shape.outline, def.bladeHeight);
        // no wider than the blade, so it can follow it into the groove
        shankBlock({ ...def.holder, width: Math.min(def.holder.width, shape.profile.widthMm / 10) });
        break;
      case 'ground':
        hwExtrude(g, mat('hss'), shape.outline, def.bladeHeight);
        shankBlock(def.shank);
        break;
      case 'threadExternal':
        hwExtrude(g, mat('carbide'), shape.outline, def.bladeHeight);
        shankBlock(def.shank);
        break;
      case 'rhombic': {
        hwExtrude(g, mat('carbide'), shape.outline, def.insertThickness, 0.02);
        const nz = shape.outline[shape.outline.length - 1][1] / 10;
        hwCyl(g, mat('steel'), 'y', 0.14, 0.14, 0.12, 0, 0.06, nz / 2, 10);
        hwExtrude(g, mat('darkSteel'), def.holder, def.shankThickness, -0.01);
        break;
      }
      case 'bar': {
        // bar along +X (into the bore), dog-leg back to the post
        hwExtrude(g, mat('hss'), shape.outline, def.barThickness);
        const xEnd = shape.profile.xMax / 10;
        const ends = shape.outline.filter(([x]) => Math.abs(x - shape.profile.xMax) < 1e-6).map((p) => p[1] / 10);
        const zMid = (ends[0] + ends[1]) / 2;
        // clamp block at the far end only, so nothing runs alongside the work
        block(0.9, 0.8, zMid - 0.3, def.holderReach, xEnd + 0.45, -0.4);
        hwCyl(g, mat('steel'), 'x', 0.3, 0.3, 0.7, xEnd + 0.45, -0.3, zMid, 14);
        break;
      }
      case 'knurl': {
        const code = opts.size ?? def.defaultSize ?? 1;
        const pattern = Math.floor(code + 0.005);
        const pitchMm = (code - pattern > 0.005 ? code - pattern : 0.2) * 10;
        const wheel = new THREE.Group();
        wheel.position.set(0, 0, 0.8);
        g.add(wheel);
        hwCyl(wheel, mat('steel'), 'x', 0.76, 0.76, 0.8, 0, 0, 0, 24);
        // one rib per pitch round the wheel: axial, slanted or crossed like the print
        const teeth = Math.round((2 * Math.PI * 7.6) / pitchMm);
        const slants = pattern === 3 ? [0] : pattern === 4 ? [30] : [30, -30];
        for (let i = 0; i < teeth; i++) {
          const a = (i / teeth) * Math.PI * 2;
          for (const slant of slants) {
            const rib = hwBox(wheel, mat('darkSteel'), 0.8 / Math.cos(slant * DEG), 0.035, 0.06, 0, Math.sin(a) * 0.76, Math.cos(a) * 0.76);
            rib.rotation.set(-a, 0, slant * DEG);
          }
        }
        for (const side of [-1, 1]) block(0.16, 0.6, 0.5, 2.4, side * 0.52, 0);
        hwCyl(g, mat('brass'), 'x', 0.16, 0.16, 1.3, 0, 0, 0.8, 10);
        block(1.2, 0.9, 1.8, 4.4);
        g.userData.wheel = wheel;
        break;
      }
      default:
        throw new Error(`Unknown tool model: ${def.model}`);
    }
    Object.assign(g.userData, shape);
    return g;
  }

  /**
   * Solid parts of a mounted tool beyond its outline, as [x0, x1, z0, z1] in cm from
   * the tip: holder blocks and the extension that reaches a post set further back.
   */
  function getMountedToolBody(key, opts = {}) {
    const shape = getMountedToolShape(key, opts);
    const { def } = mountedDef(key);
    const boxes = [];
    const centred = (x, w, z0, z1) => boxes.push([x - w / 2, x + w / 2, z0, z1]);
    const bladeW = shape.profile.widthMm / 10;
    if (def.model === 'blade') centred(0, Math.min(def.holder.width, bladeW), def.holder.from, def.holder.to);
    if (def.model === 'ground' || def.model === 'threadExternal') centred(0, def.shank.width, def.shank.from, def.shank.to);
    if (def.model === 'knurl') centred(0, 1.2, 0.5, 4.4);
    if (def.model === 'bar') {
      const xEnd = shape.profile.xMax / 10;
      const ends = shape.outline.filter(([x]) => Math.abs(x - shape.profile.xMax) < 1e-6).map((p) => p[1] / 10);
      boxes.push([xEnd, xEnd + 0.9, (ends[0] + ends[1]) / 2 - 0.3, def.holderReach]);
    }
    let extension = null;
    const reach = def.reachCm ?? opts.setback;
    const extra = reach - opts.setback;
    if (extra > 0) {
      const narrow = def.model === 'blade' ? Math.min(0.85, bladeW) : 0.85;
      extension = def.extension ?? { x: def.internal ? def.postOffsetCm ?? 0 : 0, width: def.internal ? 0.9 : narrow };
      extension = { ...extension, z0: 4.4, z1: 4.4 + extra };
      centred(extension.x, extension.width, extension.z0, extension.z1);
    }
    return { boxes, extension };
  }

  /* ---------------------------------------------------------------- live tools */

  /**
   * Powered cutter with its motor, for the mountedToolGroup: tip = origin. `spec` from
   * sim/tools.js getLiveSpec(). userData.spin = {object, axis} is what the motor turns.
   */
  function createLiveTool(spec) {
    const { live: shape, motorBoxes, reach, postOffset } = spec;
    const g = new THREE.Group();
    g.name = `live-${spec.key}`;
    const rotor = new THREE.Group();
    g.add(rotor);
    const [x0, z0] = motorBoxes[0][0];
    const [x1, z1] = motorBoxes[0][2];
    const { rc, flute: L, Rc } = shape;
    if (shape.kind === 'gear') {
      rotor.position.set(0, 0, Rc);
      const hw = shape.maxHalfWidth;
      const teeth = 18;
      const core = Rc - shape.depth;
      hwCyl(rotor, mat('hss'), 'y', core, core, hw * 2, 0, 0, 0, 32);
      for (let i = 0; i < teeth; i++) {
        const a = (i / teeth) * Math.PI * 2;
        // each tooth has the cutter's cross-section: the shape of the space it cuts
        const pts = [];
        for (let k = 0; k <= 8; k++) pts.push([shape.halfWidth((shape.depth * k) / 8), Rc - (shape.depth * k) / 8]);
        const s = new THREE.Shape([...pts, ...pts.slice().reverse().map(([w, r]) => [-w, r])].map(([w, r]) => new THREE.Vector2(r, w)));
        const geo = new THREE.ExtrudeGeometry(s, { depth: (Math.PI * 2 * Rc) / teeth * 0.55, bevelEnabled: false });
        geo.translate(0, 0, -(Math.PI * Rc * 0.55) / teeth);
        geo.rotateX(Math.PI / 2);                       // outline in (radius, height), extruded round the rim
        const tooth = hwMesh(rotor, geo, mat('carbide'), 0, 0, 0);
        tooth.rotation.y = a;
      }
      hwCyl(rotor, mat('steel'), 'y', 0.4, 0.4, 2.6, 0, 1.0, 0, 16);                 // arbor
      hwCyl(g, mat('anodized'), 'y', 0.95, 0.95, 2.0, 0, 3.2, Rc, 24);               // motor
      hwCyl(g, mat('brass'), 'y', 0.5, 0.5, 0.25, 0, 2.1, Rc, 16);
      hwBox(g, mat('darkSteel'), 1.4, 0.7, reach - Rc, 0, 2.6, (reach + Rc) / 2);    // arm to the post
      hwBox(g, mat('darkSteel'), 1.4, 2.6, 0.5, 0, 1.3, reach - 0.25);
    } else {
      const axis = shape.kind === 'radial' ? 'z' : 'x';
      const at = (t) => (axis === 'z' ? [0, 0, t] : [t, 0, 0]);
      const tip = shape.drill ? rc / shape.k : 0;
      hwCyl(rotor, mat('hss'), axis, rc * 0.8, rc * 0.8, L - tip, ...at(tip + (L - tip) / 2), 20);
      if (shape.drill) {
        const cone = hwMesh(rotor, new THREE.ConeGeometry(rc * 0.8, tip, 20), mat('hss'), ...at(tip / 2));
        if (axis === 'z') cone.rotation.x = -Math.PI / 2;
        else cone.rotation.z = Math.PI / 2;
      }
      for (let f = 0; f < 4; f++) {                     // flutes: ribs that show the rotation
        const a = (f / 4) * Math.PI * 2;
        const rib = axis === 'z'
          ? hwBox(rotor, mat('carbide'), rc * 0.5, rc * 0.18, L - tip, Math.cos(a) * rc * 0.74, Math.sin(a) * rc * 0.74, tip + (L - tip) / 2)
          : hwBox(rotor, mat('carbide'), L - tip, rc * 0.5, rc * 0.18, tip + (L - tip) / 2, Math.cos(a) * rc * 0.74, Math.sin(a) * rc * 0.74);
        rib.rotation[axis] = a;
      }
      const r = 0.85;
      hwCyl(rotor, mat('brass'), axis, Math.max(rc, 0.45), Math.max(rc, 0.45), 0.4, ...at(L + 0.2), 6);   // collet nut
      hwCyl(g, mat('anodized'), axis, r, r, 1.8, ...at(L + 1.3), 24);                                  // motor
      hwCyl(g, mat('red'), axis, r + 0.03, r + 0.03, 0.25, ...at(L + 1.6), 24);
      if (axis === 'x') hwBox(g, mat('darkSteel'), x1 - x0, 1.0, z1 - 0.6, (x0 + x1) / 2, -0.2, (z1 + 0.6) / 2);
      else hwBox(g, mat('darkSteel'), 1.2, 0.7, z1 - z0, 0, -0.75, (z0 + z1) / 2);
    }
    g.userData.spin = { object: rotor, axis: shape.kind === 'gear' ? 'y' : shape.kind === 'radial' ? 'z' : 'x' };
    return g;
  }

  /* ---------------------------------------------------------------- manual woodturning tools */

  function addHandle(parent, x = 0) {
    const c = config.manual;
    const z = c.handleStart;
    const fr = c.ferruleRadius;
    hwCyl(parent, mat('brass'), 'z', fr, fr * 0.9, c.ferruleLength, x, -0.2, z + c.ferruleLength / 2, 16);
    const z1 = z + c.ferruleLength - 0.1;
    hwCyl(parent, mat('handleWood'), 'z', c.handleRadius, c.handleRadius * 0.72, c.handleLength, x, -0.2, z1 + c.handleLength / 2, 20);
    hwMesh(parent, new THREE.SphereGeometry(c.handleRadius, 16, 12), mat('handleWood'), x, -0.2, z1 + c.handleLength);
  }

  function createManualTool(key, opts = {}) {
    const shape = getManualToolShape(key, opts);
    const { outline, front, profile } = shape;
    const def = config.manualTools[key];
    const g = new THREE.Group();
    g.name = `chisel-${key}`;
    const hss = mat('hss');
    const w = profile.widthMm / 10;
    const h = w / 2;
    const L = config.manual.bladeLengthMm / 10;

    if (def.model === 'gouge') {
      const m = hwOwned(hss.clone());
      m.side = THREE.DoubleSide;
      hwMesh(g, hwGougeGeometry(front, h, h * def.fluteDepth, L), m);
      addHandle(g);
    } else if (def.model === 'flat') {
      hwExtrude(g, hss, outline, def.thickness);
      addHandle(g, (profile.xMin + profile.xMax) / 20); // handle centred on the blade
    } else if (def.model === 'spiral') {
      const R = def.wheelRadius;
      const wheel = new THREE.Group();
      wheel.position.set(0, 0, R + 0.08);
      g.add(wheel);
      hwCyl(wheel, mat('darkSteel'), 'x', R, R, w, 0, 0, 0, 24);
      for (let i = 0; i < def.teeth; i++) {
        const a = (i / def.teeth) * Math.PI * 2;
        hwBox(wheel, hss, w, 0.08, 0.08, 0, Math.sin(a) * (R + 0.02), Math.cos(a) * (R + 0.02)).rotation.x = -a;
      }
      for (const s of [-1, 1]) hwBox(g, hss, 0.14, 0.3, 1.4, s * (h + 0.09), 0, 1.2);
      hwBox(g, hss, w + 0.32, 0.45, 0.5, 0, 0, 2.0);
      hwCyl(g, hss, 'z', 0.3, 0.3, L - 2.1, 0, -0.1, (L + 2.1) / 2, 12);
      addHandle(g);
      g.userData.wheel = wheel;
    } else { // sandpaper strip held against the work
      const paper = mat('abrasive');
      hwBox(g, paper, w, 0.7, 0.14, 0, -0.1, 0.07);
      hwBox(g, paper, w, 0.14, 1.4, 0, 0.32, 0.7);
      hwBox(g, mat('handleWood'), w, 0.7, 1.2, 0, -0.1, 0.75);
    }
    Object.assign(g.userData, { key, name: def.name, outline, profile });
    return g;
  }

  /* ---------------------------------------------------------------- tailstock tooling */

  /**
   * Jacobs chuck + bit, pointing to -X. Add to quillGroup at x = -1.4 (in place of the live centre).
   * userData.tipX is the drill tip in the group's local X (negative).
   */
  function createDrillChuck(opts = {}) {
    const shape = getDrillShape(opts.bit ?? 'twist', opts.diaMm);
    const c = config.drillChuck;
    const def = config.tailstockTools[shape.key];
    const g = new THREE.Group();
    g.name = 'drill-chuck';
    const R = shape.diaMm / 20;
    hwCyl(g, mat('steel'), 'x', 0.7, 0.85, c.arborLength, -c.arborLength / 2, 0, 0);
    hwCyl(g, mat('black'), 'x', c.bodyRadius, c.bodyRadius, 1.3, -1.25, 0, 0, 28);
    const kr = c.keyRingRadius;
    hwCyl(g, mat('steel'), 'x', kr, kr, 0.45, -1.55, 0, 0, 36);
    for (let i = 0; i < c.teeth; i++) {
      const a = (i / c.teeth) * Math.PI * 2;
      hwBox(g, mat('black'), 0.42, 0.1, 0.1, -1.55, Math.sin(a) * kr, Math.cos(a) * kr).rotation.x = -a;
    }
    const nose = THREE.MathUtils.clamp(R + 0.2, 0.45, 1.0);
    hwCyl(g, mat('steel'), 'x', 1.25, nose, 1.1, c.frontX + 0.55, 0, 0, 28);

    const len = shape.lengthMm / 10;
    const exposed = def.stickOut ?? len;
    const bit = new THREE.Group();
    bit.position.x = c.frontX - exposed; // tip
    g.add(bit);
    const half = shape.half.map(([x, r]) => [x / 10, r / 10]);
    if (shape.key === 'forstner') {
      const hl = def.headLengthMm / 10;
      hwMesh(bit, hwLatheX([...half.slice(0, -1), [hl, R], [hl, 0]]), mat('hss'));
      hwCyl(bit, mat('steel'), 'x', def.shankRadius, def.shankRadius, exposed - hl + 0.1, (exposed + hl) / 2, 0, 0, 12);
    } else {
      hwMesh(bit, hwLatheX([...half, [len, 0]]), mat('hss'));
      if (shape.key === 'twist') { // two helical flutes
        for (const phase of [0, Math.PI]) {
          const pts = [];
          for (let i = 0; i <= 60; i++) {
            const x = R * 0.6 + (i / 60) * (len - R * 0.6 - 0.3);
            const a = phase + x / (R * 2.2);
            pts.push(new THREE.Vector3(x, Math.sin(a) * R * 0.93, Math.cos(a) * R * 0.93));
          }
          hwMesh(bit, new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 60, R * 0.14, 6), mat('anodized'));
        }
      }
    }
    Object.assign(g.userData, shape, { tipX: bit.position.x, diameterCm: R * 2, bit });
    return g;
  }

  /* ---------------------------------------------------------------- tool rest (manual mode) */

  /**
   * World-space group (add to latheGroup). userData.update(toolX, stockRadius) slides it along the bed;
   * the bar's top sits just below centre height and clear of the stock.
   */
  function createToolRest() {
    const c = config.toolRest;
    const g = new THREE.Group();
    g.name = 'tool-rest';
    const iron = mat('castIron');
    const steel = mat('steel');
    const topY = AXIS_Y - c.belowCenter;
    const br = c.barRadius;
    const bed = c.bedTopY;

    const top = new THREE.Group(); // bar + post, moves in Z
    g.add(top);
    hwCyl(top, steel, 'x', br, br, c.length, 0, topY - br, 0, 16);
    hwBox(top, iron, c.length, 0.9, 0.5, 0, topY - 0.85, 0.2);
    hwCyl(top, iron, 'y', 0.65, 0.8, 1.2, 0, topY - 1.7, 0.45);
    const postLen = topY - 2.1 - (bed + 0.3);
    hwCyl(top, steel, 'y', 0.5, 0.5, postLen, 0, bed + 0.3 + postLen / 2, 0.45);

    const base = new THREE.Group(); // banjo boss + lock lever, follows the post
    g.add(base);
    hwCyl(base, iron, 'y', 1.1, 1.3, 2.4, 0, bed + 1.4, 0);
    hwCyl(base, steel, 'x', 0.16, 0.16, 1.8, 1.8, bed + 1.8, 0, 10);
    hwMesh(base, new THREE.SphereGeometry(0.35, 12, 10), mat('yellow'), 2.8, bed + 1.8, 0);
    const arm = hwBox(g, iron, 2.4, 0.9, 1, 0, bed + 0.5, 0);
    const footZ = c.railZ + c.foot.offsetZ; // kept outboard of Ø150 stock
    const foot = hwBox(g, iron, 3.4, 0.9, c.foot.depth, 0, bed + 0.45, footZ); // clamp foot on the front rail
    const nut = hwCyl(g, steel, 'y', 0.4, 0.4, 0.8, 0, bed + 1.2, footZ, 6);
    const [barMesh, web] = top.children;

    g.userData.topY = topY;
    /** xMin..xMax: room along the bed (chuck, steady rest) the rest must stay inside. */
    g.userData.update = (toolX, stockRadius, xMin = -Infinity, xMax = Infinity) => {
      const barZ = stockRadius + c.gap + br;
      const postZ = barZ + 0.45;
      const length = THREE.MathUtils.clamp(xMax - xMin, 1, c.length);
      const barX = Math.max(xMin + length / 2, Math.min(toolX, xMax - length / 2));
      // boss and foot need 1.7 cm on the left and 3.2 cm (lock lever) on the right
      const postX = Math.max(xMin + 1.7, Math.min(barX, xMax - 3.2));
      g.position.x = barX;
      barMesh.scale.x = web.scale.x = length / c.length;
      for (const m of [top.children[2], top.children[3], base, arm, foot, nut]) m.userData.x0 ??= m.position.x;
      for (const m of [top.children[2], top.children[3], base, arm, foot, nut]) m.position.x = m.userData.x0 + postX - barX;
      top.position.z = barZ;
      base.position.z = postZ;
      // arm reaches from under the post back to the clamp foot on the rail
      arm.scale.z = Math.abs(c.railZ - postZ) + 1.2;
      arm.position.z = (c.railZ + postZ) / 2;
      g.userData.barZ = barZ;
    };
    g.userData.update(0, 4);
    return g;
  }

  /* ---------------------------------------------------------------- flip-down chuck guard */

  /** World-space group (add to latheGroup). setOpen(bool) + update(dt) animate; userData.open = interlock. */
  function createChuckGuard() {
    const c = config.chuckGuard;
    const root = new THREE.Group();
    root.name = 'chuck-guard';
    const R = c.radius;
    const a0 = c.startAngle * DEG; // angles measured from +Z toward +Y about the spindle
    const a1 = c.endAngle * DEG;
    const x0 = c.fromX;
    const x1 = c.toX;
    const hy = AXIS_Y + R * Math.sin(a1);
    const hz = R * Math.cos(a1);
    const black = mat('black');

    const lid = new THREE.Group();
    lid.position.set(0, hy, hz);
    root.add(lid);
    // after rotateZ the cylinder axis is X and theta runs from +Z toward +Y
    const shellGeo = new THREE.CylinderGeometry(R, R, x1 - x0, roundSegments(40), 1, true, a0, a1 - a0);
    shellGeo.rotateZ(Math.PI / 2);
    hwMesh(lid, shellGeo, mat('polycarbonate'), (x0 + x1) / 2, AXIS_Y - hy, -hz);
    for (const x of [x0, x1]) {
      const rim = new THREE.TorusGeometry(R, 0.13, 8, roundSegments(40), a1 - a0);
      rim.rotateZ(a0);
      rim.rotateY(-Math.PI / 2);
      hwMesh(lid, rim, black, x, AXIS_Y - hy, -hz);
    }
    for (const a of [a0, a1]) {
      hwCyl(lid, black, 'x', 0.18, 0.18, x1 - x0, (x0 + x1) / 2, AXIS_Y + R * Math.sin(a) - hy, R * Math.cos(a) - hz, 10);
    }
    for (const x of [x0 - 0.2, x0 + 1.2]) hwCyl(lid, mat('steel'), 'x', 0.34, 0.34, 0.6, x, 0, 0, 14);
    hwBox(root, black, 1.0, 1.6, 1.4, c.bracketX, hy - 0.4, hz);     // bracket on the headstock face
    hwCyl(root, mat('steel'), 'x', 0.16, 0.16, 2.4, c.bracketX + 1.05, hy, hz, 10);

    let target = 0;
    root.userData = {
      open: false,
      lid,
      setOpen(v) { this.open = !!v; target = v ? c.openAngle * DEG : 0; },
      toggle() { this.setOpen(!this.open); },
      update(dt) { lid.rotation.x += (target - lid.rotation.x) * Math.min(1, dt * c.speed); }
    };
    return root;
  }

  /* ---------------------------------------------------------------- headstock control panel */

  /** World-space group on the headstock front. userData: update(rpm), setKnob, setGear, setPower, buttons. */
  function createControlPanel() {
    const c = config.controlPanel;
    const g = new THREE.Group();
    g.name = 'control-panel';
    g.position.set(...c.position);
    const black = mat('black');
    const steel = mat('steel');
    const [pw, ph, pd] = c.size;
    hwBox(g, mat('anodized'), pw, ph, pd, 0, 0, pd / 2);
    for (const sx of [-1, 1]) {
      for (const sy of [-1, 1]) hwCyl(g, steel, 'z', 0.22, 0.22, 0.2, sx * (pw / 2 - 0.45), sy * (ph / 2 - 0.45), pd + 0.05, 8);
    }

    const lcd = hwCanvas(320, 128);
    const [sw, sh] = c.screen;
    hwBox(g, black, sw + 0.5, sh + 0.4, 0.3, 0, c.screenY, pd + 0.1);
    const screenMat = hwOwned(new THREE.MeshBasicMaterial({ map: lcd.tex, toneMapped: false }));
    hwMesh(g, new THREE.PlaneGeometry(sw, sh), screenMat, 0, c.screenY, pd + 0.26);

    let shown = 0;
    let gear = 'high';
    const draw = () => {
      const x = lcd.g;
      x.fillStyle = c.screenColor;
      x.fillRect(0, 0, 320, 128);
      x.textAlign = 'right';
      x.font = '700 82px ui-monospace, Menlo, Consolas, monospace';
      x.fillStyle = c.ghostColor;
      x.fillText('8888', 232, 100);
      x.fillStyle = c.digitColor;
      x.fillText(String(Math.abs(shown)), 232, 100);
      x.textAlign = 'left';
      x.font = '700 24px ui-monospace, Menlo, monospace';
      x.fillText('RPM', 248, 100);
      x.fillText(shown < 0 ? 'REV' : 'FWD', 248, 40);
      x.fillText(gear === 'high' ? 'HI' : 'LO', 248, 68);
      lcd.tex.needsUpdate = true;
    };
    draw();

    const button = (x, m, action) => {
      hwCyl(g, steel, 'z', 0.95, 0.95, 0.25, x, -1.0, pd + 0.1, 24);
      const b = hwCyl(g, m, 'z', 0.7, 0.75, 0.6, x, -1.0, pd + 0.35, 24);
      b.userData.action = action;
      return b;
    };
    const start = button(-2.9, hwOwned(mat('green').clone()), 'start');
    const stop = button(-0.6, hwOwned(mat('red').clone()), 'stop');

    const knob = new THREE.Group();
    knob.position.set(2.7, -1.3, pd);
    knob.userData.action = 'speed';
    g.add(knob);
    hwCyl(knob, black, 'z', 1.05, 1.2, 0.9, 0, 0, 0.45, 28).userData.action = 'speed';
    hwBox(knob, mat('yellow'), 0.16, 0.85, 0.08, 0, 0.55, 0.92);
    const sweep = c.knobSweep;
    for (let i = 0; i <= 10; i++) {
      const a = (sweep / 2 - (i * sweep) / 10) * DEG;
      hwBox(g, steel, 0.08, 0.3, 0.05, 2.7 - Math.sin(a) * 1.55, -1.3 + Math.cos(a) * 1.55, pd + 0.03).rotation.z = a;
    }

    hwBox(g, black, 4.2, 0.5, 0.12, -1.4, -3.2, pd + 0.05);           // gear slot
    const lever = new THREE.Group();
    lever.position.set(-1.4, -3.2, pd + 0.05);
    lever.userData.action = 'gear';
    g.add(lever);
    hwCyl(lever, steel, 'z', 0.22, 0.22, 1.2, 0, 0, 0.6, 12);
    hwMesh(lever, new THREE.SphereGeometry(0.55, 16, 12), mat('red'), 0, 0, 1.4).userData.action = 'gear';

    g.userData = {
      buttons: { start, stop },
      knob,
      lever,
      pickables: [start, stop, knob, lever], // raycast recursively; hit object or parent has userData.action
      update(rpm) {
        const v = Math.round(rpm / c.rpmStep) * c.rpmStep || 0;
        if (v !== shown) { shown = v; draw(); }
      },
      setKnob(f) { knob.rotation.z = (sweep / 2 - sweep * THREE.MathUtils.clamp(f, 0, 1)) * DEG; },
      setGear(v) {
        gear = v === 'low' ? 'low' : 'high';
        lever.position.x = gear === 'high' ? 0.3 : -3.1;
        draw();
      },
      setPower(on) {
        start.material.emissive.set(on ? c.startGlow : '#000000');
        stop.material.emissive.set(on ? '#000000' : c.stopGlow);
        start.position.z = pd + (on ? 0.22 : 0.35);
      }
    };
    g.userData.setKnob(0.4);
    g.userData.setGear('high');
    g.userData.setPower(false);
    return g;
  }

  /* ---------------------------------------------------------------- handwheels, collars, compound */

  /** Graduated collar, axis +Z (rotate the returned group to re-aim). userData.spin(rad). */
  function createMicrometerCollar(opts = {}) {
    const { radius, thickness, divisions } = { ...config.collar, ...opts };
    const g = new THREE.Group();
    g.name = 'collar';
    const tx = hwCanvas(1024, 64);
    const c = tx.g;
    c.fillStyle = config.scales.faceColor;
    c.fillRect(0, 0, 1024, 64);
    c.fillStyle = config.scales.inkColor;
    c.textAlign = 'center';
    c.font = '700 22px sans-serif';
    for (let i = 0; i < divisions; i++) {
      const x = (i / divisions) * 1024 + 6;
      const major = i % 5 === 0;
      c.fillRect(x - 1.5, 0, 3, major ? 30 : 18);
      if (major) c.fillText(String(i), x, 56);
    }
    const band = hwOwned(new THREE.MeshStandardMaterial({ map: tx.tex, roughness: 0.35, metalness: 0.55 }));
    const cap = mat('steel');
    const spin = new THREE.Group();
    g.add(spin);
    const geo = new THREE.CylinderGeometry(radius, radius, thickness, roundSegments(48));
    geo.rotateX(Math.PI / 2);
    const m = new THREE.Mesh(geo, [band, cap, cap]);
    m.castShadow = true;
    spin.add(m);
    hwBox(g, mat('red'), 0.07, 0.3, thickness * 0.6, 0, radius + 0.15, -thickness * 0.2); // index mark
    g.userData.spin = (a) => { spin.rotation.z = a; };
    return g;
  }

  /** Longitudinal handwheel on a hanging apron. Add to carriageGroup. userData.setTravel(carriageX cm). */
  function createApronHandwheel() {
    const c = config.apron;
    const g = new THREE.Group();
    g.name = 'apron';
    const [w, h, d] = c.plate;
    hwBox(g, mat('anodized'), w, h, d, 0, c.plateY, c.plateZ);
    hwBox(g, mat('red'), w + 0.1, 0.4, d + 0.1, 0, c.plateY + h / 2, c.plateZ);
    const cx = c.wheelX;
    const cy = c.wheelY;
    const R = c.wheelRadius;
    hwCyl(g, mat('steel'), 'z', 0.35, 0.35, c.wheelZ - c.plateZ, cx, cy, (c.wheelZ + c.plateZ) / 2, 14);
    const collar = createMicrometerCollar(c.collar);
    collar.position.set(cx, cy, c.wheelZ - 0.9);
    g.add(collar);
    const wheel = new THREE.Group();
    wheel.position.set(cx, cy, c.wheelZ);
    g.add(wheel);
    hwMesh(wheel, new THREE.TorusGeometry(R, 0.22, 10, roundSegments(36)), mat('yellow'));
    for (let i = 0; i < 3; i++) {
      const a = (i * Math.PI * 2) / 3;
      hwBox(wheel, mat('yellow'), 0.3, R, 0.25, -Math.sin(a) * R / 2, Math.cos(a) * R / 2, 0).rotation.z = a;
    }
    hwCyl(wheel, mat('black'), 'z', 0.55, 0.55, 0.6, 0, 0, 0.1, 20);
    const handle = new THREE.Group(); // folding handle
    handle.position.set(0, R, 0.15);
    wheel.add(handle);
    hwCyl(handle, mat('steel'), 'x', 0.16, 0.16, 0.5, 0, 0, 0, 10);
    const grip = hwCyl(handle, mat('black'), 'z', 0.28, 0.34, 1.4, 0, 0, 0.75, 14);
    g.userData = {
      wheel,
      grip,
      setTravel(cm) { wheel.rotation.z = -cm * c.radPerCm; collar.userData.spin(-cm * c.radPerCm); },
      setFolded(f) { handle.rotation.x = f ? Math.PI / 2 : 0; }
    };
    return g;
  }

  /** Compound rest + swivel protractor. Add to crossSlideGroup; tool post goes on top. */
  function createCompoundRest() {
    const c = config.compound;
    const g = new THREE.Group();
    g.name = 'compound';
    g.position.set(...c.position);
    const scale = hwCanvas(512, 512);
    const x = scale.g;
    x.translate(256, 256);
    x.fillStyle = config.scales.faceColor;
    x.beginPath();
    x.arc(0, 0, 255, 0, Math.PI * 2);
    x.fill();
    x.strokeStyle = x.fillStyle = config.scales.inkColor;
    x.textAlign = 'center';
    x.font = '700 26px sans-serif';
    for (const side of [90, 270]) { // scale faces +/-X
      for (let d = c.minAngle; d <= c.maxAngle; d += 5) {
        const major = d % 15 === 0;
        x.save();
        x.rotate((d + side) * DEG);
        x.lineWidth = major ? 5 : 2.5;
        x.beginPath();
        x.moveTo(0, -252);
        x.lineTo(0, major ? -218 : -230);
        x.stroke();
        if (major) x.fillText(String(Math.abs(d)), 0, -192);
        x.restore();
      }
    }
    const scaleMat = hwOwned(new THREE.MeshStandardMaterial({ map: scale.tex, roughness: 0.4, metalness: 0.4 }));
    const dark = mat('anodized');
    const R = c.discRadius;
    const disc = hwCyl(g, dark, 'y', R, R, 0.14, 0, 0.07, 0, 48);
    disc.material = [dark, scaleMat, dark];
    for (const s of [-1, 1]) hwBox(g, mat('red'), 0.45, 0.06, 0.09, s * (R - 0.1), 0.14, 0);

    const top = new THREE.Group();
    g.add(top);
    const [w, h, d] = c.slide;
    // At 0° the slide lies along the bed with its handle toward the tailstock
    const slide = new THREE.Group();
    slide.rotation.y = c.slideRestDeg * DEG;
    top.add(slide);
    hwCyl(top, mat('yellow'), 'y', R - 1.0, R - 1.0, 0.14, 0, 0.21, 0, 36);
    hwBox(slide, mat('yellow'), w, h, d, 0, 0.2, 0);
    hwBox(slide, dark, w / 2, 0.1, d + 0.1, 0, 0.32, 0);
    hwBox(top, mat('red'), 0.1, 0.06, 0.8, w / 2 + 0.15, 0.17, 0); // index mark stays on the scale side
    hwCyl(slide, mat('steel'), 'z', 0.2, 0.2, 0.8, 0, 0.3, d / 2 + 0.3, 10);
    const collar = createMicrometerCollar(c.collar);
    collar.position.set(0, 0.3, d / 2 + 0.25);
    slide.add(collar);
    hwCyl(slide, mat('black'), 'z', 0.65, 0.65, 0.35, 0, 0.3, d / 2 + 0.65, 20);
    hwCyl(slide, mat('steel'), 'z', 0.14, 0.14, 0.3, 0, 0.75, d / 2 + 0.75, 8);

    g.userData = {
      angle: 0,
      top,
      setAngle(deg) {
        this.angle = THREE.MathUtils.clamp(Number(deg) || 0, c.minAngle, c.maxAngle);
        top.rotation.y = this.angle * DEG;
        return this.angle;
      }
    };
    return g;
  }

  /* ---------------------------------------------------------------- coolant hose */

  /** Add to crossSlideGroup; the nozzle aims at the tool tip (0, axisY, 0). setMist(bool), update(dt). */
  function createCoolantHose() {
    const c = config.coolant;
    const g = new THREE.Group();
    g.name = 'coolant';
    const curve = new THREE.CatmullRomCurve3(c.path.map((p) => new THREE.Vector3(...p)));
    const [bx, by, bz] = c.path[0];
    hwBox(g, mat('black'), 1.2, 0.8, 1.2, bx, by - 0.1, bz);
    // Bracket: straight legs from the cross slide out to the hose base
    for (let i = 1; i < c.bracket.length; i++) {
      const a = new THREE.Vector3(...c.bracket[i - 1]);
      const b = new THREE.Vector3(...c.bracket[i]);
      const leg = hwBox(g, mat('black'), 0.4, 0.4, a.distanceTo(b) + 0.4, 0, 0, 0);
      leg.position.copy(a).add(b).multiplyScalar(0.5);
      leg.lookAt(b.clone().add(g.position));
    }
    const up = new THREE.Vector3(0, 1, 0);
    for (let i = 0; i < c.segments; i++) {
      const t = i / (c.segments - 1);
      const key = i % c.accentEvery === 3 ? 'hoseOrange' : 'hoseBlue';
      const s = hwMesh(g, new THREE.SphereGeometry(c.segmentRadius, 14, 10), mat(key));
      s.position.copy(curve.getPointAt(t));
      s.quaternion.setFromUnitVectors(up, curve.getTangentAt(t));
      s.scale.set(1, 0.85, 1);
    }
    const end = curve.getPointAt(1);
    const aim = new THREE.Vector3(0, AXIS_Y, 0).sub(end);
    const dist = aim.length();
    aim.normalize();
    const nozzle = hwMesh(g, new THREE.CylinderGeometry(0.14, 0.34, 0.9, roundSegments(14)), mat('hoseOrange'));
    nozzle.position.copy(end).addScaledVector(aim, 0.55);
    nozzle.quaternion.setFromUnitVectors(up, aim);
    const tip = end.clone().addScaledVector(aim, 1.0);

    const m = c.mist;
    const mistMat = hwOwned(new THREE.MeshBasicMaterial({ color: m.color, transparent: true, opacity: m.opacity, depthWrite: false }));
    const mist = new THREE.InstancedMesh(new THREE.SphereGeometry(m.dropRadius, 6, 4), mistMat, m.count);
    mist.frustumCulled = false;
    mist.visible = false;
    g.add(mist);
    const side = new THREE.Vector3().crossVectors(aim, up).normalize();
    const side2 = new THREE.Vector3().crossVectors(aim, side);
    const m4 = new THREE.Matrix4();
    const p = new THREE.Vector3();
    const reach = dist - 1.0;
    let time = 0;
    g.userData = {
      mistOn: false,
      nozzleTip: tip,
      setMist(on) { this.mistOn = !!on; mist.visible = this.mistOn; if (on) this.update(0); },
      toggleMist() { this.setMist(!this.mistOn); return this.mistOn; },
      update(dt) {
        if (!this.mistOn) return;
        time += dt;
        for (let i = 0; i < m.count; i++) {
          const t = (i / m.count + time * m.speed) % 1;
          const a = i * 2.39996;
          const spread = 0.05 + t * m.spread * (((i * 37) % 11) / 11);
          p.copy(tip).addScaledVector(aim, t * reach)
            .addScaledVector(side, Math.cos(a) * spread)
            .addScaledVector(side2, Math.sin(a) * spread);
          const s = 0.5 + t;
          m4.makeScale(s, s, s).setPosition(p);
          mist.setMatrixAt(i, m4);
        }
        mist.instanceMatrix.needsUpdate = true;
      }
    };
    return g;
  }

  /* ---------------------------------------------------------------- workholding (spindle-local) */

  function jawChuck(count, name) {
    const c = config.workholding.jawChuck;
    const g = new THREE.Group();
    g.name = name;
    const R = c.bodyRadius;
    const bodyX = FACE_X - c.bodyLength / 2;
    hwCyl(g, mat('steel'), 'x', R, R, c.bodyLength, bodyX, 0, 0, 40);
    hwCyl(g, mat('yellow'), 'x', R + 0.1, R + 0.1, 0.4, bodyX - 1.0, 0, 0, 40);
    const jaws = [];
    for (let i = 0; i < count; i++) {
      const pivot = new THREE.Group();
      pivot.rotation.x = (i * Math.PI * 2) / count;
      g.add(pivot);
      hwBox(pivot, mat('black'), 0.08, R - 1.2, 0.7, FACE_X + 0.02, (R + 1.0) / 2, 0); // T-slot
      const jaw = new THREE.Group(); // local origin = gripping face, +Y outward
      pivot.add(jaw);
      const body = hwBox(jaw, mat('anodized'), c.jawDepth, 1, c.jawWidth, FACE_X + c.jawDepth / 2, 0.5, 0);
      const lip = hwBox(jaw, mat('steel'), c.lipDepth, c.lipHeight, c.jawWidth, FACE_X + c.jawDepth + c.lipDepth / 2, c.lipHeight / 2, 0);
      // master-jaw carrier: bridges to the body when the jaws are opened past its rim
      const carrier = hwBox(pivot, mat('darkSteel'), 0.3, 1, c.jawWidth * 0.8, FACE_X - 0.1, 0, 0);
      jaws.push({ jaw, body, lip, carrier });
      hwCyl(pivot, mat('black'), 'y', 0.22, 0.22, 0.2, bodyX - 0.2, R - 0.02, 0, 4); // key socket
    }
    g.userData.jaws = jaws.map((j) => j.jaw);
    g.userData.reachX = FACE_X + c.jawDepth + c.lipDepth;
    /** radii: a number, or one per jaw (independent / eccentric work). */
    g.userData.setStockRadius = (radii) => {
      let outer = R + 0.1;
      jaws.forEach((j, i) => {
        const r = Math.max(0.15, Array.isArray(radii) ? radii[i % radii.length] : radii);
        const h = THREE.MathUtils.clamp(c.maxSwingRadius - r, c.minJawHeight, c.jawHeight);
        j.jaw.position.y = r;
        j.body.scale.y = h;
        j.body.position.y = h / 2;
        j.lip.scale.y = Math.min(1, h / c.lipHeight);
        j.lip.position.y = (c.lipHeight / 2) * j.lip.scale.y;
        const from = 1.0;
        const to = r + h * 0.6;
        j.carrier.scale.y = Math.max(0.01, to - from);
        j.carrier.position.y = (from + to) / 2;
        outer = Math.max(outer, r + h);
      });
      g.userData.outerRadius = outer;
    };
    g.userData.setStockRadius(4);
    return g;
  }

  const createFourJawChuck = () => jawChuck(4, 'four-jaw');
  const createThreeJawChuck = () => jawChuck(3, 'three-jaw');

  /** ER32 collet chuck. setStockRadius returns false if the stock is too big to hold. */
  function createColletChuck() {
    const c = config.workholding.collet;
    const g = new THREE.Group();
    g.name = 'er32';
    const dyn = new THREE.Group();
    g.add(dyn);
    hwCyl(g, mat('darkSteel'), 'x', c.bodyRadius - 0.3, c.bodyRadius, 1.8, 2.4, 0, 0, 40);
    g.userData.reachX = FACE_X + 0.6;
    g.userData.outerRadius = c.bodyRadius;
    g.userData.maxStockRadius = c.maxStockRadius;
    g.userData.setStockRadius = (radius) => {
      for (const m of [...dyn.children]) { m.geometry.dispose(); dyn.remove(m); }
      const r = THREE.MathUtils.clamp(radius, c.minStockRadius, c.maxStockRadius);
      hwRingX(dyn, mat('steel'), c.boreRadius + 0.03, c.nutRadius, 3.3, FACE_X + 0.4, 6);   // hex nut
      hwRingX(dyn, mat('black'), c.boreRadius - 0.02, c.nutRadius - 0.25, FACE_X + 0.4, FACE_X + 0.6);
      hwRingX(dyn, mat('hss'), r, c.boreRadius, 3.3, FACE_X + 0.55, 32);                    // collet
      for (let i = 0; i < c.slots; i++) {
        const a = (i / c.slots) * Math.PI * 2;
        const len = c.boreRadius - 0.07 - r;
        const mid = r + len / 2;
        hwBox(dyn, mat('black'), 0.06, len, 0.09, FACE_X + 0.55, Math.cos(a) * mid, Math.sin(a) * mid).rotation.x = a;
      }
      return radius <= c.maxStockRadius + 1e-6;
    };
    g.userData.setStockRadius(c.maxStockRadius);
    return g;
  }

  /** Spur drive; prongs and point bite into the stock end at x = faceX. */
  function createSpurDrive() {
    const c = config.workholding.spurDrive;
    const g = new THREE.Group();
    g.name = 'spur-drive';
    const R = c.bodyRadius;
    hwCyl(g, mat('darkSteel'), 'x', R * 0.72, R, 0.9, FACE_X - 0.75, 0, 0, 28);
    const head = hwCyl(g, mat('steel'), 'x', R, R * 0.8, 0.35, FACE_X - 0.175, 0, 0, 28);
    const prongs = [];
    for (let i = 0; i < c.prongs; i++) {
      const a = (i / c.prongs) * Math.PI * 2;
      const p = hwBox(g, mat('hss'), 0.55, 0.55, 0.14, FACE_X + 0.15, 0, 0);
      p.rotation.x = -a;
      prongs.push({ p, a });
    }
    hwCyl(g, mat('steel'), 'x', 0.02, 0.22, 0.8, FACE_X + 0.4, 0, 0, 14);
    g.userData.reachX = FACE_X + 0.8;
    g.userData.setStockRadius = (r) => {
      const s = THREE.MathUtils.clamp(r / c.fullSizeStockRadius, c.minScale, 1);
      head.scale.set(1, s, s);
      for (const { p, a } of prongs) {
        p.scale.y = s;
        p.position.set(FACE_X + 0.15, Math.cos(a) * c.prongRadius * s, -Math.sin(a) * c.prongRadius * s);
      }
      g.userData.outerRadius = R;
    };
    g.userData.setStockRadius(4);
    return g;
  }

  /** Wood screws driven through the faceplate from behind (heads on the back face). */
  function createFaceplateScrews() {
    const c = config.workholding.faceplateScrews;
    const g = new THREE.Group();
    g.name = 'faceplate-screws';
    const screws = [];
    for (let i = 0; i < c.count; i++) {
      const s = new THREE.Group();
      g.add(s);
      const hr = c.headRadius;
      hwCyl(s, mat('brass'), 'x', hr, hr, 0.22, FACE_X - 1.05, 0, 0, 16);
      for (const [h, d] of [[hr * 1.3, 0.09], [0.09, hr * 1.3]]) hwBox(s, mat('black'), 0.04, h, d, FACE_X - 1.17, 0, 0);
      hwCyl(s, mat('steel'), 'x', 0.16, 0.16, 1.5, FACE_X - 0.25, 0, 0, 10); // shank
      hwCyl(s, mat('steel'), 'x', 0.02, 0.16, 0.9, FACE_X + 0.45, 0, 0, 10); // point in the blank
      screws.push(s);
    }
    g.userData.setStockRadius = (r) => {
      const d = THREE.MathUtils.clamp(r * c.circleRatio, c.minCircle, c.maxCircle);
      screws.forEach((s, i) => {
        const a = (i / c.count) * Math.PI * 2 + Math.PI / 4;
        s.position.set(0, Math.sin(a) * d, Math.cos(a) * d);
      });
    };
    g.userData.setStockRadius(4);
    return g;
  }

  /* ---------------------------------------------------------------- steady rest */

  /** World-space, bed mounted. userData.update(worldX, stockRadius): rollers just touch the stock. */
  function createSteadyRest() {
    const c = config.workholding.steadyRest;
    const g = new THREE.Group();
    g.name = 'steady-rest';
    const iron = mat('castIron');
    const R = c.ringRadius;
    const arc = new THREE.TorusGeometry(R, c.ringTube, 10, roundSegments(64), c.sweepAngle * DEG);
    arc.rotateZ(c.startAngle * DEG);
    arc.rotateY(-Math.PI / 2);
    hwMesh(g, arc, iron, 0, AXIS_Y, 0);
    for (const s of [-1, 1]) hwBox(g, iron, 1.8, 0.8, 3.4, 0, config.toolRest.bedTopY + 0.4, s * 7.7);
    const rr = c.rollerRadius;
    const fingers = c.rollerAngles.map((deg) => {
      const pivot = new THREE.Group();
      pivot.position.y = AXIS_Y;
      pivot.rotation.x = -deg * DEG; // local +Z points outward at this angle
      g.add(pivot);
      const roller = hwCyl(pivot, mat('brass'), 'x', rr, rr, 0.8, 0, 0, 0, 20);
      const arm = hwBox(pivot, mat('steel'), 0.35, 0.7, 1, 0.65, 0, 0);
      const fork = hwBox(pivot, mat('steel'), 0.35, 0.7, 0.9, -0.65, 0, 0);
      const pin = hwCyl(pivot, mat('black'), 'x', 0.18, 0.18, 1.8, 0, 0, 0, 10);
      return { roller, arm, fork, pin };
    });
    g.userData.update = (worldX, stockRadius) => {
      g.position.x = worldX;
      const d = stockRadius + rr;
      for (const f of fingers) {
        f.roller.position.z = d;
        f.pin.position.z = d;
        f.fork.position.z = d + 0.2;
        f.arm.scale.z = R - d + 0.3;
        f.arm.position.z = (R + d) / 2;
      }
    };
    g.userData.update(0, 4);
    return g;
  }

  return {
    materials,
    mountedToolKeys: Object.keys(config.mountedTools),
    manualToolKeys: Object.keys(config.manualTools),
    drillKeys: Object.keys(config.tailstockTools),
    getMountedToolShape, getMountedToolBody, getManualToolShape, getDrillShape,
    createMountedTool, createLiveTool, createManualTool, createDrillChuck,
    createToolRest, createChuckGuard, createControlPanel,
    createMicrometerCollar, createApronHandwheel, createCompoundRest, createCoolantHose,
    createFourJawChuck, createThreeJawChuck, createColletChuck, createSpurDrive,
    createFaceplateScrews, createSteadyRest
  };
}
