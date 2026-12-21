import { streetFlightPreview, streetGeometryStreaming } from "./street-streaming-constants";
import {
  streetPipelineClock,
  streetWorkerActivityTrace,
} from "../inspection/street-pipeline-trace";
import {
  streetProjectedPixels,
  streetHorizon,
  streetRegionSize,
  type StreetStreamView,
} from "./street-priority";
import type { Archive } from "../../archives/archive.disk";
import { emptyBounds, type Bounds } from "../../map/native-spatial";
import { bridgeDeckProxy, bridgeHorizon } from "../world/street-lod";
import { streetSignFontId } from "../materials/street-sign-font";
import type { StreetAsset, Vec3, StreetChunk } from "../assets/street-mesh-types";
import {
  instanceCellSize,
  instanceOrigin,
  propDrawDistance,
  loadPlacedBatch,
  placementTable,
  loadPlacedShape,
  sharedShapeTint,
  sharedPlacementLayer,
  loadStreetAsset,
} from "../assets/street-mesh-placements";
import { indexedDrawableBlocks } from "../assets/street-drawable-resource.disk";
import { placedVertex } from "../assets/street-drawable-vertices";

export const structureRadius = streetGeometryStreaming.structureRadius,
  foliageRadius = 180;
const propDetailRadius = 160;

export function streetFlightDistrict(asset: StreetAsset) {
  return (
    asset.kind === "skyline" && (asset.placementLod?.level ?? 0) > streetFlightPreview.firstLevel
  );
}

// The full catalog only covers placement anchors inside its query circle.
// A flight preview can already have resolved districts outside that circle
// whose buildings reach well inside it. Only carry the non-overlapping ring.
export function streetWideCatalog(
  point: readonly [number, number],
  radius: number,
  nearby: StreetAsset[],
  wide: StreetAsset[],
) {
  const ring = nearby.filter((asset) => {
    if (!streetFlightDistrict(asset) || !asset.placement) return false;
    const [x, y] = asset.placement.position;
    const distance = Math.hypot(x - point[0], y - point[1]);
    return distance > radius && distance <= streetFlightPreview.districtRadius;
  });
  return ring.length ? wide.concat(ring) : wide;
}

export function nearbyStructures(
  x: number,
  y: number,
  additional: StreetAsset[],
  withMaterials: boolean,
  flight = false,
) {
  const nearby: { asset: StreetAsset; distance: number }[] = [];
  const seen = new Set<string>();
  const placements = new Set<string>();
  const regionX = Math.floor(x / streetRegionSize) * streetRegionSize,
    regionY = Math.floor(y / streetRegionSize) * streetRegionSize;
  const add = (asset: StreetAsset) => {
    const identity = `${asset.instance[0]}:${asset.at}`;
    if (seen.has(identity)) return;
    const foliage = asset.kind === "foliage";
    if (foliage && !withMaterials) return;
    const grouped = foliage || (asset.kind === "prop" && !asset.batchStreams);
    if (asset.kind === "prop" && !asset.batchStreams) {
      const [px, py] = asset.center;
      const distance = Math.hypot(
        Math.max(regionX - px, px - regionX - streetRegionSize, 0),
        Math.max(regionY - py, py - regionY - streetRegionSize, 0),
      );
      if (distance > propDrawDistance(asset) + 24) return;
    }
    const bridge = bridgeDeckProxy(asset.name);
    const bounds = grouped
      ? undefined
      : (asset.coverage ?? (bridge ? structureBounds(asset) : undefined));
    const [left, bottom] = grouped ? instanceOrigin(asset) : (bounds ?? asset.center);
    const right = bounds?.[3] ?? left + (grouped ? instanceCellSize : 0);
    const top = bounds?.[4] ?? bottom + (grouped ? instanceCellSize : 0);
    const distance = Math.hypot(Math.max(0, left - x, x - right), Math.max(0, bottom - y, y - top));
    const district = flight && streetFlightDistrict(asset);
    const radius =
      foliage || asset.batchStreams
        ? foliageRadius
        : bridge
          ? bridgeHorizon
          : district
            ? streetFlightPreview.districtRadius
            : structureRadius;
    if (distance <= radius) {
      seen.add(identity);
      if (asset.indexed && asset.placement && !asset.batchStreams) {
        const { position, rotation, scale } = asset.placement;
        const signature = [
          asset.streams[0][0],
          asset.hash,
          ...position,
          ...rotation,
          ...scale,
        ].join(",");
        if (placements.has(signature)) return;
        placements.add(signature);
      }
      nearby.push({ asset, distance });
    }
  };
  for (const asset of additional) add(asset);
  nearby.sort((a, b) => a.distance - b.distance);
  return nearby;
}

export function signVariant(asset: StreetAsset) {
  const label = asset.placement?.signLabel;
  return label?.font === streetSignFontId ? `:sign:${JSON.stringify(label)}` : "";
}

export function structureBatches(
  structures: ReturnType<typeof nearbyStructures>,
  x: number,
  y: number,
  cached: Set<string>,
  view?: StreetStreamView,
) {
  const batches = new Map<string, StreetAsset[]>();
  for (const { asset } of structures) {
    const id =
      asset.kind === "foliage" || (asset.kind === "prop" && !asset.batchStreams)
        ? `${asset.kind}:${asset.name}:${asset.streams[0][0].toString(16)}:${instanceOrigin(asset).slice(0, 2).join(",")}` +
          (asset.kind === "prop"
            ? `:${asset.geometryDescriptor ?? "default"}${signVariant(asset)}`
            : "")
        : (asset.id ?? asset.name);
    const batch = batches.get(id);
    if (batch) batch.push(asset);
    else batches.set(id, [asset]);
  }
  return [...batches].map(([id, assets]): [string, StreetAsset[]] => {
    const descriptor = assets[0].distantDescriptor;
    if (
      descriptor === undefined ||
      assets.some((asset) => {
        const bounds = structureBounds(asset);
        if (view && bounds)
          return (
            streetProjectedPixels(bounds, view) >=
            (cached.has(id)
              ? streetGeometryStreaming.residentDetailPixels
              : streetGeometryStreaming.detailPixels)
          );
        const [left, bottom] = bounds ?? asset.center;
        const right = bounds?.[3] ?? left,
          top = bounds?.[4] ?? bottom;
        return (
          Math.hypot(Math.max(0, left - x, x - right), Math.max(0, bottom - y, y - top)) <=
          (cached.has(id) ? propDetailRadius + 32 : propDetailRadius)
        );
      })
    )
      return [id, assets];
    const [first, ...rest] = assets;
    return [`${id}:lod`, [{ ...first, geometryDescriptor: descriptor }, ...rest]];
  });
}

export function streetForegroundBatches(
  assets: StreetAsset[],
  [x, y]: readonly [number, number],
  withMaterials: boolean,
  view: StreetStreamView,
) {
  return structureBatches(nearbyStructures(x, y, assets, withMaterials), x, y, new Set(), view);
}

export async function loadStreetForeground(
  archive: Archive,
  id: string,
  assets: StreetAsset[],
  withMaterials: boolean,
) {
  const [asset] = assets;
  const mesh =
    asset.kind === "prop"
      ? await loadPlacedBatch(
          id,
          assets,
          (range) => placementTable(archive, range, asset.indexed),
          loadPlacedShape(
            asset,
            await indexedDrawableBlocks(archive, asset),
            withMaterials,
            sharedShapeTint(assets),
            undefined,
            sharedPlacementLayer(assets),
          ),
        )
      : await loadStreetAsset(archive, asset, withMaterials);
  mesh.foregroundPreview = true;
  mesh.visualOnly = true;
  recordStreetGeometryReady(mesh);
  return mesh;
}

export type StreetGeometryPhase = "base" | "detail" | "planning" | "remaining";

export function structureBounds(asset: StreetAsset): Bounds | undefined {
  if (asset.coverage?.length === 6 && asset.coverage.every(Number.isFinite))
    return asset.coverage as Bounds;
  const { placement, localBounds } = asset;
  if (!placement || !localBounds) return;
  const transform = placedVertex(placement, [0, 0, 0]),
    bounds = emptyBounds();
  for (let corner = 0; corner < 8; corner++) {
    const point = transform(
      localBounds[corner & 1 ? 3 : 0],
      localBounds[corner & 2 ? 4 : 1],
      localBounds[corner & 4 ? 5 : 2],
    );
    for (let axis = 0; axis < 3; axis++) {
      bounds[axis] = Math.min(bounds[axis], point[axis]);
      bounds[axis + 3] = Math.max(bounds[axis + 3], point[axis]);
    }
  }
  return bounds;
}

export function cachedMeshBytes(mesh: StreetChunk) {
  const palettes = new Set(
    mesh.appearance?.spans.flatMap((span) =>
      [span.propLayers?.palette, span.instancePalette?.palette].filter(
        (palette) => palette !== undefined,
      ),
    ),
  );
  return (
    mesh.vertices.byteLength +
    mesh.indices.byteLength +
    (mesh.appearance?.uv.byteLength ?? 0) +
    (mesh.inlandWater?.uv?.byteLength ?? 0) +
    (mesh.normals?.byteLength ?? 0) +
    (mesh.packedNormals?.byteLength ?? 0) +
    (mesh.terrainColors?.byteLength ?? 0) +
    (mesh.terrainTintUV?.byteLength ?? 0) +
    (mesh.terrainTangents?.byteLength ?? 0) +
    (mesh.terrainSecondaryTangents?.byteLength ?? 0) +
    (mesh.terrainControls?.byteLength ?? 0) +
    (mesh.road?.uv.byteLength ?? 0) +
    (mesh.road?.weights.byteLength ?? 0) +
    (mesh.decalOpacity?.byteLength ?? 0) +
    (mesh.decalBlend?.byteLength ?? 0) +
    (mesh.instances?.poses.byteLength ?? 0) +
    (mesh.instances?.ordinals?.byteLength ?? 0) +
    (mesh.instances?.tintSelectors?.byteLength ?? 0) +
    (mesh.instances?.propLayerControls?.byteLength ?? 0) +
    (mesh.instances?.propDirtControls?.byteLength ?? 0) +
    [...palettes].reduce((sum, palette) => sum + palette.byteLength, 0) +
    (mesh.collision?.indices.byteLength ?? 0) +
    (mesh.collision?.vertices.byteLength ?? 0) +
    256
  );
}

let streetGeometryReadyAt: WeakMap<StreetChunk, number> | undefined;

export function recordStreetGeometryReady(mesh: StreetChunk) {
  if (streetWorkerActivityTrace?.enabled)
    (streetGeometryReadyAt ??= new WeakMap()).set(mesh, streetPipelineClock());
}

export function traceStreetGeometryPublication(meshes: readonly StreetChunk[]) {
  const trace = streetWorkerActivityTrace;
  if (!trace?.enabled || !streetGeometryReadyAt) return;
  for (const mesh of meshes) {
    const at = streetGeometryReadyAt.get(mesh);
    if (at === undefined) continue;
    trace("Wait to publish geometry", mesh.id, at)();
    streetGeometryReadyAt.delete(mesh);
  }
}

export async function waitWithStreetGeometryFlush<T>(
  work: Promise<T>,
  nextDeadline: () => number | undefined,
  publish: () => void,
): Promise<T> {
  const expired = Symbol();
  for (let deadline = nextDeadline(); deadline !== undefined; deadline = nextDeadline()) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const expiry = new Promise<typeof expired>((resolve) => {
        timer = setTimeout(() => resolve(expired), Math.max(0, deadline - performance.now()));
      });
      const result = await Promise.race([work, expiry]);
      if (result !== expired) return result;
    } finally {
      clearTimeout(timer);
    }
    // Other region producers can send a batch while this dependency waits.
    // Recheck the live deadline and cancel if the region was superseded.
    const current = nextDeadline();
    if (current !== undefined && current <= performance.now()) {
      publish();
      break;
    }
  }
  return work;
}
