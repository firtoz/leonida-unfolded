import { streetRendererTrace } from "../inspection/street-pipeline-trace";
import type { StreetTextureHandle } from "../materials/street-texture-handle";
import {
  streetWebgpuCanopyResidency,
  streetWebgpuMeshRecovery,
  streetWebgpuTextureReloadSlots,
  streetWebgpuTextureReloadRetryMs,
  streetWebgpuTextureReloadIntervalMs,
} from "../webgpu/street-webgpu-constants";
import { sameStreetOcclusionView } from "../webgpu/street-webgpu-occlusion";
import { rendererReview } from "../inspection/street-renderer-review";
import type { StaticMaterialLayers } from "../assets/street-mesh";
import {
  detailAtlasSlicePrefix,
  dynamicTerrainPrefix,
  streetBlueNoiseId,
  isTerrainSurfaceChain,
  batchDetail,
  batchMasks,
  materialMaskChainPrefix,
  terrainHeightPrefix,
  type TerrainLayers,
} from "../terrain/street-terrain-material";
import {
  isolatedCenterTerrainPage,
  streetTexturePlanning,
} from "../streaming/street-streaming-constants";
import { streetBudgets } from "../streaming/street-capacity";
import { nativeCanopyAtlasPrefix } from "../foliage/street-canopy-atlas";
import type { Chunk, NativeTextureReload, TexturePlan } from "./street-world-types";
import { staticDetailSlice } from "./street-world-material-inputs";
import { comparePriority } from "./street-world-visibility.hot";
import { type StreetWorld } from "./street-world";
import {
  largestTerrainWeight,
  terrainWeightBudget,
  terrainLoadingInputLimit,
  terrainTintLimit,
  terrainNormalLimit,
  canopyTextureLimit,
  groundTextureLimit,
} from "./street-world-render-inputs.hot";

// Each selection replaces the request plans and target sets. Installed
// bindings use revisions so deletion plus replacement at the same size
// also invalidates a completed pass.
export type SettledTextureRequests = {
  complete: boolean;
  preview: StreetWorld["webgpuPreview"];
  targetRevision: number;
  materials: TexturePlan;
  ground: TexturePlan;
  terrain: Set<string>;
  canopy: Set<string>;
  targets: Map<string, number>;
  materialRevision: number;
  closeRevision: number;
  groundRevision: number;
  terrainRevision: number;
  canopyRevision: number;
};

function idleMaterialRequests(world: StreetWorld) {
  return (
    !world.loading &&
    !world.textureSelectionDirty &&
    !world.pending.size &&
    !streetRendererTrace &&
    world.usesNativeRenderer &&
    world.webgpuPreview?.acceptsStreamingSources === true &&
    world.materialMipTargets.revision !== undefined
  );
}

function idleOtherRequests(world: StreetWorld) {
  return !world.groundPending.size && !world.terrainPending.size && !world.canopyPending.size;
}

function sameMaterialRequests(world: StreetWorld, settled: SettledTextureRequests) {
  return (
    settled.materials === world.materialPlan &&
    settled.preview === world.webgpuPreview &&
    settled.targets === world.materialMipTargets &&
    settled.targetRevision === world.materialMipTargets.revision &&
    settled.materialRevision === world.textures.revision &&
    settled.closeRevision === world.closeTextures.revision &&
    idleMaterialRequests(world)
  );
}

export interface StreetWorldTextureDemandHotMethods {
  requestNativeTextureReloads(): number | undefined;
  retireDepartedTextures(): void;
  prepareTerrainTextures(
    ordered: readonly { terrain: TerrainLayers; focus?: number }[],
    objectNormals: readonly string[],
    layeredMaterials: readonly { ids: string[]; focus?: number }[],
    nativeSurfaceSources?: Set<string>,
    waterCoverage?: readonly string[],
    visibleSectorPages?: ReadonlySet<string>,
    nativeEarlySurfaceSources?: Set<string>,
    plantLightingInputs?: ReadonlySet<string>,
  ): void;
  requestTerrainTextures(): void;
  staticLayerNormalKeys(material: StaticMaterialLayers): readonly [string, string] | undefined;
  staticLayerDetailInputs(material: StaticMaterialLayers, layerIds: readonly string[]): string[];
  requestTerrainTexture(id: string): void;
  requestCanopyTextures(): void;
  planTextureSet(
    ordered: Chunk[],
    ground: boolean,
    dynamic: string[],
    groundRoads?: NonNullable<Chunk["groundRoads"]>,
    primary?: string[],
  ): TexturePlan;
  updateTerrainPageOrder(plan: TexturePlan): void;
  trackTerrainPageSubmission(plan: TexturePlan): void;
  requestTextureSet(ground: boolean, plan: TexturePlan): void;
  refillTextureSlots(): void;
  requestPlannedTextures(): void;
}

export const streetWorldTextureDemandHot: StreetWorldTextureDemandHotMethods &
  ThisType<StreetWorld> = {
  requestNativeTextureReloads() {
    const preview = this.webgpuPreview;
    if (
      !preview?.acceptsStreamingSources ||
      this.nativeReloads.size >= streetWebgpuTextureReloadSlots
    )
      return;
    const now = performance.now();
    let next = Infinity;
    const candidates: NativeTextureReload[] = [],
      visibleCandidates: NativeTextureReload[] = [];
    const inflight = new Set([...this.nativeReloads.values()].map(({ handle }) => handle));
    const gather = (
      handles: Iterable<StreetTextureHandle>,
      kind?: "shadow" | "skyline" | "canopyShadow" | "canopyDetail",
    ) => {
      for (const handle of handles) {
        const recipe = this.nativeTextureRecipes.get(handle);
        const focus =
          recipe && (!kind || kind === "canopyDetail")
            ? this.nativeReloadFocus.get(recipe.id)
            : undefined;
        const visibleColor =
          !kind &&
          focus === undefined &&
          recipe?.kind === "color" &&
          !this.nativeReloadWanted.has(recipe.id) &&
          preview.wantsVisibleColorTexture(handle);
        if (
          !recipe ||
          inflight.has(handle) ||
          (kind === "shadow" || kind === "canopyShadow" || kind === "canopyDetail"
            ? recipe.kind !== "color"
            : kind === "skyline"
              ? recipe.kind !== "color" || !this.nativeSkylineReloadWanted.has(recipe.id)
              : !this.nativeReloadWanted.has(recipe.id) &&
                focus === undefined &&
                !preview.isCanopyShadowInput(handle) &&
                !visibleColor)
        )
          continue;
        const after = Math.max(this.nativeReloadNextBatch, this.nativeReloadAfter.get(handle) ?? 0);
        if (after > now) {
          next = Math.min(next, after);
          continue;
        }
        if (
          rendererReview.canopySourceBudget &&
          recipe.id.startsWith(nativeCanopyAtlasPrefix) &&
          (kind === undefined || kind === "canopyDetail") &&
          !preview.canReloadCanopySource(handle, recipe.id, kind === "canopyDetail")
        )
          continue;
        if (visibleColor && !this.visibleReloadOrder.has(handle))
          this.visibleReloadOrder.set(handle, ++this.visibleReloadSequence);
        (visibleColor ? visibleCandidates : candidates).push({
          handle,
          recipe,
          focus,
          shadowMask: kind === "shadow" ? true : undefined,
          skyline: kind === "skyline" ? true : undefined,
          canopyShadow: kind === "canopyShadow" ? true : undefined,
          canopyDetail: kind === "canopyDetail" ? true : undefined,
          visibleColor: visibleColor ? true : undefined,
        });
        inflight.add(handle);
        if (kind === "shadow" || kind === "canopyShadow") break;
      }
    };
    gather(preview.requestedTextureInputs);
    const active = [...this.nativeReloads.values()];
    if (!active.some(({ shadowMask }) => shadowMask))
      gather(preview.requestedShadowMaskInputs(), "shadow");
    let skylineInFlight = active.some(({ skyline }) => skyline);
    let canopyInFlight = active.some(({ recipe }) => recipe.id.startsWith(nativeCanopyAtlasPrefix));
    if (!canopyInFlight) {
      gather(preview.requestedDetailedCanopyInputs, "canopyDetail");
      gather(preview.requestedCanopyShadowInputs());
      gather(preview.requestedPackedCanopyShadowInputs(), "canopyShadow");
    }
    if (!skylineInFlight) gather(preview.requestedSkylineTextureInputs, "skyline");
    const priority = ({ recipe: { id }, shadowMask, skyline }: NativeTextureReload) =>
      shadowMask
        ? -1
        : skyline
          ? -2 - this.nativeSkylineReloadWanted.get(id)!
          : this.nativeEarlyReloadWanted.has(id)
            ? 2
            : id.startsWith(nativeCanopyAtlasPrefix)
              ? -0.5
              : this.nativeMeshReloadWanted.has(id)
                ? 0
                : 1;
    const handoffRank = ({ handle }: NativeTextureReload) =>
      this.nativeLodHandoffInputs.get(handle) ?? Infinity;
    const compareReloads = (a: NativeTextureReload, b: NativeTextureReload) =>
      comparePriority(handoffRank(a), handoffRank(b)) ||
      comparePriority(a.focus ?? Infinity, b.focus ?? Infinity) ||
      priority(b) - priority(a);
    candidates.sort(compareReloads);
    visibleCandidates.sort(
      (a, b) =>
        comparePriority(handoffRank(a), handoffRank(b)) ||
        this.visibleReloadOrder.get(a.handle)! - this.visibleReloadOrder.get(b.handle)!,
    );
    // Bring one nearby miss forward within the visible queue. Leave the
    // next ordinary turn in FIFO order, even if an LOD handoff intervenes.
    const nearby = this.nearbyFoliageInputs;
    const head = visibleCandidates[0];
    let promoted: NativeTextureReload | undefined;
    if (
      nearby?.size &&
      !this.yieldToVisibleQueue &&
      visibleCandidates.length > 1 &&
      handoffRank(head) === Infinity
    ) {
      const index = visibleCandidates.findIndex(({ handle }) => nearby.has(handle));
      if (index > 0) {
        promoted = visibleCandidates[index];
        visibleCandidates.copyWithin(1, 0, index);
        visibleCandidates[0] = promoted;
      }
    }
    let planned = 0,
      visible = 0;
    // Serve the sampled surfaces first, then alternate planned and visible
    // work even when only one slot becomes free at a time.
    while (
      this.nativeReloads.size < streetWebgpuTextureReloadSlots &&
      (planned < candidates.length || visible < visibleCandidates.length)
    ) {
      const visibleReady = visible < visibleCandidates.length;
      const plannedNext = candidates[planned];
      const visibleNext = visibleCandidates[visible];
      const plannedRank = plannedNext ? handoffRank(plannedNext) : Infinity;
      const visibleRank = visibleNext ? handoffRank(visibleNext) : Infinity;
      const reload =
        visibleReady &&
        (!plannedNext ||
          visibleRank < plannedRank ||
          (visibleRank === Infinity &&
            plannedRank === Infinity &&
            this.visibleReloadNext &&
            plannedNext.focus === undefined))
          ? visibleCandidates[visible++]
          : candidates[planned++];
      if (reload.skyline && skylineInFlight) continue;
      const { handle, recipe } = reload,
        { id, ground } = recipe;
      const canopy = id.startsWith(nativeCanopyAtlasPrefix);
      if (canopy && canopyInFlight) continue;
      skylineInFlight ||= Boolean(reload.skyline);
      canopyInFlight ||= canopy;
      const useRgba =
        recipe.kind === "color" && recipe.expandRgbaMips && (reload.shadowMask || reload.skyline);
      const compression =
        recipe.kind === "color" && recipe.format && !useRgba
          ? this.textureRequestCompression(id, ground)
          : undefined;
      const compactCanopy =
        rendererReview.canopyCompactReload &&
        canopy &&
        !reload.canopyDetail &&
        !reload.canopyShadow &&
        recipe.kind === "color" &&
        !recipe.baseOnly;
      const mipSide = compactCanopy
        ? streetWebgpuCanopyResidency.maximumWidth
        : !canopy && recipe.kind === "color"
          ? recipe.mipSide
          : undefined;
      if (reload.visibleColor) {
        // A busy canopy can force a skip. Only the ordinary head counts.
        if (reload === promoted) this.yieldToVisibleQueue = true;
        else if (reload === head && visibleRank === Infinity) this.yieldToVisibleQueue = false;
        this.visibleReloadOrder.delete(handle);
        this.visibleReloadNext = false;
      } else if (visibleReady) this.visibleReloadNext = true;
      const serial = ++this.nativeReloadSerial;
      this.nativeReloadAfter.set(handle, now + streetWebgpuTextureReloadRetryMs);
      this.nativeReloads.set(serial, reload);
      this.nativeReloadNextBatch = now + streetWebgpuTextureReloadIntervalMs;
      this.requestTexture(id, ground, {
        compression,
        nativeReload: serial,
        nativeSkyline: reload.skyline,
        nativeCanopyShadow: reload.canopyShadow,
        mipSide,
        terrainHeightUpload:
          recipe.kind === "terrainRG" && id.startsWith(terrainHeightPrefix) ? true : undefined,
      });
    }
    return this.nativeReloads.size < streetWebgpuTextureReloadSlots && Number.isFinite(next)
      ? Math.max(1, next - now)
      : undefined;
  },

  retireDepartedTextures() {
    // Keep offscreen materials for meshes still owned by the current regions.
    const installed = this.installedMaterials;
    if (!installed) return;
    const sectorDetail = this.sectorTerrainDetail;
    const referenced = (id: string) =>
      installed.has(id, sectorDetail) ||
      this.materialPlan!.wanted.has(id) ||
      this.groundPlan!.wanted.has(id) ||
      this.nativeReloadWanted.has(id);
    for (const [textures, pending] of [
      [this.textures, this.pending],
      [this.groundTextures, this.groundPending],
    ] as const) {
      for (const [id, texture] of textures) {
        // Preserve failed lookups until the user refreshes textures.
        if (!texture || referenced(id)) continue;
        this.deleteMaterialTexture(texture);
        textures.delete(id);
      }
      for (const id of pending)
        if (!referenced(id)) {
          pending.delete(id);
          this.materialMipUpgrades.delete(id);
          this.foregroundRoadPending.delete(id);
        }
    }
  },

  prepareTerrainTextures(
    ordered: readonly { terrain: TerrainLayers; focus?: number }[],
    objectNormals: readonly string[],
    layeredMaterials: readonly { ids: string[]; focus?: number }[],
    nativeSurfaceSources?: Set<string>,
    waterCoverage: readonly string[] = [],
    visibleSectorPages?: ReadonlySet<string>,
    nativeEarlySurfaceSources?: Set<string>,
    plantLightingInputs?: ReadonlySet<string>,
  ) {
    const wanted = new Set<string>(),
      masks = new Set<string>(),
      tints = new Set<string>(),
      normals = new Set<string>();
    const focused = new Map<string, number>();
    const promote = (id: string, rank?: number) => {
      if (rank !== undefined && rank < (focused.get(id) ?? Infinity)) focused.set(id, rank);
    };
    let foreground: string[] = [];
    let weightPixels = 0;
    for (const { terrain, focus } of ordered) {
      const tint = terrain.tint?.texture;
      let required = terrain.textures;
      const requiredTint =
        terrain.vertexWeightUV ||
        terrain.nativeLocalBlend ||
        terrain.parallax ||
        terrain.standaloneDpm;
      const control = terrain.parallax?.control;
      if ((requiredTint && tint) || (control && !terrain.spxLocal)) {
        required = required.slice();
        if (requiredTint && tint) required.push(tint);
        if (control && !terrain.spxLocal) required.push(control);
      }
      if (this.terrainMissing.size && required.some((id) => this.terrainMissing.has(id))) continue;
      const mask = terrain.vertexWeightUV ? undefined : terrain.textures[0];
      const extra =
        !mask || masks.has(mask) ? 0 : (this.terrainWeightSizes.get(mask) ?? largestTerrainWeight);
      if (
        this.loading &&
        (weightPixels + extra > terrainWeightBudget ||
          wanted.size + required.filter((id) => !wanted.has(id)).length > terrainLoadingInputLimit)
      )
        continue;
      if (mask) masks.add(mask);
      weightPixels += extra;
      const early =
        terrain.sectorBlendPage && nativeEarlySurfaceSources?.has(terrain.sectorBlendPage);
      for (const id of required) {
        wanted.add(id);
        promote(id, focus);
        if (
          !foreground.length &&
          !this.terrainTextures.has(id) &&
          !this.terrainReturns?.willReturn(id)
        )
          foreground = required;
        // Groups outside road detail priority still cover visible ground.
        nativeSurfaceSources?.add(id);
        if (early) nativeEarlySurfaceSources!.add(id);
      }
      if (
        control &&
        terrain.spxLocal &&
        this.webgpuPreview &&
        !this.terrainMissing.has(control) &&
        (!this.loading || wanted.size < terrainLoadingInputLimit || wanted.has(control))
      ) {
        wanted.add(control);
        promote(control, focus);
        nativeSurfaceSources?.add(control);
      }
      if (
        tint &&
        !terrain.vertexWeightUV &&
        !terrain.standaloneDpm &&
        (!this.loading || tints.size < terrainTintLimit) &&
        !this.terrainMissing.has(tint)
      ) {
        tints.add(tint);
        nativeSurfaceSources?.add(tint);
      }
      const surface = terrain.surfaceNormal?.texture;
      if (
        surface &&
        this.webgpuPreview?.supportsTerrainSurfaceNormal &&
        (!this.loading || normals.size < terrainNormalLimit) &&
        !this.terrainMissing.has(surface)
      ) {
        normals.add(surface);
        nativeSurfaceSources?.add(surface);
      }
      const normal = terrain.normals;
      if (normal)
        for (let i = 0; i < normal.textures.length; i++) {
          if (this.loading && normals.size >= terrainNormalLimit) break;
          const id = normal.textures[i];
          if (normal.strength[i] > 0 && !this.terrainMissing.has(id)) {
            normals.add(id);
            nativeSurfaceSources?.add(id);
          }
        }
      if (nativeSurfaceSources && terrain.detail)
        for (const id of terrain.detail.textures) nativeSurfaceSources.add(id);
    }
    for (const tint of tints) wanted.add(tint);
    for (const normal of normals) wanted.add(normal);
    let added = 0;
    let detailArrays = 0;
    let maskArrays = 0;
    for (const id of objectNormals) {
      if (this.loading && added >= 8) break;
      if (!wanted.has(id) && !this.terrainMissing.has(id)) {
        // Nearby affine props may share diffuse keys or straddle the
        // camera. Prioritize their independent arrays in distance order.
        if (nativeEarlySurfaceSources) {
          const limit = streetWebgpuMeshRecovery.foliageMaterials;
          if (detailArrays < limit && id.startsWith(batchDetail.prefix)) {
            nativeEarlySurfaceSources.add(id);
            detailArrays++;
          } else if (maskArrays < limit && id.startsWith(batchMasks.prefix)) {
            nativeEarlySurfaceSources.add(id);
            maskArrays++;
          }
        }
        wanted.add(id);
        added++;
      }
    }
    const layeredWanted = new Set<string>();
    for (const { ids, focus } of layeredMaterials) {
      if (
        ids.some((id) => this.terrainMissing.has(id)) ||
        (this.loading &&
          layeredWanted.size + ids.filter((id) => !layeredWanted.has(id)).length > 32)
      )
        continue;
      for (const id of ids) {
        layeredWanted.add(id);
        promote(id, focus);
      }
    }
    for (const id of layeredWanted) wanted.add(id);
    for (const id of visibleSectorPages ?? []) {
      const page = this.textures.get(id);
      const relief = page && this.sectorReliefs.get(page);
      if (!relief || relief.atlasIds.some((atlasId) => this.terrainMissing.has(atlasId))) continue;
      for (const atlasId of relief.atlasIds) {
        wanted.add(atlasId);
        nativeSurfaceSources?.add(atlasId);
      }
    }
    for (const key of waterCoverage) nativeSurfaceSources?.add(key);
    const previousTerrain = this.terrainWanted;
    this.terrainWanted = waterCoverage.length ? new Set([...waterCoverage, ...wanted]) : wanted;
    const focusOrder = [...focused].sort((a, b) => comparePriority(a[1], b[1]));
    const next = new Set([...focusOrder.map(([id]) => id), ...foreground]);
    // Finish the lighting of nearby plants whose colour is already visible.
    // Keep exact ray hits and the first ground group ahead of this work.
    if (plantLightingInputs?.size)
      for (const id of objectNormals) {
        if (plantLightingInputs.has(id) && wanted.has(id)) next.add(id);
      }
    this.foregroundTerrainTextures = [...next];
    this.layeredMaterialWanted = layeredWanted;
    this.trimTerrainTextures(previousTerrain);
  },

  requestTerrainTextures() {
    if (this.terrainPending.size >= streetBudgets.terrainReads) return;
    for (const id of this.foregroundTerrainTextures) {
      if (this.terrainPending.size >= streetBudgets.terrainReads) return;
      if (!this.terrainTextures.has(id) && !this.terrainPending.has(id))
        this.requestTerrainTexture(id);
    }
    // Finish visible material groups alongside the ground queue, so terrain
    // layers and optional normals cannot delay every input to an opaque surface.
    if (![...this.terrainPending].some((id) => this.layeredMaterialWanted.has(id))) {
      for (const id of this.layeredMaterialWanted) {
        if (this.terrainTextures.has(id)) continue;
        this.requestTerrainTexture(id);
        break;
      }
    }
    for (const id of this.terrainWanted) {
      if (this.terrainPending.size >= streetBudgets.terrainReads) break;
      if (this.terrainTextures.has(id) || this.terrainPending.has(id)) continue;
      this.requestTerrainTexture(id);
    }
  },
  staticLayerNormalKeys(material: StaticMaterialLayers) {
    if (
      this.lightingMaterials &&
      (!material.groundedNormalFrame || this.webgpuPreview?.authoredGroundNormals)
    )
      return material.normals;
  },
  staticLayerDetailInputs(material: StaticMaterialLayers, layerIds: readonly string[]) {
    const inputs: string[] = [];
    let noise = false;
    for (const [index, detail] of (material.detail ?? []).entries()) {
      const slice = staticDetailSlice(
        detail,
        this.materialMaskSlices.get(layerIds[index + 2]),
        this.webgpuPreview?.authoredPavementDetail === true,
      );
      if (slice === undefined || !detail) continue;
      const id = detailAtlasSlicePrefix + slice;
      if (this.terrainMissing.has(id)) continue;
      if (!inputs.includes(id)) inputs.push(id);
      noise ||= detail[3] === 1;
    }
    if (noise) inputs.push(streetBlueNoiseId);
    return inputs;
  },
  requestTerrainTexture(id: string) {
    this.terrainPending.add(id);
    this.requestTexture(id, false, {
      compression: this.textureRequestCompression(id, false),
      terrainBlockUpload:
        rendererReview.terrainBlockUpload &&
        this.usesNativeRenderer &&
        (isTerrainSurfaceChain(id) ||
          (rendererReview.terrainMaskUpload && id.startsWith(materialMaskChainPrefix)))
          ? true
          : undefined,
      terrainHeightUpload:
        this.usesNativeRenderer && id.startsWith(terrainHeightPrefix) ? true : undefined,
    });
  },
  requestCanopyTextures() {
    if (this.loading || this.canopyPending.size >= 4) return;
    const required = Math.max(canopyTextureLimit, this.canopyWanted.size);
    const installed =
      this.webgpuPreview?.residency?.textureBytes === Infinity
        ? this.installedMaterials
        : undefined;
    let limit = required;
    for (const [key, texture] of this.canopyTextures) {
      if (this.canopyTextures.size + this.canopyPending.size < limit) break;
      if (this.canopyWanted.has(key)) continue;
      // Keep at most one extra group of loaded atlases across a turn. These
      // cards still have owners. They must not take slots from visible reads.
      if (
        installed &&
        texture &&
        limit - required < streetWebgpuCanopyResidency.atlasGroups &&
        key.startsWith(nativeCanopyAtlasPrefix) &&
        installed.has(key, false)
      ) {
        limit++;
        continue;
      }
      if (texture) this.deleteMaterialTexture(texture);
      if (texture && this.shadowMaterials?.has(key)) this.shadowRevision++;
      this.canopyTextures.delete(key);
    }
    for (const id of this.canopyWanted) {
      if (
        this.canopyPending.size >= 4 ||
        this.canopyTextures.size + this.canopyPending.size >= limit
      )
        break;
      if (this.canopyTextures.has(id) || this.canopyPending.has(id)) continue;
      this.canopyPending.add(id);
      this.requestTexture(id, false);
    }
  },
  planTextureSet(
    ordered: Chunk[],
    ground: boolean,
    dynamic: string[],
    groundRoads: NonNullable<Chunk["groundRoads"]> = [],
    primary: string[] = [],
  ): TexturePlan {
    const textures = ground ? this.groundTextures : this.textures;
    const pending = ground ? this.groundPending : this.pending;
    const foliageMaterials = new Set<string>();
    if (!ground)
      for (const { textureDemand } of ordered)
        for (const id of textureDemand?.foliage ?? [])
          if (textures.get(id) !== null) foliageMaterials.add(id);
    // Keep foreground work ahead of other materials during initial loading.
    // Once the scene is ready, let its actual texture demand drive residency.
    const bounded = this.loading;
    const limit = !bounded
      ? Infinity
      : ground
        ? groundTextureLimit
        : streetBudgets.materialTextures + foliageMaterials.size;
    const wanted = new Set([...primary, ...dynamic]);
    const wantLimit = limit - dynamic.length;
    const detailTextures = new Set<string>();
    let nearestRoad: string[] = [];
    const hasStructures =
      !ground && ordered.some(({ mesh }) => mesh.kind !== "terrain" && mesh.appearance);
    if (!ground) {
      for (const { textureDemand } of ordered) {
        const inputs = textureDemand?.roadInputs;
        if (!inputs) continue;
        for (const input of inputs) {
          if (wanted.size >= wantLimit) break;
          if (typeof input === "string") {
            if (textures.get(input) !== null) wanted.add(input);
          } else if (!input.some((id) => textures.get(id) === null)) {
            for (const id of input) if (wanted.size < wantLimit) wanted.add(id);
          }
        }
      }
      for (const { road } of groundRoads) {
        const keys = new Set(road.textures);
        const heights = road.height?.textures ?? [];
        if (
          (!road.localVertexColor && !road.height?.optional) ||
          !heights.some((id) => id && textures.get(id) === null)
        )
          for (const height of heights) if (height) keys.add(height);
        if (road.tint && (!road.tint.surfaceAlpha || textures.get(road.tint.texture) !== null))
          keys.add(road.tint.texture);
        const mask = road.textures[0];
        if (road.useProjectedColor && !road.vertexOnly && textures.get(mask) === null)
          keys.delete(mask);
        if ([...keys].some((id) => textures.get(id) === null)) continue;
        if (bounded && wanted.size + [...keys].filter((id) => !wanted.has(id)).length > wantLimit)
          continue;
        for (const id of keys) wanted.add(id);
        // A complete or already-requested group cannot benefit from priority.
        // Keep advancing to the next visible group as its neighbors finish.
        if (!nearestRoad.length) {
          const control = road.parallax?.texture;
          const needsControl =
            control !== undefined &&
            !textures.has(control) &&
            !pending.has(control) &&
            (wanted.has(control) || wanted.size < wantLimit);
          if (needsControl || [...keys].some((id) => !textures.has(id) && !pending.has(id))) {
            nearestRoad = [...keys];
            if (needsControl) {
              wanted.add(control);
              nearestRoad.push(control);
            }
          }
        }
      }
      for (const { road } of groundRoads) {
        const control = road.parallax?.texture;
        if (control && textures.get(control) !== null && wanted.size < wantLimit)
          wanted.add(control);
      }
      for (const id of foliageMaterials) wanted.add(id);
    }
    const webgpu = Boolean(this.webgpuPreview);
    let terrainOverlays = 0,
      objectOverlays = 0;
    for (const { mesh, textureDemand } of ordered) {
      if (bounded && mesh.replaces && hasStructures && detailTextures.size >= 64) continue;
      const inputs = ground ? textureDemand?.ground : textureDemand?.material;
      if (!inputs) continue;
      const terrain = mesh.kind === "terrain";
      for (const { id, overlay, webgpuOnly } of inputs) {
        if (webgpuOnly && !webgpu) continue;
        // A detailed ground cell can have dozens of overlays. Keep a separate
        // allowance so its materials don't crowd out nearby structure decals.
        if (bounded && overlay && (terrain ? terrainOverlays >= 24 : objectOverlays >= 24))
          continue;
        if (wanted.size < wantLimit && !wanted.has(id) && textures.get(id) !== null) {
          wanted.add(id);
          if (mesh.replaces && !ground) detailTextures.add(id);
          if (overlay) {
            if (terrain) terrainOverlays++;
            else objectOverlays++;
          }
        }
        if (wanted.size === wantLimit) break;
        if (bounded && mesh.replaces && hasStructures && detailTextures.size >= 64) break;
      }
      if (wanted.size === wantLimit) break;
    }
    const requests = [...wanted].filter(
      (id) => !id.startsWith(dynamicTerrainPrefix) && !textures.has(id) && !pending.has(id),
    );
    const detailRequests = requests.filter((id) => detailTextures.has(id));
    const otherRequests = requests.filter((id) => !detailTextures.has(id));
    // Let structures and terrain make progress even when one tile has dozens of layers.
    const priority = new Set([...primary.slice(0, 8), ...nearestRoad, ...primary.slice(8)]);
    const queue = [...priority].filter(
      (id) => !id.startsWith(dynamicTerrainPrefix) && !textures.has(id) && !pending.has(id),
    );
    for (let i = 0; i < Math.max(detailRequests.length, otherRequests.length); i++) {
      if (otherRequests[i] && !priority.has(otherRequests[i])) queue.push(otherRequests[i]);
      if (detailRequests[i]) queue.push(detailRequests[i]);
    }
    return { wanted, queue, foregroundRoad: nearestRoad, dynamic };
  },

  updateTerrainPageOrder(plan: TexturePlan) {
    const camera = this.materialPlanCamera;
    if (!camera || sameStreetOcclusionView(camera, this.terrainPageOrderCamera)) return;
    this.terrainPageOrderCamera = camera;
    const previous = this.lastTerrainPageOrder;
    if (
      previous?.length === plan.dynamic.length &&
      plan.dynamic.every((page, index) => page === previous[index])
    )
      return;
    this.lastTerrainPageOrder = plan.dynamic;
    this.reportTerrainPageOrder?.(plan.dynamic);
  },

  trackTerrainPageSubmission(plan: TexturePlan) {
    const trace = streetRendererTrace;
    if (!trace) return;
    const waits = (this.terrainPageSubmissionWaits ??= new Map());
    const candidates = new Set(
      plan.dynamic.filter((page) => !this.pending.has(page) && !this.textures.has(page)),
    );
    for (const [page, end] of waits) {
      if (candidates.has(page)) continue;
      end();
      waits.delete(page);
    }
    for (const page of candidates) {
      if (!waits.has(page)) waits.set(page, trace("Wait to submit page", page));
    }
  },

  requestTextureSet(ground: boolean, plan: TexturePlan) {
    const pending = ground ? this.groundPending : this.pending;
    const parallel = ground ? streetBudgets.groundReads : streetBudgets.materialReads;
    const textures = ground ? this.groundTextures : this.textures;
    // A short lookahead overlaps page inputs while the worker builds each page.
    // Ordinary archive reads retain their own slots.
    let dynamicPending = 0;
    if (!ground) {
      dynamicPending = [...pending].filter((id) => id.startsWith(dynamicTerrainPrefix)).length;
      // Let the first visible bake finish before overlapping more page inputs.
      const hasBakedPage = plan.dynamic.some((page) => Boolean(textures.get(page)));
      const scheduleFollowups =
        this.scheduleTerrainPages &&
        hasBakedPage &&
        (!plan.centerTerrainPage || textures.has(plan.centerTerrainPage));
      // Keep re-ranking after a view change even if the new center is still missing.
      this.terrainPageSchedulingActive ||= scheduleFollowups;
      if (this.terrainPageSchedulingActive) this.updateTerrainPageOrder(plan);
      this.trackTerrainPageSubmission(plan);
      const pageBudget = hasBakedPage
        ? scheduleFollowups
          ? streetTexturePlanning.terrainScheduledPagesAfterFirstBake
          : streetTexturePlanning.terrainPagesInFlightAfterFirstBake
        : streetTexturePlanning.terrainPagesInFlight;
      // A view without a terrain hit still refines its surroundings, while
      // its foreground geometry can use the CPU and read budget.
      const parallelPages =
        this.scheduleTerrainPages && this.loading && !plan.centerTerrainPage
          ? Math.min(pageBudget, streetTexturePlanning.backgroundTerrainPagesDuringGeometryLoad)
          : pageBudget;
      for (const [rank, page] of plan.dynamic.entries()) {
        if (pending.has(page) || textures.has(page)) continue;
        const centerTerrainLookahead = dynamicPending >= parallelPages;
        if (centerTerrainLookahead) {
          // A confirmed center hit can change while the worker is busy with
          // a previous view. Allow one such page beyond the regular queue.
          if (
            page !== plan.centerTerrainPage ||
            dynamicPending >
              Math.max(parallelPages, streetTexturePlanning.terrainPagesInFlightAfterFirstBake) ||
            (this.centerTerrainPending && pending.has(this.centerTerrainPending))
          )
            break;
          this.centerTerrainPending = page;
        }
        const isolateCenter =
          !hasBakedPage && dynamicPending === 0 && page === plan.centerTerrainPage;
        pending.add(page);
        dynamicPending++;
        this.terrainPageSubmissionWaits?.get(page)?.();
        this.terrainPageSubmissionWaits?.delete(page);
        this.requestTexture(page, false, {
          centerTerrainLookahead: isolateCenter
            ? isolatedCenterTerrainPage
            : centerTerrainLookahead
              ? true
              : undefined,
          terrainPageRank:
            this.terrainPageSchedulingActive && !isolateCenter
              ? page === plan.centerTerrainPage
                ? -1
                : rank
              : undefined,
        });
      }
      streetRendererTrace?.snapshot?.({
        queue: "visible-pages",
        planned: plan.dynamic.length,
        waitingToSubmit: plan.dynamic.filter((page) => !pending.has(page) && !textures.has(page))
          .length,
        pending: dynamicPending,
        pageLimit: parallelPages,
      });
    }
    // A road needs its full material group before it can draw. Give the first
    // visible group its own admission while the region is still receiving meshes.
    if (!ground && this.loading && !this.foregroundRoadPending.size) {
      for (const id of plan.foregroundRoad) {
        if (pending.has(id) || textures.has(id)) continue;
        pending.add(id);
        this.foregroundRoadPending.add(id);
        this.requestTexture(id, false, { compression: this.textureRequestCompression(id, false) });
      }
    }
    const scheduled = () =>
      pending.size - (ground ? 0 : this.foregroundRoadPending.size + dynamicPending);
    if (scheduled() >= parallel) return;
    for (const id of plan.queue) {
      if (scheduled() >= parallel) break;
      if (pending.has(id) || textures.has(id)) continue;
      pending.add(id);
      const mipSide = ground ? undefined : this.materialMipTargets.get(id);
      this.requestTexture(id, ground, {
        compression: this.textureRequestCompression(id, ground),
        mipSide,
      });
    }
    if (ground) return;
    // Terrain, ground and canopy reads do not change material mip demand.
    // Service pages and ordinary reads first, including any canceled reads.
    const settled = this.settledTextureRequests;
    if (settled && plan === this.materialPlan && sameMaterialRequests(this, settled)) return;
    for (const [id, target] of this.materialMipTargets) {
      if (scheduled() >= parallel) break;
      if (pending.has(id) || !plan.wanted.has(id)) continue;
      const current = textures.get(id);
      if (!current || this.closeTextures.get(id)) continue;
      const recipe = this.nativeTextureRecipes.get(current);
      if (
        recipe?.kind !== "color" ||
        recipe.mipSide === undefined ||
        target <= (this.materialMipAttempts.get(current) ?? recipe.mipSide)
      )
        continue;
      pending.add(id);
      this.materialMipUpgrades.set(id, target);
      this.requestTexture(id, false, {
        compression: this.textureRequestCompression(id, false),
        mipSide: target,
      });
    }
  },

  refillTextureSlots() {
    if (this.textureSelectionDirty) return;
    this.requestPlannedTextures();
  },

  requestPlannedTextures() {
    const settled = this.settledTextureRequests;
    if (
      settled?.complete &&
      sameMaterialRequests(this, settled) &&
      settled.ground === this.groundPlan &&
      settled.terrain === this.terrainWanted &&
      settled.canopy === this.canopyWanted &&
      settled.groundRevision === this.groundTextures.revision &&
      settled.terrainRevision === this.terrainTextures.revision &&
      settled.canopyRevision === this.canopyTextures.revision &&
      idleOtherRequests(this)
    )
      return;
    if (this.groundPlan) this.requestTextureSet(true, this.groundPlan);
    this.requestTerrainTextures();
    if (this.materialPlan) this.requestTextureSet(false, this.materialPlan);
    this.requestCanopyTextures();
    // A partial pass can only skip the mip sweep. Recheck all other
    // lanes once their last read completes, even after a cancellation.
    this.settledTextureRequests =
      this.materialPlan && this.groundPlan && idleMaterialRequests(this)
        ? {
            complete: idleOtherRequests(this),
            preview: this.webgpuPreview,
            targetRevision: this.materialMipTargets.revision,
            materials: this.materialPlan,
            ground: this.groundPlan,
            terrain: this.terrainWanted,
            canopy: this.canopyWanted,
            targets: this.materialMipTargets,
            materialRevision: this.textures.revision,
            closeRevision: this.closeTextures.revision,
            groundRevision: this.groundTextures.revision,
            terrainRevision: this.terrainTextures.revision,
            canopyRevision: this.canopyTextures.revision,
          }
        : undefined;
  },
};
