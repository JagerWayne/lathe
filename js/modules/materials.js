// Materials, chips, blank shapes and cutting-physics helpers for the lathe sim.
// All settings come from config/materials.json; nothing is tuned here.
// Units: 1 unit = 1 cm. Workpiece local space: axis = +X (0..L), radius in YZ,
// with y = cos(theta) * r and z = sin(theta) * r.
import * as THREE from 'three';

const VERT_PARS = /* glsl */`
attribute float aRough;
attribute float aHeat;
attribute float aKnurl;
attribute float aThread;
varying float vKnurl;
varying float vThread;
varying vec3 vLPos;
varying vec3 vLNrm;
varying float vRough;
varying float vHeat;
`;
const VERT_MAIN = /* glsl */`
vLPos = position;
vLNrm = normal;
vRough = aRough;
vHeat = aHeat;
vKnurl = aKnurl;
vThread = aThread;
`;

const FRAG_PARS = /* glsl */`
varying vec3 vLPos;
varying vec3 vLNrm;
varying float vRough;
varying float vHeat;
varying float vKnurl;
varying float vThread;
uniform vec3 uColor, uColor2, uEpoxy, uScorch;
uniform vec3 uHeat[4];
uniform vec3 uBark[2];
uniform vec4 uHarm[LATHE_HARMONICS];
uniform vec2 uLive, uEpoxyRough, uClearAlpha;
uniform float uRing, uContrast, uPore, uRays, uBurl, uHasEpoxy, uPolished, uMatte, uBarkR, uBarkDepth;

float lhash(vec3 p) {
  p = fract(p * 0.3183099 + 0.1); p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}
float lnoise(vec3 p) {
  vec3 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(lhash(i), lhash(i + vec3(1,0,0)), f.x), mix(lhash(i + vec3(0,1,0)), lhash(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(lhash(i + vec3(0,0,1)), lhash(i + vec3(1,0,1)), f.x), mix(lhash(i + vec3(0,1,1)), lhash(i + vec3(1,1,1)), f.x), f.y), f.z);
}
float lfbm(vec3 p) { return 0.57 * lnoise(p) + 0.29 * lnoise(p * 2.13) + 0.14 * lnoise(p * 4.37); }
// 1 when a feature of size 'period' is resolvable on screen, 0 when it would alias
float lfade(float coord, float period) { return 1.0 - smoothstep(0.25, 0.7, fwidth(coord) / period); }

// same outline as blankRadius('liveedge') on the CPU
float liveEdgeR(float th, float x, float R) {
  float n = 0.0;
  for (int i = 0; i < LATHE_HARMONICS; i++) n += uHarm[i].x * sin(uHarm[i].y * th + uHarm[i].z * x + uHarm[i].w);
  return R * (uLive.x + uLive.y * n);
}

// 0..1 groove depth of knurls, spiral flutes and threads. vKnurl: whole part is the
// pattern (1 diamond, 2 spiral, 3 straight, 4 diagonal), fraction is the knurl pitch in cm (0 = default)
float lGroove(out float depth) {
  float th = atan(vLPos.z, vLPos.y), rr = length(vLPos.yz), g = 0.0;
  depth = 0.0;
  if (vThread > 0.0005) {
    float ph = vLPos.x / vThread - th / 6.2831853;
    g = abs(fract(ph) - 0.5) * 2.0;
    depth = vThread * LATHE_THREAD;
    g = mix(0.5, g, lfade(vLPos.x, vThread));
  } else if (vKnurl > 1.5 && vKnurl < 2.5) {
    float ph = vLPos.x / LATHE_SPIRAL + th * 8.0 / 6.2831853;
    g = abs(fract(ph) - 0.5) * 2.0;
    depth = LATHE_KDEPTH;
  } else if (vKnurl > 0.5) {
    float pattern = floor(vKnurl + 0.005);
    float pitch = vKnurl - pattern;
    pitch = (pitch > 0.005 ? pitch : LATHE_KNURL) * LATHE_KSCALE;
    float n = max(1.0, floor(6.2831853 * rr / pitch + 0.5));
    float a = vLPos.x / pitch, b = th * n / 6.2831853;
    if (pattern > 3.5) g = abs(fract(a + b) - 0.5) * 2.0;       // diagonal
    else if (pattern > 2.5) g = abs(fract(b) - 0.5) * 2.0;      // straight, along the axis
    else g = max(abs(fract(a + b) - 0.5), abs(fract(a - b) - 0.5)) * 2.0;
    depth = LATHE_KDEPTH * sqrt(pitch / (LATHE_KNURL * LATHE_KSCALE));
    g = mix(0.6, g, lfade(vLPos.x, pitch * 0.6));
  }
  return g;
}

// temper colours: straw -> bronze -> purple -> blue
vec3 heatTint(float h) {
  vec3 c = mix(uHeat[0], uHeat[1], smoothstep(0.15, 0.40, h));
  c = mix(c, uHeat[2], smoothstep(0.40, 0.65, h));
  return mix(c, uHeat[3], smoothstep(0.62, 0.90, h));
}
`;

const WOOD_COLOR = /* glsl */`
float lRough = clamp(vRough, 0.0, 1.0);
float endFace = smoothstep(0.6, 0.9, abs(normalize(vLNrm).x));
// pith sits off-axis and drifts along x, so turned faces show cathedral arches
vec2 pith = vec2(0.55 + 0.075 * vLPos.x, -0.35 + 0.30 * sin(vLPos.x * 0.21));
vec2 q = vLPos.yz - pith;
float warp = (lfbm(vec3(vLPos.x * 0.22, vLPos.yz * 0.8)) - 0.5) * 0.55;
if (uBurl > 0.5) warp += (lfbm(vLPos * 1.15) - 0.5) * 2.4;
float rad = length(q) + warp;
float t = fract(rad / uRing);
float late = smoothstep(0.45, 0.90, t) * (1.0 - smoothstep(0.92, 1.0, t));
late = mix(0.22, late, lfade(rad, uRing));
vec3 wood = mix(uColor, uColor2, late * uContrast);
float ang = atan(q.y, q.x);
// long fibre streaks on the side grain
float fibre = lnoise(vec3(vLPos.x * 1.1, ang * 26.0, rad * 9.0));
wood *= 1.0 + (fibre - 0.5) * 0.28 * (1.0 - endFace);
// pores: dots on end grain, short dashes on side grain
vec3 pp = mix(vec3(vLPos.x * 5.0, vLPos.yz * 22.0), vec3(vLPos.x * 22.0, vLPos.yz * 22.0), endFace);
float pores = smoothstep(0.68, 0.80, lnoise(pp)) * lfade(length(vLPos.yz), 0.08);
wood = mix(wood, uColor2 * 0.45, pores * uPore);
// medullary rays
float ray = smoothstep(0.70, 0.86, lnoise(vec3(ang * 22.0, rad * 0.6, vLPos.x * mix(2.5, 0.2, endFace))));
wood = mix(wood, uColor * 1.35, ray * (uRays * 0.75 + endFace * 0.18));
if (uBurl > 0.5) {
  float eye = smoothstep(0.70, 0.82, lnoise(vLPos * 3.1 + warp));
  wood = mix(wood, uColor2 * 0.5, eye * 0.85);
  wood = mix(wood, uColor * 1.3, smoothstep(0.55, 0.75, lfbm(vLPos * 1.9)) * 0.4);
}
wood *= mix(1.0, 0.86, endFace); // end grain drinks light
// polished deepens the colour, rough is pale and fuzzy
wood = mix(wood * wood * 0.55 + wood * 0.55, mix(wood, vec3(dot(wood, vec3(0.33))), 0.18) * 1.08, lRough);
wood *= 1.0 + (lnoise(vLPos * 28.0) - 0.5) * 0.35 * lRough * lfade(vLPos.x, 0.07);
float lEpoxy = 0.0;
if (uHasEpoxy > 0.5) {
  float en = lfbm(vLPos * 0.62 + vec3(7.3, 1.1, 4.2));
  lEpoxy = smoothstep(0.515, 0.545, en);
  // fake depth: a second swirl sampled beneath the surface
  float deep = lfbm(vLPos * 1.6 - normalize(vLNrm) * 0.9 + vec3(0.0, 3.0, 0.0));
  vec3 resin = mix(uEpoxy * 0.25, uEpoxy * 1.5, smoothstep(0.30, 0.72, deep));
  resin = mix(resin, vec3(0.75, 0.90, 0.95), smoothstep(0.66, 0.80, deep) * 0.6);
  resin = mix(resin, resin * 0.5 + 0.28, lRough * 0.7);
  wood = mix(wood, resin, lEpoxy);
}
float lBark = 0.0;
if (uBarkR > 0.0) {
  float edge = liveEdgeR(atan(vLPos.z, vLPos.y), vLPos.x, uBarkR);
  lBark = smoothstep(edge - uBarkDepth, edge - uBarkDepth * 0.45, length(vLPos.yz));
  vec3 bark = mix(uBark[0], uBark[1], lfbm(vec3(vLPos.x * 1.6, vLPos.yz * 4.5)));
  wood = mix(wood, bark, lBark);
}
wood = mix(wood, uScorch, clamp(vHeat, 0.0, 1.0) * 0.85); // friction scorch
diffuseColor.rgb = wood;
`;

const METAL_COLOR = /* glsl */`
float lRough = clamp(vRough, 0.0, 1.0);
float endFace = smoothstep(0.6, 0.9, abs(normalize(vLNrm).x));
// lathe marks run circumferentially: vary along x on the sides, along r on faces
float mc = mix(vLPos.x, length(vLPos.yz), endFace);
float lines = (lnoise(vec3(mc * 38.0, 0.5, 0.5)) - 0.5) * lfade(mc, 0.05) +
              (lnoise(vec3(mc * 9.0, 3.5, 0.5)) - 0.5) * 0.6 * lfade(mc, 0.2);
vec3 metal = uColor * (1.0 + lines * (0.16 + 0.18 * lRough));
metal *= 1.0 + (lfbm(vLPos * 1.3) - 0.5) * 0.10;
metal = mix(metal, metal * 0.72, lRough);
float h = clamp(vHeat, 0.0, 1.0);
metal = mix(metal, heatTint(h), smoothstep(0.02, 0.25, h) * 0.85);
diffuseColor.rgb = metal;
`;

const PLASTIC_COLOR = /* glsl */`
float lRough = clamp(vRough, 0.0, 1.0);
float endFace = smoothstep(0.6, 0.9, abs(normalize(vLNrm).x));
float mc = mix(vLPos.x, length(vLPos.yz), endFace);
float lines = (lnoise(vec3(mc * 26.0, 0.5, 0.5)) - 0.5) * lfade(mc, 0.07);
vec3 plast = uColor * (1.0 + (lfbm(vLPos * 2.2) - 0.5) * 0.07 + lines * 0.18 * lRough);
plast = mix(plast, plast * 0.82 + 0.14, lRough * 0.6);
plast = mix(plast, plast * vec3(0.85, 0.62, 0.30), clamp(vHeat, 0.0, 1.0) * 0.8);
diffuseColor.rgb = plast;
#ifdef LATHE_CLEAR
  // frosted when cut, glassy when polished; grazing angles stay visible
  float rim = pow(1.0 - abs(dot(normalize(vNormal), normalize(vViewPosition))), 3.0);
  diffuseColor.rgb = mix(uColor * 0.55, vec3(0.80, 0.86, 0.88) + lines * 0.2, lRough);
  diffuseColor.a = clamp(mix(uClearAlpha.x, uClearAlpha.y, smoothstep(0.0, 0.8, lRough)) + rim * 0.55, 0.0, 1.0);
#endif
`;

// Tool-mark bump from screen-space derivatives (no UVs or tangents needed).
const GROOVE_COLOR = /* glsl */`
{
  float gd; float g = lGroove(gd);
  if (gd > 0.0) diffuseColor.rgb *= 1.12 - 0.5 * g;
}
`;

const BUMP = /* glsl */`
{
  float bc = mix(vLPos.x, length(vLPos.yz), smoothstep(0.6, 0.9, abs(normalize(vLNrm).x)));
  float amp = clamp(vRough, 0.0, 1.0) * LATHE_BUMP;
  float hgt = amp * (abs(fract(bc / LATHE_PITCH) - 0.5) * 2.0 * lfade(bc, LATHE_PITCH) +
                     0.5 * (lnoise(vLPos * 17.0) - 0.5) * lfade(vLPos.x, 0.1));
  float gd; float g = lGroove(gd);
  hgt -= g * gd;
  vec3 sx = dFdx(-vViewPosition), sy = dFdy(-vViewPosition);
  vec3 r1 = cross(sy, normal), r2 = cross(normal, sx);
  float det = dot(sx, r1);
  vec3 grad = sign(det) * (dFdx(hgt) * r1 + dFdy(hgt) * r2);
  normal = normalize(abs(det) * normal - grad);
}
`;

const smooth = ([a, b], v) => THREE.MathUtils.smoothstep(v, a, b);
const isWoodClass = m => m.materialClass === 'wood' || m.materialClass === 'soft';
const kindOf = m => isWoodClass(m) ? 'wood' : m.materialClass.startsWith('metal') ? 'metal' : 'plastic';
const glslFloat = n => Number(n).toFixed(5);

/** Flat strip swept along a curve: centre(t) -> [x,y,z], side(t) -> half-width vector. */
function stripGeometry(segs, centre, side) {
  const pos = [], idx = [];
  for (let i = 0; i <= segs; i++) {
    const t = i / segs, c = centre(t), s = side(t);
    pos.push(c[0] - s[0], c[1] - s[1], c[2] - s[2], c[0] + s[0], c[1] + s[1], c[2] + s[2]);
    if (i < segs) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

const CHIP_GEOMETRY = {
  'wood-curl': c => stripGeometry(16, t => {
    const a = t * Math.PI * 2 * c.turns, r = c.radius - c.tighten * t;
    return [Math.cos(a) * r, Math.sin(a) * r, t * 0.18];
  }, () => [0, 0, c.halfWidth]),
  'metal-helix': c => stripGeometry(30, t => {
    const a = t * Math.PI * 2 * c.turns;
    return [(t - 0.5) * c.length, Math.cos(a) * c.radius, Math.sin(a) * c.radius];
  }, () => [c.halfWidth, 0, 0]),
  ribbon: c => stripGeometry(24,
    t => [(t - 0.5) * c.length, Math.sin(t * Math.PI * 3.4) * c.wave, Math.cos(t * Math.PI * 2.2) * c.wave],
    t => [0, Math.sin(t * 7) * c.halfWidth * 0.6, Math.cos(t * 7) * c.halfWidth]),
  dust: c => new THREE.TetrahedronGeometry(c.size),
  granule: c => new THREE.OctahedronGeometry(c.size),
  spark: c => new THREE.BoxGeometry(c.length, c.halfWidth * 2, c.halfWidth * 2)
};

/**
 * Build the materials API from the parsed contents of config/materials.json.
 */
export function createMaterialsKit(config) {
  const MATERIALS = Object.freeze(Object.fromEntries(
    config.materials.map(m => [m.id, Object.freeze({ ...m })])));
  const shader = config.shader;
  const shapes = config.blankShapes;
  const live = shapes.liveedge;
  const phys = config.physics;
  const chipCfg = config.chips;

  /** Table entry for an id or alias; unknown ids give the default material. */
  function getMaterialDef(id) {
    return MATERIALS[id] || MATERIALS[config.aliases?.[id]] || MATERIALS[config.defaultMaterial];
  }

  // --- Blank shapes ---------------------------------------------------------
  // nominalR is the BOUNDING radius (corners / bark peaks), so a profile
  // initialised to nominalR works unchanged: r = min(rCut, blankRadius(...)).

  /** Outer radius of the untouched blank at (theta, x). Never exceeds nominalR. */
  function blankRadius(shape, theta, x, nominalR) {
    const s = shapes[shape];
    if (s?.sides) { // regular polygon, corners at phase + k * 360/sides
      const seg = Math.PI * 2 / s.sides;
      const local = ((((theta - THREE.MathUtils.degToRad(s.phaseDeg)) % seg) + seg) % seg) - seg / 2;
      return nominalR * Math.cos(Math.PI / s.sides) / Math.cos(local);
    }
    if (s?.harmonics) {
      let n = 0;
      for (const [amp, kt, kx, ph] of s.harmonics) n += amp * Math.sin(kt * theta + kx * x + ph);
      return Math.min(nominalR, nominalR * (s.base + s.amplitude * n));
    }
    return nominalR;
  }

  /** Bore radius of the blank (non-zero only for shapes with innerRatio). */
  function blankInnerRadius(shape, nominalR) {
    return nominalR * (shapes[shape]?.innerRatio ?? 0);
  }

  // --- Stock material -------------------------------------------------------
  /**
   * New MeshStandardMaterial for the workpiece. Geometry should provide float
   * attributes 'aRough' (0 polished .. 1 rough) and 'aHeat' (0..1); missing ones read 0.
   * opts: { shape, nominalR } - shape 'liveedge' paints bark on the outer skin.
   * Later: material.userData.setBlank(shape, nominalR).
   */
  function createStockMaterial(id, opts = {}) {
    const m = getMaterialDef(id);
    const kind = kindOf(m);
    const col = hex => ({ value: new THREE.Color(hex ?? '#000000') });
    const num = v => ({ value: v });

    const uniforms = {
      uColor: col(m.color),
      uColor2: col(m.color2 ?? m.color),
      uEpoxy: col(m.epoxy),
      uHasEpoxy: num(m.epoxy ? 1 : 0),
      uRing: num(m.ring ?? 1),
      uContrast: num(m.contrast ?? 0),
      uPore: num(m.pore ?? 0),
      uRays: num(m.rays ?? 0),
      uBurl: num(m.burl ?? 0),
      uPolished: num(m.polished ?? shader.roughnessDefaults.polished),
      uMatte: num(m.matte ?? shader.roughnessDefaults.matte),
      uScorch: col(shader.scorchColor),
      uHeat: { value: shader.heatColors.map(c => new THREE.Color(c)) },
      uBark: { value: shader.barkColors.map(c => new THREE.Color(c)) },
      uHarm: { value: live.harmonics.map(h => new THREE.Vector4(...h)) },
      uLive: { value: new THREE.Vector2(live.base, live.amplitude) },
      uBarkDepth: num(live.barkDepth),
      uBarkR: num(0),
      uEpoxyRough: { value: new THREE.Vector2(...shader.epoxyRoughness) },
      uClearAlpha: { value: new THREE.Vector2(...shader.clearAlpha) }
    };

    const mat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      metalness: kind === 'metal' ? 1.0 : 0.0,
      roughness: 0.5,
      transparent: !!m.clear
    });
    mat.name = 'stock-' + m.id;
    mat.defines = {
      ...mat.defines,
      LATHE_BUMP: glslFloat(shader.bumpDepth[kind]),
      LATHE_PITCH: glslFloat(shader.toolMarkPitch),
      LATHE_HARMONICS: live.harmonics.length,
      LATHE_KNURL: glslFloat(shader.knurlPitch),
      LATHE_KDEPTH: glslFloat(shader.knurlDepth),
      LATHE_KSCALE: glslFloat(shader.knurlDisplayScale ?? 1),
      LATHE_THREAD: glslFloat(shader.threadDepthRatio),
      LATHE_SPIRAL: glslFloat(shader.spiralPitch)
    };
    if (m.clear) mat.defines.LATHE_CLEAR = '';

    const colorChunk = kind === 'wood' ? WOOD_COLOR : kind === 'metal' ? METAL_COLOR : PLASTIC_COLOR;
    let roughChunk = 'roughnessFactor = mix(uPolished, uMatte, lRough);';
    if (kind === 'wood') roughChunk += `
roughnessFactor = mix(roughnessFactor, mix(uEpoxyRough.x, uEpoxyRough.y, lRough), lEpoxy);
roughnessFactor = mix(roughnessFactor, 0.95, lBark);`;

    mat.onBeforeCompile = program => {
      Object.assign(program.uniforms, uniforms);
      program.vertexShader = program.vertexShader
        .replace('#include <common>', '#include <common>\n' + VERT_PARS)
        .replace('#include <begin_vertex>', '#include <begin_vertex>\n' + VERT_MAIN);
      program.fragmentShader = program.fragmentShader
        .replace('#include <common>', '#include <common>\n' + FRAG_PARS)
        .replace('#include <color_fragment>', '#include <color_fragment>\n' + colorChunk + GROOVE_COLOR)
        .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n' + roughChunk)
        .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\n' + BUMP);
    };
    mat.customProgramCacheKey = () => 'lathe-stock-' + kind;

    mat.userData.materialId = m.id;
    mat.userData.setBlank = (shape, nominalR) => {
      uniforms.uBarkR.value = shape === 'liveedge' && kind === 'wood' ? nominalR : 0;
    };
    mat.userData.setBlank(opts.shape, opts.nominalR);
    return mat;
  }

  // --- Chips ----------------------------------------------------------------
  function createChipSystem(scene) {
    const { panY, panHalfX, panHalfZ, gravity, fadeSeconds, spawnJitter } = chipCfg;
    const dummy = new THREE.Object3D();
    const zero = new THREE.Matrix4().makeScale(0, 0, 0);
    const color = new THREE.Color();
    const xAxis = new THREE.Vector3(1, 0, 0), vel = new THREE.Vector3();

    const P = {};
    for (const [name, c] of Object.entries(chipCfg.pools)) {
      const material = name === 'spark'
        ? new THREE.MeshBasicMaterial({ blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, toneMapped: false })
        : new THREE.MeshStandardMaterial({
          side: THREE.DoubleSide, roughness: c.roughness, metalness: c.metalness,
          flatShading: name === 'granule', transparent: c.opacity < 1, opacity: c.opacity ?? 1
        });
      const mesh = new THREE.InstancedMesh(CHIP_GEOMETRY[name](c), material, c.max);
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.frustumCulled = false;
      for (let i = 0; i < c.max; i++) { mesh.setMatrixAt(i, zero); mesh.setColorAt(i, color.set(0xffffff)); }
      mesh.visible = false;
      mesh.name = 'chips-' + name;
      scene.add(mesh);
      P[name] = {
        ...c, name, mesh, cursor: 0, live: 0, dirty: false,
        items: Array.from({ length: c.max }, () => ({
          on: false, resting: false, age: 0, restAge: 0, restFor: 0, x: 0, y: 0, z: 0,
          vx: 0, vy: 0, vz: 0, rx: 0, ry: 0, rz: 0, wx: 0, wy: 0, wz: 0, s: 1
        }))
      };
    }
    const pools = Object.values(P);

    function emit(pool, x, y, z, hex, speed, dir, jitter) {
      const i = pool.cursor;
      pool.cursor = (i + 1) % pool.max;
      const p = pool.items[i];
      if (!p.on) pool.live++;
      const rnd = () => Math.random() - 0.5;
      const spark = pool.name === 'spark';
      p.on = true; p.resting = false; p.age = 0; p.restAge = 0;
      p.restFor = pool.rest * (0.7 + Math.random() * 0.6);
      p.x = x + rnd() * spawnJitter[0]; p.y = y + rnd() * spawnJitter[1]; p.z = z + rnd() * spawnJitter[2];
      p.vx = rnd() * (spark ? 14 : 7);
      p.vy = (dir * (3 + Math.random() * 8) + 4) * speed;
      p.vz = (2 + Math.random() * (spark ? 16 : 7)) * speed;
      p.rx = rnd() * 6; p.ry = rnd() * 6; p.rz = rnd() * 6;
      p.wx = rnd() * 16; p.wy = rnd() * 16; p.wz = rnd() * 16;
      p.s = 1 + rnd() * jitter;
      color.set(hex).offsetHSL(0, 0, rnd() * 0.08);
      pool.mesh.setColorAt(i, color);
      pool.mesh.instanceColor.needsUpdate = true;
      pool.mesh.visible = true;
      pool.dirty = true;
    }

    /**
     * Spawn chips at world (x,y,z). direction: 1 FWD, -1 REV.
     * opts: { sparks: true } adds sparks (never emitted otherwise), { dust: true }
     * gives sanding dust instead of chips, { heat: 0..1 } blue-tints ferrous chips.
     */
    function spawn(x, y, z, count, materialId, rpm = 1000, direction = 1, opts = {}) {
      const m = getMaterialDef(materialId);
      const speed = THREE.MathUtils.clamp(Math.abs(rpm) / 900, 0.3, 1.8);
      const dir = direction < 0 ? -1 : 1;
      const burst = (pool, mul, pick, spd, jitter) => {
        const k = Math.ceil(count * pool.perCount * mul);
        for (let n = 0; n < k; n++) emit(pool, x, y, z, pick(), spd, dir, jitter);
      };

      if (opts.dust) {
        burst(P.dust, 3, () => m.chip, speed * 0.45, 0.9);
      } else {
        const hot = m.materialClass === 'metal-ferrous' ? THREE.MathUtils.clamp(opts.heat || 0, 0, 1) : 0;
        burst(P[m.chipType], 1, () => {
          if (hot > 0 && Math.random() < hot) return chipCfg.heatColors[Math.random() < 0.7 ? 0 : 1];
          return m.chip2 && Math.random() < 0.35 ? m.chip2 : m.chip;
        }, speed, 0.6);
        if (isWoodClass(m)) burst(P.dust, 1, () => m.chip, speed * 0.45, 0.9);
      }
      if (opts.sparks) burst(P.spark, 1, () => chipCfg.sparkColors[Math.random() < 0.3 ? 1 : 0], speed * 1.4, 0.6);
    }

    function update(dt) {
      if (!(dt > 0)) return;
      dt = Math.min(dt, 0.05);
      for (const pool of pools) {
        if (pool.live === 0 && !pool.dirty) continue;
        const spark = pool.name === 'spark';
        const drag = Math.exp(-pool.drag * dt);
        for (let i = 0; i < pool.max; i++) {
          const p = pool.items[i];
          if (!p.on) continue;
          p.age += dt;
          let scale = p.s;
          if (p.resting) {
            p.restAge += dt;
            const left = p.restFor + fadeSeconds - p.restAge;
            if (left >= fadeSeconds) continue;        // lying still: nothing to upload
            scale *= Math.max(0, left / fadeSeconds);
            if (left <= 0) p.on = false;
          } else {
            p.vy -= gravity * pool.gravityScale * dt;
            p.vx *= drag; p.vz *= drag; p.vy *= drag;
            p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
            p.rx += p.wx * dt; p.ry += p.wy * dt; p.rz += p.wz * dt;
            if (Math.abs(p.z) > panHalfZ) { p.z = Math.sign(p.z) * panHalfZ; p.vz *= -0.2; }
            if (Math.abs(p.x) > panHalfX) { p.x = Math.sign(p.x) * panHalfX; p.vx *= -0.2; }
            if (spark) {
              scale *= Math.max(0, 1 - p.age / pool.air);
              if (p.age >= pool.air || p.y <= panY) p.on = false;
            } else if (p.y <= panY + pool.lift * p.s && p.vy <= 0) {
              p.y = panY + pool.lift * p.s;
              p.resting = true;                       // settle flat
              p.rx = pool.name === 'wood-curl' ? Math.PI / 2 : 0;
              p.rz = 0;
            } else if (p.age > pool.air) {
              p.resting = true; p.restAge = p.restFor; // never landed: just fade out
            }
          }
          if (!p.on) {
            pool.live--;
            pool.mesh.setMatrixAt(i, zero);
          } else {
            dummy.position.set(p.x, p.y, p.z);
            if (spark) dummy.quaternion.setFromUnitVectors(xAxis, vel.set(p.vx, p.vy, p.vz).normalize());
            else dummy.rotation.set(p.rx, p.ry, p.rz);
            dummy.scale.setScalar(scale);
            dummy.updateMatrix();
            pool.mesh.setMatrixAt(i, dummy.matrix);
          }
          pool.dirty = true;
        }
        if (pool.dirty) {
          pool.mesh.instanceMatrix.needsUpdate = true;
          pool.dirty = false;
        }
        if (pool.live === 0) pool.mesh.visible = false;
      }
    }

    function clear() {
      for (const pool of pools) {
        pool.items.forEach((p, i) => { p.on = false; pool.mesh.setMatrixAt(i, zero); });
        pool.live = 0;
        pool.cursor = 0;
        pool.dirty = false;
        pool.mesh.instanceMatrix.needsUpdate = true;
        pool.mesh.visible = false;
      }
    }

    return { spawn, update, clear };
  }

  // --- Physics --------------------------------------------------------------
  /** Surface cutting speed in m/min. */
  function surfaceSpeed(diaMm, rpm) {
    return Math.PI * diaMm * Math.abs(rpm) / 1000;
  }

  /**
   * Spindle load in percent, 0..150 (>100 = stall territory).
   * doc_mm is the radial engagement depth of the cut (not per-frame removal),
   * feed is mm/rev.
   */
  function spindleLoad({ materialId, doc_mm = 0, diaMm = 0, rpm = 0, feed = phys.defaultFeed, torqueFactor = 1 }) {
    const speed = Math.abs(rpm);
    if (speed < 1) return 0;
    const [idleLo, idleHi] = phys.idleLoad;
    const idle = THREE.MathUtils.lerp(idleLo, idleHi, Math.min(1, speed / phys.maxRpm));
    if (!(doc_mm > 0)) return idle;
    const m = getMaterialDef(materialId);
    const vc = surfaceSpeed(diaMm, speed);
    const force = m.kc * doc_mm * Math.max(0.02, feed);   // N
    const power = force * vc / 60;                        // W
    const torque = force * diaMm / 2000;                  // N*m
    let load = 100 * Math.max(power / phys.motorWatts, torque / (phys.motorTorqueNm * torqueFactor));
    load *= 1 + phys.overDocPenalty * Math.max(0, doc_mm / m.maxDOC - 1);
    load *= 1 + phys.overSpeedPenalty * THREE.MathUtils.clamp(vc / m.vc[1] - 1, 0, 2);
    return Math.min(phys.maxLoad, idle + load);
  }

  /** Chatter intensity 0..1 from slenderness and from high speed on large diameters. */
  function chatterAmount({ overhangCm = 0, diaCm = 1, rpm = 0, supported = false }) {
    const c = phys.chatter;
    const speed = Math.abs(rpm);
    if (speed < c.minRpm || !(diaCm > 0)) return 0;
    const slender = smooth(supported ? c.supportedRatio : c.unsupportedRatio, Math.max(0, overhangCm) / diaCm);
    const a = slender * (c.rpmFloor + (1 - c.rpmFloor) * smooth(c.rpmRange, speed));
    const b = c.diaWeight * smooth(c.speedRange, surfaceSpeed(diaCm * 10, speed)) *
      smooth(c.diaRangeCm, diaCm) * (supported ? c.supportedDiaScale : 1);
    return Math.min(1, 1 - (1 - a) * (1 - b));
  }

  /** True when a hard metal is pushed past its limits (pass as spawn opts.sparks). */
  function shouldSpark({ materialId, diaMm = 0, rpm = 0, doc_mm = 0 }) {
    const m = getMaterialDef(materialId);
    if (!phys.spark.classes.includes(m.materialClass) || !(doc_mm > 0)) return false;
    return surfaceSpeed(diaMm, rpm) > m.vc[1] * phys.spark.overSpeedFactor ||
      doc_mm > m.maxDOC * phys.spark.overDocFactor;
  }

  return {
    MATERIALS, BLANK_SHAPES: shapes, getMaterialDef, createStockMaterial, createChipSystem,
    blankRadius, blankInnerRadius, surfaceSpeed, spindleLoad, chatterAmount, shouldSpark
  };
}
