import type { Bounds } from "../../map/native-spatial";
import type { InstanceTile } from "../assets/street-mesh";
import { streetDistance, type StreetStreamView } from "../streaming/street-priority";
import { streetWebgpuCanopyResidency } from "../webgpu/street-webgpu-constants";
import type { Chunk, InstanceRange } from "./street-world-types";

type Eye = StreetStreamView["eye"];
const radius = streetWebgpuCanopyResidency.detailRangeMeters;
const neighborhoods = new WeakMap<
  InstanceTile[],
  { x: number; y: number; z: number; tiles: InstanceTile[] }
>();

// A packed atlas can span the whole map. While the eye stays within one
// detail radius of the anchor on each axis, every tile that could need
// detail intersects the box of twice that radius around the anchor.
function nearbyTiles(tiles: InstanceTile[], [x, y, z]: Eye) {
  if (tiles.length === 1) return tiles;
  const cached = neighborhoods.get(tiles);
  if (
    cached &&
    Math.abs(x - cached.x) <= radius &&
    Math.abs(y - cached.y) <= radius &&
    Math.abs(z - cached.z) <= radius
  )
    return cached.tiles;

  const candidates: InstanceTile[] = [];
  const extent = 2 * radius;
  for (const tile of tiles) {
    const b = tile.bounds;
    if (
      b[0] <= x + extent &&
      b[3] >= x - extent &&
      b[1] <= y + extent &&
      b[4] >= y - extent &&
      b[2] <= z + extent &&
      b[5] >= z - extent
    )
      candidates.push(tile);
  }
  neighborhoods.set(tiles, { x, y, z, tiles: candidates });
  return candidates;
}

export function hasStreetCanopyDetail(
  chunk: Pick<Chunk, "bounds" | "tiles" | "fullTileRange">,
  ranges: readonly InstanceRange[] | undefined,
  eye: Eye,
  projected: (bounds: Bounds) => boolean,
) {
  const { tiles, fullTileRange } = chunk;
  if (!tiles?.length)
    return streetDistance(chunk.bounds, eye) < radius ** 2 && projected(chunk.bounds);
  if (
    ranges?.length === 0 ||
    (fullTileRange && streetDistance(fullTileRange.bounds, eye) >= radius ** 2)
  )
    return false;

  // Distance, projection and replacement ranges all follow the current
  // frame. Test range overlap only for the few tiles near the camera.
  for (const { first, count, bounds } of nearbyTiles(tiles, eye)) {
    if (streetDistance(bounds, eye) >= radius ** 2 || !projected(bounds)) continue;
    if (!ranges) return true;
    for (const range of ranges) {
      if (first < range.first + range.count && range.first < first + count) return true;
    }
  }
  return false;
}
