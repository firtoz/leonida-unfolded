import { streetWebgpuFixedTextureBudget } from "../webgpu/street-webgpu-cache-budget";
import { streetTextureOrder, streetTexturePriority } from "./street-texture-priority.hot";
import { paceStreetTextureSelection } from "./street-texture-plan-timing.hot";
import { StreetMaterialMap } from "./street-world-material-map.hot";
import { streetImposterBandGeometry } from "../foliage/street-imposter-constants";
import type { StreetTextureHandle } from "../materials/street-texture-handle";
import {
  streetWebgpuMeshRecovery,
  streetWebgpuCoarseProps,
  streetWebgpuCanopyResidency,
  streetWebgpuSkylineAtlas,
  streetWebgpuRoomRecovery,
  streetWebgpuFacadeRecovery,
  streetWebgpuCompactMip,
  streetWebgpuNearPropPrefetchLimit,
  streetWebgpuNearPropPrefetchMeters,
  streetWebgpuNearRoadDecalMaskGroups,
  streetWebgpuVisibleRoadDecalGroups,
} from "../webgpu/street-webgpu-constants";
import { streetAffineInstanceLayout, streetRigidInstanceLayout } from "./street-instance-layout";
import { streetCanopyCardDepth, streetCanopyFocusPlacement } from "../foliage/street-canopy-focus";
import type { StreetFocusCutoutDraw } from "../webgpu/street-webgpu-preview";
import { vehiclePropPaintEffect } from "../materials/street-material-constants";
import { StreetFocusTriangleRange } from "../streaming/street-focus-index";
import { streetCameraClipDepths } from "../view/street-camera-projection.hot";
import { sameStreetOcclusionView, type StreetDepthTiles } from "../webgpu/street-webgpu-occlusion";
import { rendererReview } from "../inspection/street-renderer-review";
import { streetInteriorCubePrefix } from "../environment/street-cube-texture";
import { streetTerrainTileSize } from "./street-grid";
import type { Bounds } from "../../map/native-spatial";
import {
  authoredDiffusePrefix,
  isBatchSurface,
  dynamicTerrainPrefix,
  signGlyphPrefix,
  terrainDetailUnits,
  terrainNormalPrefix,
  terrainTexturePrefix,
  type TerrainLayers,
} from "../terrain/street-terrain-material";
import {
  roadDetailFarDepth,
  roadSurfacePrefix,
  type RoadLayers,
} from "../materials/street-road-material";
import {
  streetStreamingFocus,
  streetTexturePlanning,
} from "../streaming/street-streaming-constants";
import {
  streetDistance,
  streetScreenMipSide,
  streetScreenProjector,
  streetFrustum,
  streetFocusPriority,
  streetCenterSurface,
  streetHorizon,
  type StreetStreamView,
} from "../streaming/street-priority";
import { closeMaterialPrefix, streetBudgets } from "../streaming/street-capacity";
import { lowSkylineHorizon, terrainSectorLod } from "./street-lod";
import { waterHeightCoverageKey } from "../water/street-inland-water";
import { nativeCanopyAtlasPrefix } from "../foliage/street-canopy-atlas";
import type {
  Chunk,
  StreamingDebugItem,
  StreetDrawSpan,
  CenterSurfaceHit,
  VisibilityCell,
  CenterSurfaceCandidates,
} from "./street-world-types";
import {
  supportsNativeSimpleDecal,
  supportsNativeLayeredExteriorDecal,
} from "./street-world-object-spans.hot";
import {
  staticLayerTextures,
  roomGlassTextures,
  roomSurfaceTextures,
} from "./street-world-material-inputs";
import { comparePriority, compareKeys } from "./street-world-visibility.hot";
import { type StreetWorld } from "./street-world";
import {
  textureOrder,
  dynamicTextureLimit,
  propLayerTextures,
  closeMaterialLimit,
} from "./street-world-render-inputs.hot";

type VisibleMeshMaterial = { score: number; bump?: string; spec?: string };

export interface StreetWorldTextureSelectionHotMethods {
  textureProjector(
    camera: StreetStreamView,
  ): (bounds: Bounds) => [number, number, number, number] | undefined;
  centerSurfaceCandidates(
    visible: readonly Chunk[],
    occluded?: ReadonlySet<Chunk>,
  ): CenterSurfaceCandidates;
  closestCenterSurface(
    { grouped, ungrouped }: CenterSurfaceCandidates,
    ray: ReturnType<typeof streetCenterSurface>,
    sample: number,
  ): CenterSurfaceHit | null;
  matchFocusCutouts(
    camera: StreetStreamView,
    visible: readonly Chunk[],
    rendered: ReadonlyMap<Chunk, StreetFocusCutoutDraw[]>,
    { width, height, focus }: StreetDepthTiles,
    centerOnly: boolean,
    occluded?: ReadonlySet<Chunk>,
  ): (CenterSurfaceHit | undefined)[];
  prepareTextures(
    visible: Chunk[],
    camera: StreetStreamView,
    inView: (bounds: Bounds, horizon: number) => boolean,
    fallbackAtlases: readonly string[],
    deferEdgeSamples: boolean,
    garageHidden?: (chunk: Chunk) => boolean,
    occluded?: ReadonlySet<Chunk>,
  ): void;
}

export const streetWorldTextureSelectionHot: StreetWorldTextureSelectionHotMethods &
  ThisType<StreetWorld> = {
  textureProjector(camera: StreetStreamView) {
    const previous = this.textureProjections;
    if (previous && sameStreetOcclusionView(camera, previous.camera)) return previous.project;
    // Texture arrivals can rebuild priorities without changing the view.
    // Located chunk and span bounds are replaced when geometry is relocated.
    const sampledCamera: StreetStreamView = { ...camera, eye: [...camera.eye] };
    const project = streetScreenProjector(sampledCamera, true);
    const projections = new WeakMap<Bounds, NonNullable<ReturnType<typeof project>> | null>();
    const cachedProject = (bounds: Bounds) => {
      const cached = projections.get(bounds);
      if (cached !== undefined) return cached ?? undefined;
      const rectangle = project(bounds);
      projections.set(bounds, rectangle ?? null);
      return rectangle;
    };
    this.textureProjections = {
      camera: sampledCamera,
      project: cachedProject,
      surfaces: [],
    };
    return cachedProject;
  },

  centerSurfaceCandidates(
    visible: readonly Chunk[],
    occluded?: ReadonlySet<Chunk>,
  ): CenterSurfaceCandidates {
    const grouped = new Map<VisibilityCell, Chunk[]>();
    const ungrouped: Chunk[] = [];
    for (const chunk of visible) {
      const { mesh, visibilityCell } = chunk;
      if (
        !mesh.appearance?.spans.length ||
        mesh.kind === "foliage" ||
        mesh.kind === "skyline" ||
        occluded?.has(chunk) ||
        this.superseded(mesh)
      )
        continue;
      if (!visibilityCell) ungrouped.push(chunk);
      else {
        const group = grouped.get(visibilityCell);
        if (group) group.push(chunk);
        else grouped.set(visibilityCell, [chunk]);
      }
    }
    return { grouped, ungrouped };
  },

  closestCenterSurface(
    { grouped, ungrouped }: CenterSurfaceCandidates,
    ray: ReturnType<typeof streetCenterSurface>,
    sample: number,
  ) {
    const caches = this.textureProjections!.surfaces;
    const cached = (caches[sample] ??= new WeakMap());
    const candidates: { chunk: Chunk; entry: number }[] = [];
    const append = (chunks: readonly Chunk[]) => {
      for (const chunk of chunks) {
        const entry = ray.boundsEntry(chunk.bounds, Infinity);
        if (entry !== undefined) candidates.push({ chunk, entry });
      }
    };
    append(ungrouped);
    for (const [cell, chunks] of grouped) if (ray.intersects(cell.bounds, Infinity)) append(chunks);
    // Trace near bounds first so an actual surface can rule out every model
    // behind it. Bounds alone cannot prove a hit through a doorway or hole.
    candidates.sort((a, b) => a.entry - b.entry);
    let nearest: CenterSurfaceHit | null = null;
    for (const { chunk, entry } of candidates) {
      if (nearest && entry > nearest.depth) break;
      const { mesh } = chunk;
      let hit = cached.get(chunk);
      if (hit === undefined) {
        hit = null;
        let closestDepth = Infinity;
        const spans = mesh.appearance?.spans ?? [];
        let ranges = this.focusTriangleRanges.get(chunk);
        // A roller can deform its vertex stream in place between renders.
        if (!ranges && !mesh.roller) {
          ranges = [];
          this.focusTriangleRanges.set(chunk, ranges);
        }
        const trace = (local: Pick<typeof ray, "intersects" | "boundsEntry" | "depth">) => {
          for (let index = 0; index < spans.length; index++) {
            const span = spans[index];
            if (span.overlay || span.water || span.cutout) continue;
            const bounds = mesh.instances ? span.textureBounds : chunk.spanBounds?.[index];
            if (bounds && !local.intersects(bounds, closestDepth)) continue;
            const range =
              ranges && span.count >= streetStreamingFocus.minimumIndexedTriangles * 3
                ? (ranges[index] ??= new StreetFocusTriangleRange(
                    mesh.vertices,
                    mesh.indices,
                    span.first,
                    span.count,
                  ))
                : undefined;
            const depth = range
              ? range.depth(local, closestDepth)
              : local.depth(mesh.vertices, mesh.indices, span.first, span.count, closestDepth);
            if (depth < closestDepth) {
              closestDepth = depth;
              hit = { chunk, span, depth };
            }
          }
        };
        if (!mesh.instances) trace(ray);
        else if (spans.some((span) => !span.overlay && !span.water && !span.cutout)) {
          const { poses, affine } = mesh.instances;
          const stride = (affine ? streetAffineInstanceLayout : streetRigidInstanceLayout)
            .strideFloats;
          const poseRay = affine ? ray.affinePose : ray.rigidPose;
          for (const { bounds, first, count } of chunk.tiles ?? [
            { bounds: chunk.bounds, first: 0, count: poses.length / stride },
          ]) {
            if (!ray.intersects(bounds, closestDepth)) continue;
            for (let at = first * stride; at < (first + count) * stride; at += stride) {
              const local = poseRay(poses, at);
              if (local) trace(local);
            }
          }
        }
        cached.set(chunk, hit);
      }
      if (
        hit &&
        (!nearest ||
          hit.depth < nearest.depth ||
          (hit.depth === nearest.depth && compareKeys(chunk.mesh.id, nearest.chunk.mesh.id) < 0))
      )
        nearest = hit;
    }
    return nearest;
  },

  matchFocusCutouts(
    camera: StreetStreamView,
    visible: readonly Chunk[],
    rendered: ReadonlyMap<Chunk, StreetFocusCutoutDraw[]>,
    { width, height, focus }: StreetDepthTiles,
    centerOnly: boolean,
    occluded?: ReadonlySet<Chunk>,
  ) {
    if (!focus?.length || !rendered.size) return [];
    const { surfaceSamples, surfaceDepthTolerance } = streetStreamingFocus;
    const { scale, near, far, offset: nearPlane } = streetCameraClipDepths(camera);
    const pixel = (size: number, coord: number) =>
      Math.floor(Math.fround(size * Math.fround(0.5 + Math.fround(coord) * 0.5)));
    this.textureProjector(camera);
    const candidates = this.centerSurfaceCandidates(visible, occluded);
    return surfaceSamples.map(([x, y], sample) => {
      if (centerOnly && sample !== 0) return;
      const depth = focus[sample];
      if (!(depth >= 0 && depth < 1)) return;
      const ndcX = (2 * (pixel(width, x) + 0.5)) / width - 1;
      const ndcY = 1 - (2 * (pixel(height, -y) + 0.5)) / height;
      const ray = streetCenterSurface(camera, ndcX, ndcY);
      // Keep pixel-aligned cache entries separate from the nominal streaming rays.
      const opaque = this.closestCenterSurface(candidates, ray, sample + surfaceSamples.length);
      if (opaque && Math.abs(scale - nearPlane / opaque.depth - depth) <= surfaceDepthTolerance)
        return;
      const min = Math.max(near, nearPlane / (scale - depth + surfaceDepthTolerance));
      const max = nearPlane / Math.max(nearPlane / far, scale - depth - surfaceDepthTolerance);
      let match: CenterSurfaceHit | undefined;
      for (const [chunk, draws] of rendered) {
        if (!ray.intersects(chunk.bounds, max, min)) continue;
        const { mesh } = chunk;
        for (const [index, span] of (mesh.appearance?.spans ?? []).entries()) {
          if (span.overlay || span.water || !span.texture) continue;
          const bounds = mesh.instances ? span.textureBounds : chunk.spanBounds?.[index];
          let hit = max;
          const trace = (local: Pick<typeof ray, "intersects" | "depth">) => {
            if (bounds && !local.intersects(bounds, hit, min)) return;
            hit = local.depth(mesh.vertices, mesh.indices, span.first, span.count, hit, min);
          };
          for (const draw of draws) {
            // Ordinary draws can merge adjacent spans with the same inputs.
            if (span.first < draw.first || span.first + span.count > draw.first + draw.count)
              continue;
            if (!mesh.instances) {
              trace(ray);
              continue;
            }
            const { affine, poses } = mesh.instances;
            const stride = (affine ? streetAffineInstanceLayout : streetRigidInstanceLayout)
              .strideFloats;
            const poseRay = affine ? ray.affinePose : ray.rigidPose;
            for (const tile of chunk.tiles ?? [
              { bounds: chunk.bounds, first: 0, count: poses.length / stride },
            ]) {
              if (!ray.intersects(tile.bounds, hit, min)) continue;
              for (let instance = tile.first; instance < tile.first + tile.count; instance++) {
                if (
                  draw.ranges &&
                  !draw.ranges.some(
                    ({ first, count }) => instance >= first && instance < first + count,
                  )
                )
                  continue;
                const offset = instance * stride;
                const shape = draw.canopy;
                if (shape && !streetCanopyFocusPlacement(mesh, poses, offset, camera.eye, shape))
                  continue;
                const local = poseRay(poses, offset);
                if (!local) continue;
                if (!shape) trace(local);
                else {
                  const { indicesPerBand } = streetImposterBandGeometry;
                  for (
                    let at = span.first;
                    at + indicesPerBand <= span.first + span.count;
                    at += indicesPerBand
                  )
                    hit = streetCanopyCardDepth(
                      local.eye,
                      local.direction,
                      mesh,
                      mesh.indices[at],
                      shape,
                      min,
                      hit,
                    );
                }
              }
            }
          }
          if (hit >= max) continue;
          if (match) return;
          match = { chunk, span, depth: hit };
        }
      }
      return match;
    });
  },

  prepareTextures(
    visible: Chunk[],
    camera: StreetStreamView,
    inView: (bounds: Bounds, horizon: number) => boolean,
    fallbackAtlases: readonly string[],
    deferEdgeSamples: boolean,
    garageHidden?: (chunk: Chunk) => boolean,
    occluded?: ReadonlySet<Chunk>,
  ) {
    const eye = camera.eye;
    const [x, y, z] = eye;
    const nativeRenderer = this.usesNativeRenderer;
    const projectedBounds = this.textureProjector(camera);
    const focus = streetFocusPriority(camera, projectedBounds);
    const { surfaceSamples: samples, centerSurfaceSamples } = streetStreamingFocus;
    const proof = this.focusCutoutProof;
    const cutoutHits =
      proof && proof.plan === this.visibilityPlan && sameStreetOcclusionView(camera, proof.camera)
        ? proof.hits
        : undefined;
    const sampledChunks = new Map<Chunk, number>();
    const sampledSpans = new Map<StreetDrawSpan, number>();
    const debugChunkAnchors = this.streamingDebug && new Map<Chunk, readonly [number, number]>();
    const debugSpanAnchors =
      this.streamingDebug && new Map<StreetDrawSpan, readonly [number, number]>();
    const sampledPages = new Map<string, number>();
    const sampledOuterPages = new Map<string, number>();
    const sampledLayers = new Map<TerrainLayers, number>();
    const sampledRoads = new Map<RoadLayers, number>();
    const sampledGround = new Map<string, number>();
    const sampledMaterials = new Map<string, number>();
    const sampledPropMaterials = new Map<string, number>();
    const sampledCutoutNormals = new Map<string, number>();
    const sampledCanopies = new Map<string, number>();
    const promote = <Key>(ranks: Map<Key, number>, key: Key, rank: number) => {
      if (rank < (ranks.get(key) ?? Infinity)) ranks.set(key, rank);
    };
    const candidates = this.centerSurfaceCandidates(visible, occluded);
    const traceSample = (index: number) => {
      const [screenX, screenY] = samples[index];
      const hit = cutoutHits?.[index];
      return hit && visible.includes(hit.chunk) && !occluded?.has(hit.chunk)
        ? hit
        : (this.closestCenterSurface(
            candidates,
            streetCenterSurface(camera, screenX, screenY),
            index,
          ) ?? undefined);
    };
    // Keep the centre ray during streaming and travel. A full plan after
    // settling refreshes the peripheral samples from the new view.
    const centerOnly = deferEdgeSamples && paceStreetTextureSelection(this);
    const centerCount = centerOnly ? 1 : centerSurfaceSamples;
    const centerHits = Array.from({ length: centerCount }, (_, index) => traceSample(index));
    const edgeCount = samples.length - centerSurfaceSamples;
    if (!deferEdgeSamples) {
      this.edgeFocusCursor = 0;
      for (let index = 0; index < edgeCount; index++)
        this.edgeFocusHits[index] = traceSample(centerSurfaceSamples + index);
    } else if (!centerOnly) {
      const deadline = performance.now() + streetStreamingFocus.movingEdgeBudgetMilliseconds;
      for (let i = 0; i < streetStreamingFocus.movingEdgeSamplesPerPlan; i++) {
        const index = this.edgeFocusCursor;
        this.edgeFocusHits[index] = traceSample(centerSurfaceSamples + index);
        this.edgeFocusCursor = (index + 1) % edgeCount;
        if (performance.now() >= deadline) break;
      }
    }
    for (const [index, [screenX, screenY]] of samples.entries()) {
      if (centerOnly && index >= centerCount) break;
      const hit =
        index < centerSurfaceSamples
          ? centerHits[index]
          : this.edgeFocusHits[index - centerSurfaceSamples];
      if (
        hit &&
        index >= centerSurfaceSamples &&
        deferEdgeSamples &&
        (!visible.includes(hit.chunk) ||
          occluded?.has(hit.chunk) ||
          this.superseded(hit.chunk.mesh))
      )
        continue;
      if (!hit) continue;
      const { chunk, span, depth } = hit;
      const rank = index === 0 ? -1 : -1 / (1 + depth);
      const outer = index >= centerSurfaceSamples;
      for (const page of [
        span.texture,
        span.terrain?.sectorBlendPage,
        this.sectorTerrainDetail ? span.terrain?.sectorPage : undefined,
      ])
        if (page?.startsWith(dynamicTerrainPrefix))
          promote(outer ? sampledOuterPages : sampledPages, page, rank);
      if (outer) continue;
      if (rank < (sampledChunks.get(chunk) ?? Infinity))
        debugChunkAnchors?.set(chunk, [screenX, screenY]);
      if (rank < (sampledSpans.get(span) ?? Infinity))
        debugSpanAnchors?.set(span, [screenX, screenY]);
      promote(sampledChunks, chunk, rank);
      promote(sampledSpans, span, rank);
      if (span.terrain) promote(sampledLayers, span.terrain, rank);
      if (span.road) promote(sampledRoads, span.road, rank);
      if (span.texture) {
        const ground = span.ground ?? chunk.mesh.kind === "terrain";
        const visibleMaterials = span.texture.startsWith(nativeCanopyAtlasPrefix)
          ? sampledCanopies
          : ground
            ? sampledGround
            : sampledMaterials;
        promote(visibleMaterials, span.texture, rank);
        if (ground && this.webgpuPreview && span.terrainLodDiffuse)
          promote(sampledGround, span.terrainLodDiffuse.secondary, rank);
      }
      if (
        (hit === cutoutHits?.[index] || span.unsupportedEffect === vehiclePropPaintEffect) &&
        span.bump &&
        chunk.mesh.terrainTangents &&
        this.lightingMaterials &&
        (chunk.mesh.kind !== "foliage" || this.webgpuPreview?.authoredTreeNormals)
      ) {
        promote(sampledCutoutNormals, span.bump, rank);
        if (span.plantSurface) promote(sampledCutoutNormals, span.plantSurface.spec, rank);
      }
    }
    const rankChunk = streetTexturePriority(
      this,
      camera,
      inView,
      focus,
      nativeRenderer && deferEdgeSamples,
    );
    const chunkFocus = (chunk: Chunk) => {
      if (occluded?.has(chunk)) return Infinity;
      return sampledChunks.get(chunk) ?? rankChunk(chunk);
    };
    const distance = ([left, bottom, , right, top]: Bounds) =>
      Math.max(0, left - x, x - right) ** 2 + Math.max(0, bottom - y, y - top) ** 2;
    const ordered = streetTextureOrder(visible, chunkFocus);
    this.canopyWanted = new Set(textureOrder(sampledCanopies));
    for (const { mesh, textureDemand } of ordered) {
      if (mesh.vegetation === undefined) continue;
      for (const id of textureDemand?.canopy ?? []) this.canopyWanted.add(id);
    }
    const nearbyTrees = this.loading
      ? undefined
      : this.installedMaterials?.nearbyTrees(camera.eye, this.textures, garageHidden);
    if (nearbyTrees) for (const id of nearbyTrees.atlases) this.canopyWanted.add(id);
    // Fill the visible queue first, then retain the textures for resident
    // packed groups so a quick turn can use their atlases immediately.
    const packedGroups = this.installedMaterials?.packedGroups(this.chunks);
    for (const chunk of packedGroups ?? this.chunks.values()) {
      const { mesh, textureDemand } = chunk;
      if (!mesh.packedSlodCenter) continue;
      const hidden = garageHidden?.(chunk);
      for (const id of textureDemand?.canopy ?? [])
        if (!hidden || this.canopyTextures.has(id) || this.canopyPending.has(id))
          this.canopyWanted.add(id);
    }
    const roadDetailVisible = streetFrustum(camera, 1, roadDetailFarDepth);
    const dynamic = new Map<string, number>();
    if (this.streamingDebug) {
      this.streamingDebug.camera = camera;
      const items: StreamingDebugItem[] = [];
      for (const chunk of ordered) {
        const { mesh, bounds } = chunk;
        if (
          mesh.kind === "collision" ||
          mesh.kind === "navigation" ||
          occluded?.has(chunk) ||
          this.superseded(mesh)
        )
          continue;
        const spans = mesh.appearance?.spans ?? [];
        const splitTerrain = mesh.kind === "terrain" && mesh.replaces && spans.length;
        if (!splitTerrain)
          items.push({
            chunk,
            bounds,
            range: chunkFocus(chunk),
            anchor: debugChunkAnchors?.get(chunk),
          });
        for (const [index, span] of spans.entries()) {
          if (span.overlay) {
            if (span.noDecalColor || this.webgpuPreview?.decalsEnabled === false) continue;
          } else if (!splitTerrain) continue;
          const extent = chunk.spanBounds?.[index] ?? (span.overlay ? bounds : undefined);
          if (!extent || !inView(extent, streetHorizon)) continue;
          items.push({
            chunk,
            span,
            bounds: extent,
            range: sampledSpans.get(span) ?? focus(extent),
            anchor: debugSpanAnchors?.get(span),
          });
        }
      }
      items.sort(
        (a, b) =>
          Number(a.chunk.mesh.kind === "skyline") - Number(b.chunk.mesh.kind === "skyline") ||
          comparePriority(a.range, b.range) ||
          compareKeys(a.chunk.mesh.id, b.chunk.mesh.id),
      );
      this.streamingDebug.items = items;
    }
    function rankPage(id: string, bounds: Bounds) {
      const near = sampledPages.get(id) ?? focus(bounds);
      if (near >= (dynamic.get(id) ?? Infinity)) return;
      dynamic.set(id, near);
    }
    const visibleSectorPages =
      nativeRenderer && this.sectorTerrainDetail ? new Set<string>() : undefined;
    for (const { textureBounds, sectorPageBounds } of ordered) {
      if (visibleSectorPages && sectorPageBounds)
        for (const [id, bounds] of sectorPageBounds) {
          if (this.textures.get(id) === null || !roadDetailVisible(bounds)) continue;
          visibleSectorPages.add(id);
          rankPage(id, bounds);
        }
      if (!textureBounds) continue;
      for (const [id, bounds] of textureBounds) {
        if (this.textures.get(id) === null || !inView(bounds, streetHorizon)) continue;
        rankPage(id, bounds);
      }
    }
    const rankedPages = textureOrder(dynamic, dynamicTextureLimit);
    // Edge hits can recover a page that missed the bounds-only cutoff. Keep
    // the first lookahead batch for the center and nearest geometry.
    const edgePages = textureOrder(sampledOuterPages).filter((id) => dynamic.has(id));
    const nearbyDynamic = [
      ...new Set([
        ...rankedPages.slice(0, streetTexturePlanning.terrainPagesInFlight),
        ...edgePages,
        ...rankedPages,
      ]),
    ].slice(0, dynamicTextureLimit);
    const rankedRoads: { group: NonNullable<Chunk["groundRoads"]>[number]; range: number }[] = [];
    for (const chunk of visible)
      for (const group of chunk.groundRoads ?? []) {
        if (inView(group.bounds, streetHorizon))
          rankedRoads.push({ group, range: sampledRoads.get(group.road) ?? focus(group.bounds) });
      }
    rankedRoads.sort(
      (a, b) =>
        comparePriority(a.range, b.range) ||
        compareKeys(a.group.road.textures[0], b.group.road.textures[0]),
    );
    const groundRoads = rankedRoads.map(({ group }) => group);
    this.groundPlan = this.planTextureSet(ordered, true, [], [], textureOrder(sampledGround));
    this.webgpuPreview?.setGroundTextureDemand(this.groundPlan.wanted);
    const materials = new Map<string, number>(),
      nearbyMaterials = new Map<string, number>(),
      nearbyGroundMaterials = new Map<string, number>(),
      decals = new Map<string, number>();
    const visibleFacades = new Map<string, number>(),
      visiblePanels = new Map<string, number>(),
      closeMaterials = new Map<string, number>();
    let nearbyBatches: Map<string, number> | undefined;
    const skylineCloseMaterials = new Map<string, number>();
    const nativeSkylineScores = this.webgpuPreview?.acceptsStreamingSources
      ? new Map<string, number>()
      : undefined;
    const aerialSkyline =
      this.flightTerrain && nativeSkylineScores ? new Map<string, number>() : undefined;
    const nearbyProps: { range: number; surface: string; other: string[] }[] = [];
    const skylineMaterials = new Map<string, number>(),
      lowSkylineMaterials = new Map<string, number>(),
      waterDecals = new Map<string, number>();
    const waterCoverage =
      rendererReview.waterHeightCoverage && this.webgpuPreview?.acceptsStreamingSources
        ? new Map<string, number>()
        : undefined;
    const objectNormals = new Map(sampledCutoutNormals);
    const layeredMaterials: { ids: string[]; score: number; focus?: number }[] = [];
    const onScreen = streetFrustum(camera);
    const mipTargets = new StreetMaterialMap<string, number>();
    function materialScore(bounds: Bounds, range: number, visible: boolean) {
      const [x0, y0, z0, x1, y1, z1] = bounds;
      const dx = x1 - x0,
        dy = y1 - y0,
        dz = z1 - z0;
      return (
        (Math.max(dx * dy, dx * dz, dy * dz) / (25 + range)) *
        (visible ? 1 + 0.9 / (1 + range / 1024) : 0.12)
      );
    }
    const roadNormalVisible = streetFrustum(camera, 1, 32);
    const nativeSurfaceSources = this.webgpuPreview ? new Set<string>() : undefined;
    const nativeEarlySurfaceSources = nativeSurfaceSources && new Set<string>();
    for (const id of nearbyDynamic) {
      nativeEarlySurfaceSources?.add(id);
      if (visibleSectorPages?.has(id)) nativeSurfaceSources?.add(id);
    }
    const nativeRoadDecalMaskGroups =
      nativeSurfaceSources && new Map<string, { ids: [string, string]; score: number }>();
    const nativeVisibleRoadDecals =
      nativeSurfaceSources && new Map<string, { ids: string[]; score: number }>();
    type ProjectedInputs = {
      ids: string[];
      area: number;
      glass?: true;
      illumination?: string;
      paneNormal?: string;
      compactDirt?: string;
      instanced?: true;
    };
    const nativeRoomGroups = nativeSurfaceSources && new Map<string, ProjectedInputs>();
    const nativeLayeredFacades = new Map<string, ProjectedInputs>();
    const nativeOpaqueFacades = new Map<string, ProjectedInputs>();
    const nativeDistantFacades = nativeSurfaceSources && new Map<string, ProjectedInputs>();
    const nativePaletteCutoutFacades = new Map<string, ProjectedInputs>();
    const nativePalettePropGroups = new Map<string, ProjectedInputs>();
    const nativeCoarsePropGroups = new Map<string, ProjectedInputs>();
    const closePropInputs = new Set<string>();
    const interiorInputs = nativeEarlySurfaceSources && new Map<string, number>();
    const approachRange = streetTexturePlanning.interiorApproachMeters ** 2;
    const nativeExteriorDecals = nativeSurfaceSources && new Map<string, number>();
    const nativeLayeredExteriorDecals = nativeSurfaceSources && new Map<string, ProjectedInputs>();
    const nativeSignGroups = new Map<string, ProjectedInputs>();
    const nativeFoliageGroups = new Map<string, ProjectedInputs>();
    const nativeMixedFoliageGroups = new Map<string, ProjectedInputs>();
    const nativeCanopyScores = nativeSurfaceSources && new Map<string, number>();
    const rankPackedCanopy =
      this.webgpuPreview && streetWebgpuFixedTextureBudget(this.webgpuPreview.residency);
    const compactMaterialSides = new Map<string, number>();
    const recordFacade = (
      groups: typeof nativeLayeredFacades,
      ids: string[],
      extent: Bounds,
      compactDirt?: string,
      instanced?: true,
    ) => {
      const screen = projectedBounds(extent);
      if (!screen) return;
      const [x0, y0, x1, y1] = screen;
      const area =
        Math.max(0, Math.min(1, x1) - Math.max(-1, x0)) *
        Math.max(0, Math.min(1, y1) - Math.max(-1, y0));
      const score =
        area /
        (1 + Math.sqrt(streetDistance(extent, camera.eye)) / streetWebgpuNearPropPrefetchMeters);
      const key = ids.join(",");
      const previous = groups.get(key);
      if (score > (previous?.area ?? 0))
        groups.set(key, {
          ids,
          area: score,
          compactDirt,
          instanced: instanced || previous?.instanced,
        });
      else if (instanced && previous) previous.instanced = true;
    };
    const nearPaletteProps = new Map<string, { range: number; bump?: string; mask?: string }>();
    const visibleAffine = nativeSurfaceSources && new Map<string, VisibleMeshMaterial>();
    const visibleRigid = nativeSurfaceSources && new Map<string, VisibleMeshMaterial>();
    const visibleFoliage = nativeSurfaceSources && new Map<string, VisibleMeshMaterial>();
    const placedTreeColors = nativeSurfaceSources && new Map<string, number>();
    const visiblePackedGrass = nativeSurfaceSources && new Map<string, VisibleMeshMaterial>();
    const plantLightingInputs =
      this.webgpuPreview?.authoredTreeNormals && this.lightingMaterials
        ? new Set(sampledCutoutNormals.keys())
        : undefined;
    const nearNativeMesh =
      nativeSurfaceSources && streetFrustum(camera, 1, streetWebgpuMeshRecovery.foliageRangeMeters);
    for (const { road, bounds } of groundRoads) {
      const near = roadNormalVisible(bounds);
      // Distant visible roads still need the authored base layers and height blend.
      if (nativeSurfaceSources && !near && onScreen(bounds, streetHorizon)) {
        for (const key of road.textures)
          nativeSurfaceSources.add(this.closeTextures.get(key) ? closeMaterialPrefix + key : key);
        for (const key of road.height?.textures ?? []) if (key) nativeSurfaceSources.add(key);
        if (road.tint && !road.tint.surfaceAlpha) nativeSurfaceSources.add(road.tint.texture);
      }
      if (nativeSurfaceSources && near) {
        for (const key of road.textures) {
          nativeSurfaceSources.add(key);
          nativeSurfaceSources.add(closeMaterialPrefix + key);
        }
        for (const key of road.height?.textures ?? []) if (key) nativeSurfaceSources.add(key);
        for (const key of road.normals?.textures ?? []) nativeSurfaceSources.add(key);
        for (const key of road.detail?.textures ?? []) nativeSurfaceSources.add(key);
        if (road.tint) nativeSurfaceSources.add(road.tint.texture);
        if (road.parallax) nativeSurfaceSources.add(road.parallax.texture);
      }
      if (road.detail && roadDetailVisible(bounds))
        layeredMaterials.push({
          ids: [...new Set(road.detail.textures)],
          score: materialScore(bounds, streetDistance(bounds, camera.eye), true),
          focus: sampledRoads.get(road),
        });
      if (road.normals && near) {
        this.terrainDetailSupported ??= Boolean(
          this.webgpuPreview ||
          (this.gl &&
            this.gl.getParameter(this.gl.MAX_TEXTURE_IMAGE_UNITS) > terrainDetailUnits[3]),
        );
        if (this.terrainDetailSupported)
          layeredMaterials.push({
            ids: [...new Set(road.normals.textures)],
            score: materialScore(bounds, streetDistance(bounds, camera.eye), true),
            focus: sampledRoads.get(road),
          });
      }
    }
    // Keep the per-chunk scan independently optimizable from plan setup and
    // ranking. They share the same accumulators for this view.
    const collectChunkMaterials = (chunk: Chunk) => {
      const { mesh, visibilityKind: kind, horizon, bounds, spanBounds, textureDemand } = chunk;
      const atlas = chunk.nativeCanopyTexture;
      if (
        nativeCanopyScores &&
        atlas &&
        (!mesh.packedSlodCenter || rankPackedCanopy) &&
        onScreen(bounds, horizon)
      ) {
        const score = materialScore(bounds, streetDistance(bounds, camera.eye), true);
        nativeCanopyScores.set(atlas, Math.max(score, nativeCanopyScores.get(atlas) ?? 0));
      }
      if (
        nearNativeMesh &&
        textureDemand?.nativeMeshSpans?.length &&
        !mesh.roller &&
        !mesh.packedSlodCenter &&
        ((kind === "foliage" && chunk.nativeFoliage) ||
          (kind === "prop" && mesh.instances?.affine && !mesh.packedVegetationTint))
      ) {
        const selected =
          kind === "prop"
            ? visibleAffine
            : nearNativeMesh(bounds)
              ? mesh.packedVegetationTint
                ? visiblePackedGrass
                : visibleFoliage
              : undefined;
        const groupInputs = selected && selected === visibleFoliage ? new Set<string>() : undefined;
        let hasOpaque = false,
          hasCutout = false;
        if (selected && onScreen(bounds, horizon))
          for (const index of textureDemand.nativeMeshSpans) {
            const span = mesh.appearance!.spans[index];
            const { texture } = span;
            const bump =
              kind !== "foliage" || this.webgpuPreview?.authoredTreeNormals ? span.bump : undefined;
            if (!texture || this.textures.get(texture) === null) continue;
            const extent = spanBounds?.[index] ?? bounds;
            if (!(kind === "foliage" ? nearNativeMesh(extent) : onScreen(extent, horizon)))
              continue;
            const range = streetDistance(extent, camera.eye);
            const score = materialScore(extent, range, true);
            const spec = bump && span.plantSurface?.spec;
            if (
              kind === "foliage" &&
              plantLightingInputs &&
              spec &&
              range <= streetWebgpuMeshRecovery.foliageRetryMeters ** 2 &&
              isBatchSurface(spec)
            ) {
              nearbyBatches ??= new Map();
              nearbyBatches.set(texture, Math.max(nearbyBatches.get(texture) ?? 0, score));
            }
            if (score > (selected.get(texture)?.score ?? 0))
              selected.set(texture, { score, bump, spec });
            if (groupInputs) {
              if (placedTreeColors && mesh.vegetation === undefined)
                promote(placedTreeColors, texture, range);
              hasCutout ||= Boolean(span.cutout);
              hasOpaque ||= !span.cutout;
              groupInputs.add(texture);
              if (this.closeTextures.get(texture)) groupInputs.add(closeMaterialPrefix + texture);
            }
            // Both packed and affine foliage need the source maps decoded.
            // The recovery list below only retains uploads of available maps.
            if (
              bump &&
              this.lightingMaterials &&
              (groupInputs || selected === visiblePackedGrass)
            ) {
              groupInputs?.add(bump);
              if (spec) groupInputs?.add(spec);
              if (spec && plantLightingInputs && this.textures.get(texture)) {
                plantLightingInputs.add(bump);
                plantLightingInputs.add(spec);
              }
              promote(objectNormals, bump, range);
              if (spec) promote(objectNormals, spec, range);
            }
          }
        if (groupInputs?.size)
          recordFacade(
            hasOpaque && hasCutout ? nativeMixedFoliageGroups : nativeFoliageGroups,
            [...groupInputs],
            bounds,
          );
      }
      if (
        nativeSurfaceSources &&
        textureDemand?.groundDecalSpans?.length &&
        (kind === "terrain" || kind === "road") &&
        (roadNormalVisible(bounds) || onScreen(bounds, streetHorizon))
      ) {
        for (const index of textureDemand.groundDecalSpans) {
          const span = mesh.appearance!.spans[index];
          if (!span.texture) continue;
          const extent = spanBounds?.[index] ?? bounds,
            near = roadNormalVisible(extent);
          const masks = span.decalLayers && span.decalTintMasks;
          if (near) {
            nativeSurfaceSources.add(span.texture);
            for (const id of span.decalLayers ?? []) if (id) nativeSurfaceSources.add(id);
            for (const id of masks ?? []) nativeSurfaceSources.add(id);
          }
          if (
            !masks ||
            !span.decalLayers ||
            span.decalTintMask ||
            span.frontOnlyDecal ||
            span.surfacePalette ||
            span.surfacePaletteAlternate ||
            span.surfacePaletteBackBlend ||
            span.surfaceDecalBlend ||
            span.propLayers
          )
            continue;
          const score = materialScore(extent, streetDistance(extent, camera.eye), true);
          if (near && nativeRoadDecalMaskGroups) {
            const key = masks.join(",");
            if (score > (nativeRoadDecalMaskGroups.get(key)?.score ?? 0))
              nativeRoadDecalMaskGroups.set(key, { ids: masks, score });
          } else if (nativeVisibleRoadDecals && onScreen(extent, streetHorizon)) {
            const [second, control] = span.decalLayers;
            const ids = control
              ? [span.texture, second, control, ...masks]
              : [span.texture, second, ...masks];
            const key = ids.join(",");
            if (score > (nativeVisibleRoadDecals.get(key)?.score ?? 0))
              nativeVisibleRoadDecals.set(key, { ids, score });
          }
        }
      }
      if (kind === "skyline") {
        const selected =
          mesh.drawDistance === lowSkylineHorizon ? lowSkylineMaterials : skylineMaterials;
        const sector = aerialSkyline && terrainSectorLod.test(mesh.modelName ?? "");
        for (const i of textureDemand?.skylineSpans ?? []) {
          const texture = mesh.appearance!.spans[i].texture!;
          if (this.textures.get(texture) === null) continue;
          const extent = spanBounds?.[i] ?? bounds;
          if (!onScreen(extent, horizon)) continue;
          const range = streetDistance(extent, camera.eye);
          const score = materialScore(extent, range, true);
          selected.set(texture, Math.max(score, selected.get(texture) ?? 0));
          if (aerialSkyline && (sector || range <= streetTerrainTileSize ** 2))
            aerialSkyline.set(texture, Math.max(score, aerialSkyline.get(texture) ?? 0));
          // A skyline drawable can be the only authored shell for a large
          // object. Let its atlas compete with nearby opaque surfaces.
          if (selected === skylineMaterials)
            skylineCloseMaterials.set(
              texture,
              Math.max(score, skylineCloseMaterials.get(texture) ?? 0),
            );
          if (nativeSkylineScores) {
            const projected = projectedBounds(extent);
            const area = projected
              ? Math.max(0, Math.min(1, projected[2]) - Math.max(-1, projected[0])) *
                Math.max(0, Math.min(1, projected[3]) - Math.max(-1, projected[1]))
              : 4;
            nativeSkylineScores.set(texture, Math.max(area, nativeSkylineScores.get(texture) ?? 0));
          }
        }
        return;
      }
      if (kind === "water") {
        if (!onScreen(bounds)) return;
        const range = streetDistance(bounds, camera.eye);
        if (waterCoverage)
          for (const part of mesh.inlandWater?.parts ?? []) {
            const key = waterHeightCoverageKey(part);
            if (
              key &&
              !this.terrainMissing.has(key) &&
              range < (waterCoverage.get(key) ?? Infinity)
            )
              waterCoverage.set(key, range);
          }
        for (const { texture, overlay } of mesh.appearance?.spans ?? [])
          if (
            overlay &&
            texture &&
            this.textures.get(texture) !== null &&
            range < (waterDecals.get(texture) ?? Infinity)
          )
            waterDecals.set(texture, range);
        return;
      }
      const bridgeMaterials =
        kind === "road" && this.webgpuPreview?.authoredBridgeMaterials === true;
      if (kind === "terrain" || bridgeMaterials) {
        for (const i of textureDemand?.groundMaterialSpans ?? []) {
          const {
            texture,
            ground,
            overlay,
            fallback,
            decalTintMasks,
            staticLayers,
            surfacePalette,
          } = mesh.appearance!.spans[i];
          const extent = spanBounds?.[i] ?? bounds;
          const range = streetDistance(extent, camera.eye);
          if (
            staticLayers &&
            (bridgeMaterials ? staticLayers.bridgePalette && !overlay : range < 24 ** 2) &&
            onScreen(extent, streetHorizon)
          ) {
            const score = materialScore(extent, range, true);
            const ids = staticLayerTextures(staticLayers);
            layeredMaterials.push({ ids, score });
            for (const id of ids) nativeEarlySurfaceSources?.add(id);
            if (
              staticLayers.dirt &&
              (!staticLayers.dirtOverlayUv1 || this.webgpuPreview?.authoredPavementDetail) &&
              (nativeRenderer || staticLayers.pavementDirtGain === undefined)
            )
              layeredMaterials.push({ ids: [authoredDiffusePrefix + staticLayers.dirt], score });
            if (this.webgpuPreview?.authoredPavementDetail) {
              const details = this.staticLayerDetailInputs(staticLayers, ids);
              if (details.length) layeredMaterials.push({ ids: details, score });
            }
            const normalKeys = this.staticLayerNormalKeys(staticLayers);
            if (normalKeys) {
              const normals = normalKeys.map((key) => terrainNormalPrefix + key);
              layeredMaterials.push({ ids: normals, score });
              for (const id of normals) nativeEarlySurfaceSources?.add(id);
            }
          }
          if (bridgeMaterials) continue;
          if (decalTintMasks && onScreen(extent, streetHorizon))
            layeredMaterials.push({
              ids: decalTintMasks,
              score: materialScore(extent, range, true),
            });
          if (
            typeof surfacePalette === "string" &&
            range < 24 ** 2 &&
            onScreen(extent, streetHorizon)
          )
            layeredMaterials.push({
              ids: [surfacePalette],
              score: materialScore(extent, range, true),
            });
          if (
            !mesh.replaces ||
            !texture ||
            ground !== false ||
            overlay ||
            !fallback ||
            texture.startsWith(dynamicTerrainPrefix) ||
            this.textures.get(texture) === null
          )
            continue;
          if (
            range < 24 ** 2 &&
            range < (nearbyGroundMaterials.get(texture) ?? Infinity) &&
            onScreen(extent, streetHorizon)
          )
            nearbyGroundMaterials.set(texture, range);
        }
        return;
      }
      if (kind !== "structure" && kind !== "prop") return;
      const objectRange = streetDistance(bounds, camera.eye),
        objectInFrame = onScreen(bounds, horizon);
      const objectScore = materialScore(bounds, objectRange, objectInFrame);
      const spans = mesh.appearance?.spans;
      const propFocus = sampledChunks.get(chunk);
      const objectWithinRoadFrustum = roadNormalVisible(bounds);
      if (
        nativeEarlySurfaceSources &&
        objectInFrame &&
        objectWithinRoadFrustum &&
        spans?.some((span) => span.overlay && span.texture?.startsWith(signGlyphPrefix))
      ) {
        const ids = new Set<string>();
        for (const span of spans) {
          const { texture, bump } = span;
          if (
            !texture ||
            span.noDecalColor ||
            (span.overlay && !texture.startsWith(signGlyphPrefix))
          )
            continue;
          ids.add(texture);
          if (this.closeTextures.get(texture)) ids.add(closeMaterialPrefix + texture);
          if (bump && this.lightingMaterials) ids.add(bump);
        }
        if (ids.size) recordFacade(nativeSignGroups, [...ids], bounds);
      }
      if (!textureDemand?.objectSpans?.length) return;
      let propRange = Infinity;
      if (kind === "prop" && mesh.instances && !mesh.instances.affine && objectRange < 32 ** 2) {
        const { poses } = mesh.instances;
        for (let at = 0; at < poses.length; at += streetRigidInstanceLayout.strideFloats) {
          const px = poses[at],
            py = poses[at + 1],
            pz = poses[at + 2];
          const range = (px - x) ** 2 + (py - y) ** 2 + (pz - z) ** 2;
          if (
            range < 32 ** 2 &&
            range < propRange &&
            onScreen([px - 1, py - 1, pz - 1, px + 1, py + 1, pz + 1], horizon)
          )
            propRange = range;
        }
      }
      let propSurface: string | undefined,
        propSurfaceCount = 0;
      let paletteCutoutDecals: string[] | undefined;
      const propTextures = Number.isFinite(propRange) ? new Set<string>() : undefined;
      const coarseProp =
        !propTextures &&
        objectInFrame &&
        kind === "prop" &&
        mesh.instances &&
        !mesh.instances.affine &&
        objectRange >= 32 ** 2 &&
        objectRange < streetWebgpuCoarseProps.rangeMeters ** 2;
      const palettePropInputs =
        nativeEarlySurfaceSources && (propTextures || coarseProp)
          ? new Map<string, { bump?: string; mask?: string }>()
          : undefined;
      for (const index of textureDemand.objectSpans) {
        const span = spans![index];
        const {
          texture,
          bump,
          overlay,
          ground,
          count,
          propLayers: authored,
          staticLayers: decodedStaticLayers,
          room,
          decalTintMask,
          surfacePalette,
          surfaceDecalBlend,
        } = span;
        const staticLayers =
          decodedStaticLayers?.authoredProp && !this.webgpuPreview?.authoredPropMaterials
            ? undefined
            : decodedStaticLayers;
        const extent = spanBounds?.[index];
        const inFrame = extent ? onScreen(extent, horizon) : objectInFrame;
        const surfaceFocus = sampledSpans.get(span);
        if (!texture && bump && inFrame && this.lightingMaterials) {
          const range = streetDistance(extent ?? bounds, camera.eye);
          if (!this.loading || range < streetWebgpuNearPropPrefetchMeters ** 2) {
            if (range < (objectNormals.get(bump) ?? Infinity)) objectNormals.set(bump, range);
            nativeSurfaceSources?.add(bump);
          }
        }
        const demandLayers = (ids: string[]) =>
          layeredMaterials.push({ ids, score: objectScore, focus: surfaceFocus });
        const closeFacade = Boolean(
          nativeEarlySurfaceSources &&
          kind === "structure" &&
          !mesh.instances &&
          (extent ? roadNormalVisible(extent) : objectWithinRoadFrustum),
        );
        const instanceMask =
          span.instancePalette && typeof surfacePalette === "string" ? surfacePalette : undefined;
        const nativePaletteProp =
          !span.pairedSignBacking &&
          !span.surfacePaletteAlternate &&
          (span.instancePalette
            ? surfacePalette === true || instanceMask
            : surfacePalette === true && !span.surfacePaletteBackBlend);
        if (
          nativeEarlySurfaceSources &&
          texture &&
          nativePaletteProp &&
          !overlay &&
          propRange <= streetWebgpuNearPropPrefetchMeters ** 2 &&
          (extent ? roadNormalVisible(extent) : objectWithinRoadFrustum) &&
          propRange < (nearPaletteProps.get(texture)?.range ?? Infinity)
        )
          nearPaletteProps.set(texture, { range: propRange, bump, mask: instanceMask });
        if (
          (authored ||
            staticLayers ||
            room ||
            decalTintMask ||
            surfacePalette ||
            surfaceDecalBlend) &&
          inFrame
        ) {
          if (
            authored &&
            mesh.instances?.propLayerControls &&
            (!authored.dirt || mesh.instances.propDirtControls)
          )
            demandLayers(propLayerTextures(authored));
          if (staticLayers) {
            const ids = staticLayerTextures(staticLayers);
            demandLayers(ids);
            const drawInputs = closeFacade ? [...ids] : undefined;
            const dirt = staticLayers.dirt ? authoredDiffusePrefix + staticLayers.dirt : undefined;
            if (dirt) {
              demandLayers([dirt]);
              drawInputs?.push(dirt);
            }
            const normalKeys = this.staticLayerNormalKeys(staticLayers);
            if (normalKeys) {
              const normals = normalKeys.map((key) => terrainNormalPrefix + key);
              demandLayers(normals);
              drawInputs?.push(...normals);
            }
            const details = this.staticLayerDetailInputs(staticLayers, ids);
            if (details.length) {
              demandLayers(details);
              drawInputs?.push(...details);
            }
            if (drawInputs && !overlay)
              recordFacade(nativeLayeredFacades, [...new Set(drawInputs)], extent ?? bounds, dirt);
          }
          if (decalTintMask) demandLayers([decalTintMask]);
          if (typeof surfacePalette === "string") demandLayers([surfacePalette]);
          if (surfaceDecalBlend) demandLayers([surfaceDecalBlend.control, surfaceDecalBlend.dirt]);
          if (room && this.roomTexturesSupported) {
            // A failed projection must not disqualify a usable WebGPU cube.
            const ids = [streetInteriorCubePrefix + room.colorCube];
            const projection = authoredDiffusePrefix + room.projected;
            if (!nativeRoomGroups || !this.terrainMissing.has(projection)) ids.push(projection);
            const optics = nativeRoomGroups && room.optics;
            let illumination: string | undefined, paneNormal: string | undefined;
            if (optics) {
              const light = streetInteriorCubePrefix + optics.lightCube;
              if (!this.terrainMissing.has(light)) {
                ids.push(light);
                illumination = light;
              }
              if (optics.normal) {
                const normal = terrainNormalPrefix + optics.normal;
                if (!this.terrainMissing.has(normal)) {
                  ids.push(normal);
                  paneNormal = normal;
                }
              }
            }
            demandLayers(ids);
            const glass = optics
              ? roomSurfaceTextures(optics).filter(
                  (key, i, all) => !this.terrainMissing.has(key) && all.indexOf(key) === i,
                )
              : room.glass && roomGlassTextures(room.glass);
            if (glass) demandLayers(glass);
            if (nativeRoomGroups && !this.terrainMissing.has(ids[0])) {
              const screen = projectedBounds(extent ?? bounds);
              if (screen) {
                const [x0, y0, x1, y1] = screen;
                const area =
                  Math.max(0, Math.min(1, x1) - Math.max(-1, x0)) *
                  Math.max(0, Math.min(1, y1) - Math.max(-1, y0));
                const group = [
                  ...ids,
                  ...(glass ?? []),
                  ...(texture
                    ? [this.closeTextures.get(texture) ? closeMaterialPrefix + texture : texture]
                    : []),
                ];
                const weighted =
                  area /
                  (1 +
                    Math.sqrt(streetDistance(extent ?? bounds, camera.eye)) /
                      streetWebgpuNearPropPrefetchMeters);
                const key = group.join(",");
                if (weighted > (nativeRoomGroups.get(key)?.area ?? 0))
                  nativeRoomGroups.set(key, {
                    ids: group,
                    area: weighted,
                    illumination,
                    paneNormal,
                    glass: glass ? true : undefined,
                  });
              }
            }
          }
        }
        if (
          texture &&
          !ground &&
          !texture.startsWith(dynamicTerrainPrefix) &&
          this.textures.get(texture) !== null
        ) {
          const range = extent ? streetDistance(extent, eye) : objectRange;
          const requestedSide =
            nativeRenderer && inFrame && texture.startsWith("0x")
              ? (mipTargets.get(texture) ?? 0)
              : undefined;
          if (requestedSide !== undefined && requestedSide !== streetBudgets.materialSide) {
            const ordinary =
              !overlay &&
              !authored &&
              (!staticLayers || staticLayers.authoredProp) &&
              !room &&
              !span.cutout &&
              !span.road &&
              !span.instancePalette &&
              !surfacePalette;
            const target = ordinary
              ? streetScreenMipSide(
                  extent ?? bounds,
                  camera,
                  streetBudgets.materialSide,
                  projectedBounds,
                )
              : streetBudgets.materialSide;
            mipTargets.set(texture, Math.max(requestedSide, target));
          }
          const score =
            (extent ? materialScore(extent, range, inFrame) + objectScore * 0.08 : objectScore) *
            (kind === "prop" ? 0.45 : 1);
          propTextures?.add(texture);
          if (overlay) {
            if (inFrame) {
              decals.set(texture, Math.max(score, decals.get(texture) ?? 0));
              if (propTextures && supportsNativeSimpleDecal(span))
                closeMaterials.set(texture, Math.max(score, closeMaterials.get(texture) ?? 0));
              if (texture.startsWith(signGlyphPrefix)) nativeEarlySurfaceSources?.add(texture);
              else if (
                nativeLayeredExteriorDecals &&
                span.decalLayers &&
                supportsNativeLayeredExteriorDecal(mesh, span)
              ) {
                const [secondary, control] = span.decalLayers;
                recordFacade(
                  nativeLayeredExteriorDecals,
                  control ? [texture, secondary, control] : [texture, secondary],
                  extent ?? bounds,
                  undefined,
                  mesh.instances ? true : undefined,
                );
              } else if (
                nativeExteriorDecals &&
                !mesh.interior &&
                supportsNativeSimpleDecal(span) &&
                (closeFacade ||
                  (kind === "prop" &&
                    !mesh.instances?.affine &&
                    (extent ? roadNormalVisible(extent) : objectWithinRoadFrustum)))
              )
                nativeExteriorDecals.set(
                  texture,
                  Math.max(score, nativeExteriorDecals.get(texture) ?? 0),
                );
            }
            continue;
          }
          if (
            palettePropInputs &&
            nativePaletteProp &&
            !authored &&
            !staticLayers &&
            !room &&
            inFrame
          )
            palettePropInputs.set(texture, { bump, mask: instanceMask });
          if (
            visibleRigid &&
            propTextures &&
            inFrame &&
            !nativePaletteProp &&
            !mesh.packedSlodCenter &&
            !mesh.packedVegetationTint &&
            !authored &&
            !staticLayers &&
            !room &&
            !span.water &&
            !span.terrain &&
            !span.road &&
            !span.instancePalette &&
            !span.pairedSignBacking &&
            !span.surfacePaletteAlternate &&
            !span.surfacePaletteBackBlend &&
            typeof surfacePalette !== "string"
          ) {
            const score = 1 / (1 + propRange);
            if (score > (visibleRigid.get(texture)?.score ?? 0))
              visibleRigid.set(texture, { score, bump });
            // A sampled nearby prop owns these other visible opaque spans.
            // Keep their inputs ahead of background work, after direct hits.
            if (propFocus !== undefined) promote(sampledPropMaterials, texture, 1 + propFocus);
          }
          // A doorway can expose dozens of small surfaces before a focus
          // sample hits one. Get their colors ahead of their normal maps.
          if (interiorInputs && mesh.interior && range < approachRange && inFrame) {
            promote(interiorInputs, texture, range);
            if (bump && this.lightingMaterials)
              promote(interiorInputs, bump, approachRange + range);
          }
          if (nativeEarlySurfaceSources && objectRange < 32 ** 2 && inFrame) {
            closePropInputs.add(
              this.closeTextures.get(texture) ? closeMaterialPrefix + texture : texture,
            );
            if (bump && this.lightingMaterials) closePropInputs.add(bump);
          }
          if (closeFacade && !staticLayers && !room && !authored) {
            const paletteCutout =
              surfacePalette === true &&
              span.cutout &&
              !span.instancePalette &&
              !span.pairedSignBacking &&
              !span.surfacePaletteAlternate &&
              !span.surfacePaletteBackBlend;
            if (!surfacePalette || paletteCutout) {
              const ids = [
                this.closeTextures.get(texture) ? closeMaterialPrefix + texture : texture,
              ];
              if (bump && this.lightingMaterials) ids.push(bump);
              if (paletteCutout && !mesh.interior) {
                if (!paletteCutoutDecals) {
                  const decals = new Map<string, number>();
                  for (const [decalIndex, decal] of spans?.entries() ?? []) {
                    if (
                      !decal.texture ||
                      this.textures.get(decal.texture) === null ||
                      !decal.overlay ||
                      decal.ground ||
                      decal.noDecalColor ||
                      !supportsNativeSimpleDecal(decal)
                    )
                      continue;
                    const decalBounds = spanBounds?.[decalIndex] ?? bounds;
                    if (!roadNormalVisible(decalBounds)) continue;
                    const score = materialScore(
                      decalBounds,
                      streetDistance(decalBounds, camera.eye),
                      true,
                    );
                    decals.set(decal.texture, Math.max(score, decals.get(decal.texture) ?? 0));
                  }
                  paletteCutoutDecals = textureOrder(
                    decals,
                    streetWebgpuFacadeRecovery.paletteCutoutDecalsPerGroup,
                    true,
                  );
                }
                ids.push(...paletteCutoutDecals);
              }
              recordFacade(
                paletteCutout ? nativePaletteCutoutFacades : nativeOpaqueFacades,
                ids,
                extent ?? bounds,
              );
            }
          }
          if (kind === "structure" && inFrame && range < 32 ** 2) {
            nearbyMaterials.set(texture, Math.min(range, nearbyMaterials.get(texture) ?? Infinity));
          }
          if (inFrame && (kind === "structure" ? range < 32 ** 2 : propTextures !== undefined))
            closeMaterials.set(texture, Math.max(score, closeMaterials.get(texture) ?? 0));
          const visibleFacade = kind === "structure" && inFrame && range < 128 ** 2;
          if (visibleFacade)
            visibleFacades.set(texture, Math.max(score, visibleFacades.get(texture) ?? 0));
          if (
            nativeDistantFacades &&
            visibleFacade &&
            !mesh.instances &&
            !mesh.interior &&
            !closeFacade &&
            !authored &&
            !staticLayers &&
            !room &&
            !span.terrain &&
            !span.road &&
            !span.water &&
            !span.instancePalette &&
            !span.pairedSignBacking &&
            !span.surfacePaletteAlternate &&
            !span.surfacePaletteBackBlend &&
            typeof surfacePalette !== "string"
          ) {
            const ids = [this.closeTextures.get(texture) ? closeMaterialPrefix + texture : texture];
            if (bump && this.lightingMaterials && mesh.terrainTangents) ids.push(bump);
            recordFacade(nativeDistantFacades, ids, extent ?? bounds);
          }
          if (kind === "structure" && inFrame && extent && range >= 32 ** 2) {
            const dx = extent[3] - extent[0],
              dy = extent[4] - extent[1],
              height = extent[5] - extent[2];
            // Thin upright faces such as signs are easy to lose in the area
            // ranking for entire buildings, even when their artwork is visible.
            if (height > 0 && Math.min(dx, dy) <= 0.5 * Math.min(height, Math.max(dx, dy))) {
              const screen = projectedBounds(extent);
              if (screen) {
                const [left, bottom, right, top] = screen;
                const width = Math.max(0, Math.min(1, right) - Math.max(-1, left));
                const screenHeight = Math.max(0, Math.min(1, top) - Math.max(-1, bottom));
                const area = width * screenHeight;
                if (area >= 0.0005 && area <= 0.04)
                  visiblePanels.set(texture, Math.max(area, visiblePanels.get(texture) ?? 0));
              }
            }
          }
          if (propTextures) {
            if (
              count > propSurfaceCount ||
              (count === propSurfaceCount && propSurface !== undefined && texture < propSurface)
            ) {
              propSurface = texture;
              propSurfaceCount = count;
            }
          }
          if (
            this.lightingMaterials &&
            bump &&
            inFrame &&
            (!this.loading || range < 128 ** 2) &&
            range < (objectNormals.get(bump) ?? Infinity)
          )
            objectNormals.set(bump, range);
          materials.set(texture, Math.max(score, materials.get(texture) ?? 0));
        }
      }
      if (palettePropInputs) {
        const ids = new Set<string>();
        for (const [id, { bump, mask }] of palettePropInputs) {
          ids.add(this.closeTextures.get(id) ? closeMaterialPrefix + id : id);
          if (bump && this.lightingMaterials) ids.add(bump);
          if (mask) ids.add(mask);
        }
        if (ids.size > 1)
          recordFacade(
            coarseProp ? nativeCoarsePropGroups : nativePalettePropGroups,
            [...ids],
            bounds,
          );
      }
      if (propSurface && propTextures) {
        propTextures.delete(propSurface);
        nearbyProps.push({ range: propRange, surface: propSurface, other: [...propTextures] });
      }
    };
    for (const chunk of visible) collectChunkMaterials(chunk);
    // Keep small nearby facade pieces from losing every slot to larger roofs and walls.
    const nearLimit = Math.floor(streetBudgets.materialTextures * 0.16);
    const nearby = textureOrder(nearbyMaterials, nearLimit);
    nearbyProps.sort(
      (a, b) => comparePriority(a.range, b.range) || compareKeys(a.surface, b.surface),
    );
    const propBudget = Math.min(64, Math.floor(streetBudgets.materialTextures * 0.26));
    // Give each close prop a useful surface before fetching secondary spans.
    const propSurfaces = [...new Set(nearbyProps.map((prop) => prop.surface))].slice(
      0,
      Math.ceil(propBudget * 0.6),
    );
    const props = [
      ...new Set([...propSurfaces, ...nearbyProps.flatMap((prop) => prop.other)]),
    ].slice(0, propBudget);
    if (closeMaterialLimit) {
      const readable = (id: string) =>
        this.closeTextures.get(id) !== null &&
        (mipTargets.get(id) ?? streetBudgets.materialSide) >= streetBudgets.materialSide;
      // Fill spare foreground slots with nearby batch colours. Keep the base
      // while the authored top mip streams and leave existing requests first.
      if (nearbyBatches && closeMaterials.size < closeMaterialLimit) {
        for (const id of textureOrder(nearbyBatches, Infinity, true)) {
          if (!readable(id) || closeMaterials.has(id)) continue;
          closeMaterials.set(id, nearbyBatches.get(id)!);
          if (closeMaterials.size === closeMaterialLimit) break;
        }
      }
      const roadUpgrades = new Set<string>();
      for (const { road, bounds } of groundRoads) {
        if (distance(bounds) >= 32 ** 2) break;
        if (!onScreen(bounds, streetHorizon)) continue;
        for (const id of road.textures.slice(road.vertexOnly ? 0 : 1))
          if (id.startsWith(roadSurfacePrefix) && readable(id)) roadUpgrades.add(id);
      }
      const upgrades = this.loading
        ? [...this.closeWanted].filter(
            (id) =>
              !this.closeGroundWanted.has(id) &&
              (!this.usesNativeRenderer || (closeMaterials.has(id) && readable(id))),
          )
        : textureOrder(closeMaterials, Infinity, true).filter(readable);
      this.closeForegroundWanted = new Set(
        textureOrder(closeMaterials, closeMaterialLimit, true).filter(readable),
      );
      const skylineUpgrades = this.loading
        ? []
        : textureOrder(skylineCloseMaterials, Infinity, true)
            .filter(readable)
            .slice(0, closeMaterialLimit);
      const directGround = textureOrder(nearbyGroundMaterials).filter(readable);
      this.closeGroundWanted = new Set([...roadUpgrades, ...directGround]);
      this.closeWanted = new Set([
        ...this.closeGroundWanted,
        ...this.closeForegroundWanted,
        ...upgrades,
        ...skylineUpgrades,
      ]);
    }
    for (const [id, texture] of this.closeTextures)
      if (texture && !this.closeWanted.has(id) && !garageHidden) {
        if (
          this.usesNativeRenderer &&
          mipTargets.has(id) &&
          !this.closeGroundWanted.has(id) &&
          id.startsWith("0x")
        )
          continue;
        this.deleteMaterialTexture(texture);
        this.closeTextures.delete(id);
      }
    const byArea = textureOrder(materials, Infinity, true);
    const baseBudget = Math.max(
      nearby.length,
      Math.floor(streetBudgets.materialTextures * 0.55) - props.length,
    );
    const base = [...new Set([...nearby, ...byArea])].slice(0, baseBudget);
    const visibleDecals = textureOrder(decals, 16, true);
    const visibleWaterDecals = textureOrder(waterDecals, 6);
    // Aerial views expose many more of the authored skyline atlases. Give
    // them part of the existing fallback allowance after nearby loads settle.
    const standardSkylineLimit = Math.min(24, Math.floor(streetBudgets.materialTextures / 12));
    const aerialSkylineAllowance =
      this.flightTerrain && streetBudgets.materialSide >= 512
        ? Math.floor(streetBudgets.materialTextures / 10)
        : 0;
    const skylineLimit = this.loading ? 8 : standardSkylineLimit + aerialSkylineAllowance;
    const skyline = textureOrder(skylineMaterials, skylineLimit, true);
    const lowSkyline = textureOrder(lowSkylineMaterials, this.loading ? 0 : 4, true);
    const nearestGround = textureOrder(nearbyGroundMaterials, 4);
    // Keep the most exposed terrain sectors and nearby shells in the early
    // upload set as well. Otherwise an atlas can be decoded but stay gray
    // behind the rest of the skyline until the camera has flown past it.
    const flightAtlases = aerialSkyline
      ? textureOrder(aerialSkyline, streetWebgpuSkylineAtlas.earlyGroups, true)
      : [];
    for (const id of flightAtlases) nativeEarlySurfaceSources?.add(id);
    const interior = interiorInputs?.size
      ? textureOrder(interiorInputs, streetTexturePlanning.interiorApproachInputs)
      : [];
    const primary = new Set([
      ...textureOrder(sampledMaterials),
      ...textureOrder(sampledPropMaterials),
      ...fallbackAtlases,
      ...base.slice(0, 4),
      ...nearestGround,
      ...base.slice(4, 8),
      ...flightAtlases,
      ...interior.filter((id) => interiorInputs!.get(id)! < approachRange),
      ...props,
      ...(placedTreeColors?.size
        ? textureOrder(placedTreeColors, streetTexturePlanning.visiblePlacedTreeColors)
        : []),
      ...base.slice(8, 16),
      ...visibleDecals,
      ...visibleWaterDecals,
      ...base.slice(16),
      ...skyline,
      ...lowSkyline,
    ]);
    // Share the added allowance between visible panels and nearby facades.
    const visibleLimit = Math.floor(streetBudgets.materialTextures / 8);
    const panels = textureOrder(visiblePanels, Infinity, true)
      .filter((id) => !primary.has(id))
      .slice(0, Math.floor(visibleLimit / 2));
    for (const id of panels) primary.add(id);
    for (const id of textureOrder(visibleFacades, Infinity, true)
      .filter((id) => !primary.has(id))
      .slice(0, visibleLimit - panels.length))
      primary.add(id);
    this.materialMipTargets = mipTargets;
    this.materialPlanCamera = { ...camera, eye: [...camera.eye] };
    this.materialPlan = this.planTextureSet(ordered, false, nearbyDynamic, groundRoads, [
      ...primary,
    ]);
    // Queue off-screen reads behind visible work. Admit the corresponding
    // uploads too, or the staging cache can discard the pixels before a turn.
    if (!this.loading && this.installedMaterials && nativeEarlySurfaceSources) {
      const plan = this.materialPlan;
      const queueColor = (id: string) => {
        nativeEarlySurfaceSources.add(id);
        if (plan.wanted.has(id)) return;
        plan.wanted.add(id);
        if (!this.pending.has(id) && !this.textures.has(id)) plan.queue.push(id);
      };
      if (nearbyTrees) for (const id of nearbyTrees.colors) queueColor(id);
      const colors = this.installedMaterials.approachingOpaqueColors(
        camera,
        this.textures,
        garageHidden,
      );
      for (const id of colors) {
        if (!mipTargets.has(id)) mipTargets.set(id, streetTexturePlanning.turnColorSide);
        queueColor(id);
      }
    }
    const firstPage = nearbyDynamic[0];
    if (firstPage && sampledPages.get(firstPage) === -1)
      this.materialPlan.centerTerrainPage = firstPage;
    // A long tunnel can have several visible material groups at different depths.
    const layers: { terrain: TerrainLayers; near: number; center: number; focus?: number }[] = [];
    for (const chunk of visible) {
      for (const { terrain, bounds } of chunk.terrainLayers ?? []) {
        // Standalone layers follow the visible object's LOD. The terrain horizon
        // would leave its visible parts untextured before the object switches LOD.
        const horizon =
          terrain.standaloneDpm && chunk.mesh.kind !== "terrain" && this.webgpuPreview
            ? Infinity
            : streetHorizon;
        if (bounds && !inView(bounds, horizon)) continue;
        const extent = bounds ?? chunk.bounds;
        const [x0, y0, z0, x1, y1, z1] = extent;
        if (
          terrain.detail &&
          (!terrain.parallax || this.webgpuPreview?.supportsTerrainParallaxDetail) &&
          roadDetailVisible(extent)
        ) {
          this.terrainDetailSupported ??= Boolean(
            this.webgpuPreview ||
            (this.gl &&
              this.gl.getParameter(this.gl.MAX_TEXTURE_IMAGE_UNITS) > terrainDetailUnits[3]),
          );
          if (this.terrainDetailSupported)
            layeredMaterials.push({
              ids: [...new Set(terrain.detail.textures)],
              score: materialScore(extent, streetDistance(extent, camera.eye), true),
              focus: sampledLayers.get(terrain),
            });
        }
        const surfaceFocus = sampledLayers.get(terrain);
        layers.push({
          terrain,
          focus: surfaceFocus,
          near: surfaceFocus ?? focus(extent),
          center: (x - (x0 + x1) / 2) ** 2 + (y - (y0 + y1) / 2) ** 2 + (z - (z0 + z1) / 2) ** 2,
        });
      }
    }
    layers.sort(
      (a, b) =>
        comparePriority(a.near, b.near) ||
        comparePriority(a.center, b.center) ||
        compareKeys(a.terrain.textures[0], b.terrain.textures[0]),
    );
    const visibleObjectNormals = textureOrder(objectNormals);
    layeredMaterials.sort(
      (a, b) =>
        comparePriority(a.focus ?? 0, b.focus ?? 0) ||
        comparePriority(b.score, a.score) ||
        compareKeys(a.ids[0], b.ids[0]),
    );
    this.prepareTerrainTextures(
      layers,
      visibleObjectNormals,
      layeredMaterials,
      nativeSurfaceSources,
      waterCoverage ? textureOrder(waterCoverage) : undefined,
      visibleSectorPages,
      nativeEarlySurfaceSources,
      plantLightingInputs,
    );
    if (nativeSurfaceSources && nativeExteriorDecals) {
      for (const id of textureOrder(
        nativeExteriorDecals,
        streetWebgpuFacadeRecovery.decalMaterials,
        true,
      )) {
        nativeSurfaceSources.add(id);
        if (this.closeForegroundWanted.has(id)) nativeSurfaceSources.add(closeMaterialPrefix + id);
      }
    }
    if (nativeEarlySurfaceSources && nativeVisibleRoadDecals) {
      const ranked = [...nativeVisibleRoadDecals.values()].sort((a, b) =>
        comparePriority(b.score, a.score),
      );
      for (const { ids } of ranked.slice(0, streetWebgpuVisibleRoadDecalGroups))
        for (const id of ids) {
          nativeEarlySurfaceSources.add(id);
          compactMaterialSides.set(id, streetWebgpuCompactMip.minimumSide);
        }
    }
    const placedDecalSources = new Set<string>();
    if (nativeEarlySurfaceSources) {
      for (const [groups, limit] of [
        [nativeRoomGroups, streetWebgpuRoomRecovery.visibleGroups],
        [nativeLayeredFacades, streetWebgpuFacadeRecovery.layeredGroups],
        [nativeOpaqueFacades, streetWebgpuFacadeRecovery.opaqueGroups],
        [nativeLayeredExteriorDecals, streetWebgpuFacadeRecovery.layeredDecalGroups],
        [nativePaletteCutoutFacades, streetWebgpuFacadeRecovery.paletteCutoutGroups],
        [nativePalettePropGroups, streetWebgpuMeshRecovery.palettePropGroups],
        [nativeSignGroups, streetWebgpuMeshRecovery.signGroups],
        [nativeFoliageGroups, streetWebgpuMeshRecovery.foregroundFoliageGroups],
        [nativeMixedFoliageGroups, streetWebgpuMeshRecovery.mixedFoliageGroups],
      ] as const) {
        if (!groups?.size) continue;
        const sorted = [...groups.values()];
        const ranked: ProjectedInputs[] = [];
        if (groups === nativeMixedFoliageGroups) {
          // Compare the screen coverage gained per additional material.
          const covered = new Set(nativeEarlySurfaceSources);
          while (ranked.length < limit) {
            let best: ProjectedInputs | undefined,
              bestScore = 0;
            for (const group of sorted) {
              let missing = 0;
              for (const id of group.ids) if (!covered.has(id)) missing++;
              if (!missing) continue;
              const score = group.area / missing;
              if (score > bestScore) {
                best = group;
                bestScore = score;
              }
            }
            if (!best) break;
            ranked.push(best);
            for (const id of best.ids) covered.add(id);
          }
        } else {
          sorted.sort((a, b) => b.area - a.area);
          ranked.push(...sorted.slice(0, limit));
        }
        if (groups === nativeRoomGroups) {
          if (!ranked.some((group) => group.glass)) {
            const glass = sorted.find((group) => group.glass);
            if (glass) ranked[ranked.length - 1] = glass;
          }
          // One interior can have many curtain and glass variants. Recover
          // distinct cubes by screen area even when those variants fill the
          // budget for complete groups. Only the cube is required to draw.
          const cubes = new Set(ranked.map(({ ids }) => ids[0]));
          for (const { ids } of sorted) {
            if (cubes.size >= streetWebgpuRoomRecovery.visibleCubes) break;
            cubes.add(ids[0]);
          }
          for (const cube of cubes) nativeEarlySurfaceSources.add(cube);
          // Prioritize one matching light and normal per recovered cube.
          // Repeated curtains must not crowd other visible rooms out.
          for (const { ids, illumination, paneNormal } of sorted) {
            if (!cubes.delete(ids[0])) continue;
            if (illumination) nativeEarlySurfaceSources.add(illumination);
            if (paneNormal) nativeEarlySurfaceSources.add(paneNormal);
            if (!cubes.size) break;
          }
        }
        if (groups === nativeLayeredExteriorDecals && !ranked.some((group) => group.instanced)) {
          const instanced = sorted.find((group) => group.instanced);
          if (instanced) ranked[ranked.length - 1] = instanced;
        }
        for (const { ids, glass, compactDirt, instanced } of ranked) {
          for (const id of ids) {
            nativeEarlySurfaceSources.add(id);
            if (instanced && groups === nativeLayeredExteriorDecals) placedDecalSources.add(id);
          }
          if (
            groups === nativeLayeredFacades ||
            groups === nativeLayeredExteriorDecals ||
            groups === nativeSignGroups ||
            groups === nativePalettePropGroups ||
            groups === nativeMixedFoliageGroups ||
            glass
          )
            for (const id of ids) {
              const minimum =
                id === compactDirt
                  ? streetWebgpuFacadeRecovery.minimumDirtMipSide
                  : streetWebgpuCompactMip.minimumSide;
              compactMaterialSides.set(id, Math.max(minimum, compactMaterialSides.get(id) ?? 0));
            }
        }
      }
    }
    if (
      nativeSurfaceSources &&
      nativeEarlySurfaceSources &&
      visibleAffine &&
      visibleRigid &&
      visibleFoliage &&
      visiblePackedGrass
    ) {
      // Admit material uploads for actual central hits before peripheral groups.
      const foregroundSources = new Set<string>();
      for (const id of [...textureOrder(sampledMaterials), ...textureOrder(sampledPropMaterials)])
        if (!id.startsWith(dynamicTerrainPrefix))
          foregroundSources.add(this.closeTextures.get(id) ? closeMaterialPrefix + id : id);
      for (const id of textureOrder(sampledCutoutNormals)) foregroundSources.add(id);
      for (const { ids, focus } of layeredMaterials) {
        if (focus === undefined) break;
        for (const id of ids) foregroundSources.add(id);
      }
      // Keep close palette groups small so they can stream together with the road.
      const closePaletteProps = [...nearPaletteProps].sort(
        (a, b) => comparePriority(a[1].range, b[1].range) || compareKeys(a[0], b[0]),
      );
      const terrainPageUploads = nearbyDynamic
        .map((id) => this.textures.get(id))
        .filter((handle): handle is StreetTextureHandle => Boolean(handle));
      const visibleCanopyAtlases = [
        ...new Set([
          ...textureOrder(sampledCanopies),
          ...(nativeCanopyScores
            ? textureOrder(nativeCanopyScores, streetWebgpuCanopyResidency.atlasGroups, true)
            : []),
        ]),
      ].slice(0, streetWebgpuCanopyResidency.atlasGroups);
      if (nativeRoadDecalMaskGroups?.size) {
        const ranked = [...nativeRoadDecalMaskGroups.values()].sort((a, b) =>
          comparePriority(b.score, a.score),
        );
        for (const { ids } of ranked.slice(0, streetWebgpuNearRoadDecalMaskGroups))
          for (const id of ids) foregroundSources.add(id);
      }
      for (const [id, { bump, mask }] of closePaletteProps.slice(
        0,
        streetWebgpuNearPropPrefetchLimit,
      )) {
        foregroundSources.add(this.closeTextures.get(id) ? closeMaterialPrefix + id : id);
        if (bump && this.lightingMaterials) foregroundSources.add(bump);
        if (mask) foregroundSources.add(mask);
      }
      for (const id of interior) nativeEarlySurfaceSources.add(id);
      for (const id of foregroundSources) nativeEarlySurfaceSources.add(id);
      for (const id of nativeEarlySurfaceSources) nativeSurfaceSources.add(id);
      const nativeMeshSources = new Set<string>();
      for (const [materials, limit] of [
        [visibleAffine, streetWebgpuMeshRecovery.affineMaterials],
        [visibleRigid, streetWebgpuMeshRecovery.rigidMaterials],
        [visiblePackedGrass, streetWebgpuMeshRecovery.packedGrassMaterials],
        [visibleFoliage, streetWebgpuMeshRecovery.foliageMaterials],
      ] as const) {
        const ranked = [...materials].sort(
          (a, b) => comparePriority(b[1].score, a[1].score) || compareKeys(a[0], b[0]),
        );
        const plants = materials === visiblePackedGrass || materials === visibleFoliage;
        // Only a few foreground groups receive early uploads. A visible
        // plant outside that group must still be allowed to recover its
        // inputs when CPU staging evicts them before the first GPU upload.
        const complete = plants && this.webgpuPreview?.recoverAllNearbyPlantMaps;
        let selected = 0;
        for (const [id, { bump, spec }] of ranked) {
          const color = this.closeTextures.get(id) ? closeMaterialPrefix + id : id;
          if (
            materials === visibleRigid &&
            nativeSurfaceSources.has(color) &&
            (!bump || !this.lightingMaterials || nativeSurfaceSources.has(bump))
          )
            continue;
          if (
            plants &&
            (nativeSurfaceSources.has(color) || nativeMeshSources.has(color)) &&
            (!bump ||
              !this.lightingMaterials ||
              nativeSurfaceSources.has(bump) ||
              nativeMeshSources.has(bump)) &&
            (!spec ||
              !this.lightingMaterials ||
              nativeSurfaceSources.has(spec) ||
              nativeMeshSources.has(spec))
          )
            continue;
          if (!nativeSurfaceSources.has(color)) nativeMeshSources.add(color);
          if (bump && this.lightingMaterials && !nativeSurfaceSources.has(bump))
            nativeMeshSources.add(bump);
          if (spec && this.lightingMaterials && !nativeSurfaceSources.has(spec))
            nativeMeshSources.add(spec);
          if (!complete && ++selected === limit) break;
        }
      }
      const distantFacades = [...(nativeDistantFacades?.values() ?? [])].sort(
        (a, b) => comparePriority(b.area, a.area) || compareKeys(a.ids[0], b.ids[0]),
      );
      let distantGroups = 0;
      for (const { ids } of distantFacades) {
        const needed = ids.filter(
          (id) => !nativeSurfaceSources.has(id) && !nativeMeshSources.has(id),
        );
        if (!needed.length) continue;
        for (const id of needed) nativeMeshSources.add(id);
        if (++distantGroups === streetWebgpuFacadeRecovery.distantGroups) break;
      }
      const nativeCoarsePropKeys = new Set<string>();
      let coarseBytes = 0;
      for (const { ids } of [...nativeCoarsePropGroups.values()].sort((a, b) => b.area - a.area)) {
        const needed = ids.filter(
          (id) =>
            !closePropInputs.has(id) &&
            !nativeSurfaceSources.has(id) &&
            !nativeMeshSources.has(id) &&
            !nativeCoarsePropKeys.has(id),
        );
        const bytes = needed.length * streetWebgpuCoarseProps.estimatedTextureBytes;
        if (coarseBytes + bytes > streetWebgpuCoarseProps.textureBudgetBytes) continue;
        for (const id of needed) nativeCoarsePropKeys.add(id);
        coarseBytes += bytes;
      }
      const nativeCanopyKeys = new Set(
        [
          ...new Set([
            ...visibleCanopyAtlases,
            ...(nearbyTrees?.atlases ?? []),
            ...[...this.canopyWanted].filter((id) => id.startsWith(nativeCanopyAtlasPrefix)),
          ]),
        ].slice(0, streetWebgpuCanopyResidency.atlasGroups),
      );
      const nativeSkylineKeys = new Map<string, number>();
      if (nativeSkylineScores) {
        const ranked = textureOrder(nativeSkylineScores, Infinity, true).filter(
          (id) => this.textures.get(id) || this.closeTextures.get(id),
        );
        for (const [rank, id] of ranked.slice(0, streetWebgpuSkylineAtlas.groups).entries()) {
          // A coarse WebGL handle can supply the same authored UVs. Request
          // only one compact copy and leave shared full-resolution inputs alone.
          const key = this.textures.get(id) ? id : closeMaterialPrefix + id;
          if (!nativeSurfaceSources.has(key) && !nativeMeshSources.has(key))
            nativeSkylineKeys.set(key, rank);
        }
      }
      this.webgpuPreview?.setPlacedDecalSources(placedDecalSources);
      this.webgpuPreview?.setSurfaceSourceKeys(
        nativeSurfaceSources,
        nativeEarlySurfaceSources,
        nativeMeshSources,
        foregroundSources,
        nativeSkylineKeys,
        nativeCanopyKeys,
        compactMaterialSides,
        visibleCanopyAtlases,
        nativeCoarsePropKeys,
        terrainPageUploads,
      );
      this.nativeSkylineReloadWanted = nativeSkylineKeys;
      const reloadFocus = this.nativeReloadFocus;
      reloadFocus.clear();
      for (const group of [sampledGround, sampledMaterials, sampledPages, sampledPropMaterials])
        for (const [id, rank] of group) {
          promote(reloadFocus, id, rank);
          if (this.closeTextures.get(id)) promote(reloadFocus, closeMaterialPrefix + id, rank);
        }
      for (const [id, rank] of sampledCutoutNormals) promote(reloadFocus, id, rank);
      for (const [id, rank] of sampledCanopies) promote(reloadFocus, id, rank);
      for (const [terrain, rank] of sampledLayers) {
        for (const id of terrain.textures) promote(reloadFocus, id, rank);
        if (terrain.tint) promote(reloadFocus, terrain.tint.texture, rank);
        if (terrain.parallax) promote(reloadFocus, terrain.parallax.control, rank);
        if (this.lightingMaterials) {
          for (const id of terrain.normals?.textures ?? []) promote(reloadFocus, id, rank);
          if (terrain.surfaceNormal) promote(reloadFocus, terrain.surfaceNormal.texture, rank);
        }
      }
      for (const [road, rank] of sampledRoads) {
        for (const id of road.textures) {
          promote(reloadFocus, id, rank);
          if (this.closeTextures.get(id)) promote(reloadFocus, closeMaterialPrefix + id, rank);
        }
        for (const id of road.height?.textures ?? []) if (id) promote(reloadFocus, id, rank);
        if (road.tint) promote(reloadFocus, road.tint.texture, rank);
        if (road.parallax) promote(reloadFocus, road.parallax.texture, rank);
        if (this.lightingMaterials)
          for (const id of road.normals?.textures ?? []) promote(reloadFocus, id, rank);
      }
      for (const { ids, focus } of layeredMaterials) {
        if (focus === undefined) break;
        for (const id of ids) promote(reloadFocus, id, focus);
      }
      this.nativeReloadWanted = new Set([
        ...nativeSurfaceSources,
        ...nativeMeshSources,
        ...nativeCanopyKeys,
        ...nativeCoarsePropKeys,
      ]);
      this.nativeEarlyReloadWanted = nativeEarlySurfaceSources;
      this.nativeMeshReloadWanted = new Set([...nativeMeshSources, ...nativeCoarsePropKeys]);
    }
    if (this.retireUnreferencedTextures && !this.loading) {
      this.retireUnreferencedTextures = false;
      this.retireDepartedTextures();
    }
  },
};
