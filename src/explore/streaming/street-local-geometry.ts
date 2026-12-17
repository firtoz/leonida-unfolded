import type { Bounds } from "../../map/native-spatial";
import type { InstanceTile, StreetChunk } from "../assets/street-mesh";
import { dynamicTerrainPrefix } from "../terrain/street-terrain-material";
import {
  streetAffineInstanceLayout,
  streetRigidInstanceLayout,
  streetTileVisibilityLayout,
} from "../world/street-instance-layout";

type Origin = readonly [number, number, number];
export type StreetLocalGeometry = {
  origin: Origin;
  terrainBounds?: (Bounds | undefined)[];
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
