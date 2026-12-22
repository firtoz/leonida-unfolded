import { plantLevelSettings } from "../foliage/street-plant-level-constants";
import {
  residentPlantLevels,
  selectPlantLevels,
  type PlantLevelDraw,
} from "./street-plant-levels.hot";
import { residentPlantDraws, type ResidentPlantLevels } from "./street-world-plant-selection.hot";
import type { StreetFrameFill } from "./street-world-frame-types";
import type { StreetFrameOverlay, StreetReadyPropMaterial } from "./street-world-frame-types";
import { streetImposterBandGeometry } from "../foliage/street-imposter-constants";
import type { StreetTextureHandle } from "../materials/street-texture-handle";
import { streetRigidInstanceLayout } from "./street-instance-layout";
import type { StreetSkylineDraw } from "./street-stencil-constants";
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
} from "../terrain/street-terrain-material";
import { resolveStreetRoad } from "./street-world-road-layers.hot";
import { streetDistance, type StreetStreamView } from "../streaming/street-priority";
import { closeMaterialPrefix } from "../streaming/street-capacity";
import { nativeCanopyAtlasPrefix } from "../foliage/street-canopy-atlas";
import type { Chunk, Resident, InstanceRange } from "./street-world-types";
import {
  supportsNativeSimpleDecal,
  supportsNativeLayeredExteriorDecal,
  currentSpanNormals,
  StreetObjectReplay,
  stableObjectColor,
  visibleSpanTail,
  hiddenOpaqueSpans,
  ordinaryObjectSpan,
} from "./street-world-object-spans.hot";
import {
  staticLayerTextures,
  roomGlassTextures,
  roomSurfaceTextures,
  staticDetailSlice,
} from "./street-world-material-inputs";
import { type StreetWorld } from "./street-world";
import type { StreetCanopyTiles } from "./street-world-visibility.hot";
import type { CanopyDetailSelection } from "./street-canopy-detail.hot";
import {
  chunkSize,
  hasNearbyFoliagePlacement,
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
  hasVisibleCanopyDetail: (chunk: Chunk, selection: CanopyDetailSelection) => boolean;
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
  skylineState: StreetSkylineDraw | undefined;
  colorRanges: InstanceRange[] | undefined;
  parentTiles?: StreetCanopyTiles;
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
  const replay = new StreetObjectReplay(frameVariables);
  function paintCanopy(
    renderer: StreetWebgpuPreview,
    item: PrepareStreetChunkPainterChunk,
    first: number,
    count: number,
    texture: StreetTextureHandle,
    ranges: InstanceRange[] | undefined,
    fade: readonly [number, number, number] | undefined,
  ) {
    const { chunk, parentTiles } = item;
    return renderer.drawCanopy(
      chunk.mesh,
      first,
      count,
      texture,
      ranges,
      fade,
      item.cropStart,
      item.cropEnd,
      Boolean(
        chunk.mesh.canopyExtents &&
        (rendererReview.canopyCrop || rendererReview.canopyBands) &&
        streetDistance(chunk.bounds, eye) <
          Math.max(
            streetImposterBandGeometry.distanceFloorMeters,
            (chunk.bounds[5] - chunk.bounds[2]) * streetImposterBandGeometry.heightMultiplier,
          ) **
            2,
      ),
      renderer.hasDetailedCanopyInput(texture) &&
        hasVisibleCanopyDetail(chunk, parentTiles ?? ranges),
      parentTiles,
    );
  }
  function paintChunk(
    this: StreetWorld,
    chunkVariables: PrepareStreetChunkPainterChunk,
    spanPreview?: StreetWebgpuPreview,
    spanPlan?: ReturnType<StreetWorld["staticSpans"]["lookup"]>,
    normalRevision = 0,
    resumeAt = -1,
    drewPrefix = false,
  ) {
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
      parentTiles,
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
    let residentLevels: ResidentPlantLevels | undefined;
    let plantIndex = 0;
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
    // A base and its neighbour are peers even when only one has a loaded
    // detail mesh. Their ordering can change while a region is streaming.
    const terrainSurface = fallback || !chunk.mesh.replaces ? "terrainFallback" : "terrain";
    const nativeSurface: StreetWebgpuSurface =
      ground || fallback ? terrainSurface : road ? "road" : "object";
    const previewOpaque =
      preview && !insideProxy && !lodFill && !aggregate && !read && !write ? preview : undefined;
    const previewChunk =
      previewOpaque &&
      !foliage &&
      !gpu.instanceMode &&
      (ground || road || chunk.mesh.kind === "structure" || chunk.mesh.kind === "prop")
        ? previewOpaque
        : undefined;
    const meshFoliage = previewOpaque && chunk.nativeFoliage;
    const nativeCanopy =
      previewOpaque &&
      foliage &&
      chunk.mesh.instances?.affine &&
      chunk.mesh.appearance?.spans.length === 1 &&
      chunk.mesh.appearance.spans[0].texture?.startsWith(nativeCanopyAtlasPrefix)
        ? previewOpaque
        : undefined;
    if (parentTiles && !nativeCanopy) colorRanges = parentTiles.ranges();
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
    // A linked intermediate shell can also wait for a normal after it has
    // replaced the fully detailed facade. Preserve its opaque wall too.
    const linkedFacade =
      handoffParent ||
      (chunk.staticObject && chunk.mesh.kind === "structure" && chunk.mesh.placementLod?.parent);
    let nativeDetailIndices = 0;
    let deferredOpaque = false;
    let drawnOpaque = drewPrefix,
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
            ? paintCanopy(
                nativeCanopy,
                chunkVariables,
                first,
                count,
                texture,
                colorRanges,
                vegetationFade,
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
                    plantCommand: residentLevels?.command?.(plantIndex, first, count),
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
      if (
        !native &&
        propDraw &&
        detailNormal &&
        texture &&
        (ground || (linkedFacade && !diffuseCutout))
      ) {
        // Keep the diffuse while the normal or its tangents wait for upload.
        // A queued normal is a known input but is not yet a drawable binding.
        // A vertex palette supplies the tint even without a normal map.
        native = fullPalette
          ? previewProp?.drawProp(chunk.mesh, first, count, texture, singleSided, alphaMasked, {
              ranges: colorRanges,
              fullPalette,
            })
          : previewChunk?.draw(
              chunk.mesh,
              first,
              count,
              texture,
              singleSided,
              alphaMasked,
              nativeSurface,
            );
      }
      if (!native && linkedFacade && texture) {
        if (preview?.wantsVisibleColorTexture(texture))
          this.nativeLodHandoffInputs.set(texture, chunk.drawDistance);
        // A turn can expose one more wall on an already painted building.
        // Keep its opaque vertex colour while the new diffuse uploads, or the
        // entire coarser facade can cover rooms that are still being drawn.
        if (
          gpu.opaqueCoverageFrame === this.frame - 1 &&
          previewEligible &&
          (!propDraw || (detailNormal && !fullPalette)) &&
          !projected &&
          !alphaMasked &&
          !diffuseCutout &&
          previewChunk?.draw(chunk.mesh, first, count, null, singleSided, false, nativeSurface)
        ) {
          native = true;
          texture = null;
        }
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
        if (
          meshFoliage &&
          propDraw &&
          texture &&
          !this.loading &&
          previewProp?.canRecoverVisiblePlantColor &&
          previewProp.requestedTextureInputs.has(texture) &&
          hasNearbyFoliagePlacement(chunk.mesh, colorRanges, eye)
        ) {
          previewProp.requestVisiblePlantColor(texture);
          (this.nearbyFoliageInputs ??= new Set()).add(texture);
        }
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
      let firstCachedSpan = -1;
      let lastCachedSpan = -1;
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
            spanPreview?.beginResolvedOpaqueDrawCapture(chunk.mesh);
          drawRange(first, count);
          if (capture)
            spanPlan = this.staticSpans.finish(
              this,
              spanPreview!,
              spanPlan,
              firstCachedSpan,
              lastCachedSpan,
              count,
              currentBump,
              normalRevision,
            );
        } else if (
          current &&
          compactGround?.drawTerrainRanges(
            chunk.mesh,
            indexRanges,
            current,
            singleSided,
            projected,
            terrainSurface,
          )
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
      let plantDraws: PlantLevelDraw[] | undefined;
      if (levels && preview && chunk.mesh.instances?.affine) {
        const scale =
          frameVariables.plantProjection *
          (chunk.mesh.vegetationLod?.fallback
            ? 1
            : preview.modelLodScaleAt(chunk.drawDistance, true));
        const ready = residentPlantLevels(chunk.mesh, this.textures, this.closeTextures);
        if (
          previewProp &&
          meshFoliage &&
          !drawLegacyOpaque &&
          !placedCanopy &&
          !handoffParent &&
          !parentReady
        )
          residentLevels = residentPlantDraws(
            this,
            preview,
            chunk.mesh,
            eye,
            scale,
            allColorRanges,
            ready,
          );
        if (!residentLevels)
          plantDraws = selectPlantLevels(chunk.mesh, eye, scale, allColorRanges, ready);
      }
      let nextLevel = 0;
      for (let spanIndex = resumeAt < 0 ? 0 : resumeAt; spanIndex < spans.length; spanIndex++) {
        if (
          (residentLevels || plantDraws) &&
          levels &&
          spanIndex === levels[nextLevel]?.firstSpan
        ) {
          flush();
          plantIndex = nextLevel++;
          plantLevel = plantDraws?.[plantIndex];
          if (plantLevel) colorRanges = plantLevel.ranges;
          if (
            residentLevels
              ? plantIndex < residentLevels.first || plantIndex > residentLevels.last
              : !plantLevel?.count
          ) {
            spanIndex = (levels[nextLevel]?.firstSpan ?? spans.length) - 1;
            continue;
          }
        }
        const span = spans[spanIndex];
        const spanBounds = cullSpans && chunk.spanBounds?.[spanIndex];
        if (spanBounds && !inView(spanBounds, Infinity)) {
          if (!compactGround) {
            // Do not replace a complete run with its visible prefix.
            firstCachedSpan = -1;
            flush();
          }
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
        const cached = spanIndex === resumeAt ? undefined : spanPlan?.runs[spanIndex];
        if (cached && !count && !hiddenSpans && !hiddenReflectionSpans && !reflectionWholeHidden) {
          const next = replay.submit(
            this,
            spanPreview!,
            spanPlan!,
            chunk,
            spanIndex,
            normalRevision,
            cullSpans ? chunk.spanBounds : undefined,
          );
          if (next !== spanIndex) {
            spanIndex = next - 1;
            if (trackNativeDetail) nativeDetailIndices += replay.indexCount;
            drawnOpaque = true;
            continue;
          }
        } else if (
          cached &&
          cached.color?.current !== false &&
          !(count && current === cached.draw.texture && first + count === span.first) &&
          (!cullSpans ||
            cached.lastSpan === spanIndex ||
            visibleSpanTail(chunk.spanBounds!, spanIndex, cached.lastSpan, inView)) &&
          (cached.normalRevision === normalRevision ||
            currentSpanNormals(cached, normalRevision, span, this))
        ) {
          // Flush before touching residency. An earlier draw may upload a
          // replacement for a binding used by this one.
          if (count) flush();
          if (spanPreview!.submitResolvedOpaqueDraw(cached.draw)) {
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
          const blendPage = material.sectorBlendPage && this.textures.get(material.sectorBlendPage);
          const atlas =
            (material.projectedDetail || material.spxStatic) &&
            span.fallback &&
            this.groundTextures.get(span.fallback);
          const selection = this.terrainTextures.resolve(
            chunk.mesh,
            span,
            material,
            Boolean(
              this.terrainDetailSupported &&
              (!material.parallax || this.webgpuPreview?.supportsTerrainParallaxDetail),
            ),
            Boolean(previewChunk),
            atlas || undefined,
            blendPage || undefined,
          );
          if (selection) {
            flush();
            if (
              selection.readySpxNormals &&
              previewChunk?.drawLayeredTerrain(
                chunk.mesh,
                span.first,
                span.count,
                Boolean(span.singleSided),
                nativeSurface,
                selection.inputs,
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
            const { layers, wrapMask, inputs } = selection;
            const { vertexWeightUV, tint, vertexTint, detail, normals: normal } = material;
            const { details: readyDetails, tint: tintTexture, normals: normalMaps } = inputs;
            const hasHeights = Boolean(inputs.heights);
            const nativeBlend = Boolean(material.nativeLocalBlend);
            const hasNormalMaps = Boolean(normalMaps);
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
          const selected = this.roadLayers
            ? this.roadLayers.resolve(chunk.mesh, span, road)
            : resolveStreetRoad(this, chunk.mesh, span, road);
          if (selected) {
            flush();
            if (
              previewChunk?.drawLayeredRoad(
                chunk.mesh,
                span.first,
                span.count,
                Boolean(span.singleSided),
                nativeSurface,
                selected.inputs,
              )
            ) {
              if (trackNativeDetail) nativeDetailIndices += span.count;
              drawnOpaque = true;
              frameVariables.textured++;
              frameVariables.roadDraws++;
              continue;
            }
            if (!drawLegacyOpaque) continue;
            const {
              layers,
              mask,
              heights,
              authoredLocal,
              tint,
              tintTexture,
              authoredTint,
              atlas,
              height,
              references,
              packedHeight,
              detail,
              detailMaps,
              hasDetail,
              normals,
              normalMaps,
              hasNormals,
              parallax,
              control,
            } = selected;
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
        // A WebGPU room uses its own bind group. Only the legacy path has
        // a roomState uniform. Keep ordinary glass while the group loads.
        roomMaterial: if (span.room && !span.overlay && (previewChunk || roomState)) {
          const cube = this.terrainTextures.get(streetInteriorCubePrefix + span.room.colorCube);
          const projection = this.terrainTextures.get(authoredDiffusePrefix + span.room.projected);
          // The authored room cube can stand on its own while the
          // projected layer is loading or unavailable.
          if (cube) {
            flush();
            const glass = span.room.glass;
            const optics = previewChunk && span.room.optics;
            const ids = optics ? roomSurfaceTextures(optics) : glass && roomGlassTextures(glass);
            const layers = ids?.map((id) => this.terrainTextures.get(id));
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
                optics ? layers : glassLayers,
                optics
                  ? this.terrainTextures.get(streetInteriorCubePrefix + optics.lightCube)
                  : undefined,
                optics?.normal
                  ? this.terrainTextures.get(terrainNormalPrefix + optics.normal)
                  : undefined,
              )
            ) {
              drawnOpaque = true;
              if (primary) {
                if (ground) frameVariables.groundDraws++;
                else frameVariables.textured++;
              }
              continue;
            }
            if (!roomState || span.room.curvedScale || span.room.fixedSize) break roomMaterial;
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
          (previewChunk || drawLegacyOpaque) &&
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
            // Layer handles can arrive before their GPU bindings. Keep the
            // ordinary color draw until this pass can submit the layered one.
            if (!drawLegacyOpaque || authored.authoredProp) break staticMaterial;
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
            if (
              spanPreview &&
              !chunk.rigidProp &&
              !ground &&
              !road &&
              !ranges &&
              !terrainDecal &&
              !span.surfacePaletteAlternate &&
              supportsNativeSimpleDecal(span)
            ) {
              overlays.push(this.staticSpans.decal(chunk.mesh, gpu, span, primary));
              continue;
            }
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
        if ((foliage || placedCanopy) && span.count && span.texture && !texture) {
          missingCanopyMaterials?.add(span.texture);
          // This card was visible before the atlas had a handle. The GPU
          // draw cannot observe the wait until that handle exists.
          if (nativeCanopy && !chunk.mesh.vegetationLod?.parent)
            (nativeCanopy.waitingCanopies ??= new WeakSet()).add(chunk.mesh);
        }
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
          // A full vertex palette is part of the immutable material group.
          // Masked, instanced and layered palettes have additional dependencies.
          const capture =
            nativePalette &&
            spanPreview &&
            !span.fallback &&
            !span.terrainLodDiffuse &&
            !span.room &&
            !span.terrain &&
            !span.road &&
            !span.staticLayers &&
            !span.propLayers &&
            !span.instancePalette &&
            !span.pairedSignBacking &&
            !span.plantSurface &&
            stableObjectColor(colorRoute, baseColor, refinedColor, primary) &&
            spanPreview.beginResolvedOpaqueDrawCapture(chunk.mesh);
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
          if (capture)
            spanPlan = this.staticSpans.finish(
              this,
              spanPreview!,
              spanPlan,
              spanIndex,
              spanIndex,
              span.count,
              bump,
              normalRevision,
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
            !span.room &&
            !span.road &&
            !span.terrainLodDiffuse &&
            !span.plantSurface &&
            !span.water &&
            !span.overlay &&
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
            stableObjectColor(colorRoute, baseColor, refinedColor, primary);
          // Cache only runs with one dependency pair. Two unrelated keys
          // can transiently resolve to the same handles while streaming.
          if (
            !plain ||
            (count &&
              (firstCachedSpan < 0 ||
                lastCachedSpan !== spanIndex - 1 ||
                spans[firstCachedSpan].texture !== span.texture ||
                spans[firstCachedSpan].bump !== span.bump ||
                chunk.drawColorRoutes![firstCachedSpan] !== colorRoute))
          )
            firstCachedSpan = -1;
          else {
            if (!count) firstCachedSpan = spanIndex;
            lastCachedSpan = spanIndex;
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
  }

  // Replay complete objects and visible prefixes before allocating the full
  // painter. Unexpected or incomplete spans resume at the original index.
  if (!preview || drawLegacyOpaque) return paintChunk;
  return function paintVisibleChunk(this: StreetWorld, item: PrepareStreetChunkPainterChunk) {
    const { chunk, gpu } = item;
    const { mesh } = chunk;
    // Installed cards have a single cutout atlas and no dependent layers.
    // Preserve the ordinary painter for missing inputs and coverage handoffs.
    if (
      item.foliage &&
      (chunk.parentCanopy || chunk.packedCanopy) &&
      !item.aggregate &&
      !item.lodFill &&
      !item.read &&
      !item.write &&
      !item.handoffParent &&
      !item.garageReflectionProof &&
      !item.reflectionWholeHidden &&
      !placedCanopyChildren.has(chunk)
    ) {
      const span = mesh.appearance!.spans[0];
      const atlas = this.canopyTextures.get(span.texture!);
      if (atlas) {
        const mode = mesh.packedPlantFade ? plantLevelSettings.packedFadeMode : item.linear;
        const fade = item.to > 0 ? ([item.from, item.to, mode] as const) : undefined;
        if (paintCanopy(preview, item, span.first, span.count, atlas, item.colorRanges, fade))
          gpu.opaqueCoverageFrame = this.frame;
        frameVariables.draws++;
        frameVariables.textured++;
        frameVariables.vegetationDraws += item.colorRanges?.length ?? 1;
        return;
      }
    }
    if (
      !chunk.staticObject ||
      // Rigid groups can share a draw only when every placement remains
      // visible. Partial coverage and compacted poses use the ordinary painter.
      (chunk.rigidProp
        ? gpu.instanceMode !== 1 || item.ranges || item.colorRanges
        : gpu.instanceMode) ||
      item.foliage ||
      item.aggregate ||
      item.read ||
      item.write ||
      item.lodFill ||
      item.fallback ||
      item.drawNativeSkyline ||
      item.to > 0 ||
      item.interiorClip ||
      item.reflectionOnlyColor ||
      item.garageReflectionProof ||
      item.reflectionWholeHidden ||
      occludedSpans?.has(chunk) ||
      placedCanopyChildren.has(chunk) ||
      frameVariables.foliageLighting ||
      !preview.staticSpanPass()
    )
      return paintChunk.call(this, item);

    const plan = this.staticSpans.lookup(preview, mesh, this.lightingMaterials);
    const normals = mesh.terrainTangents
      ? this.detailNormals.revision + (this.lightingMaterials ? this.terrainTextures.revision : 0)
      : 0;
    // Selection alone uses the same replay reservations and direct fallback
    // as the full painter. Keep combined review modes on the original path.
    if (
      plan &&
      !mesh.replaces &&
      !item.skylineMesh &&
      (!preview.pass?.selectsOpaque || rendererReview.onlyOpaqueSelection)
    ) {
      const length = mesh.appearance!.spans.length;
      const bounds =
        chunk.spanBounds &&
        (length < 4 || (!chunk.visibilityCell?.contained && !inView.contains(chunk.bounds)))
          ? chunk.spanBounds
          : undefined;
      let drawn = false;
      for (let i = 0; i < length;) {
        const box = bounds?.[i];
        if (box && !inView(box, Infinity)) {
          i++;
          continue;
        }
        const next = replay.submit(this, preview, plan, chunk, i, normals, bounds);
        if (next === i) {
          // Preserve overlay order without contributing to opaque coverage.
          const decal =
            !chunk.rigidProp &&
            !item.ground &&
            !item.ranges &&
            preview.decalsEnabled &&
            this.staticSpans.replayDecal(this, chunk, gpu, i);
          if (!decal) return paintChunk.call(this, item, preview, plan, normals, i, drawn);
          overlays.push(decal);
          i++;
          continue;
        }
        drawn = true;
        i = next;
      }
      if (drawn) gpu.opaqueCoverageFrame = this.frame;
      frameVariables.draws++;
      return;
    }
    return paintChunk.call(this, item, preview, plan, normals);
  };
}
