import * as T from "three";
import {
  depth,
  overviewShapes,
  shadowShapes,
  ShapeKind,
  stageShapes,
  tilt,
  type ParamShapeTag,
} from "./geometry";

const vertical = Math.cos(tilt);
const sunSx = 370 / 760;
const sunSz = -310 / 760;

function vec3Literal(x: number, y: number, z: number) {
  return `vec3(${x.toFixed(6)}, ${y.toFixed(6)}, ${z.toFixed(6)})`;
}

function buildLightConstants() {
  const v = new T.Vector3(0, depth, vertical).normalize();
  const l1 = new T.Vector3(-370, 760, 310).normalize();
  const l2 = new T.Vector3(2, 3, -4).normalize();
  const h1 = l1.clone().add(v).normalize();
  const h2 = l2.clone().add(v).normalize();
  const schlick = (dotVH: number) => {
    const f = Math.pow(2, (-5.55473 * dotVH - 6.98316) * dotVH);
    return 0.04 * (1 - f) + f;
  };
  const invPi = 1 / Math.PI;
  const a2 = Math.pow(0.79 * 0.79, 2);
  const hemiSky = new T.Color(0xfffaff).multiplyScalar(1.78 * invPi);
  const hemiGround = new T.Color(0xe5ecff).multiplyScalar(1.78 * invPi);
  const sunInvPi = new T.Color(0xfff5e4).multiplyScalar(1.46 * invPi);
  const rimInvPi = new T.Color(0xc4ddff).multiplyScalar(0.71 * invPi);
  const sunSpec = new T.Color(0xfff5e4).multiplyScalar(1.46 * schlick(v.dot(h1)) * a2 * invPi);
  const rimSpec = new T.Color(0xc4ddff).multiplyScalar(0.71 * schlick(v.dot(h2)) * a2 * invPi);
  return { v, l1, l2, h1, h2, hemiSky, hemiGround, sunInvPi, rimInvPi, sunSpec, rimSpec };
}

const lights = buildLightConstants();

const sharedVertexHead = `
attribute vec4 aM0;
attribute vec4 aM1;
attribute vec4 aM2;
attribute float aColor;
varying vec3 vNormal;
varying vec3 vColor;
varying float vUnlit;

vec3 srgbToLinear(vec3 c) {
  return mix(c * 0.0773993808, pow(c * 0.9478672986 + 0.0521327014, vec3(2.4)), step(vec3(0.04045), c));
}

void emitLit(vec3 p, vec3 n) {
  vec3 wp = vec3(dot(aM0.xyz, p) + aM0.w, dot(aM1.xyz, p) + aM1.w, dot(aM2.xyz, p) + aM2.w);
  vec3 k0 = cross(aM1.xyz, aM2.xyz);
  vec3 k1 = cross(aM2.xyz, aM0.xyz);
  vec3 k2 = cross(aM0.xyz, aM1.xyz);
  float sgn = dot(aM0.xyz, k0) < 0.0 ? -1.0 : 1.0;
  vNormal = normalize(vec3(dot(k0, n), dot(k1, n), dot(k2, n)) * sgn);
  float unlit = aColor < 0.0 ? 1.0 : 0.0;
  float c = aColor < 0.0 ? (-aColor - 1.0) : aColor;
  float r = floor(c * (1.0 / 65536.0));
  float rem = c - r * 65536.0;
  float g = floor(rem * (1.0 / 256.0));
  float b = rem - g * 256.0;
  vec3 srgb = vec3(r, g, b) * (1.0 / 255.0);
  vColor = unlit > 0.5 ? srgb : srgbToLinear(srgb);
  vUnlit = unlit;
  gl_Position = projectionMatrix * (viewMatrix * vec4(wp, 1.0));
}
`;

// Matches MeshStandardMaterial({ roughness: 0.79 }) under the fixed orthographic camera and 3 lights.
const litFragmentShader = `
precision highp float;
varying vec3 vNormal;
varying vec3 vColor;
varying float vUnlit;

float specTerm(float nl, float nv, float nh) {
  const float a2 = 0.38950081;
  const float oma2 = 0.61049919;
  float gv = nl * sqrt(a2 + oma2 * nv * nv);
  float gl = nv * sqrt(a2 + oma2 * nl * nl);
  float denom = nh * nh * (a2 - 1.0) + 1.0;
  return nl * (0.5 / max(gv + gl, 1e-6)) / (denom * denom);
}

vec3 linearToSRGB(vec3 c) {
  return mix(c * 12.92, pow(max(c, vec3(0.0)), vec3(0.41666)) * 1.055 - 0.055, step(vec3(0.0031308), c));
}

void main() {
  if (vUnlit > 0.5) {
    gl_FragColor = vec4(vColor, 1.0);
    return;
  }
  vec3 n = normalize(vNormal);
  float nv = max(dot(n, ${vec3Literal(lights.v.x, lights.v.y, lights.v.z)}), 0.0);
  float nl1 = max(dot(n, ${vec3Literal(lights.l1.x, lights.l1.y, lights.l1.z)}), 0.0);
  float nh1 = max(dot(n, ${vec3Literal(lights.h1.x, lights.h1.y, lights.h1.z)}), 0.0);
  float nl2 = max(dot(n, ${vec3Literal(lights.l2.x, lights.l2.y, lights.l2.z)}), 0.0);
  float nh2 = max(dot(n, ${vec3Literal(lights.h2.x, lights.h2.y, lights.h2.z)}), 0.0);
  vec3 irr = mix(
    ${vec3Literal(lights.hemiGround.r, lights.hemiGround.g, lights.hemiGround.b)},
    ${vec3Literal(lights.hemiSky.r, lights.hemiSky.g, lights.hemiSky.b)},
    0.5 * n.y + 0.5
  ) + ${vec3Literal(lights.sunInvPi.r, lights.sunInvPi.g, lights.sunInvPi.b)} * nl1
    + ${vec3Literal(lights.rimInvPi.r, lights.rimInvPi.g, lights.rimInvPi.b)} * nl2;
  vec3 spec = ${vec3Literal(lights.sunSpec.r, lights.sunSpec.g, lights.sunSpec.b)} * specTerm(nl1, nv, nh1)
            + ${vec3Literal(lights.rimSpec.r, lights.rimSpec.g, lights.rimSpec.b)} * specTerm(nl2, nv, nh2);
  gl_FragColor = vec4(linearToSRGB(vColor * irr + spec), 1.0);
}
`;

const shadowVertexHead = `
attribute vec4 aM0;
attribute vec4 aM1;
attribute vec4 aM2;

void emitShadow(vec3 p) {
  vec3 wp = vec3(dot(aM0.xyz, p) + aM0.w, dot(aM1.xyz, p) + aM1.w, dot(aM2.xyz, p) + aM2.w);
  float h = max(0.0, wp.y);
  wp.x += h * ${sunSx.toFixed(7)};
  wp.z += h * ${sunSz.toFixed(7)};
  wp.y = 0.02;
  gl_Position = projectionMatrix * (viewMatrix * vec4(wp, 1.0));
}
`;

const shadowFragmentShader = `
precision mediump float;
void main() {
  gl_FragColor = vec4(0.117647, 0.145098, 0.254902, 0.165);
}
`;

const shadeVertexShader = `
attribute vec4 aM0;
attribute vec4 aM1;
attribute vec4 aM2;
attribute float aColor;
varying vec2 vRadial;
varying float vAlpha;

void main() {
  vec3 wp = vec3(dot(aM0.xyz, position) + aM0.w, dot(aM1.xyz, position) + aM1.w, dot(aM2.xyz, position) + aM2.w);
  vRadial = position.xy * 2.0;
  vAlpha = aColor;
  gl_Position = projectionMatrix * (viewMatrix * vec4(wp, 1.0));
}
`;

// Matches the 3-stop contactShadow radial gradient (0 -> 0.94, 0.38 -> 0.55, 1 -> 0) and linear->sRGB output.
const shadeFragmentShader = `
precision mediump float;
varying vec2 vRadial;
varying float vAlpha;

void main() {
  float r = length(vRadial);
  float g = r < 0.38
    ? mix(0.94, 0.55, r * (1.0 / 0.38))
    : max(0.0, 0.55 * (1.0 - (r - 0.38) * (1.0 / 0.62)));
  gl_FragColor = vec4(0.3396, 0.3840, 0.5295, g * vAlpha);
}
`;

interface AttrSpec {
  name: string;
  size: number;
  offset: number;
}

const baseAttrs: readonly AttrSpec[] = [
  { name: "aM0", size: 4, offset: 0 },
  { name: "aM1", size: 4, offset: 4 },
  { name: "aM2", size: 4, offset: 8 },
  { name: "aColor", size: 1, offset: 12 },
];
const boxAttrs: readonly AttrSpec[] = [...baseAttrs, { name: "aSpec", size: 4, offset: 13 }];
const cylAttrs: readonly AttrSpec[] = [...baseAttrs, { name: "aTaper", size: 1, offset: 13 }];
const torusAttrs: readonly AttrSpec[] = [...baseAttrs, { name: "aTube", size: 2, offset: 13 }];
const shadowBaseAttrs: readonly AttrSpec[] = baseAttrs.slice(0, 3);
const shadowBoxAttrs: readonly AttrSpec[] = [
  ...shadowBaseAttrs,
  { name: "aSpec", size: 4, offset: 13 },
];
const shadowCylAttrs: readonly AttrSpec[] = [
  ...shadowBaseAttrs,
  { name: "aTaper", size: 1, offset: 13 },
];

function makeInstancedWrapper(
  base: T.BufferGeometry,
  ib: T.InstancedInterleavedBuffer,
  attrs: readonly AttrSpec[],
) {
  const g = new T.InstancedBufferGeometry();
  const idx = base.getIndex();
  if (idx) g.setIndex(idx);
  const pos = base.getAttribute("position");
  if (pos) g.setAttribute("position", pos);
  const norm = base.getAttribute("normal");
  if (norm) g.setAttribute("normal", norm);
  for (const spec of attrs) {
    g.setAttribute(spec.name, new T.InterleavedBufferAttribute(ib, spec.size, spec.offset));
  }
  g.instanceCount = 0;
  return g;
}

// Detach shared static vertex/index attributes before disposing so only the resized instance VBO and VAO are freed.
function disposeInstancedWrapper(g: T.InstancedBufferGeometry) {
  g.setIndex(null);
  g.deleteAttribute("position");
  g.deleteAttribute("normal");
  g.dispose();
}

interface Batch {
  stride: number;
  capacity: number;
  count: number;
  array: Float32Array;
  ib: T.InstancedInterleavedBuffer;
  baseHi: T.BufferGeometry;
  baseLo: T.BufferGeometry;
  shadowBaseHi?: T.BufferGeometry;
  shadowBaseLo?: T.BufferGeometry;
  attrs: readonly AttrSpec[];
  shadowAttrs?: readonly AttrSpec[];
  geoHi: T.InstancedBufferGeometry;
  geoLo: T.InstancedBufferGeometry;
  shadowGeoHi?: T.InstancedBufferGeometry;
  shadowGeoLo?: T.InstancedBufferGeometry;
  mesh: T.Mesh;
  shadowMesh?: T.Mesh;
}

// Pack 24-bit sRGB color into an exact float32 integer; negative values encode unlit MeshBasicMaterial.
function getPackedColor(material: T.Material): number {
  const cached = material.userData._pc as number | undefined;
  if (cached !== undefined) return cached;
  let packed = NaN;
  if (
    (material as T.MeshStandardMaterial).isMeshStandardMaterial &&
    !material.transparent &&
    !(material as T.MeshStandardMaterial).map
  ) {
    packed = (material as T.MeshStandardMaterial).color.getHex();
  } else if (
    (material as T.MeshBasicMaterial).isMeshBasicMaterial &&
    !material.transparent &&
    !(material as T.MeshBasicMaterial).map
  ) {
    packed = -((material as T.MeshBasicMaterial).color.getHex() + 1);
  }
  material.userData._pc = packed;
  return packed;
}

function mulAffine(a: readonly number[], b: readonly number[], out: number[]) {
  const a0 = a[0]!,
    a1 = a[1]!,
    a2 = a[2]!,
    a4 = a[4]!,
    a5 = a[5]!,
    a6 = a[6]!,
    a8 = a[8]!,
    a9 = a[9]!,
    a10 = a[10]!;
  const b0 = b[0]!,
    b1 = b[1]!,
    b2 = b[2]!,
    b4 = b[4]!,
    b5 = b[5]!,
    b6 = b[6]!,
    b8 = b[8]!,
    b9 = b[9]!,
    b10 = b[10]!,
    b12 = b[12]!,
    b13 = b[13]!,
    b14 = b[14]!;
  out[0] = a0 * b0 + a4 * b1 + a8 * b2;
  out[1] = a1 * b0 + a5 * b1 + a9 * b2;
  out[2] = a2 * b0 + a6 * b1 + a10 * b2;
  out[4] = a0 * b4 + a4 * b5 + a8 * b6;
  out[5] = a1 * b4 + a5 * b5 + a9 * b6;
  out[6] = a2 * b4 + a6 * b5 + a10 * b6;
  out[8] = a0 * b8 + a4 * b9 + a8 * b10;
  out[9] = a1 * b8 + a5 * b9 + a9 * b10;
  out[10] = a2 * b8 + a6 * b9 + a10 * b10;
  out[12] = a0 * b12 + a4 * b13 + a8 * b14 + a[12]!;
  out[13] = a1 * b12 + a5 * b13 + a9 * b14 + a[13]!;
  out[14] = a2 * b12 + a6 * b13 + a10 * b14 + a[14]!;
}

// Models share a small set of parameterized shapes. Submit interleaved instanced draws per shape
// class and project floor shadows onto y=0 with stencil masking instead of a shadow-map pass.
export function makeStage(canvas: HTMLCanvasElement) {
  const renderer = new T.WebGLRenderer({ canvas, alpha: true, antialias: true, stencil: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.shadowMap.enabled = false;
  renderer.sortObjects = false;

  const camera = new T.OrthographicCamera(-201, 201, 400, -400, 10, 3000);
  camera.position.set(0, depth * 1350, vertical * 1350);
  camera.lookAt(0, 0, 0);

  const scene = new T.Scene();
  scene.matrixWorldAutoUpdate = false;
  const world = new T.Group();

  const makeLitMaterial = (vertexBody: string, extraAttrs = "") =>
    new T.ShaderMaterial({
      vertexShader: sharedVertexHead + extraAttrs + vertexBody,
      fragmentShader: litFragmentShader,
    });
  const makeShadowMaterial = (vertexBody: string, extraAttrs = "") =>
    new T.ShaderMaterial({
      vertexShader: shadowVertexHead + extraAttrs + vertexBody,
      fragmentShader: shadowFragmentShader,
      transparent: true,
      depthWrite: false,
      depthTest: true,
      stencilWrite: true,
      stencilRef: 0,
      stencilFunc: T.EqualStencilFunc,
      stencilZPass: T.IncrementStencilOp,
      stencilFail: T.KeepStencilOp,
      stencilZFail: T.KeepStencilOp,
    });

  const baseMat = makeLitMaterial("void main() { emitLit(position, normal); }");
  const boxMat = makeLitMaterial(
    "void main() { emitLit(position * aSpec.xyz + normal * aSpec.w, normal); }",
    "attribute vec4 aSpec;\n",
  );
  const cylMat = makeLitMaterial(
    `void main() {
      vec3 p = position;
      vec3 n = normal;
      if (p.y < 0.0) p.xz *= aTaper;
      if (abs(n.y) < 0.5) n = normalize(vec3(n.x, aTaper - 1.0, n.z));
      emitLit(p, n);
    }`,
    "attribute float aTaper;\n",
  );
  const torusMat = makeLitMaterial(
    "void main() { emitLit(position * aTube.x + normal * aTube.y, normal); }",
    "attribute vec2 aTube;\n",
  );

  const shadowBaseMat = makeShadowMaterial("void main() { emitShadow(position); }");
  const shadowBoxMat = makeShadowMaterial(
    "void main() { emitShadow(position * (aSpec.xyz + aSpec.w)); }",
    "attribute vec4 aSpec;\n",
  );
  const shadowCylMat = makeShadowMaterial(
    "void main() { vec3 p = position; if (p.y < 0.0) p.xz *= aTaper; emitShadow(p); }",
    "attribute float aTaper;\n",
  );
  const shadeMat = new T.ShaderMaterial({
    vertexShader: shadeVertexShader,
    fragmentShader: shadeFragmentShader,
    transparent: true,
    depthWrite: false,
    depthTest: true,
  });

  const batches: Batch[] = [];

  function createBatch(opts: {
    stride: number;
    capacity: number;
    baseHi: T.BufferGeometry;
    baseLo: T.BufferGeometry;
    mainMat: T.Material;
    attrs: readonly AttrSpec[];
    shadowBaseHi?: T.BufferGeometry;
    shadowBaseLo?: T.BufferGeometry;
    shadowMat?: T.Material;
    shadowAttrs?: readonly AttrSpec[];
    renderOrder?: number;
  }): Batch {
    const array = new Float32Array(opts.capacity * opts.stride);
    const ib = new T.InstancedInterleavedBuffer(array, opts.stride);
    ib.setUsage(T.DynamicDrawUsage);
    const geoHi = makeInstancedWrapper(opts.baseHi, ib, opts.attrs);
    const geoLo =
      opts.baseLo === opts.baseHi ? geoHi : makeInstancedWrapper(opts.baseLo, ib, opts.attrs);
    const mesh = new T.Mesh(geoHi, opts.mainMat);
    mesh.frustumCulled = false;
    mesh.visible = false;
    if (opts.renderOrder !== undefined) mesh.renderOrder = opts.renderOrder;
    let shadowGeoHi: T.InstancedBufferGeometry | undefined;
    let shadowGeoLo: T.InstancedBufferGeometry | undefined;
    let shadowMesh: T.Mesh | undefined;
    if (opts.shadowBaseHi && opts.shadowMat && opts.shadowAttrs) {
      shadowGeoHi = makeInstancedWrapper(opts.shadowBaseHi, ib, opts.shadowAttrs);
      shadowGeoLo =
        !opts.shadowBaseLo || opts.shadowBaseLo === opts.shadowBaseHi
          ? shadowGeoHi
          : makeInstancedWrapper(opts.shadowBaseLo, ib, opts.shadowAttrs);
      shadowMesh = new T.Mesh(shadowGeoHi, opts.shadowMat);
      shadowMesh.frustumCulled = false;
      shadowMesh.visible = false;
      shadowMesh.renderOrder = -1;
    }
    const batch: Batch = {
      stride: opts.stride,
      capacity: opts.capacity,
      count: 0,
      array,
      ib,
      baseHi: opts.baseHi,
      baseLo: opts.baseLo,
      ...(opts.shadowBaseHi ? { shadowBaseHi: opts.shadowBaseHi } : {}),
      ...(opts.shadowBaseLo ? { shadowBaseLo: opts.shadowBaseLo } : {}),
      attrs: opts.attrs,
      ...(opts.shadowAttrs ? { shadowAttrs: opts.shadowAttrs } : {}),
      geoHi,
      geoLo,
      ...(shadowGeoHi ? { shadowGeoHi } : {}),
      ...(shadowGeoLo ? { shadowGeoLo } : {}),
      mesh,
      ...(shadowMesh ? { shadowMesh } : {}),
    };
    batches.push(batch);
    return batch;
  }

  function growBatch(b: Batch) {
    const nextCapacity = b.capacity * 2;
    const nextArray = new Float32Array(nextCapacity * b.stride);
    nextArray.set(b.array);
    const nextIb = new T.InstancedInterleavedBuffer(nextArray, b.stride);
    nextIb.setUsage(T.DynamicDrawUsage);
    const oldGeoHi = b.geoHi;
    const oldGeoLo = b.geoLo;
    const oldShadowHi = b.shadowGeoHi;
    const oldShadowLo = b.shadowGeoLo;
    const useLo = b.mesh.geometry === oldGeoLo && oldGeoLo !== oldGeoHi;
    const useShadowLo =
      b.shadowMesh !== undefined &&
      oldShadowLo !== undefined &&
      b.shadowMesh.geometry === oldShadowLo &&
      oldShadowLo !== oldShadowHi;

    b.capacity = nextCapacity;
    b.array = nextArray;
    b.ib = nextIb;
    b.geoHi = makeInstancedWrapper(b.baseHi, nextIb, b.attrs);
    b.geoLo = b.baseLo === b.baseHi ? b.geoHi : makeInstancedWrapper(b.baseLo, nextIb, b.attrs);
    b.mesh.geometry = useLo ? b.geoLo : b.geoHi;

    if (b.shadowBaseHi && b.shadowAttrs && b.shadowMesh) {
      b.shadowGeoHi = makeInstancedWrapper(b.shadowBaseHi, nextIb, b.shadowAttrs);
      b.shadowGeoLo =
        !b.shadowBaseLo || b.shadowBaseLo === b.shadowBaseHi
          ? b.shadowGeoHi
          : makeInstancedWrapper(b.shadowBaseLo, nextIb, b.shadowAttrs);
      b.shadowMesh.geometry = useShadowLo ? b.shadowGeoLo : b.shadowGeoHi;
    }

    disposeInstancedWrapper(oldGeoHi);
    if (oldGeoLo !== oldGeoHi) disposeInstancedWrapper(oldGeoLo);
    if (oldShadowHi) disposeInstancedWrapper(oldShadowHi);
    if (oldShadowLo && oldShadowLo !== oldShadowHi) disposeInstancedWrapper(oldShadowLo);
  }

  const extraShadowBatches = new Map<T.BufferGeometry, Batch>();
  const extraFlatBatches = new Map<T.BufferGeometry, Batch>();

  function bindStandardGeo(
    geometry: T.BufferGeometry,
    castShadow: boolean,
    initialCapacity: number,
  ) {
    const lo = overviewShapes.get(geometry) ?? geometry;
    const shadowPair = castShadow ? shadowShapes.get(geometry) : undefined;
    return createBatch({
      stride: 13,
      capacity: initialCapacity,
      baseHi: geometry,
      baseLo: lo,
      mainMat: baseMat,
      attrs: baseAttrs,
      ...(castShadow
        ? {
            shadowBaseHi: shadowPair ? shadowPair[0] : geometry,
            shadowBaseLo: shadowPair ? shadowPair[1] : lo,
            shadowMat: shadowBaseMat,
            shadowAttrs: shadowBaseAttrs,
          }
        : {}),
    });
  }

  // Pre-register primitive batches in shader-grouped scene insertion order.
  // Size capacities for phone vs tablet viewports so steady pans and pinch-to-overview avoid VBO/VAO reallocation.
  const capScale =
    typeof window !== "undefined" && Math.max(window.innerWidth, window.innerHeight) > 900 ? 2 : 1;
  const headBatch = bindStandardGeo(stageShapes.headHi, true, 512 * capScale);
  const limbBatch = bindStandardGeo(stageShapes.limbHi, true, 4096 * capScale);
  const detailBatch = bindStandardGeo(stageShapes.detailHi, false, 2048 * capScale);
  const cubeShadowBatch = bindStandardGeo(stageShapes.cube, true, 1024 * capScale);
  const cubeFlatBatch = bindStandardGeo(stageShapes.cube, false, 1024 * capScale);
  const cylThinBatch = bindStandardGeo(stageShapes.cylThin, false, 1024 * capScale);

  const roundedBoxBatch = createBatch({
    stride: 17,
    capacity: 256 * capScale,
    baseHi: stageShapes.roundedBox,
    baseLo: stageShapes.roundedBox,
    mainMat: boxMat,
    attrs: boxAttrs,
    shadowBaseHi: stageShapes.cubeShadow,
    shadowBaseLo: stageShapes.cubeShadow,
    shadowMat: shadowBoxMat,
    shadowAttrs: shadowBoxAttrs,
  });
  const cylBatch = createBatch({
    stride: 14,
    capacity: 1024 * capScale,
    baseHi: stageShapes.cylHi,
    baseLo: stageShapes.cylLo,
    mainMat: cylMat,
    attrs: cylAttrs,
    shadowBaseHi: stageShapes.cylShadow,
    shadowBaseLo: stageShapes.cylShadow,
    shadowMat: shadowCylMat,
    shadowAttrs: shadowCylAttrs,
  });
  const torusBatch = createBatch({
    stride: 15,
    capacity: 128 * capScale,
    baseHi: stageShapes.torusHi,
    baseLo: stageShapes.torusLo,
    mainMat: torusMat,
    attrs: torusAttrs,
  });
  const shadeBatch = createBatch({
    stride: 13,
    capacity: 512 * capScale,
    baseHi: stageShapes.shade,
    baseLo: stageShapes.shade,
    mainMat: shadeMat,
    attrs: baseAttrs,
    renderOrder: 0,
  });

  // Add opaque meshes first, then stencil planar shadows, then contact shadows on top.
  for (let i = 0; i < batches.length; i++) {
    const b = batches[i]!;
    if (b !== shadeBatch) scene.add(b.mesh);
  }
  for (let i = 0; i < batches.length; i++) {
    const b = batches[i]!;
    if (b.shadowMesh) scene.add(b.shadowMesh);
  }
  scene.add(shadeBatch.mesh);

  // Prewarm all shader programs, static/instance VBOs, Hi/Lo VAOs, and GPU pipeline states using
  // one offscreen clipped instance per batch so panning and pinching never stall on lazy GL setup.
  for (let i = 0; i < batches.length; i++) {
    const b = batches[i]!;
    const a = b.array;
    a[0] = 1e-4;
    a[3] = 1e6;
    a[5] = 1e-4;
    a[7] = 1e6;
    a[10] = 1e-4;
    for (let k = 13; k < b.stride; k++) a[k] = 1;
    b.mesh.visible = true;
    b.mesh.geometry = b.geoHi;
    b.geoHi.instanceCount = 1;
    if (b.shadowMesh && b.shadowGeoHi) {
      b.shadowMesh.visible = true;
      b.shadowMesh.geometry = b.shadowGeoHi;
      b.shadowGeoHi.instanceCount = 1;
    }
  }
  renderer.render(scene, camera);
  for (let i = 0; i < batches.length; i++) {
    const b = batches[i]!;
    const hasLo = b.geoLo !== b.geoHi;
    b.mesh.visible = hasLo;
    if (hasLo) {
      b.mesh.geometry = b.geoLo;
      b.geoLo.instanceCount = 1;
    }
    if (b.shadowMesh && b.shadowGeoHi && b.shadowGeoLo) {
      const hasShadowLo = b.shadowGeoLo !== b.shadowGeoHi;
      b.shadowMesh.visible = hasShadowLo;
      if (hasShadowLo) {
        b.shadowMesh.geometry = b.shadowGeoLo;
        b.shadowGeoLo.instanceCount = 1;
      }
    }
  }
  renderer.render(scene, camera);
  for (let i = 0; i < batches.length; i++) {
    const b = batches[i]!;
    b.array.fill(0, 0, b.stride);
    b.geoHi.instanceCount = 0;
    b.geoLo.instanceCount = 0;
    b.mesh.geometry = b.geoHi;
    b.mesh.visible = false;
    if (b.shadowMesh && b.shadowGeoHi && b.shadowGeoLo) {
      b.shadowGeoHi.instanceCount = 0;
      b.shadowGeoLo.instanceCount = 0;
      b.shadowMesh.geometry = b.shadowGeoHi;
      b.shadowMesh.visible = false;
    }
  }
  renderer.clear();

  // Fallback for meshes with custom transparent/textured materials not covered by baseMat.
  const fallbackBatches = new Map<string, T.InstancedMesh>();
  function submitFallback(obj: T.Mesh) {
    const matObj = obj.material as T.Material;
    const key = obj.geometry.uuid + matObj.uuid;
    let batch = fallbackBatches.get(key);
    if (!batch || batch.count === batch.instanceMatrix.count) {
      const capacity = batch ? batch.count * 2 : 16;
      const next = new T.InstancedMesh(obj.geometry, matObj, capacity);
      next.frustumCulled = false;
      next.instanceMatrix.setUsage(T.DynamicDrawUsage);
      next.count = batch?.count ?? 0;
      if (batch) {
        next.instanceMatrix.array.set(batch.instanceMatrix.array);
        scene.remove(batch);
        batch.dispose();
      }
      fallbackBatches.set(key, next);
      scene.add(next);
      batch = next;
    }
    batch.setMatrixAt(batch.count++, obj.matrixWorld);
  }

  let closeScale = 1;
  let mainLow = false;
  let shadowLow = false;
  let cullLeft = 0;
  let cullRight = 0;
  let cullTop = 0;
  let cullBottom = 0;

  const limbHiGeo = stageShapes.limbHi;
  const detailHiGeo = stageShapes.detailHi;
  const cubeGeo = stageShapes.cube;
  const cylThinGeo = stageShapes.cylThin;
  const headHiGeo = stageShapes.headHi;
  const shadeGeo = stageShapes.shade;

  function resolveExtraBatch(geometry: T.BufferGeometry, cast: boolean): Batch {
    const map = cast ? extraShadowBatches : extraFlatBatches;
    let batch = map.get(geometry);
    if (!batch) {
      batch = bindStandardGeo(geometry, cast, 32);
      map.set(geometry, batch);
      scene.add(batch.mesh);
      if (batch.shadowMesh) scene.add(batch.shadowMesh);
    }
    return batch;
  }

  function writeAffine(batch: Batch, me: readonly number[], colorVal: number) {
    if (batch.count === batch.capacity) growBatch(batch);
    const arr = batch.array;
    const o = batch.count++ * batch.stride;
    arr[o] = me[0]!;
    arr[o + 1] = me[4]!;
    arr[o + 2] = me[8]!;
    arr[o + 3] = me[12]!;
    arr[o + 4] = me[1]!;
    arr[o + 5] = me[5]!;
    arr[o + 6] = me[9]!;
    arr[o + 7] = me[13]!;
    arr[o + 8] = me[2]!;
    arr[o + 9] = me[6]!;
    arr[o + 10] = me[10]!;
    arr[o + 11] = me[14]!;
    arr[o + 12] = colorVal;
    return o;
  }

  function emitMeshFromMatrix(meshObj: T.Mesh, me: readonly number[]) {
    const wx = me[12]!;
    const sy = me[13]! * vertical - me[14]! * depth;
    if (sy > cullTop || sy < cullBottom || wx > cullRight || wx < cullLeft) return;
    const geometry = meshObj.geometry;
    const matObj = meshObj.material as T.Material;
    if (geometry === shadeGeo) {
      writeAffine(shadeBatch, me, (matObj as T.MeshBasicMaterial).opacity);
      return;
    }
    const packed = getPackedColor(matObj);
    if (Number.isNaN(packed)) {
      submitFallback(meshObj);
      return;
    }
    const cast = meshObj.castShadow;
    if (geometry === limbHiGeo && cast) {
      writeAffine(limbBatch, me, packed);
      return;
    }
    if (geometry === detailHiGeo && !cast) {
      writeAffine(detailBatch, me, packed);
      return;
    }
    if (geometry === cubeGeo) {
      writeAffine(cast ? cubeShadowBatch : cubeFlatBatch, me, packed);
      return;
    }
    if (geometry === cylThinGeo && !cast) {
      writeAffine(cylThinBatch, me, packed);
      return;
    }
    if (geometry === headHiGeo && cast) {
      writeAffine(headBatch, me, packed);
      return;
    }
    const p3 = meshObj.userData.p3 as ParamShapeTag | undefined;
    if (p3 !== undefined) {
      const batch =
        p3.kind === ShapeKind.RoundedBox
          ? roundedBoxBatch
          : p3.kind === ShapeKind.Cyl
            ? cylBatch
            : torusBatch;
      const o = writeAffine(batch, me, packed);
      const arr = batch.array;
      arr[o + 13] = p3.s0;
      if (p3.kind === ShapeKind.RoundedBox) {
        arr[o + 14] = p3.s1;
        arr[o + 15] = p3.s2;
        arr[o + 16] = p3.s3;
      } else if (p3.kind === ShapeKind.Torus) {
        arr[o + 14] = p3.s1;
      }
      return;
    }
    writeAffine(resolveExtraBatch(geometry, cast), me, packed);
  }

  function walk(parent: T.Object3D, pMat: readonly number[]) {
    const children = parent.children;
    const len = children.length;
    const p0 = pMat[0]!,
      p1 = pMat[1]!,
      p2 = pMat[2]!,
      p4 = pMat[4]!,
      p5 = pMat[5]!,
      p6 = pMat[6]!,
      p8 = pMat[8]!,
      p9 = pMat[9]!,
      p10 = pMat[10]!,
      p12 = pMat[12]!,
      p13 = pMat[13]!,
      p14 = pMat[14]!;

    for (let i = 0; i < len; i++) {
      const obj = children[i]!;
      if (!obj.visible) continue;

      const hasChildren = obj.children.length > 0;
      if (
        !hasChildren &&
        (obj as T.Mesh).isMesh &&
        obj.matrixAutoUpdate &&
        obj.matrixWorldAutoUpdate
      ) {
        // Fuse local compose + parent multiply directly into the instance buffer for leaf meshes.
        const pos = obj.position;
        const px = pos.x,
          py = pos.y,
          pz = pos.z;
        const wx = p0 * px + p4 * py + p8 * pz + p12;
        const wy = p1 * px + p5 * py + p9 * pz + p13;
        const wz = p2 * px + p6 * py + p10 * pz + p14;
        const sy = wy * vertical - wz * depth;
        if (sy > cullTop || sy < cullBottom || wx > cullRight || wx < cullLeft) continue;

        const meshObj = obj as T.Mesh;
        const geometry = meshObj.geometry;
        const matObj = meshObj.material as T.Material;
        let batch: Batch;
        let colorVal: number;
        let p3: ParamShapeTag | undefined;

        if (geometry === shadeGeo) {
          batch = shadeBatch;
          colorVal = (matObj as T.MeshBasicMaterial).opacity;
        } else {
          const cachedColor = matObj.userData._pc as number | undefined;
          colorVal = cachedColor !== undefined ? cachedColor : getPackedColor(matObj);
          if (Number.isNaN(colorVal)) {
            obj.updateMatrix();
            mulAffine(pMat, obj.matrix.elements, obj.matrixWorld.elements);
            obj.matrixWorldNeedsUpdate = false;
            submitFallback(meshObj);
            continue;
          }
          const cast = meshObj.castShadow;
          if (geometry === limbHiGeo && cast) batch = limbBatch;
          else if (geometry === detailHiGeo && !cast) batch = detailBatch;
          else if (geometry === cubeGeo) batch = cast ? cubeShadowBatch : cubeFlatBatch;
          else if (geometry === cylThinGeo && !cast) batch = cylThinBatch;
          else if (geometry === headHiGeo && cast) batch = headBatch;
          else {
            p3 = meshObj.userData.p3 as ParamShapeTag | undefined;
            if (p3 !== undefined) {
              batch =
                p3.kind === ShapeKind.RoundedBox
                  ? roundedBoxBatch
                  : p3.kind === ShapeKind.Cyl
                    ? cylBatch
                    : torusBatch;
            } else {
              batch = resolveExtraBatch(geometry, cast);
            }
          }
        }

        if (batch.count === batch.capacity) growBatch(batch);
        const arr = batch.array;
        const o = batch.count++ * batch.stride;
        const scl = obj.scale;
        const sx = scl.x,
          syS = scl.y,
          sz = scl.z;
        const q = obj.quaternion;
        const qx = q.x,
          qy = q.y,
          qz = q.z;

        if (qx === 0 && qy === 0 && qz === 0) {
          arr[o] = p0 * sx;
          arr[o + 1] = p4 * syS;
          arr[o + 2] = p8 * sz;
          arr[o + 3] = wx;
          arr[o + 4] = p1 * sx;
          arr[o + 5] = p5 * syS;
          arr[o + 6] = p9 * sz;
          arr[o + 7] = wy;
          arr[o + 8] = p2 * sx;
          arr[o + 9] = p6 * syS;
          arr[o + 10] = p10 * sz;
          arr[o + 11] = wz;
        } else {
          const qw = q.w;
          const x2 = qx + qx,
            y2 = qy + qy,
            z2 = qz + qz;
          const xx = qx * x2,
            xy = qx * y2,
            xz = qx * z2;
          const yy = qy * y2,
            yz = qy * z2,
            zz = qz * z2;
          const wx2 = qw * x2,
            wy2 = qw * y2,
            wz2 = qw * z2;
          const b0 = (1 - (yy + zz)) * sx,
            b1 = (xy + wz2) * sx,
            b2 = (xz - wy2) * sx;
          const b4 = (xy - wz2) * syS,
            b5 = (1 - (xx + zz)) * syS,
            b6 = (yz + wx2) * syS;
          const b8 = (xz + wy2) * sz,
            b9 = (yz - wx2) * sz,
            b10 = (1 - (xx + yy)) * sz;
          arr[o] = p0 * b0 + p4 * b1 + p8 * b2;
          arr[o + 1] = p0 * b4 + p4 * b5 + p8 * b6;
          arr[o + 2] = p0 * b8 + p4 * b9 + p8 * b10;
          arr[o + 3] = wx;
          arr[o + 4] = p1 * b0 + p5 * b1 + p9 * b2;
          arr[o + 5] = p1 * b4 + p5 * b5 + p9 * b6;
          arr[o + 6] = p1 * b8 + p5 * b9 + p9 * b10;
          arr[o + 7] = wy;
          arr[o + 8] = p2 * b0 + p6 * b1 + p10 * b2;
          arr[o + 9] = p2 * b4 + p6 * b5 + p10 * b6;
          arr[o + 10] = p2 * b8 + p6 * b9 + p10 * b10;
          arr[o + 11] = wz;
        }
        arr[o + 12] = colorVal;
        if (p3 !== undefined) {
          arr[o + 13] = p3.s0;
          if (p3.kind === ShapeKind.RoundedBox) {
            arr[o + 14] = p3.s1;
            arr[o + 15] = p3.s2;
            arr[o + 16] = p3.s3;
          } else if (p3.kind === ShapeKind.Torus) {
            arr[o + 14] = p3.s1;
          }
        }
        continue;
      }

      const me = obj.matrixWorld.elements;
      if (obj.matrixAutoUpdate && obj.matrixWorldAutoUpdate) {
        const q = obj.quaternion;
        if (q.x === 0 && q.y === 0 && q.z === 0) {
          const pos = obj.position;
          const scl = obj.scale;
          const sx = scl.x,
            syS = scl.y,
            sz = scl.z;
          me[0] = p0 * sx;
          me[1] = p1 * sx;
          me[2] = p2 * sx;
          me[4] = p4 * syS;
          me[5] = p5 * syS;
          me[6] = p6 * syS;
          me[8] = p8 * sz;
          me[9] = p9 * sz;
          me[10] = p10 * sz;
          me[12] = p0 * pos.x + p4 * pos.y + p8 * pos.z + p12;
          me[13] = p1 * pos.x + p5 * pos.y + p9 * pos.z + p13;
          me[14] = p2 * pos.x + p6 * pos.y + p10 * pos.z + p14;
        } else {
          obj.updateMatrix();
          mulAffine(pMat, obj.matrix.elements, me);
        }
        obj.matrixWorldNeedsUpdate = false;
      } else {
        if (obj.matrixAutoUpdate) obj.updateMatrix();
        if (obj.matrixWorldAutoUpdate) {
          mulAffine(pMat, obj.matrix.elements, me);
          obj.matrixWorldNeedsUpdate = false;
        }
      }

      if ((obj as T.Mesh).isMesh) emitMeshFromMatrix(obj as T.Mesh, me);
      if (hasChildren) walk(obj, me);
    }
  }

  return {
    world,
    camera,
    resize(w: number, h: number, scale: number) {
      closeScale = scale;
      renderer.setSize(w, h, false);
      camera.left = -w / scale / 2;
      camera.right = -camera.left;
      camera.top = h / scale / 2;
      camera.bottom = -camera.top;
      camera.updateProjectionMatrix();
    },
    draw() {
      for (let i = 0; i < batches.length; i++) batches[i]!.count = 0;
      for (const fb of fallbackBatches.values()) fb.count = 0;

      const effScale = camera.zoom * closeScale;
      if (mainLow ? effScale > 0.83 : effScale < 0.79) mainLow = !mainLow;
      if (shadowLow ? effScale > 0.74 : effScale < 0.7) shadowLow = !shadowLow;

      const halfW = camera.right / camera.zoom;
      const halfH = camera.top / camera.zoom;
      cullLeft = -halfW - 155;
      cullRight = halfW + 120;
      cullTop = halfH + 120;
      cullBottom = -halfH - 165;

      if (world.visible) {
        if (world.matrixAutoUpdate) world.updateMatrix();
        if (world.matrixWorldAutoUpdate) {
          world.matrixWorld.copy(world.matrix);
          world.matrixWorldNeedsUpdate = false;
        }
        walk(world, world.matrixWorld.elements);
      }

      for (let i = 0; i < batches.length; i++) {
        const b = batches[i]!;
        const n = b.count;
        const visible = n > 0;
        b.mesh.visible = visible;
        if (b.shadowMesh) b.shadowMesh.visible = visible;
        if (!visible) continue;
        const activeGeo = mainLow ? b.geoLo : b.geoHi;
        activeGeo.instanceCount = n;
        b.mesh.geometry = activeGeo;
        if (b.shadowMesh && b.shadowGeoHi && b.shadowGeoLo) {
          const activeShadow = shadowLow ? b.shadowGeoLo : b.shadowGeoHi;
          activeShadow.instanceCount = n;
          b.shadowMesh.geometry = activeShadow;
        }
        b.ib.clearUpdateRanges();
        b.ib.addUpdateRange(0, n * b.stride);
        b.ib.needsUpdate = true;
      }

      for (const fb of fallbackBatches.values()) {
        const visible = fb.count > 0;
        fb.visible = visible;
        if (!visible) continue;
        fb.instanceMatrix.clearUpdateRanges();
        fb.instanceMatrix.addUpdateRange(0, fb.count * 16);
        fb.instanceMatrix.needsUpdate = true;
      }

      renderer.render(scene, camera);
    },
  };
}
