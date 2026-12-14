import { plantLevelSettings } from "../foliage/street-plant-level-constants";
import {
  residentPlantLevels,
  selectPlantLevels,
  type PlantLevelDraw,
} from "./street-plant-levels.hot";
import type { StreetFrameFill } from "./street-world-frame-types";
import type { StreetFrameOverlay, StreetReadyPropMaterial } from "./street-world-frame-types";
import { streetImposterBandGeometry } from "../foliage/street-imposter-constants";
import type { StreetTextureHandle } from "../materials/street-texture-handle";
import { streetRigidInstanceLayout } from "./street-instance-layout";
import type { StreetSkylineStencil } from "./street-stencil-constants";
import type { StreetWebgpuPreview, StreetWebgpuSurface } from "../webgpu/street-webgpu-preview";
import {
  streetStaticLayerPowerFloor,
  surfacePaletteMode,
  streetDrawColorRoute,
  vehiclePropPaintEffect,
} from "../materials/street-material-constants";
import { rendererReview } from "../inspection/street-renderer-review";
import type {
  PropMaterialLayers,
  StreetDiffuseCutout,
  StreetPlantSurface,
} from "../assets/street-mesh";
import { streetInteriorCubePrefix, streetRoomCubeUnit } from "../environment/street-cube-texture";
import { overviewTerrainTileSize } from "./street-grid";
import type { Bounds } from "../../map/native-spatial";
import {
  authoredDiffusePrefix,
  detailAtlasSlicePrefix,
  dynamicTerrainPrefix,
  signGlyphPrefix,
  streetBlueNoiseId,
  terrainDetailUnits,
  terrainNormalPrefix,
  terrainTexturePrefix,
  terrainWeightPrefix,
} from "../terrain/street-terrain-material";
import { roadTintPrefix } from "../materials/street-road-material";
import { streetDistance, type StreetStreamView } from "../streaming/street-priority";
import { closeMaterialPrefix } from "../streaming/street-capacity";
import { nativeCanopyAtlasPrefix } from "../foliage/street-canopy-atlas";
import type { Chunk, Resident, InstanceRange } from "./street-world-types";
import {
  supportsNativeSimpleDecal,
  supportsNativeLayeredExteriorDecal,
  type StaticSpanTexture,
  hiddenOpaqueSpans,
  ordinaryObjectSpan,
} from "./street-world-object-spans.hot";
import {
  staticLayerTextures,
  roomGlassTextures,
  staticDetailSlice,
} from "./street-world-material-inputs";
import { type StreetWorld } from "./street-world";
import {
  chunkSize,
  nativeMeshFoliage,
  overviewCellsPerSide,
} from "./street-world-render-inputs.hot";

type PrepareStreetChunkPainterInputs = {
  vegetationDraws: number;
  placedCanopyChildren: Set<Chunk>;
  canopySampleCoverage: boolean;
  eye: readonly [number, number, number];
  plantProjection: number;
  preview: StreetWebgpuPreview | undefined;
  nativeSkyline: StreetWebgpuPreview | undefined;
  hasVisibleCanopyDetail: (chunk: Chunk, ranges: InstanceRange[] | undefined) => boolean;
  foliageLighting: boolean;
  drawLegacyOpaque: boolean;
  cutout: boolean;
  legacyGl: WebGL2RenderingContext | null | undefined;
  alphaLayer: WebGLUniformLocation | null;
  projection: Chunk | null;
  groundAtlas: WebGLUniformLocation | null;
  last: StreetTextureHandle | null;
  useMaterial: WebGLUniformLocation | null;
  useDetailNormal: (normal?: StreetTextureHandle, strength?: number) => void;
  cullBackFaces: (enabled: boolean) => void;
  groundDraws: number;
  textured: number;
  moving: boolean;
  occludedSpans: ReadonlyMap<Chunk, Uint8Array<ArrayBufferLike>> | undefined;
  inView: ((bounds: Bounds, horizon?: number) => boolean) & { contains(bounds: Bounds): boolean };
  cameraDepthReady: () => boolean;
  queueWater: (
    chunk: Chunk,
    gpu: Resident,
    first: number,
    count: number,
    ranges?: InstanceRange[],
  ) => void;
  terrainDraws: number;
  uniform: (name: string) => WebGLUniformLocation | null;
  roadDraws: number;
  roomState: WebGLUniformLocation | null;
  roomHasProjection: WebGLUniformLocation | null;
  roomDensity: WebGLUniformLocation | null;
  roomAbsorption: WebGLUniformLocation | null;
  staticDetailUniforms: (WebGLUniformLocation | null)[];
  staticLayerDirt: WebGLUniformLocation | null;
  staticLayerDirtUV1: WebGLUniformLocation | null;
  staticLayerMarch: WebGLUniformLocation | null;
  staticLayerNormals: WebGLUniformLocation | null;
  staticLayerControlChannels: WebGLUniformLocation | null;
  staticLayerPaletteStrength: WebGLUniformLocation | null;
  staticLayerSecondaryScale: WebGLUniformLocation | null;
  staticLayerControlUV0: WebGLUniformLocation | null;
  staticLayerState: WebGLUniformLocation | null;
  readyPropMaterial: (
    gpu: Resident,
    authored: PropMaterialLayers,
  ) => StreetReadyPropMaterial | undefined;
  bindPropMaterial: (material: StreetReadyPropMaterial) => void;
  parallaxMarch: WebGLUniformLocation | null;
  propState: WebGLUniformLocation | null;
  stencil: boolean;
  fills: StreetFrameFill[];
  waterOverlays: StreetFrameOverlay[];
  overlays: StreetFrameOverlay[];
  skyline: boolean;
  drawableSkyline: Set<Chunk>;
  nativeDrawableSkyline: Set<Chunk>;
  drawableCanopy: Map<Chunk, { missing: Set<string>; ranges: InstanceRange[] }>;
  draws: number;
  detailDraws: number;
  coveredOverviewCells: Map<string, number>;
};

type PrepareStreetChunkPainterChunk = {
  chunk: Chunk;
  foliage: boolean;
  aggregate: boolean;
  gpu: Resident;
  ground: boolean;
  fallback: boolean;
  lodFill: boolean;
  read: number;
  write: number;
  to: number;
  from: number;
  linear: number;
  drawNativeSkyline: boolean | undefined;
  skylineState: StreetSkylineStencil | undefined;
  colorRanges: InstanceRange[] | undefined;
  cropStart: number;
  cropEnd: number;
  webglSkylineCovered: boolean;
  skylineMesh: boolean;
  handoffParent: Chunk | undefined;
  reflectionOnlyColor: boolean | "" | undefined;
  interiorClip: Float32Array<ArrayBufferLike> | undefined;
  garageReflectionProof: StreetWorld["garageDepthProof"];
  reflectionWholeHidden: boolean | "" | undefined;
  ranges: InstanceRange[] | undefined;
  parentReady: boolean;
};

export function prepareStreetChunkPainter(frameVariables: PrepareStreetChunkPainterInputs) {
  const {
    placedCanopyChildren,
    canopySampleCoverage,
    eye,
    preview,
    nativeSkyline,
    hasVisibleCanopyDetail,
    drawLegacyOpaque,
    legacyGl,
    alphaLayer,
    groundAtlas,
    useMaterial,
    useDetailNormal,
    cullBackFaces,
    moving,
    occludedSpans,
    inView,
    cameraDepthReady,
    queueWater,
    uniform,
    roomState,
    roomHasProjection,
    roomDensity,
    roomAbsorption,
    staticDetailUniforms,
    staticLayerDirt,
    staticLayerDirtUV1,
    staticLayerMarch,
    staticLayerNormals,
    staticLayerControlChannels,
    staticLayerPaletteStrength,
    staticLayerSecondaryScale,
    staticLayerControlUV0,
    staticLayerState,
    readyPropMaterial,
    bindPropMaterial,
    parallaxMarch,
    propState,
    stencil,
    fills,
    waterOverlays,
    overlays,
    skyline,
    drawableSkyline,
    nativeDrawableSkyline,
    drawableCanopy,
    coveredOverviewCells,
  } = frameVariables;
  return function paintChunk(this: StreetWorld, chunkVariables: PrepareStreetChunkPainterChunk) {
    const {
      chunk,
      foliage,
      aggregate,
      gpu,
      ground,
      fallback,
      lodFill,
      read,
      write,
      to,
      from,
      linear,
      drawNativeSkyline,
      skylineState,
      colorRanges: allColorRanges,
      cropStart,
      cropEnd,
      webglSkylineCovered,
      skylineMesh,
      handoffParent,
      reflectionOnlyColor,
      interiorClip,
      garageReflectionProof,
      reflectionWholeHidden,
      ranges,
      parentReady,
    } = chunkVariables;
    let colorRanges = allColorRanges;
    let plantLevel: PlantLevelDraw | undefined;
    const priorVegetationDraws = frameVariables.vegetationDraws;
    const placedCanopy = placedCanopyChildren.has(chunk);
    const missingCanopyMaterials =
      chunk.mesh.vegetationLod?.parent || placedCanopy ? new Set<string>() : undefined;
    const coverSamples =
      canopySampleCoverage &&
      foliage &&
      chunk.mesh.appearance?.spans[0]?.texture?.startsWith(nativeCanopyAtlasPrefix);
    // A nearby coarse exterior shell is a fallback for views from
    // outside. Its reverse faces must not enclose a camera inside it.
    const insideProxy =
      aggregate &&
      !gpu.instances &&
      eye.every((value, axis) => value >= chunk.bounds[axis] && value <= chunk.bounds[axis + 3]);
    const road = chunk.mesh.kind === "road";
    const nativeSurface: StreetWebgpuSurface =
      ground || fallback ? (fallback ? "terrainFallback" : "terrain") : road ? "road" : "object";
    const previewOpaque =
      preview && !insideProxy && !lodFill && !aggregate && !read && !write ? preview : undefined;
    const previewChunk =
      previewOpaque &&
      !foliage &&
      !gpu.instanceMode &&
      (ground || road || chunk.mesh.kind === "structure" || chunk.mesh.kind === "prop")
        ? previewOpaque
        : undefined;
    const meshFoliage = previewOpaque && nativeMeshFoliage(chunk.mesh);
    const nativeCanopy =
      previewOpaque &&
      foliage &&
      chunk.mesh.instances?.affine &&
      chunk.mesh.appearance?.spans.length === 1 &&
      chunk.mesh.appearance.spans[0].texture?.startsWith(nativeCanopyAtlasPrefix)
        ? previewOpaque
        : undefined;
    let detailedCanopy: boolean | undefined;
    const previewProp =
      previewOpaque &&
      nativeSurface === "object" &&
      (chunk.mesh.kind === "prop" ||
        meshFoliage ||
        (chunk.mesh.kind === "structure" && !gpu.instanceMode))
        ? previewOpaque
        : undefined;
    const fadeMode = chunk.mesh.packedPlantFade ? plantLevelSettings.packedFadeMode : linear;
    const vegetationFade =
      (previewProp || nativeCanopy) && to > 0 ? ([from, to, fadeMode] as const) : undefined;
    const detailedCell = chunk.mesh.replaces && chunk.mesh.id === `${chunk.mesh.replaces}:detail`;
    const trackNativeDetail = Boolean(preview && detailedCell);
    let nativeDetailIndices = 0;
    let deferredOpaque = false;
    let drawnOpaque = false,
      drawnPlacedCanopy = false,
      missingCoverage = false,
      nativeSkylineDrawn = false,
      nativeSkylineIncomplete = false;
    const draw = (
      first: number,
      count: number,
      texture: StreetTextureHandle | null,
      projected = false,
      masked = false,
      singleSided = false,
      bump?: StreetTextureHandle | false,
      vertexPalette = false,
      bumpStrength?: number,
      previewEligible = false,
      fullPalette = false,
      diffuseCutout?: StreetDiffuseCutout,
      grassCoverageGain?: number,
      vehiclePaintNormal = false,
      plantSurface?: StreetPlantSurface,
    ) => {
      const alphaMasked = masked || (foliage && !vertexPalette);
      if (!count) return;
      if (alphaMasked && !texture) {
        missingCoverage = true;
        return;
      }
      // Ordinary vegetation meshes also contain opaque bark and branch materials.
      if (
        masked &&
        foliage &&
        texture &&
        chunk.mesh.vegetation === undefined &&
        !this.alphaTextures.has(texture)
      )
        return;
      const detailNormal =
        bump === false
          ? undefined
          : (bump ??
            (texture && chunk.mesh.terrainTangents ? this.detailNormals.get(texture) : undefined));
      const propDraw =
        previewEligible &&
        !projected &&
        (gpu.instanceMode ||
          detailNormal ||
          (texture && (fullPalette || foliage || diffuseCutout)));
      const nativeKey =
        drawNativeSkyline && texture ? this.nativeTextureRecipes.get(texture)?.id : undefined;
      const coarseSkyline = nativeKey?.startsWith(closeMaterialPrefix)
        ? (this.textures.get(nativeKey.slice(closeMaterialPrefix.length)) ?? undefined)
        : undefined;
      let native =
        drawNativeSkyline && skylineState
          ? nativeSkyline!.drawSkyline(
              chunk.mesh,
              first,
              count,
              texture,
              insideProxy || singleSided,
              alphaMasked,
              projected,
              skylineState,
              coarseSkyline,
            )
          : nativeCanopy && texture && !projected
            ? nativeCanopy.drawCanopy(
                chunk.mesh,
                first,
                count,
                texture,
                colorRanges,
                vegetationFade,
                cropStart,
                cropEnd,
                Boolean(
                  chunk.mesh.canopyExtents &&
                  (rendererReview.canopyCrop || rendererReview.canopyBands) &&
                  streetDistance(chunk.bounds, eye) <
                    Math.max(
                      streetImposterBandGeometry.distanceFloorMeters,
                      (chunk.bounds[5] - chunk.bounds[2]) *
                        streetImposterBandGeometry.heightMultiplier,
                    ) **
                      2,
                ),
                nativeCanopy.hasDetailedCanopyInput(texture) &&
                  (detailedCanopy ??= hasVisibleCanopyDetail(chunk, colorRanges)),
              )
            : propDraw
              ? previewProp?.drawProp(
                  chunk.mesh,
                  first,
                  count,
                  texture,
                  singleSided && !gpu.instanceMode,
                  alphaMasked,
                  {
                    ranges: colorRanges,
                    plantLevel,
                    normal: detailNormal || undefined,
                    strength: bumpStrength,
                    plantSurface,
                    plantSpec:
                      plantSurface && detailNormal
                        ? (this.terrainTextures.get(plantSurface.spec) ?? undefined)
                        : undefined,
                    fullPalette,
                    vegetationFade,
                    foliageLighting: frameVariables.foliageLighting,
                    diffuseCutout,
                    grassCoverageGain,
                    vehiclePaintNormal,
                  },
                )
              : previewEligible &&
                !detailNormal &&
                (!(ground || road) || texture) &&
                previewChunk?.draw(
                  chunk.mesh,
                  first,
                  count,
                  texture,
                  singleSided,
                  alphaMasked,
                  nativeSurface,
                  projected,
                );
      if (!native && propDraw && ground && detailNormal && texture) {
        // A generated normal or its tangents can arrive after the diffuse page.
        native = previewChunk?.draw(
          chunk.mesh,
          first,
          count,
          texture,
          singleSided,
          alphaMasked,
          nativeSurface,
        );
      }
      if (trackNativeDetail && native) nativeDetailIndices += count;
      if (placedCanopy && texture && native) drawnPlacedCanopy = true;
      if (drawNativeSkyline) {
        nativeSkylineDrawn ||= Boolean(native);
        nativeSkylineIncomplete ||= !native;
      }
      if (drawLegacyOpaque && !webglSkylineCovered && (!native || skylineMesh)) {
        if (frameVariables.cutout !== alphaMasked) {
          frameVariables.cutout = alphaMasked;
          legacyGl?.uniform1i(alphaLayer, frameVariables.cutout ? 2 : 0);
        }
        const next = projected ? chunk : null;
        if (frameVariables.projection !== next) {
          const [ox, oy] = chunk.mesh.origin;
          legacyGl?.uniform3f(
            groundAtlas,
            ox - this.origin[0],
            oy - this.origin[1],
            Number(projected),
          );
          frameVariables.projection = next;
        }
        if (frameVariables.last !== texture) {
          if (Boolean(frameVariables.last) !== Boolean(texture))
            legacyGl?.uniform1i(useMaterial, Number(Boolean(texture)));
          if (texture) legacyGl?.bindTexture(legacyGl.TEXTURE_2D, texture.webgl);
          frameVariables.last = texture;
        }
        useDetailNormal(detailNormal, bumpStrength);
        cullBackFaces(insideProxy || (singleSided && !gpu.instanceMode));
        if (coverSamples) legacyGl?.enable(legacyGl.SAMPLE_ALPHA_TO_COVERAGE);
        this.drawTriangles(gpu, first, count, colorRanges);
        if (placedCanopy && texture) drawnPlacedCanopy = true;
        if (coverSamples) legacyGl?.disable(legacyGl.SAMPLE_ALPHA_TO_COVERAGE);
      }
      if (native || drawLegacyOpaque) drawnOpaque = true;
      else {
        deferredOpaque = true;
        if (handoffParent && texture && preview?.wantsVisibleColorTexture(texture))
          this.nativeLodHandoffInputs.set(texture, chunk.drawDistance);
      }
      if (chunk.mesh.vegetation !== undefined)
        frameVariables.vegetationDraws += colorRanges?.length ?? 1;
      if (texture) {
        if (ground) frameVariables.groundDraws++;
        else frameVariables.textured++;
      }
    };
    const spans = chunk.mesh.appearance?.spans;
    if (!spans) {
      const untexturedInstance = Boolean(previewProp && gpu.instanceMode);
      draw(
        0,
        gpu.count,
        null,
        false,
        false,
        false,
        undefined,
        false,
        undefined,
        untexturedInstance,
      );
    } else {
      let first = 0,
        count = 0,
        current: StreetTextureHandle | null = null,
        projected = false,
        masked = false,
        singleSided = false;
      let currentBump: StreetTextureHandle | undefined;
      let currentBumpStrength: number | undefined;
      let currentDiffuseCutout: StreetDiffuseCutout | undefined;
      let currentGrassCoverageGain: number | undefined;
      let currentVehiclePaintNormal = false;
      let currentPlantSurface: StreetPlantSurface | undefined;
      const compactGround =
        ground && !fallback && !drawLegacyOpaque && chunk.mesh.kind === "terrain"
          ? previewChunk
          : undefined;
      const spanPreview =
        rendererReview.staticSpanCache &&
        !moving &&
        !this.loading &&
        !drawLegacyOpaque &&
        !reflectionOnlyColor &&
        !occludedSpans?.has(chunk) &&
        !insideProxy &&
        !interiorClip &&
        !fallback &&
        !drawNativeSkyline &&
        !meshFoliage &&
        !foliage &&
        !chunk.mesh.instances &&
        !chunk.mesh.interior &&
        !chunk.mesh.roller &&
        !chunk.mesh.vegetationLod &&
        !chunk.mesh.packedSlodCenter &&
        chunk.mesh.vegetation === undefined &&
        !placedCanopy &&
        (chunk.mesh.kind === "structure" || chunk.mesh.kind === "prop")
          ? previewChunk
          : undefined;
      let spanRuns = spanPreview && this.staticSpanRuns.get(chunk);
      let firstCachedSpan = -1;
      let lastCachedSpan = -1;
      let cachedSources: StaticSpanTexture[] | undefined;
      let indexRanges: { first: number; count: number }[] | undefined;
      const drawRange = (first: number, count: number) => {
        draw(
          first,
          count,
          current,
          projected,
          masked,
          singleSided,
          currentBump,
          false,
          currentBumpStrength,
          true,
          false,
          currentDiffuseCutout,
          currentGrassCoverageGain,
          currentVehiclePaintNormal,
          currentPlantSurface,
        );
      };
      const flush = () => {
        if (!indexRanges) {
          const capture =
            count &&
            firstCachedSpan >= 0 &&
            cachedSources &&
            spanPreview?.beginResolvedOpaqueDrawCapture(chunk.mesh);
          drawRange(first, count);
          if (capture) {
            const draw = spanPreview!.finishResolvedOpaqueDrawCapture();
            if (draw && draw.first === first && draw.count === count) {
              if (!spanRuns) this.staticSpanRuns.set(chunk, (spanRuns = new Map()));
              spanRuns.set(firstCachedSpan, {
                draw,
                lastSpan: lastCachedSpan,
                sources: cachedSources!,
                generatedNormal:
                  draw.texture && chunk.mesh.terrainTangents
                    ? this.detailNormals.get(draw.texture)
                    : undefined,
                lightingMaterials: this.lightingMaterials,
              });
            } else spanRuns?.delete(firstCachedSpan);
          }
        } else if (
          current &&
          compactGround?.drawTerrainRanges(chunk.mesh, indexRanges, current, singleSided, projected)
        ) {
          if (trackNativeDetail) nativeDetailIndices += count;
          drawnOpaque = true;
          frameVariables.groundDraws++;
        } else {
          for (const range of indexRanges) drawRange(range.first, range.count);
        }
        count = 0;
        indexRanges = undefined;
        firstCachedSpan = -1;
        lastCachedSpan = -1;
        cachedSources = undefined;
      };
      // A contained cell encloses its member chunks, so its plane test
      // also proves containment for the individual chunk.
      const cullSpans =
        chunk.spanBounds &&
        (spans.length < 4 || (!chunk.visibilityCell?.contained && !inView.contains(chunk.bounds)));
      const pendingSpans = previewChunk && occludedSpans?.get(chunk);
      const hiddenSpans = pendingSpans && cameraDepthReady() ? pendingSpans : undefined;
      let hiddenReflectionSpans = garageReflectionProof?.hiddenBySpan.get(chunk);
      const spanOccludes = garageReflectionProof?.spanOccludes;
      if (garageReflectionProof && spanOccludes && hiddenReflectionSpans === undefined) {
        hiddenReflectionSpans = hiddenOpaqueSpans(chunk, spanOccludes) ?? null;
        garageReflectionProof.hiddenBySpan.set(chunk, hiddenReflectionSpans);
      }
      const levels = chunk.mesh.plantLevels;
      const plantDraws =
        levels && preview && chunk.mesh.instances?.affine
          ? selectPlantLevels(
              chunk.mesh,
              eye,
              frameVariables.plantProjection *
                (chunk.mesh.vegetationLod?.fallback
                  ? 1
                  : preview.modelLodScaleAt(chunk.drawDistance, true)),
              allColorRanges,
              residentPlantLevels(chunk.mesh, this.textures, this.closeTextures),
            )
          : undefined;
      let nextLevel = 0;
      for (let spanIndex = 0; spanIndex < spans.length; spanIndex++) {
        if (plantDraws && levels && spanIndex === levels[nextLevel]?.firstSpan) {
          flush();
          plantLevel = plantDraws[nextLevel++];
          colorRanges = plantLevel.ranges;
          if (!plantLevel.count) {
            spanIndex = (levels[nextLevel]?.firstSpan ?? spans.length) - 1;
            continue;
          }
        }
        const span = spans[spanIndex];
        const spanBounds = cullSpans && chunk.spanBounds?.[spanIndex];
        if (spanBounds && !inView(spanBounds, Infinity)) {
          if (!compactGround) flush();
          continue;
        }
        if (
          hiddenSpans?.[spanIndex] ||
          hiddenReflectionSpans?.[spanIndex] ||
          (reflectionWholeHidden && ordinaryObjectSpan(span))
        ) {
          flush();
          continue;
        }
        const cached = spanRuns?.get(spanIndex);
        if (
          cached &&
          cached.lightingMaterials === this.lightingMaterials &&
          cached.sources.every(
            ({ key, base, refined, bumpKey, authoredBump }) =>
              (!key ||
                (this.textures.get(key) === base && this.closeTextures.get(key) === refined)) &&
              (!bumpKey || this.terrainTextures.get(bumpKey) === authoredBump),
          ) &&
          (!cached.draw.texture ||
            !chunk.mesh.terrainTangents ||
            this.detailNormals.get(cached.draw.texture) === cached.generatedNormal) &&
          spanPreview!.canReplayResolvedOpaqueDraw(cached.draw)
        ) {
          // Preserve the material run preceding this cached draw.
          const pending = count !== 0;
          if (pending) flush();
          if (!pending || spanPreview!.canReplayResolvedOpaqueDraw(cached.draw)) {
            spanPreview!.submitResolvedOpaqueDraw(cached.draw);
            spanIndex = cached.lastSpan;
            if (trackNativeDetail) nativeDetailIndices += cached.draw.count;
            drawnOpaque = true;
            if (cached.draw.texture) frameVariables.textured++;
            continue;
          }
        }
        if (span.vertexPalette) {
          flush();
          draw(
            span.first,
            span.count,
            null,
            false,
            false,
            false,
            undefined,
            true,
            undefined,
            Boolean(chunk.mesh.instanceBaseColor),
          );
          continue;
        }
        if (span.water) {
          flush();
          queueWater(chunk, gpu, span.first, span.count, ranges);
          continue;
        }
        layeredTerrain: if (span.terrain) {
          const material = span.terrain;
          const fixedPrimaryPreview = material.parallax?.fixedPrimary === true;
          if (fixedPrimaryPreview && !previewChunk) break layeredTerrain;
          const sectorBounds = this.sectorTerrainDetail && span.textureBounds;
          const sectorPage =
            sectorBounds && material.sectorPage && this.textures.get(material.sectorPage);
          const sectorNormal = sectorPage && this.detailNormals.get(sectorPage);
          if (sectorPage && sectorNormal && previewChunk) {
            const relief = this.sectorReliefs.get(sectorPage);
            const atlas = relief?.atlasIds.map((key) => this.terrainTextures.get(key));
            flush();
            if (
              previewChunk.drawTerrainSectorPage(
                chunk.mesh,
                span.first,
                span.count,
                Boolean(span.singleSided),
                nativeSurface,
                sectorPage,
                sectorBounds,
                sectorNormal,
                relief && atlas?.every((texture) => texture !== undefined)
                  ? { image: relief.image, packed: relief.packed, atlas }
                  : undefined,
              )
            ) {
              if (trackNativeDetail) nativeDetailIndices += span.count;
              drawnOpaque = true;
              frameVariables.terrainDraws++;
              frameVariables.groundDraws++;
              continue;
            }
          }
          const layers = material.textures.map((id) => this.terrainTextures.get(id));
          const blendPage = material.sectorBlendPage && this.textures.get(material.sectorBlendPage);
          const sectorBlend =
            previewChunk && blendPage && span.textureBounds
              ? { texture: blendPage, bounds: span.textureBounds }
              : undefined;
          const tint = material.tint,
            tintTexture = tint && this.terrainTextures.get(tint.texture);
          const parallaxControl =
            material.parallax && this.terrainTextures.get(material.parallax.control);
          const needsAtlas = material.projectedDetail || material.spxStatic;
          const atlas = needsAtlas && span.fallback && this.groundTextures.get(span.fallback);
          if (
            (!material.sectorBlendPage || sectorBlend) &&
            (!material.parallax || (parallaxControl && (tintTexture || (previewChunk && !tint)))) &&
            (!needsAtlas || atlas) &&
            layers.every((layer) => layer) &&
            (!(material.vertexWeightUV || material.nativeLocalBlend || material.standaloneDpm) ||
              !tint ||
              tintTexture)
          ) {
            flush();
            const vertexWeightUV = material.vertexWeightUV;
            const firstLayer = vertexWeightUV ? 0 : 1;
            const hasHeights = layers.length === firstLayer + 8;
            const nativeBlend = Boolean(material.nativeLocalBlend);
            const wrapMask =
              material.standaloneDpm ||
              ((nativeBlend || material.parallax) && material.maskUV === 3);
            const detail = material.detail;
            const maps = this.terrainDetailSupported
              ? detail?.textures.map((id) => this.terrainTextures.get(id))
              : undefined;
            const readyDetails = maps?.every(Boolean) ? (maps as StreetTextureHandle[]) : undefined;
            const normal = material.normals;
            const normalMaps =
              chunk.mesh.terrainTangents &&
              normal?.textures.map((id, i) =>
                normal.strength[i] > 0 ? this.terrainTextures.get(id) : undefined,
              );
            const hasNormalMaps = Boolean(normalMaps && normalMaps.some(Boolean));
            const readySpxNormals =
              !material.spxStatic ||
              (normalMaps && normal?.strength.every((gain, i) => gain === 0 || normalMaps[i]));
            const vertexTint = material.vertexTint;
            if (
              readySpxNormals &&
              previewChunk?.drawLayeredTerrain(
                chunk.mesh,
                span.first,
                span.count,
                Boolean(span.singleSided),
                nativeSurface,
                {
                  material,
                  colors: layers.slice(firstLayer, firstLayer + 4) as StreetTextureHandle[],
                  heights: hasHeights
                    ? (layers.slice(firstLayer + 4) as StreetTextureHandle[])
                    : undefined,
                  mask: vertexWeightUV ? undefined : layers[0],
                  maskClamp:
                    material.maskClamp ||
                    (!wrapMask && material.textures[0]?.startsWith(terrainWeightPrefix)),
                  atlas: atlas || undefined,
                  sectorBlend,
                  parallaxControl: parallaxControl || undefined,
                  surfaceNormal:
                    hasNormalMaps && material.surfaceNormal
                      ? this.terrainTextures.get(material.surfaceNormal.texture)
                      : undefined,
                  details: readyDetails,
                  normals: hasNormalMaps ? normalMaps || undefined : undefined,
                  tint: tintTexture,
                  vertexTint: Boolean(vertexTint && chunk.mesh.terrainColors),
                },
              )
            ) {
              if (trackNativeDetail) nativeDetailIndices += span.count;
              drawnOpaque = true;
              frameVariables.terrainDraws++;
              if (atlas) {
                if (ground) frameVariables.groundDraws++;
                else frameVariables.textured++;
              }
              continue;
            }
            if (material.spxStatic || fixedPrimaryPreview || (material.standaloneDpm && preview))
              break layeredTerrain;
            if (!drawLegacyOpaque) continue;
            useDetailNormal();
            for (const [i, layer] of layers.entries()) {
              legacyGl?.activeTexture(legacyGl.TEXTURE2 + i + Number(Boolean(vertexWeightUV)));
              legacyGl?.bindTexture(legacyGl.TEXTURE_2D, layer?.webgl ?? null);
            }
            legacyGl?.activeTexture(legacyGl.TEXTURE1);
            legacyGl?.uniform1i(uniform("terrainEnabled"), 1);
            legacyGl?.uniform1i(uniform("terrainProjectedDetail"), Number(Boolean(atlas)));
            legacyGl?.uniform1i(uniform("terrainHasHeightLayers"), Number(hasHeights));
            legacyGl?.uniform1i(
              uniform("terrainSectorHeightBlend"),
              Number(Boolean(material.sectorHeightBlend)),
            );
            legacyGl?.uniform1i(uniform("terrainNativeLocalBlend"), Number(nativeBlend));
            if (this.terrainDetailSupported) {
              legacyGl?.uniform1i(uniform("terrainLocalDetail"), Number(Boolean(readyDetails)));
              if (detail && readyDetails) {
                for (const [lane, map] of readyDetails.entries()) {
                  legacyGl?.activeTexture(legacyGl.TEXTURE0 + terrainDetailUnits[lane]);
                  legacyGl?.bindTexture(legacyGl.TEXTURE_2D, map?.webgl ?? null);
                }
                legacyGl?.activeTexture(legacyGl.TEXTURE1);
                legacyGl?.uniform4f(uniform("terrainDetailU"), ...detail.u);
                legacyGl?.uniform4f(uniform("terrainDetailV"), ...detail.v);
                legacyGl?.uniform4f(uniform("terrainDetailStrength"), ...detail.strength);
              }
            }
            if (legacyGl && wrapMask) {
              if (!this.wrappingTerrainMask) {
                const sampler = legacyGl.createSampler();
                if (sampler) {
                  this.wrappingTerrainMask = sampler;
                  legacyGl.samplerParameteri(
                    sampler,
                    legacyGl.TEXTURE_MIN_FILTER,
                    legacyGl.LINEAR_MIPMAP_LINEAR,
                  );
                  legacyGl.samplerParameteri(sampler, legacyGl.TEXTURE_MAG_FILTER, legacyGl.LINEAR);
                }
              }
              legacyGl.bindSampler(2, this.wrappingTerrainMask ?? null);
            }
            legacyGl?.uniform1i(uniform("terrainUsesVertexWeights"), vertexWeightUV ? 1 : 0);
            legacyGl?.uniform1i(
              uniform("terrainBlendsVertexWeights"),
              span.terrain.vertexBlend ? 1 : 0,
            );
            legacyGl?.uniform1i(uniform("terrainMaskUV3"), span.terrain.maskUV === 3 ? 1 : 0);
            legacyGl?.uniform4f(
              uniform("terrainSecondaryLayers"),
              ...(vertexWeightUV ?? span.terrain.layerUV ?? [0, 0, 0, 0]),
            );
            legacyGl?.uniform4f(uniform("roadPrimary"), ...span.terrain.primary);
            legacyGl?.uniform4f(uniform("roadPowers"), ...span.terrain.powers);
            legacyGl?.uniform4f(uniform("terrainHeightGain"), ...span.terrain.heightGain);
            legacyGl?.uniform4f(uniform("terrainHeightBias"), ...span.terrain.heightBias);
            legacyGl?.uniform1i(uniform("terrainHasNormals"), hasNormalMaps ? 1 : 0);
            if (hasNormalMaps && normal && normalMaps) {
              for (const [i, map] of normalMaps.entries()) {
                if (!map) continue;
                legacyGl?.activeTexture(legacyGl.TEXTURE12 + i);
                legacyGl?.bindTexture(legacyGl.TEXTURE_2D, map?.webgl ?? null);
              }
              legacyGl?.activeTexture(legacyGl.TEXTURE1);
              legacyGl?.uniform4iv(
                uniform("terrainNormalAvailable"),
                normalMaps.map((map) => (map ? 1 : 0)),
              );
              legacyGl?.uniform4f(uniform("terrainNormalStrength"), ...normal.strength);
            }
            legacyGl?.uniform1i(
              uniform("terrainHasVertexTint"),
              vertexTint && chunk.mesh.terrainColors ? 1 : 0,
            );
            if (vertexTint && chunk.mesh.terrainColors) {
              legacyGl?.uniform1i(
                uniform("terrainVertexTintBeforeSector"),
                vertexTint.beforeSector ? 1 : 0,
              );
              legacyGl?.uniform1i(
                uniform("terrainVertexTintUsesAlpha"),
                vertexTint.maskAlpha ? 1 : 0,
              );
              legacyGl?.uniform4f(
                uniform("terrainVertexTintInvertAlpha"),
                ...vertexTint.invertAlpha,
              );
              legacyGl?.uniform4f(uniform("terrainVertexTintMode"), ...vertexTint.mode);
              legacyGl?.uniform4f(uniform("terrainVertexTintScale"), ...vertexTint.scale);
              legacyGl?.uniform4f(uniform("terrainVertexTintAmount"), ...vertexTint.amount);
            }
            legacyGl?.uniform1i(uniform("terrainHasTint"), tintTexture ? 1 : 0);
            if (tint && tintTexture) {
              legacyGl?.activeTexture(legacyGl.TEXTURE11);
              legacyGl?.bindTexture(legacyGl.TEXTURE_2D, tintTexture?.webgl ?? null);
              if (tint.repeat) legacyGl?.bindSampler(11, this.wrappingTerrainMask ?? null);
              legacyGl?.activeTexture(legacyGl.TEXTURE1);
              legacyGl?.uniform1i(uniform("terrainTintUVMode"), tint.uv ?? 1);
              legacyGl?.uniform1i(uniform("terrainTintInset"), tint.inset ? 1 : 0);
              legacyGl?.uniform1i(uniform("terrainTintUsesAlpha"), tint.maskAlpha ? 1 : 0);
              legacyGl?.uniform4f(uniform("terrainTintMode"), ...tint.mode);
              legacyGl?.uniform4f(uniform("terrainTintScale"), ...tint.scale);
              legacyGl?.uniform4f(uniform("terrainTintAmount"), ...tint.amount);
            }
            if (atlas)
              draw(span.first, span.count, atlas, true, false, Boolean(span.singleSided), false);
            else {
              cullBackFaces(Boolean(span.singleSided) && !gpu.instanceMode);
              this.drawTriangles(gpu, span.first, span.count, ranges);
            }
            if (wrapMask) legacyGl?.bindSampler(2, null);
            if (tint?.repeat) legacyGl?.bindSampler(11, null);
            legacyGl?.uniform1i(uniform("terrainEnabled"), 0);
            frameVariables.terrainDraws++;
            continue;
          }
        }
        if (span.road && chunk.mesh.road && !span.overlay) {
          const road = span.road;
          const layers = road.textures
            .slice(road.vertexOnly ? 0 : 1)
            .map((id) => this.closeTextures.get(id) ?? this.textures.get(id));
          const mask = road.vertexOnly ? undefined : this.textures.get(road.textures[0]);
          const heights = road.height?.textures.map((id) => (id ? this.textures.get(id) : null));
          const authoredInputs = Boolean(
            chunk.mesh.terrainColors && (road.vertexOnly || mask) && heights?.every(Boolean),
          );
          const authoredLocal = Boolean(road.localVertexColor && authoredInputs);
          const tint = road.tint,
            tintTexture = tint && this.textures.get(tint.texture);
          const authoredTint = Boolean(tint?.vertexScale && tintTexture && authoredInputs);
          const projected = road.useProjectedColor && !authoredLocal && !authoredTint;
          const atlas =
            projected && span.fallback ? this.groundTextures.get(span.fallback) : undefined;
          const height =
            (road.localVertexColor && !authoredLocal) ||
            (road.height?.optional && !heights?.every(Boolean))
              ? undefined
              : road.height;
          if (
            layers.every((layer) => layer) &&
            (road.vertexOnly || mask || atlas) &&
            (!projected || atlas) &&
            (!tint || tint.surfaceAlpha || tintTexture) &&
            (!height || height.textures.every((id, i) => !id || heights?.[i]))
          ) {
            flush();
            const references = [
              this.roadColorLuminance.get(layers[0]!) ?? -1,
              this.roadColorLuminance.get(layers[1]!) ?? -1,
              this.roadColorLuminance.get(layers[2]!) ?? -1,
              this.roadColorLuminance.get(layers[3]!) ?? -1,
            ] as const;
            const packedHeight = [0, 1, 2, 3].map((i) =>
              Number(Boolean(heights?.[i] && this.compressedRoadHeights.has(heights[i]!))),
            );
            const detail = road.detail;
            const detailMaps = detail?.textures.map((id) => this.terrainTextures.get(id));
            const hasDetail = Boolean(
              (!road.localVertexColor || authoredLocal) &&
              detailMaps?.every((map) => map !== undefined),
            );
            const normals = height && road.normals;
            const normalMaps =
              normals && normals.textures.map((id) => this.terrainTextures.get(id));
            const hasNormals = Boolean(
              this.terrainDetailSupported &&
              normalMaps &&
              normalMaps.every(Boolean) &&
              chunk.mesh.terrainTangents,
            );
            const parallax = authoredLocal && road.parallax;
            const control =
              parallax &&
              chunk.mesh.normals &&
              chunk.mesh.terrainSecondaryTangents &&
              chunk.mesh.decalOpacity &&
              this.textures.get(parallax.texture);
            const tintMode =
              tintTexture && tint?.vertexAmount && (!tint.vertexScale || authoredTint)
                ? authoredTint
                  ? 3
                  : 2
                : tintTexture && !tint?.surfaceAlpha
                  ? 1
                  : undefined;
            if (
              previewChunk?.drawLayeredRoad(
                chunk.mesh,
                span.first,
                span.count,
                Boolean(span.singleSided),
                nativeSurface,
                {
                  material: road,
                  colors: layers as StreetTextureHandle[],
                  mask: mask || undefined,
                  atlas: atlas || undefined,
                  heights: height ? heights : undefined,
                  references,
                  packedHeight: [
                    packedHeight[0],
                    packedHeight[1],
                    packedHeight[2],
                    packedHeight[3],
                  ],
                  heightMode: height ? (height.authored ? 2 : 1) : 0,
                  localColor: authoredLocal,
                  details: hasDetail ? (detailMaps as StreetTextureHandle[]) : undefined,
                  normals: hasNormals ? (normalMaps as StreetTextureHandle[]) : undefined,
                  tint: tintMode ? tintTexture || undefined : undefined,
                  tintMode,
                  tintClamp: tint?.texture.startsWith(roadTintPrefix),
                  control: control || undefined,
                },
              )
            ) {
              if (trackNativeDetail) nativeDetailIndices += span.count;
              drawnOpaque = true;
              frameVariables.textured++;
              frameVariables.roadDraws++;
              continue;
            }
            if (!drawLegacyOpaque) continue;
            useDetailNormal();
            if (mask) {
              legacyGl?.activeTexture(legacyGl.TEXTURE2);
              legacyGl?.bindTexture(legacyGl.TEXTURE_2D, mask?.webgl ?? null);
            }
            for (const [i, layer] of layers.entries()) {
              legacyGl?.activeTexture(legacyGl.TEXTURE3 + i);
              legacyGl?.bindTexture(legacyGl.TEXTURE_2D, layer?.webgl ?? null);
            }
            legacyGl?.uniform4f(uniform("roadColorReference"), ...references);
            if (height && heights) {
              for (const [i, map] of heights.entries()) {
                legacyGl?.activeTexture(legacyGl.TEXTURE7 + i);
                legacyGl?.bindTexture(legacyGl.TEXTURE_2D, (map ?? layers.at(-1))?.webgl ?? null);
              }
              legacyGl?.uniform4f(uniform("terrainHeightGain"), ...height.gain);
              legacyGl?.uniform4f(uniform("terrainHeightBias"), ...height.cutoff);
              legacyGl?.uniform4fv(uniform("roadHeightChannels"), packedHeight);
            }
            if (tint && tintTexture) {
              legacyGl?.activeTexture(legacyGl.TEXTURE11);
              legacyGl?.bindTexture(legacyGl.TEXTURE_2D, tintTexture?.webgl ?? null);
              legacyGl?.uniform4f(uniform("terrainTintScale"), ...tint.scale);
              legacyGl?.uniform4f(uniform("terrainTintAmount"), ...tint.amount);
              if (tint.vertexAmount) {
                legacyGl?.uniform4f(uniform("roadVertexTintAmount"), ...tint.vertexAmount);
                legacyGl?.uniform4f(
                  uniform("roadVertexTintScale"),
                  ...(tint.vertexScale ?? ([1, 1, 1, 1] as const)),
                );
              }
            }
            if (parallax && control) {
              // This road variant does not use the sector tint sampler.
              legacyGl?.activeTexture(legacyGl.TEXTURE11);
              legacyGl?.bindTexture(legacyGl.TEXTURE_2D, control?.webgl ?? null);
              legacyGl?.uniform2f(
                uniform("roadControlOrigin"),
                parallax.origin[0] - this.origin[0],
                parallax.origin[1] - this.origin[1],
              );
              legacyGl?.uniform4f(uniform("roadParallaxStrength"), ...parallax.strength);
              legacyGl?.uniform4f(uniform("roadParallaxCenter"), ...parallax.center);
              legacyGl?.uniform4f(uniform("roadParallaxRefine"), ...parallax.refine);
              legacyGl?.uniform1i(uniform("roadHasParallax"), 1);
            }
            if (detail && detailMaps && hasDetail) {
              // The road pass borrows the terrain-normal units for its color detail.
              for (const [i, map] of detailMaps.entries()) {
                legacyGl?.activeTexture(legacyGl.TEXTURE12 + i);
                legacyGl?.bindTexture(legacyGl.TEXTURE_2D, map?.webgl ?? null);
              }
              legacyGl?.uniform4f(uniform("roadDetailU"), ...detail.u);
              legacyGl?.uniform4f(uniform("roadDetailV"), ...detail.v);
              legacyGl?.uniform4f(uniform("roadDetailStrength"), ...detail.strength);
              const normal = detail.normalStrength;
              legacyGl?.uniform4f(
                uniform("roadDetailNormalStrength"),
                normal?.[0] ?? 0,
                normal?.[1] ?? 0,
                normal?.[2] ?? 0,
                normal?.[3] ?? 0,
              );
            }
            if (this.terrainDetailSupported) {
              if (hasNormals && normals && normalMaps) {
                // The road can reuse the secondary terrain material samplers.
                for (const [lane, map] of normalMaps.entries()) {
                  legacyGl?.activeTexture(legacyGl.TEXTURE0 + terrainDetailUnits[lane]);
                  legacyGl?.bindTexture(legacyGl.TEXTURE_2D, map?.webgl ?? null);
                }
                legacyGl?.uniform4f(uniform("roadBaseNormalStrength"), ...normals.strength);
              }
              legacyGl?.uniform1i(uniform("roadHasBaseNormals"), Number(hasNormals));
            }
            legacyGl?.activeTexture(legacyGl.TEXTURE1);
            if (atlas) {
              const [ox, oy] = chunk.mesh.origin;
              legacyGl?.uniform3f(groundAtlas, ox - this.origin[0], oy - this.origin[1], 1);
              frameVariables.projection = chunk;
              if (frameVariables.last !== atlas)
                legacyGl?.bindTexture(legacyGl.TEXTURE_2D, atlas?.webgl ?? null);
              if (!frameVariables.last) legacyGl?.uniform1i(useMaterial, 1);
              frameVariables.last = atlas;
            }
            legacyGl?.uniform1i(uniform("roadEnabled"), 1);
            legacyGl?.uniform1i(uniform("roadVertexOnly"), mask ? 0 : 1);
            legacyGl?.uniform1i(uniform("roadMaskUV"), road.maskUV ?? 0);
            legacyGl?.uniform1f(
              uniform("roadProjectedDetail"),
              atlas ? (road.vertexOnly || mask ? 1 : -1) : 0,
            );
            legacyGl?.uniform1i(uniform("roadUsesHeight"), height ? 1 : 0);
            legacyGl?.uniform1i(uniform("roadAuthoredHeight"), height?.authored ? 1 : 0);
            legacyGl?.uniform1i(
              uniform("terrainHasTint"),
              tintTexture && !tint?.surfaceAlpha ? 1 : 0,
            );
            legacyGl?.uniform1i(
              uniform("roadSurfaceTint"),
              tintTexture && tint?.vertexAmount && (!tint.vertexScale || authoredTint) ? 1 : 0,
            );
            legacyGl?.uniform1i(uniform("roadInverseVertexAlpha"), Number(authoredTint));
            legacyGl?.uniform1i(uniform("roadLocalVertexColor"), authoredLocal ? 1 : 0);
            legacyGl?.uniform1i(uniform("roadHasDetail"), hasDetail ? 1 : 0);
            legacyGl?.uniform4f(uniform("roadPrimary"), ...span.road.primary);
            legacyGl?.uniform4f(uniform("roadSecondary"), ...span.road.secondary);
            legacyGl?.uniform4f(
              uniform("roadPrimaryLayers"),
              ...(span.road.primaryLayers ?? [1, 0, 0, 0]),
            );
            legacyGl?.uniform4f(uniform("roadPowers"), ...span.road.powers);
            cullBackFaces(Boolean(span.singleSided) && !gpu.instanceMode);
            this.drawTriangles(gpu, span.first, span.count, ranges);
            if (control) legacyGl?.uniform1i(uniform("roadHasParallax"), 0);
            legacyGl?.uniform1i(uniform("roadEnabled"), 0);
            frameVariables.textured++;
            frameVariables.roadDraws++;
            continue;
          }
        }
        const colorRoute = chunk.drawColorRoutes![spanIndex];
        const baseColor = span.texture
          ? (colorRoute === streetDrawColorRoute.canopy
              ? this.canopyTextures
              : colorRoute === streetDrawColorRoute.ground
                ? this.groundTextures
                : this.textures
            ).get(span.texture)
          : undefined;
        const refinedColor =
          span.texture &&
          (colorRoute === streetDrawColorRoute.refined ||
            colorRoute === streetDrawColorRoute.preferredRefinement)
            ? this.closeTextures.get(span.texture)
            : undefined;
        const primary =
          baseColor &&
          refinedColor &&
          previewProp &&
          colorRoute === streetDrawColorRoute.preferredRefinement
            ? previewProp.preferRefinedColor(baseColor, refinedColor)
            : (refinedColor ?? baseColor ?? null);
        if (span.terrainLodDiffuse && primary && previewChunk) {
          const secondary = this.groundTextures.get(span.terrainLodDiffuse.secondary);
          if (secondary) {
            flush();
            if (
              previewChunk.drawTerrainLodDiffuse(
                chunk.mesh,
                span.first,
                span.count,
                Boolean(span.singleSided),
                nativeSurface,
                span.terrainLodDiffuse,
                primary,
                secondary,
              )
            ) {
              drawnOpaque = true;
              frameVariables.groundDraws++;
              continue;
            }
          }
        }
        if (roomState && span.room && !span.overlay) {
          const cube = this.terrainTextures.get(streetInteriorCubePrefix + span.room.colorCube);
          const projection = this.terrainTextures.get(
            terrainTexturePrefix + "diffuse:" + span.room.projected,
          );
          // The authored room cube can stand on its own while the
          // projected layer is loading or unavailable.
          if (cube) {
            flush();
            const glass = span.room.glass;
            const layers =
              glass && roomGlassTextures(glass).map((id) => this.terrainTextures.get(id));
            const glassLayers = layers?.every((layer) => layer !== undefined)
              ? (layers as StreetTextureHandle[])
              : undefined;
            if (
              previewChunk?.drawRoom(
                chunk.mesh,
                span.first,
                span.count,
                Boolean(span.singleSided),
                nativeSurface,
                primary,
                span.room,
                cube,
                projection,
                glassLayers,
              )
            ) {
              drawnOpaque = true;
              if (primary) {
                if (ground) frameVariables.groundDraws++;
                else frameVariables.textured++;
              }
              continue;
            }
            legacyGl?.activeTexture(legacyGl.TEXTURE0 + streetRoomCubeUnit);
            legacyGl?.bindTexture(legacyGl.TEXTURE_CUBE_MAP, cube?.webgl ?? null);
            legacyGl?.uniform1i(roomHasProjection, Number(Boolean(projection)));
            if (projection) {
              legacyGl?.activeTexture(legacyGl.TEXTURE2);
              legacyGl?.bindTexture(legacyGl.TEXTURE_2D, projection?.webgl ?? null);
            }
            if (glass && glassLayers) {
              for (const [index, map] of glassLayers.entries()) {
                legacyGl?.activeTexture(legacyGl.TEXTURE3 + index);
                legacyGl?.bindTexture(legacyGl.TEXTURE_2D, map?.webgl ?? null);
              }
              legacyGl?.uniform3f(roomDensity, ...glass.density);
              legacyGl?.uniform4f(roomAbsorption, ...glass.absorption);
            }
            legacyGl?.activeTexture(legacyGl.TEXTURE1);
            legacyGl?.uniform4f(roomState, ...span.room.parameters);
            draw(span.first, span.count, primary, false, false, Boolean(span.singleSided));
            legacyGl?.uniform4f(roomState, 0, 0, 0, 0);
            legacyGl?.uniform4f(roomAbsorption, 0, 0, 0, 0);
            continue;
          }
        }
        staticMaterial: if (
          span.staticLayers &&
          !span.overlay &&
          (!span.staticLayers.bridgePalette || previewChunk?.authoredBridgeMaterials) &&
          (!span.staticLayers.authoredProp ||
            (!chunk.mesh.instances && previewChunk?.authoredPropMaterials))
        ) {
          const authored = span.staticLayers,
            ids = staticLayerTextures(authored);
          const layers = ids.map((id) => this.terrainTextures.get(id));
          if (layers.every((layer) => layer !== undefined)) {
            flush();
            const noise = authored.detail?.some((detail) => detail?.[3])
              ? this.terrainTextures.get(streetBlueNoiseId)
              : undefined;
            const details = staticDetailUniforms.map((_, index) => {
              const detail = authored.detail?.[index];
              const slice = staticDetailSlice(
                detail,
                this.materialMaskSlices.get(ids[index + 2]),
                this.webgpuPreview?.authoredPavementDetail === true,
              );
              const texture =
                slice != null
                  ? this.terrainTextures.get(detailAtlasSlicePrefix + slice)
                  : undefined;
              if (detail && texture && (!detail[3] || noise))
                return {
                  texture,
                  settings: [detail[0], detail[1], detail[2], detail[3]] as const,
                };
            });
            const dirt =
              authored.dirt &&
              (!authored.dirtOverlayUv1 ||
                authored.authoredProp ||
                previewChunk?.authoredPavementDetail) &&
              chunk.mesh.decalOpacity &&
              this.terrainTextures.get(authoredDiffusePrefix + authored.dirt);
            const surfaceNormals =
              chunk.mesh.terrainTangents &&
              this.staticLayerNormalKeys(authored)?.map((key) =>
                this.terrainTextures.get(terrainNormalPrefix + key),
              );
            const readyNormals = Boolean(surfaceNormals && surfaceNormals.every(Boolean));
            const parallax =
              authored.parallax && chunk.mesh.terrainTangents ? authored.parallax : undefined;
            const fallbackNormal =
              !readyNormals &&
              primary &&
              chunk.mesh.terrainTangents &&
              this.detailNormals.get(primary);
            if (
              (!span.cutout || primary) &&
              (!authored.authoredProp || dirt) &&
              !fallbackNormal &&
              previewChunk?.drawStaticLayers(
                chunk.mesh,
                span.first,
                span.count,
                Boolean(span.singleSided),
                nativeSurface,
                {
                  material: authored,
                  layers: layers as StreetTextureHandle[],
                  details,
                  dirt: dirt || undefined,
                  noise: details.some((detail) => detail?.settings[3]) ? noise : undefined,
                  normals: readyNormals ? (surfaceNormals as StreetTextureHandle[]) : undefined,
                  parallax: Boolean(parallax),
                },
              )
            ) {
              this.rememberNativeStaticTextures(chunk, [
                ...layers,
                ...details.map((detail) => detail?.texture),
                dirt || undefined,
                details.some((detail) => detail?.settings[3]) ? noise : undefined,
                ...(readyNormals ? surfaceNormals || [] : []),
              ]);
              if (trackNativeDetail) nativeDetailIndices += span.count;
              drawnOpaque = true;
              if (primary) {
                if (ground) frameVariables.groundDraws++;
                else frameVariables.textured++;
              }
              continue;
            }
            if (authored.authoredProp) break staticMaterial;
            for (const [index, texture] of layers.entries()) {
              legacyGl?.activeTexture(legacyGl.TEXTURE2 + index);
              legacyGl?.bindTexture(legacyGl.TEXTURE_2D, texture?.webgl ?? null);
            }
            for (const [index, location] of staticDetailUniforms.entries()) {
              const detail = details[index];
              if (detail) {
                legacyGl?.activeTexture(legacyGl.TEXTURE7 + index);
                legacyGl?.bindTexture(legacyGl.TEXTURE_2D, detail.texture?.webgl ?? null);
                if (detail.settings[3] && noise) {
                  legacyGl?.activeTexture(legacyGl.TEXTURE11);
                  legacyGl?.bindTexture(legacyGl.TEXTURE_2D, noise?.webgl ?? null);
                }
                legacyGl?.uniform4f(location, ...detail.settings);
              } else legacyGl?.uniform4f(location, 0, 0, 0, 0);
            }
            const legacyDirt = authored.pavementDirtGain === undefined ? dirt : undefined;
            if (legacyDirt) {
              legacyGl?.activeTexture(legacyGl.TEXTURE9);
              legacyGl?.bindTexture(legacyGl.TEXTURE_2D, legacyDirt.webgl ?? null);
            }
            if (readyNormals && surfaceNormals) {
              useDetailNormal();
              for (const [index, normal] of surfaceNormals.entries()) {
                legacyGl?.activeTexture(legacyGl.TEXTURE12 + index);
                legacyGl?.bindTexture(legacyGl.TEXTURE_2D, normal?.webgl ?? null);
              }
            }
            legacyGl?.uniform1i(staticLayerDirt, legacyDirt ? (authored.dirtDirect ? 2 : 1) : 0);
            legacyGl?.uniform1i(staticLayerDirtUV1, Number(Boolean(authored.dirtDirect)));
            if (parallax) legacyGl?.uniform4f(staticLayerMarch, ...parallax);
            else legacyGl?.uniform4f(staticLayerMarch, 0, 0, 0, 0);
            legacyGl?.uniform1i(staticLayerNormals, Number(readyNormals));
            legacyGl?.uniform4f(
              staticLayerControlChannels,
              ...(authored.controlChannels ?? ([0, 0, 1, 0] as const)),
            );
            legacyGl?.uniform2f(
              staticLayerPaletteStrength,
              ...(authored.paletteStrength ?? ([1, 1] as const)),
            );
            legacyGl?.uniform2f(
              staticLayerSecondaryScale,
              ...(authored.secondaryScale ?? ([1, 1] as const)),
            );
            legacyGl?.uniform1i(staticLayerControlUV0, Number(Boolean(authored.controlUV0)));
            legacyGl?.activeTexture(legacyGl.TEXTURE1);
            legacyGl?.uniform2f(
              staticLayerState,
              1 / Math.max(streetStaticLayerPowerFloor, authored.weightPower ** 2),
              authored.layerControl,
            );
            draw(
              span.first,
              span.count,
              primary,
              false,
              Boolean(span.cutout),
              Boolean(span.singleSided),
              readyNormals ? false : undefined,
            );
            legacyGl?.uniform2f(staticLayerState, 0, 0);
            continue;
          }
        }
        if (span.propLayers && gpu.propPalettes && !span.overlay) {
          const propMaterial = readyPropMaterial(gpu, span.propLayers);
          if (propMaterial) {
            flush();
            bindPropMaterial(propMaterial);
            draw(
              span.first,
              span.count,
              primary,
              false,
              Boolean(span.cutout),
              Boolean(span.singleSided),
              propMaterial.parallax ? false : undefined,
            );
            if (propMaterial.parallax) legacyGl?.uniform4f(parallaxMarch, 0, 0, 0, 0);
            legacyGl?.uniform2f(propState, 0, 0);
            continue;
          }
        }
        if (span.overlay) {
          if (span.noDecalColor) continue;
          if (!compactGround) flush();
          if (stencil && span.groundBlend)
            fills.push({
              gpu,
              chunk,
              first: span.first,
              count: span.count,
              texture: span.fallback ? (this.groundTextures.get(span.fallback) ?? null) : null,
            });
          if (preview && !preview.decalsEnabled) continue;
          const terrainDecal = preview && span.terrainDecal;
          if (primary && (terrainDecal || span.vertexOpacity || this.alphaTextures.has(primary))) {
            // Packed relief and normal maps cannot substitute for a second color.
            const layerKeys = span.terrainDecal && !terrainDecal ? undefined : span.decalLayers;
            const [secondId, controlId] = layerKeys ?? [];
            const secondary = secondId && this.textures.get(secondId),
              control = controlId && this.textures.get(controlId);
            const layers: [StreetTextureHandle, StreetTextureHandle?] | undefined =
              secondary && (!controlId || control) ? [secondary, control || undefined] : undefined;
            if ((span.retroBlend || terrainDecal) && !layers) continue;
            const masks = span.decalTintMasks?.map((id) => this.terrainTextures.get(id));
            const tintMasks: [StreetTextureHandle, StreetTextureHandle] | undefined =
              masks?.[0] && masks[1] ? [masks[0], masks[1]] : undefined;
            const blend = span.surfaceDecalBlend;
            const blendControl = blend && this.terrainTextures.get(blend.control),
              dirt = blend && this.terrainTextures.get(blend.dirt);
            const nativeLayerKey =
              layers &&
              span.decalLayers &&
              !span.surfacePalette &&
              !span.surfacePaletteAlternate &&
              (!span.decalTintMasks || (tintMasks && !span.frontOnlyDecal))
                ? span.decalLayers
                : undefined;
            const signGlyph =
              span.texture?.startsWith(signGlyphPrefix) &&
              span.surfacePalette === true &&
              !chunk.mesh.instances?.affine &&
              !span.decalLayers &&
              !span.decalTintMask &&
              !span.decalTintMasks &&
              !span.surfacePaletteAlternate &&
              !span.surfacePaletteBackBlend &&
              !blend &&
              !span.propLayers
                ? true
                : undefined;
            const exteriorDecal = Boolean(
              signGlyph ||
              (!ground &&
                !road &&
                !chunk.mesh.interior &&
                !chunk.mesh.instances?.affine &&
                supportsNativeSimpleDecal(span) &&
                (chunk.mesh.kind === "structure" || chunk.mesh.kind === "prop")),
            );
            const layeredExteriorDecal =
              nativeLayerKey && supportsNativeLayeredExteriorDecal(chunk.mesh, span);
            const nativeMesh =
              preview &&
              (exteriorDecal ||
                layeredExteriorDecal ||
                (!gpu.instanceMode &&
                  (ground || road || chunk.mesh.interior) &&
                  (nativeLayerKey || (!span.frontOnlyDecal && !span.decalLayers)) &&
                  (!span.decalTintMasks || nativeLayerKey) &&
                  !span.decalTintMask &&
                  (span.surfacePalette === undefined || span.surfacePalette === true) &&
                  !span.surfacePaletteBackBlend &&
                  !blend &&
                  !span.propLayers))
                ? chunk.mesh
                : undefined;
            (chunk.mesh.kind === "water" ? waterOverlays : overlays).push({
              gpu,
              first: span.first,
              count: span.count,
              texture: primary,
              clip: interiorClip,
              nativeMesh,
              exteriorDecal,
              road: chunk.mesh.kind === "road" || Boolean(layerKeys),
              groundOnly: ground,
              frontOnly: span.frontOnlyDecal,
              singleSided: span.singleSided,
              layers,
              nativeLayerKey,
              terrainDecal: terrainDecal || undefined,
              retroBlend: span.retroBlend,
              retroPrimaryUV0: span.retroPrimaryUV0,
              ranges,
              tintMasks,
              tintMask: span.decalTintMask
                ? (this.terrainTextures.get(span.decalTintMask) ?? undefined)
                : undefined,
              fullTint: span.surfacePalette === true ? true : undefined,
              alternateTint: span.surfacePaletteAlternate,
              surfaceBlend:
                blend && blendControl && dirt
                  ? { control: blendControl, dirt, reciprocal: blend.reciprocal }
                  : undefined,
              propMaterial: span.propLayers?.dirt
                ? readyPropMaterial(gpu, span.propLayers)
                : undefined,
            });
          }
          continue;
        }
        const atlasFallback = span.fallback
          ? (this.groundTextures.get(span.fallback) ?? null)
          : null;
        // Decoded terrain pages still need GPU admission. Keep the atlas
        // drawn on the same triangles until their page can be sampled.
        const texture =
          primary && atlasFallback && previewChunk && span.texture?.startsWith(dynamicTerrainPrefix)
            ? previewChunk.preferRefinedColor(atlasFallback, primary)
            : (primary ?? atlasFallback);
        const replacement = texture === atlasFallback ? atlasFallback : null;
        if ((foliage || placedCanopy) && span.count && span.texture && !texture)
          missingCanopyMaterials?.add(span.texture);
        if (parentReady && span.texture && !texture) {
          flush();
          missingCoverage = true;
          continue;
        }
        if (chunk.mesh.indexedTerrain === "replacement" && !texture) {
          flush();
          continue;
        }
        const alphaMasked = Boolean(span.cutout) && !replacement;
        const diffuseCutout = previewProp && alphaMasked ? span.diffuseCutout : undefined;
        const grassCoverageGain =
          previewProp?.usesGrassCoverageGain && alphaMasked ? span.grassCoverageGain : undefined;
        const vehiclePaintNormal = span.unsupportedEffect === vehiclePropPaintEffect;
        const bump =
          this.lightingMaterials &&
          (!foliage || previewProp?.authoredTreeNormals) &&
          (primary || vehiclePaintNormal) &&
          chunk.mesh.terrainTangents &&
          span.bump
            ? this.terrainTextures.get(span.bump)
            : undefined;
        const strength = bump ? span.bumpStrength : undefined;
        const paletteMask =
          typeof span.surfacePalette === "string"
            ? this.terrainTextures.get(span.surfacePalette)
            : undefined;
        const instancePalette = span.instancePalette;
        if (
          previewProp &&
          instancePalette &&
          primary &&
          chunk.mesh.terrainColors &&
          !span.pairedSignBacking &&
          (span.surfacePalette === true || paletteMask)
        ) {
          flush();
          if (
            previewProp.drawProp(
              chunk.mesh,
              span.first,
              span.count,
              primary,
              Boolean(span.singleSided) && !gpu.instanceMode,
              alphaMasked,
              {
                ranges: colorRanges,
                normal:
                  bump ??
                  (chunk.mesh.terrainTangents ? this.detailNormals.get(primary) : undefined),
                strength,
                vegetationFade,
                foliageLighting: frameVariables.foliageLighting,
                instancePalette: {
                  source: instancePalette,
                  mask: paletteMask,
                  maskScale: paletteMask ? (span.surfacePaletteMaskScale ?? 1) : 0,
                  backBlend: span.surfacePaletteBackBlend ?? 0,
                },
              },
            )
          ) {
            if (trackNativeDetail) nativeDetailIndices += span.count;
            if (placedCanopy) drawnPlacedCanopy = true;
            drawnOpaque = true;
            frameVariables.textured++;
            continue;
          }
        }
        // Rigid instances keep the prop path, which binds their poses.
        const maskedPalettePreview =
          previewChunk ??
          (chunk.mesh.instances && !chunk.mesh.instances.affine ? previewProp : undefined);
        const nativeMaskedPalette =
          maskedPalettePreview &&
          paletteMask &&
          primary &&
          chunk.mesh.terrainColors &&
          !instancePalette &&
          !span.pairedSignBacking &&
          !span.surfacePaletteAlternate;
        if (nativeMaskedPalette) {
          flush();
          if (
            maskedPalettePreview.drawProp(
              chunk.mesh,
              span.first,
              span.count,
              primary,
              Boolean(span.singleSided) && !gpu.instanceMode,
              alphaMasked,
              {
                ranges: colorRanges,
                vegetationFade,
                foliageLighting: frameVariables.foliageLighting,
                normal:
                  bump ??
                  (chunk.mesh.terrainTangents ? this.detailNormals.get(primary) : undefined),
                strength,
                maskedPalette: {
                  mask: paletteMask,
                  maskScale: span.surfacePaletteMaskScale ?? 1,
                  backBlend: span.surfacePaletteBackBlend ?? 0,
                },
              },
            )
          ) {
            drawnOpaque = true;
            frameVariables.textured++;
            continue;
          }
        }
        const palette =
          instancePalette &&
          gpu.propDirtControls &&
          gpu.propPalettes?.get(instancePalette.paletteKey);
        // A pending GPU mask can use ordinary diffuse coverage for this frame.
        if (
          !nativeMaskedPalette &&
          primary &&
          chunk.mesh.terrainColors &&
          (span.surfacePalette === true || paletteMask) &&
          (!instancePalette || palette)
        ) {
          flush();
          const paletteMaskScale = span.surfacePaletteMaskScale;
          const backBlend = span.surfacePaletteBackBlend;
          const alternate = span.surfacePaletteAlternate;
          if (backBlend) legacyGl?.uniform1f(uniform("surfacePaletteBackBlend"), backBlend);
          if (alternate) legacyGl?.uniform4f(uniform("surfacePaletteAlternate"), ...alternate);
          if (palette && instancePalette) {
            legacyGl?.activeTexture(legacyGl.TEXTURE7);
            legacyGl?.bindTexture(legacyGl.TEXTURE_2D, palette);
            legacyGl?.activeTexture(legacyGl.TEXTURE1);
            legacyGl?.uniform2f(
              propState,
              -instancePalette.palette.length / 4,
              Number(Boolean(instancePalette.zeroDirtOnly)),
            );
          }
          if (paletteMask) {
            legacyGl?.activeTexture(legacyGl.TEXTURE2);
            legacyGl?.bindTexture(legacyGl.TEXTURE_2D, paletteMask?.webgl ?? null);
            legacyGl?.activeTexture(legacyGl.TEXTURE1);
            if (paletteMaskScale !== undefined)
              legacyGl?.uniform1f(uniform("surfacePaletteMaskScale"), paletteMaskScale);
          }
          legacyGl?.uniform1i(uniform("decalPaletteEnabled"), 1);
          legacyGl?.uniform1i(
            uniform("surfacePaletteMode"),
            paletteMask ? surfacePaletteMode.mask : surfacePaletteMode.full,
          );
          // The inset and carrier can quantize to the same window depth.
          // Preserve their authored order without moving either surface.
          const bias = span.pairedSignBacking && !skyline;
          if (bias) {
            legacyGl?.enable(legacyGl.POLYGON_OFFSET_FILL);
            legacyGl?.polygonOffset(0, -2);
          }
          const nativePalette =
            span.surfacePalette === true && !palette && !backBlend && !alternate && !bias;
          draw(
            span.first,
            span.count,
            primary,
            false,
            alphaMasked,
            Boolean(span.singleSided),
            bump,
            false,
            strength,
            nativePalette,
            nativePalette,
          );
          if (bias) legacyGl?.disable(legacyGl.POLYGON_OFFSET_FILL);
          if (palette) legacyGl?.uniform2f(propState, 0, 0);
          if (paletteMaskScale !== undefined)
            legacyGl?.uniform1f(uniform("surfacePaletteMaskScale"), 1);
          if (backBlend) legacyGl?.uniform1f(uniform("surfacePaletteBackBlend"), 0);
          if (alternate) legacyGl?.uniform4f(uniform("surfacePaletteAlternate"), 0, 0, 0, 0);
          legacyGl?.uniform1i(uniform("surfacePaletteMode"), surfacePaletteMode.disabled);
          legacyGl?.uniform1i(uniform("decalPaletteEnabled"), 0);
          continue;
        }
        const tail = indexRanges?.at(-1);
        const adjacent = (tail ? tail.first + tail.count : first + count) === span.first;
        const canCompact =
          compactGround &&
          texture &&
          !bump &&
          !alphaMasked &&
          !diffuseCutout &&
          !grassCoverageGain &&
          (!chunk.mesh.terrainTangents || !this.detailNormals.has(texture));
        if (
          !count ||
          (!adjacent && !canCompact) ||
          current !== texture ||
          currentBump !== bump ||
          currentBumpStrength !== strength ||
          currentDiffuseCutout !== diffuseCutout ||
          currentGrassCoverageGain !== grassCoverageGain ||
          currentVehiclePaintNormal !== vehiclePaintNormal ||
          currentPlantSurface !== span.plantSurface ||
          projected !== Boolean(replacement) ||
          masked !== alphaMasked ||
          singleSided !== Boolean(span.singleSided)
        ) {
          flush();
          first = span.first;
          current = texture;
          currentBump = bump;
          currentBumpStrength = strength;
          currentDiffuseCutout = diffuseCutout;
          currentGrassCoverageGain = grassCoverageGain;
          currentVehiclePaintNormal = vehiclePaintNormal;
          currentPlantSurface = span.plantSurface;
          projected = Boolean(replacement);
          masked = alphaMasked;
          singleSided = Boolean(span.singleSided);
        } else if (!adjacent) {
          (indexRanges ??= [{ first, count }]).push({ first: span.first, count: span.count });
        } else if (tail) {
          tail.count += span.count;
        }
        if (spanPreview) {
          const plain =
            span.count > 0 &&
            (!span.texture || primary) &&
            !span.fallback &&
            !span.terrain &&
            !span.staticLayers &&
            !span.propLayers &&
            !span.surfacePalette &&
            !span.surfacePaletteBackBlend &&
            !span.surfacePaletteAlternate &&
            !span.instancePalette &&
            !span.pairedSignBacking &&
            !vehiclePaintNormal &&
            grassCoverageGain === undefined &&
            (colorRoute === streetDrawColorRoute.base ||
              colorRoute === streetDrawColorRoute.refined ||
              colorRoute === streetDrawColorRoute.preferredRefinement) &&
            (!baseColor ||
              !refinedColor ||
              colorRoute !== streetDrawColorRoute.preferredRefinement ||
              primary === refinedColor);
          if (!plain || (count && (firstCachedSpan < 0 || lastCachedSpan !== spanIndex - 1)))
            firstCachedSpan = -1;
          else {
            if (!count) firstCachedSpan = spanIndex;
            lastCachedSpan = spanIndex;
            const key = span.texture ?? undefined;
            const bumpKey = span.bump;
            const sources = (cachedSources ??= []);
            if (!sources.some((source) => source.key === key && source.bumpKey === bumpKey)) {
              sources.push({
                key,
                base: key ? this.textures.get(key) : undefined,
                refined: key ? this.closeTextures.get(key) : undefined,
                bumpKey,
                authoredBump: bumpKey ? this.terrainTextures.get(bumpKey) : undefined,
              });
            }
          }
        }
        count += span.count;
      }
      flush();
    }
    // A selected mesh can have resident geometry while its color draws
    // still wait for WebGPU resources. Keep its coarse LOD for that frame.
    if (drawnOpaque && !deferredOpaque && !missingCoverage) gpu.opaqueCoverageFrame = this.frame;
    if (skylineMesh && drawnOpaque && !missingCoverage) drawableSkyline.add(chunk);
    if (nativeSkylineDrawn && !nativeSkylineIncomplete && !missingCoverage)
      nativeDrawableSkyline.add(chunk);
    if (
      missingCanopyMaterials &&
      !deferredOpaque &&
      (drawnPlacedCanopy || frameVariables.vegetationDraws > priorVegetationDraws)
    ) {
      const canopyDrawRanges =
        allColorRanges ??
        (placedCanopy
          ? [
              {
                first: 0,
                count: chunk.mesh.instances
                  ? chunk.mesh.instances.poses.length / streetRigidInstanceLayout.strideFloats
                  : 1,
              },
            ]
          : undefined);
      if (canopyDrawRanges)
        drawableCanopy.set(chunk, { missing: missingCanopyMaterials, ranges: canopyDrawRanges });
    }
    frameVariables.draws++;
    if (chunk.mesh.replaces) {
      frameVariables.detailDraws++;
      // Native geometry may be selected before its materials or buffers
      // are ready. Keep the coarse fill until all detailed indices submit.
      if (detailedCell && (!trackNativeDetail || nativeDetailIndices === gpu.count)) {
        const [x, y] = chunk.mesh.origin;
        const tileX = Math.floor(x / overviewTerrainTileSize),
          tileY = Math.floor(y / overviewTerrainTileSize);
        const col = x / chunkSize - tileX * overviewCellsPerSide,
          row = y / chunkSize - tileY * overviewCellsPerSide;
        const tile = `overview:${tileX},${tileY}`,
          bit = 1 << (row * overviewCellsPerSide + col);
        coveredOverviewCells.set(tile, (coveredOverviewCells.get(tile) ?? 0) | bit);
      }
    }
  };
}
