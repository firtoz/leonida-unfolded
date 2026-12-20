import type { Bounds } from "../../map/native-spatial";
import type { InstanceTile, StreetChunk } from "../assets/street-mesh";
import { dynamicTerrainPrefix } from "../terrain/street-terrain-material";
import { streetSkylineSlope } from "./street-streaming-constants";
import {
  streetAffineInstanceLayout,
  streetRigidInstanceLayout,
  streetTileVisibilityLayout,
} from "../world/street-instance-layout";

type Origin = readonly [number, number, number];
export type StreetLocalGeometry = {
  origin: Origin;
  terrainBounds?: (Bounds | undefined)[];
  skylineSlopes?: { first: number; bounds: Bounds; run: number }[];
};

// The material and shadow selectors use tile objects. Carry their exact
// values in a single transferable buffer over both worker hops.
export function packStreetTiles(tiles: readonly InstanceTile[]) {
  const { stride, first, count } = streetTileVisibilityLayout;
  const data = new Float64Array(tiles.length * stride);
  for (let i = 0; i < tiles.length; i++) {
    const start = i * stride;
    data.set(tiles[i].bounds, start);
    data[start + first] = tiles[i].first;
    data[start + count] = tiles[i].count;
  }
  return data;
}

export function restoreStreetTiles(instances: NonNullable<StreetChunk["instances"]>) {
  const data = instances.tileData;
  if (!data) return;
  const { stride, first, count } = streetTileVisibilityLayout;
  const tiles = new Array<InstanceTile>(data.length / stride);
  for (let i = 0; i < tiles.length; i++) {
    const at = i * stride;
    tiles[i] = {
      first: data[at + first],
      count: data[at + count],
      bounds: [data[at], data[at + 1], data[at + 2], data[at + 3], data[at + 4], data[at + 5]],
    };
  }
  instances.tiles = tiles;
  instances.tileData = undefined;
}

function translate(positions: Float32Array, stride: number, dx: number, dy: number, dz: number) {
  for (let i = 0; i < positions.length; i += stride) {
    positions[i] += dx;
    positions[i + 1] += dy;
    positions[i + 2] += dz;
  }
}

// A draw span and a focus-tree leaf both cover an index interval in the
// same four-float vertex stream. Write into caller-owned storage in either case.
export function writeStreetTriangleBounds(
  vertices: Float32Array,
  indices: Uint16Array | Uint32Array,
  first: number,
  stop: number,
  bounds: Bounds | Float64Array,
  offset = 0,
) {
  let x0 = Infinity,
    y0 = Infinity,
    z0 = Infinity;
  let x1 = -Infinity,
    y1 = -Infinity,
    z1 = -Infinity;
  for (let at = first; at < stop; at++) {
    const v = indices[at] * 4;
    const x = vertices[v],
      y = vertices[v + 1],
      z = vertices[v + 2];
    x0 = Math.min(x0, x);
    y0 = Math.min(y0, y);
    z0 = Math.min(z0, z);
    x1 = Math.max(x1, x);
    y1 = Math.max(y1, y);
    z1 = Math.max(z1, z);
  }
  bounds[offset] = x0;
  bounds[offset + 1] = y0;
  bounds[offset + 2] = z0;
  bounds[offset + 3] = x1;
  bounds[offset + 4] = y1;
  bounds[offset + 5] = z1;
}

// An aggregate can cover kilometres. Keep just the large diagonal faces in
// draw order, so a nearby replacement need never hide the entire district.
function skylineSlopes({ vertices: v, indices }: StreetChunk) {
  let slopes: StreetLocalGeometry["skylineSlopes"];
  for (let first = 0; first + 2 < indices.length; first += 3) {
    const a = indices[first] * 4,
      b = indices[first + 1] * 4,
      c = indices[first + 2] * 4;
    const az = v[a + 2],
      bz = v[b + 2],
      cz = v[c + 2];
    const rise = Math.max(az, bz, cz) - Math.min(az, bz, cz);
    if (rise < streetSkylineSlope.minimumRiseMeters) continue;
    // Project the height change along the steepest direction on the plane.
    // A long vertical wall has horizontal edges but zero horizontal run.
    const ux = v[b] - v[a],
      uy = v[b + 1] - v[a + 1],
      uz = bz - az;
    const vx = v[c] - v[a],
      vy = v[c + 1] - v[a + 1],
      vz = cz - az;
    const horizontal = Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz);
    if (!horizontal) continue;
    const run = (rise * Math.abs(ux * vy - uy * vx)) / horizontal;
    if (!(run >= streetSkylineSlope.minimumRunMeters)) continue;
    const bounds: Bounds = [0, 0, 0, 0, 0, 0];
    writeStreetTriangleBounds(v, indices, first, first + 3, bounds);
    (slopes ??= []).push({ first, bounds, run });
  }
  return slopes;
}

// Positions are transferred exclusively to the renderer. Leave mesh.origin
// and authored metadata intact: texture and tile bounds still use that origin.
export function prepareStreetLocalGeometry(mesh: StreetChunk, origin: Origin): StreetLocalGeometry {
  const previous = mesh.localGeometry;
  const from = previous?.origin ?? mesh.origin;
  const dx = from[0] - origin[0],
    dy = from[1] - origin[1],
    dz = from[2] - origin[2];
  const { instances, vertices, indices, collision } = mesh;
  if (dx || dy || dz) {
    const stride = instances?.affine
      ? streetAffineInstanceLayout.strideFloats
      : instances
        ? streetRigidInstanceLayout.strideFloats
        : 4;
    translate(instances?.poses ?? vertices, stride, dx, dy, dz);
    if (collision) translate(collision.vertices, 3, dx, dy, dz);
  } else if (previous) return previous;

  const local: StreetLocalGeometry = { origin };
  if (
    !instances &&
    mesh.kind === "skyline" &&
    mesh.aggregate &&
    mesh.placementLod &&
    mesh.placementLod.children > 1
  )
    local.skylineSlopes = skylineSlopes(mesh);
  if (instances || mesh.kind !== "terrain" || !mesh.appearance) return local;
  // A projected texture can span multiple materials. Bound only the triangles
  // in this draw, in the exact float coordinates used by the GPU.
  const { spans } = mesh.appearance;
  for (let i = 0; i < spans.length; i++) {
    const span = spans[i];
    if (!span.count || (!span.terrain && !span.texture?.startsWith(dynamicTerrainPrefix))) continue;
    const bounds: Bounds = [0, 0, 0, 0, 0, 0];
    writeStreetTriangleBounds(vertices, indices, span.first, span.first + span.count, bounds);
    (local.terrainBounds ??= [])[i] = bounds;
  }
  return local;
}
