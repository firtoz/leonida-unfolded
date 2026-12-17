import type { Bounds } from "../../map/native-spatial";
import {
  streetDistance,
  streetFocusPriority,
  streetScreenProjector,
  type StreetStreamView,
} from "../streaming/street-priority";
import { streetWebgpuTextureFeedback as plan } from "../webgpu/street-webgpu-constants";
import { StreetWebgpuTextureFeedback } from "../webgpu/street-webgpu-texture-feedback.hot";
import { streetTileVisibilityLayout } from "./street-instance-layout";
import type { StreetWorld } from "./street-world";
import type { Chunk } from "./street-world-types";
import { compareKeys } from "./street-world-visibility.hot";

function compareTextureRank(a: Chunk, b: Chunk) {
  return a.textureRank - b.textureRank || compareKeys(a.mesh.id, b.mesh.id);
}

// Texture requests put every skyline behind nearby geometry, regardless
// of focus. Preserve the shared draw list and input order within ties.
export function streetTextureOrder(
  visible: readonly Chunk[],
  chunkFocus: (chunk: Chunk) => number,
) {
  const ordered: Chunk[] = [],
    skyline: Chunk[] = [];
  for (const chunk of visible) {
    chunk.textureRank = Math.fround(chunkFocus(chunk));
    if (chunk.visibilityKind === "skyline") skyline.push(chunk);
    else ordered.push(chunk);
  }
  ordered.sort(compareTextureRank);
  if (skyline.length) {
    skyline.sort(compareTextureRank);
    for (const chunk of skyline) ordered.push(chunk);
  }
  return ordered;
}

export function streetTexturePriority(
  world: StreetWorld,
  camera: StreetStreamView,
  inView: (bounds: Bounds, horizon: number) => boolean,
  focus: ReturnType<typeof streetFocusPriority>,
  moving: boolean,
) {
  const preview = world.webgpuPreview;
  // A moving plan already prioritises the centre hit. Rank the remaining
  // groups by their enclosing bounds until the full survey after stopping.
  if (moving && preview?.pacedWorker && !preview.inspection?.active && !world.streamingDebug)
    return (chunk: Chunk) => focus(chunk.bounds);
  const feedback =
    moving &&
    preview?.device &&
    !preview.disposed &&
    !preview.pressure?.recovery &&
    !preview.inspection?.active &&
    !world.streamingDebug &&
    world.packedTileCells.size >= plan.minimumCells
      ? (preview.textureFeedback ??= new StreetWebgpuTextureFeedback(preview.device)).begin(camera)
      : undefined;
  // A moving view ranks each tile once. Retain the projection cache for
  // shared chunk and material extents and for stationary replans.
  const cellFocus = streetFocusPriority(camera, streetScreenProjector(camera, true));
  const tileFocus = moving ? cellFocus : focus;
  // A shared cell encloses its tiles in space and on screen. Keep the
  // projected lower bound even for GPU candidates, since it can reject
  // off-axis tiles before loading their individual bounds.
  for (const cell of world.packedTileCells.values()) {
    cell.minimumPriority = inView(cell.bounds, Infinity) ? cellFocus(cell.bounds) : Infinity;
  }

  const tilePriority = (bounds: Bounds, horizon: number, score: number) => {
    const distance = streetDistance(bounds, camera.eye);
    return distance < score && inView(bounds, horizon) ? tileFocus(bounds, distance) : score;
  };
  return (chunk: Chunk) => {
    const tiles = chunk.tiles;
    if (!tiles?.length) return focus(chunk.bounds);
    const cells = chunk.packedTileCells;
    const data = cells && chunk.visibilityTiles;
    // Always reproject the previous winner. Losing it, moving too far, a new
    // group or any increase beyond the certified radius triggers a full scan.
    const previous = cells && chunk.focusTile;
    let score =
      previous && inView(previous.bounds, chunk.horizon) ? tileFocus(previous.bounds) : Infinity;
    const indexed =
      feedback &&
      data &&
      tiles.length >= plan.minimumGroupTiles &&
      data.length === tiles.length * streetTileVisibilityLayout.stride;
    const offset = indexed ? feedback.maskIndex(data, score) : undefined;
    if (feedback && cells && offset !== undefined) {
      for (let first = 0, word = offset; first < tiles.length; first += plan.maskBits, word++) {
        let bits = feedback.masks[word];
        // Retain original order for ties, including the sign bit.
        while (bits) {
          const index = first + plan.maskBits - 1 - Math.clz32(bits & -bits);
          bits &= bits - 1;
          if (cells[index].minimumPriority >= score) continue;
          const tile = tiles[index];
          if (tile === previous) continue;
          const candidate = tilePriority(tile.bounds, chunk.horizon, score);
          if (candidate < score) {
            score = candidate;
            chunk.focusTile = tile;
          }
        }
      }
    } else {
      for (let i = 0; i < tiles.length; i++) {
        if (cells && cells[i].minimumPriority >= score) continue;
        if (tiles[i] === previous) continue;
        const candidate = tilePriority(tiles[i].bounds, chunk.horizon, score);
        if (candidate < score) {
          score = candidate;
          if (cells) chunk.focusTile = tiles[i];
        }
      }
    }
    if (indexed && Number.isFinite(score)) {
      // Compact distant groups rarely have any eliminable tiles. Their
      // ordinary cell checks can cost less than a dense mask traversal.
      const b = chunk.bounds;
      const [x, y, z] = camera.eye;
      const dx = Math.max(x - b[0], b[3] - x);
      const dy = Math.max(y - b[1], b[4] - y);
      const dz = Math.max(z - b[2], b[5] - z);
      if (score < plan.maximumPriorityFraction * (dx * dx + dy * dy + dz * dz))
        feedback.stage(data, score);
    }
    return Number.isFinite(score) ? score : focus(chunk.bounds);
  };
}
