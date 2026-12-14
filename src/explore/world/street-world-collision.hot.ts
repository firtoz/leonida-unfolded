import type { Bounds } from "../../map/native-spatial";
import type { StreetChunk } from "../assets/street-mesh-types";
import { maximumWalkSlope } from "../../map/walk-surface";

type CollisionChunk = { mesh: StreetChunk; bounds: Bounds };
type IsSuperseded = (mesh: StreetChunk) => boolean;
type Face = { a: number; b: number; c: number; bounds: Bounds; groundBlend?: boolean };
type CollisionIndex = { buckets: Map<string, Face[]>; wide: Face[]; side: number };
export type CollisionCache = Map<CollisionChunk, CollisionIndex>;
const collisionSide = 8;

export function collisionVertex(chunk: CollisionChunk, index: number) {
  const collision = chunk.mesh.collision;
  const vertices = collision?.vertices ?? chunk.mesh.vertices,
    at = index * (collision ? 3 : 4);
  return [vertices[at], vertices[at + 1], vertices[at + 2]] as const;
}

function faces(cache: CollisionCache, chunk: CollisionChunk): CollisionIndex {
  const cached = cache.get(chunk);
  if (cached) return cached;
  const collision = chunk.mesh.collision;
  const indices = collision?.indices ?? chunk.mesh.indices,
    buckets = new Map<string, Face[]>(),
    wide: Face[] = [];
  const side = chunk.mesh.interior && chunk.mesh.kind === "collision" ? 1 : collisionSide;
  const spans = collision ? [] : (chunk.mesh.appearance?.spans ?? []);
  let spanIndex = 0;
  for (let i = 0; i < indices.length; i += 3) {
    while (spanIndex < spans.length && i >= spans[spanIndex].first + spans[spanIndex].count)
      spanIndex++;
    const span = spans[spanIndex];
    if (span?.water || (span?.overlay && !span.groundBlend)) continue;
    const a = indices[i],
      b = indices[i + 1],
      c = indices[i + 2];
    const av = collisionVertex(chunk, a),
      bv = collisionVertex(chunk, b),
      cv = collisionVertex(chunk, c);
    const bounds = [
      Math.min(av[0], bv[0], cv[0]),
      Math.min(av[1], bv[1], cv[1]),
      Math.min(av[2], bv[2], cv[2]),
      Math.max(av[0], bv[0], cv[0]),
      Math.max(av[1], bv[1], cv[1]),
      Math.max(av[2], bv[2], cv[2]),
    ] as Bounds;
    const face = { a, b, c, bounds, groundBlend: span?.groundBlend };
    const [left, top, , right, bottom] = bounds.map((value) => Math.floor(value / side));
    if ((right - left + 1) * (bottom - top + 1) > 64) {
      wide.push(face);
      continue;
    }
    for (let y = top; y <= bottom; y++)
      for (let x = left; x <= right; x++) {
        const key = `${x},${y}`,
          bucket = buckets.get(key);
        if (bucket) bucket.push(face);
        else buckets.set(key, [face]);
      }
  }
  if (cache.size === 24) cache.delete(cache.keys().next().value!);
  const index = { buckets, wide, side };
  cache.set(chunk, index);
  return index;
}

function* crossingFaces(
  { buckets, wide }: CollisionIndex,
  left: number,
  right: number,
  top: number,
  bottom: number,
) {
  for (let y = top; y <= bottom; y++)
    for (let x = left; x <= right; x++) yield* buckets.get(`${x},${y}`) ?? [];
  yield* wide;
}

export function collisionFaces(
  cache: CollisionCache,
  chunk: CollisionChunk,
  minX: number,
  minY: number,
  maxX = minX,
  maxY = minY,
): Iterable<Face> {
  const index = faces(cache, chunk);
  const { buckets, wide, side } = index;
  const left = Math.floor(minX / side),
    right = Math.floor(maxX / side);
  const top = Math.floor(minY / side),
    bottom = Math.floor(maxY / side);
  // Walking usually stays in one bucket. Let the caller scan that
  // array directly instead of resuming a generator for every triangle.
  if (left === right && top === bottom) {
    const bucket = buckets.get(`${left},${top}`);
    if (!bucket) return wide;
    if (!wide.length) return bucket;
  }
  return crossingFaces(index, left, right, top, bottom);
}

export function findFloor(
  chunks: Iterable<CollisionChunk>,
  cache: CollisionCache,
  karstWalk: boolean,
  superseded: IsSuperseded,
  x: number,
  y: number,
  previous: number | undefined,
  karstOnly: boolean,
  descending: boolean,
) {
  const ceiling = previous === undefined ? Infinity : previous + (descending ? 0 : 0.64);
  let best = -Infinity,
    original = -Infinity,
    road = -Infinity,
    coarse = -Infinity,
    blend = -Infinity;
  for (const chunk of chunks) {
    // Ignore distant surfaces before looking up terrain replacements.
    const b = chunk.bounds;
    if (x < b[0] || x > b[3] || y < b[1] || y > b[4] || b[2] > ceiling) continue;
    const { mesh } = chunk;
    if (mesh.visualOnly) continue;
    const native = mesh.kind === "collision";
    const roadMesh = mesh.kind === "road";
    const karstFloor =
      karstWalk && !mesh.collision && mesh.normals && mesh.id.startsWith("lo_slv_01_karst_tunnel_");
    if (karstOnly && !karstFloor && !native) continue;
    if (mesh.kind !== "terrain" && !roadMesh && !mesh.collision && !karstFloor) continue;
    const lowerDetail = superseded(mesh);
    if (lowerDetail && karstWalk) continue;
    let highest = native ? original : roadMesh ? road : lowerDetail ? coarse : best;
    for (const face of collisionFaces(cache, chunk, x, y)) {
      if (
        karstFloor &&
        Math.min(
          mesh.normals![face.a * 3 + 2],
          mesh.normals![face.b * 3 + 2],
          mesh.normals![face.c * 3 + 2],
        ) <
          0.6 * 32767
      )
        continue;
      const [x0, y0, z0, x1, y1, z1] = face.bounds;
      if (
        (face.groundBlend && karstWalk) ||
        x < x0 ||
        x > x1 ||
        y < y0 ||
        y > y1 ||
        z0 > ceiling ||
        z1 <= (face.groundBlend ? blend : highest)
      )
        continue;
      const height = faceHeight(chunk, face, x, y, true);
      if (height === null || height > ceiling) continue;
      if (face.groundBlend) blend = Math.max(blend, height);
      else highest = Math.max(highest, height);
    }
    if (native) original = highest;
    else if (roadMesh) road = highest;
    else if (lowerDetail) coarse = highest;
    else best = highest;
  }
  const underlay = Number.isFinite(coarse) ? coarse : Number.isFinite(blend) ? blend : null;
  if (descending) {
    const landing = Math.max(original, road, best);
    return Number.isFinite(landing) ? landing : underlay;
  }
  if (Number.isFinite(original) && (previous === undefined || original >= previous - 0.8)) {
    // A lower collision surface can be exposed through a gap at a deck edge.
    // Keep the nearby authored deck when it continues the current road level.
    if (
      !karstWalk &&
      previous !== undefined &&
      road - original > 0.15 &&
      Math.abs(road - previous) < Math.abs(original - previous)
    )
      return road;
    return original;
  }
  const fallback = Math.max(best, road);
  return Number.isFinite(fallback) ? fallback : underlay;
}

function faceHeight(chunk: CollisionChunk, face: Face, x: number, y: number, walkable = false) {
  const [ax, ay, az] = collisionVertex(chunk, face.a),
    [bx, by, bz] = collisionVertex(chunk, face.b),
    [cx, cy, cz] = collisionVertex(chunk, face.c);
  const ux = bx - ax,
    uy = by - ay,
    vx = cx - ax,
    vy = cy - ay,
    det = ux * vy - uy * vx;
  if (Math.abs(det) < 1e-6) return null;
  const u = ((x - ax) * vy - (y - ay) * vx) / det,
    v = (ux * (y - ay) - uy * (x - ax)) / det;
  if (u < -0.001 || v < -0.001 || u + v > 1.001) return null;
  const dz1 = bz - az,
    dz2 = cz - az;
  if (
    walkable &&
    Math.hypot(dz1 * vy - dz2 * uy, ux * dz2 - vx * dz1) > Math.abs(det) * maximumWalkSlope
  )
    return null;
  return az + u * dz1 + v * dz2;
}

export function ceiling(
  chunks: Iterable<CollisionChunk>,
  cache: CollisionCache,
  superseded: IsSuperseded,
  x: number,
  y: number,
  from: number,
  to: number,
) {
  let lowest = Infinity;
  for (const chunk of chunks) {
    const b = chunk.bounds;
    if (x < b[0] || x > b[3] || y < b[1] || y > b[4] || b[2] > to || b[5] < from) continue;
    const { mesh } = chunk;
    if (mesh.visualOnly) continue;
    if (
      !mesh.collision &&
      mesh.kind !== "structure" &&
      mesh.kind !== "road" &&
      mesh.kind !== "terrain"
    )
      continue;
    if (superseded(mesh)) continue;
    for (const face of collisionFaces(cache, chunk, x, y)) {
      if (face.groundBlend) continue;
      const [fx0, fy0, fz0, fx1, fy1, fz1] = face.bounds;
      if (x < fx0 || x > fx1 || y < fy0 || y > fy1 || fz0 > to || fz1 < from || fz0 >= lowest)
        continue;
      const height = faceHeight(chunk, face, x, y);
      if (height !== null && height >= from && height <= to && height < lowest) lowest = height;
    }
  }
  return Number.isFinite(lowest) ? lowest : null;
}

export function blocked(
  chunks: ReadonlyMap<string, CollisionChunk>,
  cache: CollisionCache,
  karstWalk: boolean,
  x: number,
  y: number,
  nx: number,
  ny: number,
  z: number,
) {
  const dx = nx - x,
    dy = ny - y;
  const left = Math.min(x, nx);
  const right = Math.max(x, nx);
  const bottom = Math.min(y, ny);
  const top = Math.max(y, ny);
  const low = z + 0.35;
  const high = z + 1.4;
  const outside = (b: Bounds) =>
    right < b[0] || left > b[3] || top < b[1] || bottom > b[4] || high < b[2] || low > b[5];
  const authored =
    karstWalk &&
    [...chunks.values()].some(
      ({ mesh, bounds: [x0, y0, z0, x1, y1, z1] }) =>
        mesh.kind === "collision" &&
        left >= x0 &&
        right <= x1 &&
        bottom >= y0 &&
        top <= y1 &&
        z + 0.64 >= z0 &&
        z - 0.8 <= z1,
    );
  for (const chunk of chunks.values()) {
    if (outside(chunk.bounds)) continue;
    if (chunk.mesh.kind !== "structure" && chunk.mesh.kind !== "collision") continue;
    if (authored && chunk.mesh.id.startsWith("lo_slv_01_karst_tunnel_")) continue;
    for (const face of collisionFaces(cache, chunk, left, bottom, right, top)) {
      if (outside(face.bounds)) continue;
      const [ax, ay, az] = collisionVertex(chunk, face.a),
        [bx, by, bz] = collisionVertex(chunk, face.b),
        [cx, cy, cz] = collisionVertex(chunk, face.c);
      const edges = [
        [bx - ax, by - ay, bz - az],
        [cx - ax, cy - ay, cz - az],
      ];
      const [u, v] = edges;
      const cross = [dy * v[2], -dx * v[2], dx * v[1] - dy * v[0]];
      const det = u[0] * cross[0] + u[1] * cross[1] + u[2] * cross[2];
      if (Math.abs(det) < 1e-7) continue;
      const s = x - ax,
        t = y - ay;
      for (const base of [0.45, 1.35]) {
        const w = z + base - az;
        const a = (s * cross[0] + t * cross[1] + w * cross[2]) / det;
        if (a < 0 || a > 1) continue;
        const q = [t * u[2] - w * u[1], w * u[0] - s * u[2], s * u[1] - t * u[0]];
        const b = (dx * q[0] + dy * q[1]) / det;
        const at = (v[0] * q[0] + v[1] * q[1] + v[2] * q[2]) / det;
        if (b >= 0 && a + b <= 1 && at >= 0 && at <= 1) return true;
      }
    }
  }
  return false;
}
