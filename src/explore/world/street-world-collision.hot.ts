import type { Bounds } from "../../map/native-spatial";
import type { StreetChunk } from "../assets/street-mesh-types";
import { maximumWalkSlope } from "../../map/walk-surface";
import { streetCollisionWindow } from "./street-grid";
import type { StreetWorld } from "./street-world";

type CollisionChunk = { mesh: StreetChunk; bounds: Bounds };
type IsSuperseded = (mesh: StreetChunk) => boolean;
type Face = { a: number; b: number; c: number; bounds: Bounds; groundBlend?: boolean };
type Window<T> = { left: number; bottom: number; right: number; top: number; items: T[] };
type Neighborhood = Window<CollisionChunk> & { floors: CollisionChunk[] };

function karstSurface(mesh: StreetChunk) {
  return !mesh.collision && mesh.normals && mesh.id.startsWith("lo_slv_01_karst_tunnel_");
}

export function collisionVertex(chunk: CollisionChunk, index: number) {
  const collision = chunk.mesh.collision;
  const vertices = collision?.vertices ?? chunk.mesh.vertices,
    at = index * (collision ? 3 : 4);
  return [vertices[at], vertices[at + 1], vertices[at + 2]] as const;
}

function contains(area: Window<unknown>, left: number, bottom: number, right: number, top: number) {
  return area.left <= left && area.right >= right && area.bottom <= bottom && area.top >= top;
}

function windowAround<T>(
  left: number,
  bottom: number,
  right: number,
  top: number,
  padding: number,
): Window<T> {
  return {
    left: left - padding,
    bottom: bottom - padding,
    right: right + padding,
    top: top + padding,
    items: [],
  };
}

export class StreetCollisionCache {
  private readonly meshes = new Map<CollisionChunk, Window<Face>>();
  private neighborhood?: Neighborhood;
  private revision?: number;

  delete(chunk: CollisionChunk) {
    this.meshes.delete(chunk);
    this.neighborhood = undefined;
  }

  // Seam checks probe several points on both sides of a single step.
  // Height, LOD and surface ownership can still change per probe.
  nearby(
    world: Pick<StreetWorld, "chunks" | "chunkRevision">,
    x: number,
    y: number,
    nx = x,
    ny = y,
  ) {
    const left = Math.min(x, nx),
      right = Math.max(x, nx);
    const bottom = Math.min(y, ny),
      top = Math.max(y, ny);
    const cached = this.neighborhood;
    if (
      cached &&
      this.revision === world.chunkRevision &&
      contains(cached, left, bottom, right, top)
    )
      return cached;
    const area = windowAround<CollisionChunk>(
      left,
      bottom,
      right,
      top,
      streetCollisionWindow.chunkPaddingMeters,
    );
    const floors: CollisionChunk[] = [];
    for (const chunk of world.chunks.values()) {
      const b = chunk.bounds;
      if (area.left > b[3] || area.right < b[0] || area.bottom > b[4] || area.top < b[1]) continue;
      area.items.push(chunk);
      // A garage can overlap thousands of props. Only ground and explicit
      // collision sources can support a step. Keep walls for the swept tests.
      const { mesh } = chunk;
      if (mesh.kind === "terrain" || mesh.kind === "road" || mesh.collision || karstSurface(mesh))
        floors.push(chunk);
    }
    this.neighborhood = { ...area, floors };
    this.revision = world.chunkRevision;
    return this.neighborhood;
  }

  faces(chunk: CollisionChunk, left: number, bottom: number, right = left, top = bottom) {
    const cached = this.meshes.get(chunk);
    if (cached && contains(cached, left, bottom, right, top)) return cached.items;
    const area = windowAround<Face>(
      left,
      bottom,
      right,
      top,
      streetCollisionWindow.facePaddingMeters,
    );
    const { mesh } = chunk;
    const { vertices, indices } = mesh.collision ?? mesh;
    const stride = mesh.collision ? 3 : 4;
    const spans = mesh.collision ? [] : (mesh.appearance?.spans ?? []);
    // A first jump can touch hundreds of thousands of triangles. Read the
    // original arrays and allocate faces only for the player's surroundings.
    // A large triangle crossing the whole window still participates.
    let spanIndex = 0;
    for (let i = 0; i < indices.length; i += 3) {
      while (spanIndex < spans.length && i >= spans[spanIndex].first + spans[spanIndex].count)
        spanIndex++;
      const span = spans[spanIndex];
      if (span?.water || (span?.overlay && !span.groundBlend)) continue;
      const a = indices[i],
        b = indices[i + 1],
        c = indices[i + 2];
      const u = a * stride,
        v = b * stride,
        w = c * stride;
      const x0 = Math.min(vertices[u], vertices[v], vertices[w]);
      const x1 = Math.max(vertices[u], vertices[v], vertices[w]);
      if (x0 > area.right || x1 < area.left) continue;
      const y0 = Math.min(vertices[u + 1], vertices[v + 1], vertices[w + 1]);
      const y1 = Math.max(vertices[u + 1], vertices[v + 1], vertices[w + 1]);
      if (y0 > area.top || y1 < area.bottom) continue;
      const z0 = Math.min(vertices[u + 2], vertices[v + 2], vertices[w + 2]);
      const z1 = Math.max(vertices[u + 2], vertices[v + 2], vertices[w + 2]);
      area.items.push({
        a,
        b,
        c,
        bounds: [x0, y0, z0, x1, y1, z1],
        groundBlend: span?.groundBlend,
      });
    }
    if (!cached && this.meshes.size >= streetCollisionWindow.cachedMeshes)
      this.meshes.delete(this.meshes.keys().next().value!);
    this.meshes.set(chunk, area);
    return area.items;
  }
}

export function findFloor(
  chunks: Iterable<CollisionChunk>,
  cache: StreetCollisionCache,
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
    const karstFloor = karstWalk && karstSurface(mesh);
    if (karstOnly && !karstFloor && !native) continue;
    if (mesh.kind !== "terrain" && !roadMesh && !mesh.collision && !karstFloor) continue;
    const lowerDetail = superseded(mesh);
    if (lowerDetail && karstWalk) continue;
    let highest = native ? original : roadMesh ? road : lowerDetail ? coarse : best;
    for (const face of cache.faces(chunk, x, y)) {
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
      const bounds = face.bounds;
      if (
        (face.groundBlend && karstWalk) ||
        x < bounds[0] ||
        x > bounds[3] ||
        y < bounds[1] ||
        y > bounds[4] ||
        bounds[2] > ceiling ||
        bounds[5] <= (face.groundBlend ? blend : highest)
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
  cache: StreetCollisionCache,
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
    for (const face of cache.faces(chunk, x, y)) {
      if (face.groundBlend) continue;
      const bounds = face.bounds;
      if (
        x < bounds[0] ||
        x > bounds[3] ||
        y < bounds[1] ||
        y > bounds[4] ||
        bounds[2] > to ||
        bounds[5] < from ||
        bounds[2] >= lowest
      )
        continue;
      const height = faceHeight(chunk, face, x, y);
      if (height !== null && height >= from && height <= to && height < lowest) lowest = height;
    }
  }
  return Number.isFinite(lowest) ? lowest : null;
}

export function blocked(
  chunks: readonly CollisionChunk[],
  cache: StreetCollisionCache,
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
    chunks.some(
      ({ mesh, bounds: [x0, y0, z0, x1, y1, z1] }) =>
        mesh.kind === "collision" &&
        left >= x0 &&
        right <= x1 &&
        bottom >= y0 &&
        top <= y1 &&
        z + 0.64 >= z0 &&
        z - 0.8 <= z1,
    );
  for (const chunk of chunks) {
    if (outside(chunk.bounds)) continue;
    if (chunk.mesh.kind !== "structure" && chunk.mesh.kind !== "collision") continue;
    if (authored && chunk.mesh.id.startsWith("lo_slv_01_karst_tunnel_")) continue;
    for (const face of cache.faces(chunk, left, bottom, right, top)) {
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
