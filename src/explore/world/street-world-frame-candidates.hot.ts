import { streetWebgpuFramePacing } from "../webgpu/street-webgpu-constants";
import { streetSkylineSlope } from "../streaming/street-streaming-constants";
import { streetDrawPass } from "./street-draw-order-constants";
import { streetDistance, streetHorizon, type StreetStreamView } from "../streaming/street-priority";
import type { Chunk, Resident, VisibilityPlan } from "./street-world-types";
import { compareKeys, comparePriority } from "./street-world-visibility.hot";

// Water precedes the overview in stencil order. The time budget can end
// the first batch early, so leave room for land until one batch is resident.
// Keep the order and both upload limits. Seabed meshes are also overviews.
export function streetOpeningWaterLimit(
  visible: readonly Chunk[],
  resident: ReadonlyMap<Chunk, unknown>,
  limit: number,
) {
  if (resident.size >= limit) return limit;
  const reserve = Math.min(streetWebgpuFramePacing.openingTerrainUploads, Math.floor(limit / 2));
  let land = 0;
  for (const chunk of visible) {
    if (land === reserve) break;
    const { mesh } = chunk;
    if (mesh.overview && mesh.id.startsWith("overview:") && !resident.has(chunk)) land++;
  }
  return limit - land;
}

// Only coverage, replacement and parent readiness can change the pass
// of an installed mesh. Leave distance and detail rank to the current view.
export function streetFrameDrawOrder(
  chunk: Chunk,
  lateSkyline: boolean,
  replaced: boolean,
  readyParents: ReadonlySet<Chunk>,
  fallbackTerrain: ReadonlySet<Chunk>,
) {
  const base = chunk.baseDrawPass;
  let pass = base;
  if (base !== streetDrawPass.overview) {
    // A skyline child can itself be waiting for coverage from its district.
    // Sort the outer shell with it by LOD so current coverage can retire it.
    if (lateSkyline || (base === streetDrawPass.skyline && replaced))
      pass = streetDrawPass.lateSkyline;
    else if (base === streetDrawPass.skyline && readyParents.has(chunk))
      pass = streetDrawPass.terrainAndReadyParents;
    else if (base === streetDrawPass.ordinary) {
      if (replaced) pass = streetDrawPass.replaced;
      else if (fallbackTerrain.has(chunk)) pass = streetDrawPass.fallbackTerrain;
    }
  }
  return streetDrawPass.tieCount * pass + chunk.drawTie;
}

// Keep source order for texture priority and matching. Bridge residency can
// change even when a held view reuses the same geometric visibility plan.
export function streetFrameMeshes(
  { visible, bridgeFallbacks }: Pick<VisibilityPlan, "visible" | "bridgeFallbacks">,
  cache: ReadonlyMap<Chunk, Pick<Resident, "viewFrame">>,
  prior: Chunk[] | undefined,
  occluded?: ReadonlySet<Chunk>,
  forReflection?: (chunk: Chunk) => unknown,
) {
  if (!bridgeFallbacks.size && !occluded?.size) return visible;
  let filtered: Chunk[] | undefined;
  for (let i = 0; i < visible.length; i++) {
    const chunk = visible[i];
    if (!occluded?.has(chunk) || forReflection?.(chunk)) {
      const parent = bridgeFallbacks.size && bridgeFallbacks.get(chunk);
      if (!parent || cache.get(parent)?.viewFrame === undefined) {
        filtered?.push(chunk);
        continue;
      }
    }
    filtered ??= visible.slice(0, i);
  }
  if (!filtered) return visible;
  return prior &&
    prior.length === filtered.length &&
    filtered.every((chunk, i) => chunk === prior[i])
    ? prior
    : filtered;
}

// A detailed facade writes no stencil in the air above a terrace. Test
// complete faces in world space instead, even across missing LOD links.
export function coveredSkylineSlopes(
  slopes: NonNullable<Chunk["skylineSlopes"]>,
  buildings: readonly Chunk[],
  cache: ReadonlyMap<Chunk, Pick<Resident, "opaqueCoverageFrame">>,
  frame: number,
) {
  let covered: number[] | undefined;
  const fraction = streetSkylineSlope.minimumBuildingFraction;
  for (const { first, bounds: face, run } of slopes) {
    for (const building of buildings) {
      const b = building.bounds;
      if (
        face[0] < b[0] ||
        face[1] < b[1] ||
        face[2] < b[2] ||
        face[3] > b[3] ||
        face[4] > b[4] ||
        face[5] > b[5] ||
        face[5] - face[2] < fraction * (b[5] - b[2]) ||
        run < fraction * Math.min(b[3] - b[0], b[4] - b[1]) ||
        cache.get(building)?.opaqueCoverageFrame !== frame
      )
        continue;
      (covered ??= []).push(first);
      break;
    }
  }
  return covered;
}

// A finer district can arrive through several incomplete levels at once.
// Follow only unique, selected links, including those with offscreen siblings.
export function streetSkylineBackdrop(
  child: Chunk,
  parents: ReadonlyMap<Chunk, Chunk>,
  cache: ReadonlyMap<Chunk, Pick<Resident, "opaqueCoverageFrame">>,
  previousFrame: number,
  occluded?: ReadonlySet<Chunk>,
) {
  for (let parent = parents.get(child); parent; parent = parents.get(parent))
    if (cache.get(parent)?.opaqueCoverageFrame === previousFrame && !occluded?.has(parent))
      return true;
  return false;
}

// Parent names, bounds and authored atlas keys belong to installed chunks.
// The renderer still checks textures and coverage on every frame.
export function streetSkylineCandidates(
  visible: readonly Chunk[],
  aggregate: ReadonlySet<Chunk>,
  eye: StreetStreamView["eye"],
) {
  const parents: Chunk[] = [];
  const clones: Chunk[] = [];
  const prefabs: Chunk[] = [];
  if (aggregate.size) {
    const names = new Set<string>();
    for (const chunk of visible) {
      if (chunk.prefabTarget) prefabs.push(chunk);
      if (chunk.lodParent) {
        names.add(chunk.lodParent);
        if (chunk.lodClone) clones.push(chunk);
      }
      if (chunk.fallbackAtlasKeys?.length && aggregate.has(chunk)) parents.push(chunk);
    }
    let count = 0;
    for (const parent of parents)
      if (
        names.has(parent.mesh.modelName ?? "") &&
        streetDistance(parent.bounds, eye) < streetHorizon ** 2
      )
        parents[count++] = parent;
    parents.length = count;
    parents.sort(
      (a, b) =>
        comparePriority(streetDistance(a.bounds, eye), streetDistance(b.bounds, eye)) ||
        compareKeys(a.mesh.id, b.mesh.id),
    );
  }
  return { parents, clones, prefabs };
}
