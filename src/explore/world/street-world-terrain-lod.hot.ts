import { streetDrawColorRoute } from "../materials/street-material-constants";
import { streetProjection } from "../view/street-destination";
import type { StreetWebgpuPreview } from "../webgpu/street-webgpu-preview";
import { streetTerrainLodEconomy } from "../webgpu/street-webgpu-quality";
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

// Installed chunks own immutable bounds, indices and material spans. A replacement
// on either side gets a new identity, even if the streaming ID is unchanged.
function terrainBaseSpan(detail: Chunk, base: Chunk) {
  const { mesh } = detail;
  if (
    mesh.indexedTerrain ||
    mesh.id !== mesh.replaces + ":detail" ||
    base.mesh.indexedTerrain ||
    base.mesh.kind !== "terrain"
  )
    return null;
  // Compare both cell footprints at vertex-buffer precision.
  for (let i = 0; i < 2; i++) {
    if (
      Math.fround(base.bounds[i]) > Math.fround(detail.bounds[i]) ||
      Math.fround(base.bounds[i + 3]) < Math.fround(detail.bounds[i + 3])
    )
      return null;
  }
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
  // Draw the complete, authored base as opaque terrain. A declined draw leaves
  // the original detail and its coverage-stencil fallback in their normal order.
  if (
    !preview.drawTerrainLodDiffuse(
      base.mesh,
      0,
      span.count,
      Boolean(span.singleSided),
      "terrain",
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
