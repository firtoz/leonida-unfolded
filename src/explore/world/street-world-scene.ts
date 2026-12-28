import { streetDrawPass } from "./street-draw-order-constants";
import { prepareStreetTextureDemand } from "../streaming/street-texture-demand";
import { streetAffineInstanceLayout } from "./street-instance-layout";
import { streetDrawColorRoute } from "../materials/street-material-constants";
import type { StreetChunk } from "../assets/street-mesh";
import { emptyBounds, extendBounds, type Bounds } from "../../map/native-spatial";
import { dynamicTerrainPrefix, isBatchSurface } from "../terrain/street-terrain-material";
import {
  packStreetTiles,
  prepareStreetLocalGeometry,
  restoreStreetTiles,
} from "../streaming/street-local-geometry";
import { streetFrustum } from "../streaming/street-priority";
import {
  authoredLodParent,
  prefabTargetName,
  streetLodVariant,
  streetPropLodVariant,
} from "./street-lod";
import { canopyAtlasPrefix, nativeCanopyAtlasPrefix } from "../foliage/street-canopy-atlas";
import type { Chunk } from "./street-world-types";
import { supportsNativeSimpleDecal } from "./street-world-object-spans.hot";
import { samePackedFoliage } from "../foliage/street-packed-foliage-mesh";
import { type StreetWorld } from "./street-world";
import { meshHorizon, nativeMeshFoliage } from "./street-world-render-inputs.hot";
import { streetChunkOwner } from "./street-world-installed-materials.hot";
import { hasStreetTerrainBase } from "./street-world-terrain-lod.hot";
import { visibilityPlacement } from "./street-world-placement";

// Ordinals are authored identifiers, while tiles refer to the sorted pose
// stream. Retain a compact inverse only for a complete one-to-one mapping.
function canopyPosesByOrdinal(ordinals: Uint16Array | undefined, count: number) {
  if (!ordinals || ordinals.length !== count) return;
  const poses = new Uint32Array(count);
  for (let i = 0; i < count; i++) {
    const ordinal = ordinals[i];
    if (ordinal >= count || poses[ordinal]) return;
    poses[ordinal] = i + 1;
  }
  return poses;
}

export interface StreetWorldSceneMethods {
  locate(mesh: StreetChunk): Chunk;
  setNavigation(enabled: boolean): void;
  installNavigation(wanted: string[], meshes: StreetChunk[]): void;
  installInteriors(wanted: string[] | null, meshes: StreetChunk[], complete: boolean): boolean;
  install(
    wanted: string[] | null,
    meshes: StreetChunk[],
    error?: string,
    lane?: "region" | "vegetation" | "interior",
  ): boolean;
  releaseInstalledChunk(chunk: Chunk): void;
  installBridgeLods(links: [string, NonNullable<StreetChunk["placementLod"]>][]): boolean;
}

export const streetWorldScene: StreetWorldSceneMethods & ThisType<StreetWorld> = {
  locate(mesh: StreetChunk): Chunk {
    const [dx, dy, dz] = mesh.origin.map((value, i) => value - this.origin[i]);
    const { bounds, instances } = mesh;
    const geometry = prepareStreetLocalGeometry(mesh, this.origin);
    if (mesh.localGeometry && geometry !== mesh.localGeometry) mesh.localGeometry = geometry;
    // A transfer can arrive after the world origin changed. The coast LOD
    // shares the owner's transform but has an independent vertex buffer.
    if (mesh.coarseCoast)
      mesh.coarseCoast.localGeometry = prepareStreetLocalGeometry(mesh.coarseCoast, this.origin);
    const local = ([x0, y0, z0, x1, y1, z1]: Bounds): Bounds => [
      x0 + dx,
      y0 + dy,
      z0 + dz,
      x1 + dx,
      y1 + dy,
      z1 + dz,
    ];
    let textureBounds: Chunk["textureBounds"],
      sectorPageBounds: Chunk["sectorPageBounds"],
      terrainLayers: Chunk["terrainLayers"],
      groundRoads: Chunk["groundRoads"];
    const spans = mesh.appearance?.spans;
    const spanBounds = !instances
      ? spans?.map((span) => span.textureBounds && local(span.textureBounds))
      : undefined;
    const drawColorRoutes = spans && new Uint8Array(spans.length);
    const ordinaryStructure = mesh.kind === "structure" && !instances;
    const rigidProp = mesh.kind === "prop" && instances && !instances.affine;
    let fallbackAtlasKeys: string[] | undefined;
    for (let index = 0; spans && index < spans.length; index++) {
      const span = spans[index];
      const dynamicPage = span.texture?.startsWith(dynamicTerrainPrefix) ? span.texture : undefined;
      const blendPage = span.terrain?.sectorBlendPage;
      const closePage = span.terrain?.sectorPage;
      const tight = geometry.terrainBounds?.[index];
      const terrainBounds = tight ?? (span.textureBounds && local(span.textureBounds));
      if (tight && spanBounds) spanBounds[index] = tight;
      if (terrainBounds) {
        if (dynamicPage) (textureBounds ??= []).push([dynamicPage, terrainBounds]);
        if (blendPage) (textureBounds ??= []).push([blendPage, terrainBounds]);
        if (closePage) (sectorPageBounds ??= []).push([closePage, terrainBounds]);
      }
      if (span.terrain)
        (terrainLayers ??= []).push({ terrain: span.terrain, bounds: terrainBounds });
      if (span.road?.primaryLayers && span.textureBounds)
        (groundRoads ??= []).push({ road: span.road, bounds: local(span.textureBounds) });
      const ground = span.ground ?? mesh.kind === "terrain";
      if (span.texture) {
        if (mesh.kind === "skyline" && !span.overlay) (fallbackAtlasKeys ??= []).push(span.texture);
        const closePropDecal = span.overlay && rigidProp && supportsNativeSimpleDecal(span);
        drawColorRoutes![index] = span.texture.startsWith(canopyAtlasPrefix)
          ? streetDrawColorRoute.canopy
          : ground
            ? streetDrawColorRoute.ground
            : closePropDecal ||
                (mesh.kind === "foliage" &&
                  !span.overlay &&
                  span.plantSurface &&
                  isBatchSurface(span.plantSurface.spec)) ||
                (ordinaryStructure &&
                  !span.overlay &&
                  (!span.staticLayers || span.staticLayers.authoredProp) &&
                  !span.room)
              ? streetDrawColorRoute.preferredRefinement
              : span.overlay
                ? streetDrawColorRoute.base
                : streetDrawColorRoute.refined;
      }
    }
    const tiles = instances?.tiles?.map((tile) => ({ ...tile, bounds: local(tile.bounds) }));
    // Walk a contiguous list during culling. Keep the original tile objects
    // for the independent texture, shadow, and placement queries.
    const visibilityTiles = tiles && packStreetTiles(tiles);
    let fullTileRange: Chunk["fullTileRange"];
    if (tiles && tiles.length > 1 && (mesh.kind !== "prop" || instances?.affine)) {
      const bounds = emptyBounds();
      const first = tiles[0].first;
      let next = first;
      let index = 0;
      for (; index < tiles.length; index++) {
        const tile = tiles[index];
        if (tile.first !== next) break;
        extendBounds(bounds, tile.bounds);
        next += tile.count;
      }
      if (index === tiles.length) {
        fullTileRange = { bounds, ranges: [{ first, count: next - first }] };
      }
    }
    // Only independent packed cards can skip the painter. Parent cards keep
    // their usual texture, crop and fade decisions before submitting tiles.
    const card = spans?.length === 1 ? spans[0] : undefined;
    const tiledCard =
      fullTileRange &&
      instances?.affine &&
      fullTileRange.ranges[0].first === 0 &&
      fullTileRange.ranges[0].count ===
        instances.poses.length / streetAffineInstanceLayout.strideFloats &&
      mesh.kind === "foliage" &&
      mesh.vegetation !== undefined &&
      !mesh.placementLod &&
      !mesh.overview &&
      !mesh.aggregate &&
      !mesh.plantLevels &&
      !mesh.interior &&
      !mesh.replaces &&
      card?.texture?.startsWith(nativeCanopyAtlasPrefix) &&
      card.count > 0 &&
      card.cutout &&
      Object.keys(card).every(
        (key) => key === "first" || key === "count" || key === "texture" || key === "cutout",
      )
        ? {
            texture: card.texture,
            first: card.first,
            count: card.count,
            instances: fullTileRange.ranges[0].count,
            witness: 0,
          }
        : undefined;
    const packedCanopy =
      mesh.packedSlodCenter &&
      mesh.vegetationFadeStart === undefined &&
      !mesh.vegetationLod &&
      !mesh.cropCanopy &&
      !mesh.packedPlantFade
        ? tiledCard
        : undefined;
    const parentCanopy =
      tiledCard &&
      !mesh.packedSlodCenter &&
      mesh.vegetationLod?.fallback &&
      !mesh.vegetationLod.parent
        ? {
            instances: tiledCard.instances,
            witness: 0,
            poseByOrdinal: canopyPosesByOrdinal(instances?.ordinals, tiledCard.instances),
          }
        : undefined;
    const foliage =
      mesh.kind === "foliage" ||
      mesh.vegetation !== undefined ||
      mesh.modelName?.startsWith("veg_");
    const placedFoliage =
      !mesh.vegetationLod &&
      !mesh.interior &&
      ((mesh.kind === "foliage" && instances && !instances.affine) ||
        (ordinaryStructure && mesh.modelName?.startsWith("veg_")));
    return {
      mesh,
      // Candidate tests touch every installed kind, including meshes with
      // otherwise unrelated material or geometry layouts.
      visibilityKind: mesh.kind,
      interior: mesh.interior,
      visibilityCell: undefined,
      bounds: local(bounds),
      skylineSlopes: geometry.skylineSlopes,
      rigidProp: Boolean(rigidProp),
      prefabTarget: rigidProp ? prefabTargetName(mesh.id, mesh.modelName) : undefined,
      nativeFoliage: nativeMeshFoliage(mesh),
      nativeCanopyTexture:
        mesh.kind === "foliage" &&
        instances?.affine &&
        card?.texture?.startsWith(nativeCanopyAtlasPrefix)
          ? card.texture
          : undefined,
      // Check immutable span eligibility here. The painter still verifies
      // clipping, lighting, the active pass and material residency each frame.
      staticObject:
        (ordinaryStructure || (mesh.kind === "prop" && !instances?.affine)) &&
        !mesh.interior &&
        !mesh.roller &&
        !mesh.vegetationLod &&
        !mesh.packedSlodCenter &&
        mesh.vegetation === undefined,
      placedFoliageName: placedFoliage ? mesh.modelName : undefined,
      // Explicit vegetation radii can shrink as well as grow. Other models
      // can only extend their authored horizon with a higher detail setting.
      rangeScale: foliage
        ? mesh.vegetationLod?.fallback
          ? undefined
          : mesh.vegetation === undefined
            ? "foliage"
            : "vegetation"
        : mesh.kind === "structure" || mesh.kind === "prop"
          ? "mesh"
          : undefined,
      visibilityPass: 0,
      horizon: meshHorizon(mesh),
      visibilityPlacement: visibilityPlacement(mesh),
      tiles,
      focusTile: undefined,
      visibilityTiles,
      fullTileRange,
      packedCanopy,
      parentCanopy,
      textureBounds,
      sectorPageBounds,
      terrainLayers,
      groundRoads,
      textureDemand: mesh.textureDemand ?? prepareStreetTextureDemand(mesh),
      drawColorRoutes,
      fallbackAtlasKeys,
      lodClone: mesh.modelName && /_lod_cln$/i.test(mesh.modelName) ? true : undefined,
      baseDrawPass: mesh.overview
        ? streetDrawPass.overview
        : mesh.kind === "skyline"
          ? streetDrawPass.skyline
          : mesh.indexedTerrain
            ? mesh.replaces
              ? streetDrawPass.replacementTerrain
              : streetDrawPass.terrainAndReadyParents
            : streetDrawPass.ordinary,
      drawTie: 2 * Number(!mesh.replaces) + Number(mesh.kind !== "terrain"),
      drawOrder: 0,
      textureRank: 0,
      drawRank: 0,
      drawDistance: 0,
      spanBounds,
      lodParent: mesh.modelName ? authoredLodParent(mesh.modelName) : undefined,
      lod: !mesh.modelName
        ? undefined
        : instances && mesh.kind === "prop" && !instances.affine
          ? streetPropLodVariant(mesh.modelName)
          : !instances && mesh.kind !== "skyline" && mesh.kind !== "terrain"
            ? streetLodVariant(mesh.modelName)
            : undefined,
    };
  },

  setNavigation(enabled: boolean) {
    this.showNavigation = enabled;
    this.navigationRegion = "";
    if (!enabled) this.installNavigation([], []);
  },

  installNavigation(wanted: string[], meshes: StreetChunk[]) {
    this.visibilityPlan = undefined;
    if (this.showNavigation)
      for (const mesh of meshes) {
        const previous = this.navigation.get(mesh.id);
        const gpu = previous && this.cache.get(previous);
        if (gpu) {
          this.release(gpu);
          this.cache.delete(previous);
        }
        this.navigation.set(mesh.id, this.locate(mesh));
      }
    const keep = new Set(this.showNavigation ? wanted : []);
    for (const [id, chunk] of this.navigation) {
      if (keep.has(id)) continue;
      const gpu = this.cache.get(chunk);
      if (gpu) {
        this.release(gpu);
        this.cache.delete(chunk);
      }
      this.navigation.delete(id);
    }
  },

  installInteriors(wanted: string[] | null, meshes: StreetChunk[], complete: boolean) {
    const wasComplete = this.interiorComplete;
    this.interiorComplete = wanted !== null && complete;
    return (
      this.install(wanted, meshes, undefined, "interior") || wasComplete !== this.interiorComplete
    );
  },

  install(
    wanted: string[] | null,
    meshes: StreetChunk[],
    error?: string,
    lane: "region" | "vegetation" | "interior" = "region",
  ) {
    if (this.occlusionReview) this.occlusionRevision++;
    const camera = this.streamCamera,
      inView = camera && streetFrustum(camera, 1.18);
    let redraw = wanted !== null;
    for (const mesh of meshes) {
      const previous = this.chunks.get(mesh.id);
      if (mesh.foregroundPreview && previous) continue;
      this.pendingBoxes.delete(mesh.id);
      if (mesh.instances?.tileData) restoreStreetTiles(mesh.instances);
      // Packed selections can be refreshed by a turn or nearby cell change
      // even when this group's authored instances are identical.
      if (previous && samePackedFoliage(previous.mesh, mesh, this.origin)) continue;
      this.invalidateOcclusionSupport(mesh.id);
      this.visibilityPlan = undefined;
      if (mesh.placementLod || previous?.mesh.placementLod) this.attachedLodFamilies = undefined;
      if (previous) {
        this.outgoingTerrain.delete(previous);
        this.removeVisibilityCell(previous);
        const gpu = this.cache.get(previous);
        if (gpu) {
          this.release(gpu);
          this.cache.delete(previous);
        }
        this.collision.delete(previous);
      }
      const chunk = this.locate(mesh);
      this.addVisibilityCell(chunk);
      this.chunks.set(mesh.id, chunk);
      this.installedMaterials?.install(chunk, previous);
      this.chunkRevision++;
      this.webgpuPreview?.updateFoliageCoverage(mesh, chunk.bounds);
      const priorMotion = this.rollerMotion.get(mesh.id);
      this.rollerMotion.delete(mesh.id);
      if (mesh.roller && !mesh.instances) {
        this.rollers.set(mesh.id, chunk);
        const target = Number(this.openRollers.has(mesh.id));
        if (priorMotion || target) {
          const closed = mesh.vertices.slice();
          const state = priorMotion
            ? { ...priorMotion, closed }
            : { closed, fraction: target, from: target, to: target, started: 0, duration: 0 };
          this.rollerMotion.set(mesh.id, state);
          this.applyRoller(chunk, closed, state.fraction);
        }
      } else this.rollers.delete(mesh.id);
      if (!redraw) {
        const horizon = meshHorizon(mesh);
        redraw =
          !inView ||
          (mesh.kind !== "collision" &&
            (inView(chunk.bounds, horizon) || (!!previous && inView(previous.bounds, horizon))));
      }
    }
    if (lane === "region" && wanted !== null && this.loading) {
      // Reconsider fallback coverage once all of the region has arrived.
      this.visibilityPlan = undefined;
      redraw = true;
    }
    if (redraw) this.textureSelectionDirty = true;
    if (wanted === null) return redraw;
    if (lane === "region") {
      this.loading = false;
      this.error = error ?? "";
      this.pendingBoxes.clear();
    }
    const keep = new Set(wanted);
    // A reversal can reclaim the outgoing detail while the base is still pending.
    if (lane === "region" && this.outgoingTerrain.size)
      for (const detail of this.outgoingTerrain)
        if (keep.has(detail.mesh.id)) this.outgoingTerrain.delete(detail);
    const owned = this.installedMaterials?.byOwner[lane];
    for (const [key, chunk] of owned ?? this.chunks) {
      if (
        (!owned && streetChunkOwner(chunk) !== lane) ||
        (keep.has(key) && !chunk.mesh.foregroundPreview)
      )
        continue;
      const alternate = key.endsWith(":lod") ? key.slice(0, -4) : `${key}:lod`;
      if (
        lane === "region" &&
        !chunk.mesh.foregroundPreview &&
        keep.has(alternate) &&
        !this.chunks.has(alternate)
      )
        continue;
      // Receiving the replacement on the CPU does not guarantee any opaque draw.
      // Only retain native detail that actually provided recent coverage.
      const base = chunk.mesh.replaces;
      if (
        lane === "region" &&
        this.usesNativeRenderer &&
        base &&
        key === base + ":detail" &&
        chunk.visibilityKind === "terrain" &&
        !chunk.mesh.indexedTerrain &&
        !chunk.mesh.foregroundPreview &&
        keep.has(base) &&
        (this.outgoingTerrain.has(chunk) ||
          (this.cache.get(chunk)?.opaqueCoverageFrame ?? -Infinity) >= this.frame - 1) &&
        !hasStreetTerrainBase(this, chunk)
      ) {
        this.outgoingTerrain.add(chunk);
        continue;
      }
      this.releaseInstalledChunk(chunk);
    }
    return redraw;
  },

  releaseInstalledChunk(chunk: Chunk) {
    const key = chunk.mesh.id;
    this.outgoingTerrain.delete(chunk);
    this.invalidateOcclusionSupport(key);
    const gpu = this.cache.get(chunk);
    if (gpu) {
      this.release(gpu);
      this.cache.delete(chunk);
    }
    this.collision.delete(chunk);
    this.removeVisibilityCell(chunk);
    this.installedMaterials?.remove(chunk);
    this.visibilityPlan = undefined;
    this.chunks.delete(key);
    this.chunkRevision++;
    this.webgpuPreview?.removeFoliageCoverage(key);
    if (this.usesNativeRenderer) {
      this.retireUnreferencedTextures = true;
      this.textureSelectionDirty = true;
    }
    this.rollers.delete(key);
    this.rollerMotion.delete(key);
    if (chunk.mesh.placementLod) this.attachedLodFamilies = undefined;
  },

  installBridgeLods(links: [string, NonNullable<StreetChunk["placementLod"]>][]) {
    let changed = false;
    for (const [id, link] of links) {
      const chunk = this.chunks.get(id);
      if (!chunk || chunk.mesh.placementLod?.distance === link.distance) continue;
      chunk.mesh.placementLod = link;
      chunk.visibilityPlacement = visibilityPlacement(chunk.mesh);
      changed = true;
    }
    if (changed) {
      this.visibilityPlan = undefined;
      this.attachedLodFamilies = undefined;
      this.textureSelectionDirty = true;
    }
    return changed;
  },
};
