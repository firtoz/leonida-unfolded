import { streetDrawColorRoute } from "../materials/street-material-constants";
import { streetProjection } from "../view/street-destination";
import type { StreetWebgpuPreview } from "../webgpu/street-webgpu-preview";
import { streetWebgpuSelectionBudget } from "../webgpu/street-webgpu-constants";
import { streetTerrainLodEconomy } from "../webgpu/street-webgpu-quality";
import { overviewTerrainTileSize, streetTerrainTileSize } from "./street-grid";
import type { StreetWorld } from "./street-world";
import type { Chunk } from "./street-world-types";

export function distantTerrainMeters(
  preview: Pick<StreetWebgpuPreview, "quality" | "inspection">,
  frameHeight: number,
  fov: number,
) {
  const { quality } = preview;
  if (
    preview.inspection?.active ||
    quality.meshLod === "high" ||
    quality.authoredTerrainDetail ||
    quality.authoredPavementDetail ||
    quality.authoredGroundNormals ||
    quality.terrainLipShadows
  )
    return Infinity;
  return Math.max(
    streetTerrainLodEconomy.minimumMeters,
    quality.distanceQuality?.farMeters ?? 0,
    (frameHeight * streetProjection(fov)) / (2 * streetTerrainLodEconomy.maximumPixelsPerMeter),
  );
}

function coversFootprint(detail: Chunk, base: Chunk, tolerance = 0) {
  // Compare both cell footprints at vertex-buffer precision.
  for (let i = 0; i < 2; i++) {
    if (
      Math.fround(base.bounds[i]) > Math.fround(detail.bounds[i]) + tolerance ||
      Math.fround(base.bounds[i + 3]) < Math.fround(detail.bounds[i + 3]) - tolerance
    )
      return false;
  }
  return true;
}

// A base cell can be installed before it has uploaded any opaque geometry.
// Only shorten the detail range after its replacement actually drew.
export function hasStreetTerrainBase(
  world: Pick<StreetWorld, "cache" | "chunks" | "frame">,
  detail: Chunk,
) {
  const id = detail.mesh.replaces;
  if (!id) return false;
  const base = world.chunks.get(id);
  if (
    !base ||
    base.visibilityKind !== "terrain" ||
    base.mesh.overview ||
    !coversFootprint(detail, base, streetWebgpuSelectionBudget.terrainEdgeToleranceMeters)
  )
    return false;
  const last = world.cache.get(base)?.opaqueCoverageFrame;
  return last !== undefined && last >= world.frame - 1;
}

// A raster tile can stop just short of the nominal 512 m grid line. Require
// the adjacent tile too if the cell extends across that sampled boundary.
export function hasStreetTerrainOverview(
  world: Pick<StreetWorld, "cache" | "chunks" | "frame">,
  chunk: Chunk,
) {
  const { mesh, bounds } = chunk;
  if (mesh.overview || mesh.visualOnly || mesh.indexedTerrain || mesh.kind !== "terrain")
    return false;
  const [x, y] = mesh.origin;
  const cell = `${x / streetTerrainTileSize},${y / streetTerrainTileSize}`;
  if (mesh.id !== cell && mesh.id !== cell + ":detail") return false;
  const col = Math.floor(x / overviewTerrainTileSize);
  const row = Math.floor(y / overviewTerrainTileSize);
  const tile = world.chunks.get(`overview:${col},${row}`);
  if (!tile?.mesh.overview) return false;
  const box = tile.bounds;
  const tolerance = streetWebgpuSelectionBudget.terrainEdgeToleranceMeters;
  const left = col - Number(bounds[0] < box[0] - tolerance);
  const bottom = row - Number(bounds[1] < box[1] - tolerance);
  const right = col + Number(bounds[3] > box[3] + tolerance);
  const top = row + Number(bounds[4] > box[4] + tolerance);
  for (let i = left; i <= right; i++) {
    for (let j = bottom; j <= top; j++) {
      const covering = col === i && row === j ? tile : world.chunks.get(`overview:${i},${j}`);
      if (!covering?.mesh.overview) return false;
      const last = world.cache.get(covering)?.overviewDrawFrame;
      if (last === undefined || last < world.frame - 1) return false;
    }
  }
  return true;
}

// Installed chunks own immutable bounds, indices and material spans. A replacement
// on either side gets a new identity, even if the streaming ID is unchanged.
function terrainBaseSpan(detail: Chunk, base: Chunk) {
  const { mesh } = detail;
  if (
    mesh.indexedTerrain ||
    mesh.id !== mesh.replaces + ":detail" ||
    base.mesh.indexedTerrain ||
    base.mesh.kind !== "terrain" ||
    !coversFootprint(detail, base)
  )
    return null;
  const spans = base.mesh.appearance?.spans;
  if (spans?.length !== 1 || base.drawColorRoutes?.[0] !== streetDrawColorRoute.ground) return null;
  const [span] = spans;
  if (
    !span.terrainLodDiffuse ||
    !span.texture ||
    span.first !== 0 ||
    !span.count ||
    span.count !== base.mesh.indices.length ||
    span.overlay ||
    span.water ||
    span.cutout ||
    mesh.appearance?.spans.some((part) => part.water)
  )
    return null;
  return span;
}

export function drawDistantTerrainCell(
  world: Pick<StreetWorld, "cache" | "chunks" | "frame" | "groundTextures" | "loading">,
  preview: Pick<StreetWebgpuPreview, "hasResidentModel" | "drawTerrainLodDiffuse">,
  detail: Chunk,
  fallbackTerrain: ReadonlySet<Chunk>,
  minimumMeters: number,
) {
  const { mesh } = detail;
  if (!mesh.replaces) return false;
  const base = world.chunks.get(mesh.replaces);
  if (!base || !fallbackTerrain.has(base)) return false;
  const resident = world.cache.get(base);
  const previous = world.frame - 1;
  if (!resident || resident.opaqueCoverageFrame !== previous) return false;
  // Keep a small overlap between the outward and inward switches.
  const staying = resident.distantTerrainFrame === previous;
  const limit = minimumMeters + (staying ? 0 : streetTerrainLodEconomy.entryMarginMeters);
  if (
    (!staying && world.loading) ||
    detail.drawDistance < limit * limit ||
    base.drawDistance < limit * limit
  )
    return false;
  let span = detail.distantTerrainBases?.get(base);
  if (span === undefined) {
    span = terrainBaseSpan(detail, base);
    (detail.distantTerrainBases ??= new WeakMap()).set(base, span);
  }
  if (!span?.texture || !span.terrainLodDiffuse) return false;
  const primary = world.groundTextures.get(span.texture);
  const secondary = world.groundTextures.get(span.terrainLodDiffuse.secondary);
  if (!primary || !secondary || !preview.hasResidentModel(base.mesh, [primary, secondary]))
    return false;
  // Use the same depth and coverage rules as the adjacent base cells even
  // when submitting this one early. A declined draw leaves
  // the original detail and its coverage-stencil fallback in their normal order.
  if (
    !preview.drawTerrainLodDiffuse(
      base.mesh,
      0,
      span.count,
      Boolean(span.singleSided),
      "terrainFallback",
      span.terrainLodDiffuse,
      primary,
      secondary,
    )
  )
    return false;
  resident.distantTerrainFrame = world.frame;
  resident.opaqueCoverageFrame = world.frame;
  return true;
}
