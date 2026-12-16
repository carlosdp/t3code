import * as T from "three";

export const pi = Math.PI;
export const tau = 2 * pi;
export const tilt = 0.56;
export const depth = Math.sin(tilt);
export const paper = 0xffffff;
export const ink = 0x21243a;
export const navy = 0x364661;
export interface Team {
  readonly hue: number;
  readonly mid: string;
  readonly ink: string;
  readonly wash: string;
}
export const clamp = (t: number) => Math.max(0, Math.min(1, t));
export const mix = (a: number, b: number, t: number) => a + (b - a) * t;
export function go(t: number, a: number, b: number) {
  const f = clamp((t - a) / (b - a));
  return f * f * (3 - 2 * f);
}
export const pulse = (t: number, a: number, b: number, d = 0.32) =>
  go(t, a, a + d) * go(t, b, b - d);

export const ShapeKind = {
  RoundedBox: 1,
  Cyl: 2,
  Torus: 3,
} as const;
export type ShapeKind = (typeof ShapeKind)[keyof typeof ShapeKind];

export interface ParamShapeTag {
  kind: ShapeKind;
  s0: number;
  s1: number;
  s2: number;
  s3: number;
}

const resources = new Map<string, T.BufferGeometry | T.Material>();
export function geo<A extends T.BufferGeometry | T.Material>(key: string, create: () => A): A {
  const cached = resources.get(key);
  if (cached) return cached as A;
  const resource = create();
  resources.set(key, resource);
  return resource;
}
type Color = T.ColorRepresentation | T.Material;
export function mat(color: Color) {
  if (color instanceof T.Material) return color;
  return geo(
    "material:" + String(color),
    () => new T.MeshStandardMaterial({ color, roughness: 0.79 }),
  );
}
export function put<A extends T.Object3D>(parent: T.Object3D, obj: A, x = 0, y = 0, z = 0) {
  parent.add(obj);
  obj.position.set(x, y, z);
  return obj;
}
export function node(parent: T.Object3D, x = 0, y = 0, z = 0) {
  return put(parent, new T.Group(), x, y, z);
}
export function mesh(parent: T.Object3D, g: T.BufferGeometry, color: Color, x = 0, y = 0, z = 0) {
  const obj = put(parent, new T.Mesh(g, mat(color)), x, y, z);
  obj.receiveShadow = true;
  obj.castShadow = true;
  return obj;
}

// Indexed smooth geodesic spheres avoid pole clustering and duplicate vertices.
function makeGeodesicSphere(base: "oct" | "ico", detailLevel: number) {
  const src =
    base === "oct"
      ? new T.OctahedronGeometry(1, detailLevel)
      : new T.IcosahedronGeometry(1, detailLevel);
  const pos = src.getAttribute("position");
  const uniquePos: number[] = [];
  const indices: number[] = [];
  const lookup = new Map<string, number>();
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);
    const len = Math.hypot(x, y, z) || 1;
    x /= len;
    y /= len;
    z /= len;
    const key = `${Math.round(x * 1e4)},${Math.round(y * 1e4)},${Math.round(z * 1e4)}`;
    let idx = lookup.get(key);
    if (idx === undefined) {
      idx = uniquePos.length / 3;
      lookup.set(key, idx);
      uniquePos.push(x, y, z);
    }
    indices.push(idx);
  }
  src.dispose();
  const g = new T.BufferGeometry();
  const attr = new T.BufferAttribute(new Float32Array(uniquePos), 3);
  g.setAttribute("position", attr);
  g.setAttribute("normal", attr);
  g.setIndex(indices);
  return g;
}

function makeUnitCube() {
  const g = new T.BoxGeometry(1, 1, 1);
  g.deleteAttribute("uv");
  return g;
}

function makeUnitCubeShadow() {
  const src = new T.BoxGeometry(2, 2, 2);
  const pos = src.getAttribute("position");
  const idx = src.getIndex()!;
  const uniquePos: number[] = [];
  const remap = new Uint16Array(pos.count);
  const lookup = new Map<string, number>();
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const key = `${x},${y},${z}`;
    let id = lookup.get(key);
    if (id === undefined) {
      id = uniquePos.length / 3;
      lookup.set(key, id);
      uniquePos.push(x, y, z);
    }
    remap[i] = id;
  }
  const indices = new Uint16Array(idx.count);
  for (let i = 0; i < idx.count; i++) indices[i] = remap[idx.getX(i)]!;
  src.dispose();
  const g = new T.BufferGeometry();
  g.setAttribute("position", new T.BufferAttribute(new Float32Array(uniquePos), 3));
  g.setIndex(new T.BufferAttribute(indices, 1));
  return g;
}

// Unit template for instanced rounded boxes (`position * core + normal * radius`), deduplicated.
function makeUnitRoundedBox() {
  const src = new T.BoxGeometry(1, 1, 1, 3, 3, 3);
  const pos = src.getAttribute("position");
  const idx = src.getIndex()!;
  const outPos: number[] = [];
  const outNorm: number[] = [];
  const remap = new Uint16Array(pos.count);
  const lookup = new Map<string, number>();
  for (let i = 0; i < pos.count; i++) {
    const px = pos.getX(i);
    const py = pos.getY(i);
    const pz = pos.getZ(i);
    const sx = Math.sign(px);
    const sy = Math.sign(py);
    const sz = Math.sign(pz);
    let nx = Math.round(px * 2);
    let ny = Math.round(py * 2);
    let nz = Math.round(pz * 2);
    const len = Math.hypot(nx, ny, nz) || 1;
    nx /= len;
    ny /= len;
    nz /= len;
    const key = `${sx},${sy},${sz},${Math.round(nx * 1e4)},${Math.round(ny * 1e4)},${Math.round(nz * 1e4)}`;
    let id = lookup.get(key);
    if (id === undefined) {
      id = outPos.length / 3;
      lookup.set(key, id);
      outPos.push(sx, sy, sz);
      outNorm.push(nx, ny, nz);
    }
    remap[i] = id;
  }
  const indices = new Uint16Array(idx.count);
  for (let i = 0; i < idx.count; i++) indices[i] = remap[idx.getX(i)]!;
  src.dispose();
  const g = new T.BufferGeometry();
  g.setAttribute("position", new T.BufferAttribute(new Float32Array(outPos), 3));
  g.setAttribute("normal", new T.BufferAttribute(new Float32Array(outNorm), 3));
  g.setIndex(new T.BufferAttribute(indices, 1));
  return g;
}

function makeUnitCyl(segments: number, keepNormals = true) {
  const g = new T.CylinderGeometry(1, 1, 1, segments);
  g.deleteAttribute("uv");
  if (!keepNormals) g.deleteAttribute("normal");
  return g;
}

function makeUnitTorus(radialSegments: number, tubularSegments: number) {
  const g = new T.TorusGeometry(1, 0.1, radialSegments, tubularSegments);
  const pos = g.getAttribute("position");
  const norm = g.getAttribute("normal");
  for (let i = 0; i < pos.count; i++) {
    pos.setXYZ(
      i,
      pos.getX(i) - 0.1 * norm.getX(i),
      pos.getY(i) - 0.1 * norm.getY(i),
      pos.getZ(i) - 0.1 * norm.getZ(i),
    );
  }
  g.deleteAttribute("uv");
  return g;
}

function makeUnitOctDisc() {
  const r = 0.5 / Math.cos(pi / 8);
  const verts = new Float32Array(8 * 3);
  for (let i = 0; i < 8; i++) {
    const angle = (i + 0.5) * (pi / 4);
    verts[i * 3] = r * Math.cos(angle);
    verts[i * 3 + 1] = r * Math.sin(angle);
    verts[i * 3 + 2] = 0;
  }
  const indices = new Uint16Array([0, 1, 2, 0, 2, 3, 0, 3, 4, 0, 4, 5, 0, 5, 6, 0, 6, 7]);
  const g = new T.BufferGeometry();
  g.setAttribute("position", new T.BufferAttribute(verts, 3));
  g.setIndex(new T.BufferAttribute(indices, 1));
  return g;
}

export const stageShapes = {
  headHi: makeGeodesicSphere("oct", 3),
  headLo: makeGeodesicSphere("ico", 1),
  headShadowHi: makeGeodesicSphere("oct", 1),
  headShadowLo: makeGeodesicSphere("ico", 0),
  limbHi: makeGeodesicSphere("ico", 1),
  limbLo: makeGeodesicSphere("oct", 1),
  limbShadowHi: makeGeodesicSphere("ico", 0),
  limbShadowLo: makeGeodesicSphere("oct", 0),
  detailHi: makeGeodesicSphere("oct", 1),
  detailLo: makeGeodesicSphere("ico", 0),
  cube: makeUnitCube(),
  cubeShadow: makeUnitCubeShadow(),
  roundedBox: makeUnitRoundedBox(),
  cylHi: makeUnitCyl(14),
  cylLo: makeUnitCyl(10),
  cylShadow: makeUnitCyl(8, false),
  cylThin: makeUnitCyl(6),
  torusHi: makeUnitTorus(4, 16),
  torusLo: makeUnitTorus(4, 10),
  shade: makeUnitOctDisc(),
};

export const overviewShapes: ReadonlyMap<T.BufferGeometry, T.BufferGeometry> = new Map([
  [stageShapes.headHi, stageShapes.headLo],
  [stageShapes.limbHi, stageShapes.limbLo],
  [stageShapes.detailHi, stageShapes.detailLo],
  [stageShapes.cylHi, stageShapes.cylLo],
  [stageShapes.torusHi, stageShapes.torusLo],
]);

export const shadowShapes: ReadonlyMap<
  T.BufferGeometry,
  readonly [T.BufferGeometry, T.BufferGeometry]
> = new Map([
  [stageShapes.headHi, [stageShapes.headShadowHi, stageShapes.headShadowLo]],
  [stageShapes.limbHi, [stageShapes.limbShadowHi, stageShapes.limbShadowLo]],
]);

// Materialized rounded box derived from the shared unit bevel topology so both direct rendering
// and external geometry-merging callers receive real positions and normals.
function roundedBox(w: number, h: number, d: number, radius: number) {
  const basePos = stageShapes.roundedBox.getAttribute("position");
  const baseNorm = stageShapes.roundedBox.getAttribute("normal");
  const cx = w / 2 - radius;
  const cy = h / 2 - radius;
  const cz = d / 2 - radius;
  const verts = new Float32Array(basePos.count * 3);
  for (let i = 0; i < basePos.count; i++) {
    verts[i * 3] = basePos.getX(i) * cx + baseNorm.getX(i) * radius;
    verts[i * 3 + 1] = basePos.getY(i) * cy + baseNorm.getY(i) * radius;
    verts[i * 3 + 2] = basePos.getZ(i) * cz + baseNorm.getZ(i) * radius;
  }
  const g = new T.BufferGeometry();
  g.setAttribute("position", new T.BufferAttribute(verts, 3));
  g.setAttribute("normal", baseNorm);
  g.setIndex(stageShapes.roundedBox.getIndex());
  return g;
}

export function box(
  p: T.Object3D,
  x: number,
  y: number,
  z: number,
  w: number,
  h: number,
  d: number,
  color: Color,
  r = 2,
) {
  const radius = Math.min(r, w * 0.499, h * 0.499, d * 0.499);
  const round = radius > 2;
  const shape = round
    ? geo("box:" + [w, h, d, radius].join(), () => roundedBox(w, h, d, radius))
    : stageShapes.cube;
  const obj = mesh(p, shape, color, x, y, z);
  if (round) {
    obj.userData.p3 = {
      kind: ShapeKind.RoundedBox,
      s0: w / 2 - radius,
      s1: h / 2 - radius,
      s2: d / 2 - radius,
      s3: radius,
    } satisfies ParamShapeTag;
    return obj;
  }
  obj.scale.set(w, h, d);
  // Thin flush decals (bars, stripes, LEDs, coat ties) sit on larger solids and do not need shadows.
  if (Math.min(w, h, d) <= 2 && Math.max(w, h, d) < 16) obj.castShadow = false;
  return obj;
}

export function orb(
  p: T.Object3D,
  x: number,
  y: number,
  z: number,
  w: number,
  h: number,
  d: number,
  color: Color,
) {
  const radius = Math.max(w, h, d);
  const shape =
    radius <= 5 ? stageShapes.detailHi : radius <= 17 ? stageShapes.limbHi : stageShapes.headHi;
  const obj = mesh(p, shape, color, x, y, z);
  obj.castShadow = shape !== stageShapes.detailHi;
  obj.scale.set(w, h, d);
  return obj;
}

export function cyl(
  p: T.Object3D,
  x: number,
  y: number,
  z: number,
  r: number,
  h: number,
  color: Color,
  base = r,
  n = Math.max(r, base) < 8 ? 12 : 20,
) {
  const taper = base / r;
  const segs = n <= 10 ? 6 : n <= 12 ? 10 : 14;
  const shape =
    taper === 1 && segs === 6
      ? stageShapes.cylThin
      : geo("cyl:" + taper + "-" + segs, () => {
          const g = new T.CylinderGeometry(1, taper, 1, segs);
          g.deleteAttribute("uv");
          return g;
        });
  const obj = mesh(p, shape, color, x, y, z);
  obj.castShadow = n > 10;
  obj.scale.set(r, h, r);
  if (n > 10) {
    obj.userData.p3 = {
      kind: ShapeKind.Cyl,
      s0: taper,
      s1: 0,
      s2: 0,
      s3: 0,
    } satisfies ParamShapeTag;
  }
  return obj;
}

export function ring(
  p: T.Object3D,
  x: number,
  y: number,
  z: number,
  r: number,
  thick: number,
  color: Color,
  flat = true,
) {
  const shape = geo("torus:" + r + "," + thick, () => {
    const g = new T.TorusGeometry(r, thick, 4, r < 10 ? 14 : 20);
    g.deleteAttribute("uv");
    return g;
  });
  const obj = mesh(p, shape, color, x, y, z);
  obj.castShadow = false;
  if (flat) obj.rotation.x = -pi / 2;
  obj.userData.p3 = {
    kind: ShapeKind.Torus,
    s0: r,
    s1: thick,
    s2: 0,
    s3: 0,
  } satisfies ParamShapeTag;
  return obj;
}

const rodStart = new T.Vector3();
const rodEnd = new T.Vector3();
const rodDir = new T.Vector3();
const rodUp = new T.Vector3(0, 1, 0);

export function rod(
  p: T.Object3D,
  a: readonly number[],
  b: readonly number[],
  r: number,
  color: Color,
) {
  rodStart.fromArray(a);
  rodEnd.fromArray(b);
  rodDir.subVectors(rodEnd, rodStart);
  const length = rodDir.length();
  rodStart.lerp(rodEnd, 0.5);
  const obj = cyl(
    p,
    rodStart.x,
    rodStart.y,
    rodStart.z,
    r,
    length,
    color,
    r,
    length > 24 ? 12 : 10,
  );
  if (length > 0) obj.quaternion.setFromUnitVectors(rodUp, rodDir.multiplyScalar(1 / length));
  return obj;
}

export function line(
  p: T.Object3D,
  points: readonly (readonly number[])[],
  r: number,
  color: Color,
) {
  for (const [i, pt] of points.entries()) {
    const prev = points[i - 1];
    if (prev) rod(p, prev, pt, r, color);
  }
}

function contactShadow() {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 96;
  const ctx = canvas.getContext("2d")!;
  const grad = ctx.createRadialGradient(48, 48, 0, 48, 48, 48);
  grad.addColorStop(0, "rgba(24,31,62,.94)");
  grad.addColorStop(0.38, "rgba(24,31,62,.55)");
  grad.addColorStop(1, "rgba(24,31,62,0)");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 96, 96);
  return new T.CanvasTexture(canvas);
}
export const texture = contactShadow();

export function shade(
  p: T.Object3D,
  x: number,
  z: number,
  w: number,
  d: number,
  alpha = 0.3,
  y = 0.35,
) {
  const m = geo(
    "shade:" + alpha,
    () =>
      new T.MeshBasicMaterial({
        map: texture,
        transparent: true,
        opacity: alpha,
        depthWrite: false,
      }),
  );
  const sh = put(p, new T.Mesh(stageShapes.shade, m), x, y, z);
  sh.rotation.x = -pi / 2;
  sh.scale.set(w, d, 1);
  return sh;
}
