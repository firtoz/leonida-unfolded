import type { StreetFrameFill, StreetFrameWaterDraw } from "./street-world-frame-types";
import type { StreetFrameOverlay } from "./street-world-frame-types";
import { streetRendererTrace } from "../inspection/street-pipeline-trace";
import { streetMeshLodEconomy, streetModelDistanceScale } from "../webgpu/street-webgpu-quality";
import type { StreetTextureHandle } from "../materials/street-texture-handle";
import {
  streetWebgpuCanopyResidency,
  streetWebgpuFramePacing,
  streetWebgpuInteractiveRanges,
} from "../webgpu/street-webgpu-constants";
import { streetRigidInstanceLayout } from "./street-instance-layout";
import {
  aggregateReceiver,
  groundReceiver,
  objectReceiver,
  surfaceReceiver,
  surfaceStencil,
  terrainCoverage,
  terrainReceiver,
  streetSkylineDepthBias,
  streetSkylineStencil,
} from "./street-stencil-constants";
import type { StreetFocusCutoutDraw, StreetWebgpuPreview } from "../webgpu/street-webgpu-preview";
import { streetShadowIntersectsBounds } from "../lighting/street-shadows";
import { streetDrawColorRoute } from "../materials/street-material-constants";
import { StreetOcclusionReview } from "../inspection/street-occlusion-review";
import { keepNeighborhoodGarageTexture, streetGarageDepthOwners } from "./street-garage-visibility";
import { withinGarageSideOfExit } from "../streaming/street-garage-streaming";
import { streetStreamingTint } from "../inspection/street-terrain-debug";
import {
  sameStreetOcclusionView,
  streetHasStaticOcclusionBounds,
  trackStreetSolidDepth,
  type StreetSolidDepthDraw,
} from "../webgpu/street-webgpu-occlusion";
import { beginOpaque, chooseOpaque } from "../webgl/street-opaque-program";
import { rendererReview } from "../inspection/street-renderer-review";
import type { PropMaterialLayers, StreetChunk } from "../assets/street-mesh";
import type { Bounds } from "../../map/native-spatial";
import { flightTerrainRadius } from "./street-grid";
import { preferAuthoredWater } from "../water/street-pause-map-water.hot";
import { roadSurfacePrefix } from "../materials/street-road-material";
import { uncoveredVegetationRanges } from "../foliage/street-vegetation";
import {
  paceStreetTextureSelection,
  streetTexturePlanTiming,
} from "./street-texture-plan-timing.hot";
import {
  streetDistance,
  streetScreenProjector,
  streetFrustum,
  streetScreenBounds,
  type StreetStreamView,
} from "../streaming/street-priority";
import { closeMaterialPrefix, streetBudgets } from "../streaming/street-capacity";
import { clonedPrefabName, singleStreetLodReplacement } from "./street-lod";
import { plantProjectionScale } from "./street-plant-levels.hot";
import { hasStreetCanopyDetail, type CanopyDetailSelection } from "./street-canopy-detail.hot";
import { defaultStreetFov } from "../view/street-destination";
import {
  streetWaterReflectionCandidate,
  streetWaterReflectionDrawable,
  streetWaterReflectionReceiverBounds,
} from "../water/street-water-reflection-view";
import {
  streetWaterWave,
  streetWaterReflection as reflectionSettings,
} from "../water/street-water-constants";
import { canopyAtlasPrefix, nativeCanopyAtlasPrefix } from "../foliage/street-canopy-atlas";
import type { StreetLighting } from "../lighting/street-lighting";
import { hiddenExteriorFoliage, visibleIndoorFoliage } from "../foliage/street-indoor-foliage";
import type { Chunk, VisibilityPlan, Resident, InstanceRange } from "./street-world-types";
import {
  streetFrameDrawOrder,
  streetOpeningWaterLimit,
  streetFrameMeshes,
  coveredSkylineSlopes,
  streetSkylineBackdrop,
  streetSkylineCandidates,
} from "./street-world-frame-candidates.hot";
import { buildAttachedLodFamilies, selectStreetVisibility } from "./street-world-visibility.hot";
import { type StreetWorld } from "./street-world";
import {
  shadowCaster,
  distantShadowCaster,
  propLayerTextures,
} from "./street-world-render-inputs.hot";
import {
  distantTerrainMeters,
  drawDistantTerrainCell,
  hasStreetTerrainBase,
  hasStreetTerrainOverview,
} from "./street-world-terrain-lod.hot";
import { prepareStreetChunkPainter } from "./street-world-chunk-pass.hot";
import { finishStreetWorldFrame } from "./street-world-composite.hot";
import { streetSelectionView, takePreparedVisibility } from "./street-world-preparation.hot";

export interface StreetWorldFrameHotMethods {
  visibleChunks(
    camera: StreetStreamView,
    inView: ReturnType<typeof streetFrustum>,
    hasStencil: boolean,
    moving?: boolean,
  ): VisibilityPlan;
  paint(
    camera: StreetStreamView,
    viewport: readonly [number, number],
    moving: boolean,
    lighting: StreetLighting | undefined,
    useMaterial: WebGLUniformLocation | null,
    alphaLayer: WebGLUniformLocation | null,
    groundAtlas: WebGLUniformLocation | null,
    instanced: WebGLUniformLocation | null,
    uniform: (name: string) => WebGLUniformLocation | null,
    program: WebGLProgram | null,
    allowWaterReplay: boolean,
    drawSky?: () => void,
    redraw?: () => void,
  ): {
    draws: number;
    textured: number;
    groundDraws: number;
    detailDraws: number;
    navigationDraws: number;
    roadDraws: number;
    roadDecals: number;
    terrainDraws: number;
    vegetationDraws: number;
    settling: boolean;
    textureDelay: number | undefined;
    animateWater: boolean;
  };
}

export const streetWorldFrameHot: StreetWorldFrameHotMethods & ThisType<StreetWorld> = {
  visibleChunks(
    camera: StreetStreamView,
    inView: ReturnType<typeof streetFrustum>,
    hasStencil: boolean,
    moving = false,
  ): VisibilityPlan {
    // Cleanup precedes visibility reuse: the handoff completes even at a stationary camera.
    if (this.outgoingTerrain.size) {
      for (const detail of this.outgoingTerrain) {
        if (!this.cache.has(detail) || hasStreetTerrainBase(this, detail))
          this.releaseInstalledChunk(detail);
      }
    }
    const preview = this.webgpuPreview;
    const cullCanopies = Boolean(
      moving &&
      preview?.canopyRemap?.cull &&
      !preview.inspection?.active &&
      !preview.meshDebugDraws,
    );
    const preciseBridgeCoverage = hasStencil && this.webgpuPreview?.preciseBridgeCoverage === true;
    const interactiveRange =
      preview?.pacedWorker &&
      !preview.inspection?.active &&
      !preview.meshDebugDraws &&
      !preview.terrainDebugDraws
        ? preview.selectionBudget.range(moving, this.chunkRevision)
        : undefined;
    const prior = this.visibilityPlan,
      {
        eye: [x, y, z],
        yaw,
        pitch,
        aspect,
        fov,
      } = camera;
    if (
      prior &&
      prior.frustum.margin === inView.margin &&
      prior.interactiveRange === interactiveRange &&
      Boolean(prior.canopyTiles) === cullCanopies &&
      prior.preciseBridgeCoverage === preciseBridgeCoverage &&
      prior.flightTerrain === this.flightTerrain &&
      ((moving && takePreparedVisibility(prior, camera)) ||
        (prior.camera.yaw === yaw &&
          prior.camera.selectionYaw === camera.selectionYaw &&
          prior.camera.pitch === pitch &&
          (prior.camera.roll ?? 0) === (camera.roll ?? 0) &&
          prior.camera.aspect === aspect &&
          prior.camera.fov === fov &&
          prior.camera.pixelHeight === camera.pixelHeight &&
          prior.camera.nearPlane === camera.nearPlane &&
          prior.camera.farPlane === camera.farPlane &&
          prior.camera.eye[0] === x &&
          prior.camera.eye[1] === y &&
          prior.camera.eye[2] === z))
    )
      return prior;
    const { plan, interiorCamera } = selectStreetVisibility(
      camera,
      inView,
      hasStencil,
      preciseBridgeCoverage,
      {
        detail: this.webgpuPreview,
        interactiveRange,
        terrainBaseReady: (chunk) => hasStreetTerrainBase(this, chunk),
        terrainOverviewReady: (chunk) => hasStreetTerrainOverview(this, chunk),
        origin: this.origin,
        flightTerrain: this.flightTerrain,
        pass: ++this.visibilityPass,
        cells: this.visibilityCells,
        packedTileCells: this.packedTileCells,
        cullCanopies,
        fallbackCount: this.visibilityFallback.size,
        allChunks: this.chunks.values(),
        navigation: this.navigation,
        candidates: () => this.visibilityCandidates(),
        superseded: (mesh) => this.superseded(mesh),
        priorInteriorCamera: this.interiorCamera,
        canopyTransformMatches: this.canopyTransformMatches,
        attachedFamilies: () =>
          (this.attachedLodFamilies ??= buildAttachedLodFamilies(this.chunks.values())),
      },
    );
    this.interiorCamera = interiorCamera;
    return (this.visibilityPlan = plan);
  },

  paint(
    camera: StreetStreamView,
    viewport: readonly [number, number],
    moving: boolean,
    lighting: StreetLighting | undefined,
    useMaterial: WebGLUniformLocation | null,
    alphaLayer: WebGLUniformLocation | null,
    groundAtlas: WebGLUniformLocation | null,
    instanced: WebGLUniformLocation | null,
    uniform: (name: string) => WebGLUniformLocation | null,
    program: WebGLProgram | null,
    allowWaterReplay: boolean,
    drawSky?: () => void,
    redraw?: () => void,
  ) {
    this.waterFrame = undefined;
    this.legacyTerrainDraws?.clear();
    this.collectingLegacyTerrainDraws = Boolean(this.legacyTerrainDraws);
    this.frame++;
    const { eye, aspect, yaw, pitch, fov = defaultStreetFov } = camera,
      [x, y, z] = eye,
      requested = streetFrustum(
        streetSelectionView(camera),
        moving && this.webgpuPreview?.pacedWorker ? streetWebgpuFramePacing.frustumMargin : 1,
      );
    const { gl } = this;
    const nativeRenderer = this.usesNativeRenderer;
    const legacyGl = nativeRenderer ? undefined : gl;
    const [frameWidth, frameHeight] = legacyGl
      ? [legacyGl.drawingBufferWidth, legacyGl.drawingBufferHeight]
      : viewport;
    const projectCanopyBounds = nativeRenderer ? streetScreenProjector(camera) : undefined;
    const projectedCanopyDetail = (bounds: Bounds) => {
      if (!inView(bounds)) return false;
      const screen = projectCanopyBounds?.(bounds);
      // A close visible tile can straddle the near plane even if much of
      // its canopy is on screen. Do not reject it as unprojectable.
      return (
        !screen ||
        ((Math.min(1, screen[3]) - Math.max(-1, screen[1])) * frameHeight) / 2 >=
          streetWebgpuCanopyResidency.detailMinimumProjectedPixels
      );
    };
    const hasVisibleCanopyDetail = (chunk: Chunk, selection: CanopyDetailSelection) =>
      hasStreetCanopyDetail(chunk, selection, eye, projectedCanopyDetail);
    legacyGl?.activeTexture(legacyGl.TEXTURE1);
    const canopySampleCoverage = legacyGl
      ? (this.canopySampleCoverage ??= legacyGl.getParameter(legacyGl.SAMPLES) > 1)
      : false;
    legacyGl?.uniform1i(uniform("canopySampleCoverage"), Number(canopySampleCoverage));
    let draws = 0,
      uploads = 0,
      textured = 0,
      groundDraws = 0,
      detailDraws = 0,
      navigationDraws = 0,
      roadDraws = 0,
      roadDecals = 0,
      terrainDraws = 0,
      vegetationDraws = 0;
    let last: StreetTextureHandle | null = null;
    let normalTexture: StreetTextureHandle | undefined;
    let normalStrength: number | undefined;
    const bumpiness = uniform("detailNormalBumpiness");
    const useDetailNormal = (normal?: StreetTextureHandle, strength?: number) => {
      if (!legacyGl) return;
      if (normalStrength !== strength) {
        normalStrength = strength;
        legacyGl?.uniform2f(bumpiness, Number(strength !== undefined), strength ?? 1);
      }
      if (normalTexture !== normal) {
        normalTexture = normal;
        legacyGl?.uniform1i(uniform("hasDetailNormal"), Number(Boolean(normal)));
        if (normal) {
          legacyGl?.activeTexture(legacyGl.TEXTURE12);
          legacyGl?.bindTexture(legacyGl.TEXTURE_2D, normal?.webgl ?? null);
          legacyGl?.activeTexture(legacyGl.TEXTURE1);
        }
      }
    };
    let projection: Chunk | null = null;
    let cutout = false;
    let drawBatch = 0;
    const vegetationRange = uniform("vegetationRange");
    const packedSlodUniform = uniform("packedSlodCenter");
    const packedSlodProjectionUniform = legacyGl ? uniform("packedSlodProjection") : null;
    let packedSlodCenter: StreetChunk["packedSlodCenter"];
    let packedSlodProjection: StreetChunk["packedSlodProjection"] | null = null;
    let fadeStart = 0,
      fadeEnd = 0,
      linearFade = 0;
    const cropChildRange = uniform("cropChildRange");
    let cropFadeStart = 0,
      cropFadeEnd = 0;
    const hasStencil = nativeRenderer || Boolean(legacyGl?.getContextAttributes()?.stencil);
    const canUseOpaqueProof = nativeRenderer && !this.webgpuPreview?.filtersInspectedScene;
    const scopedGarage =
      canUseOpaqueProof &&
      (rendererReview.garageOcclusion ||
        rendererReview.garageShadowReceivers ||
        rendererReview.garageStreaming ||
        rendererReview.garageMotionOcclusion) &&
      (!moving || (rendererReview.garageMotionOcclusion && this.garageMotionProof)) &&
      withinGarageSideOfExit(camera, this.origin) &&
      this.rollerOutsideView(camera)
        ? streetGarageDepthOwners.flatMap((id) => this.chunks.get(id) ?? [])
        : undefined;
    const visibility = this.visibleChunks(camera, requested, hasStencil, moving);
    // A prepared view may be centred on an earlier prediction. Cull spans
    // in the same frustum that selected the chunks and bounds later replay.
    const inView = visibility.frustum;
    const focusViewUnchanged = sameStreetOcclusionView(camera, this.focusView);
    this.focusView = camera;
    const focusProof = this.focusCutoutProof;
    if (
      focusProof &&
      (focusProof.plan !== visibility || !sameStreetOcclusionView(camera, focusProof.camera))
    )
      this.focusCutoutProof = undefined;
    const garageShell =
      scopedGarage?.length === streetGarageDepthOwners.length &&
      scopedGarage.every((chunk) => visibility.visible.includes(chunk))
        ? scopedGarage.map(({ mesh }) => mesh)
        : undefined;
    const cameraSolidOcclusion =
      rendererReview.solidDepthOcclusion || rendererReview.spanDepthOcclusion;
    this.solidOcclusionFrame =
      !moving && (cameraSolidOcclusion || rendererReview.solidDepthStreaming || garageShell)
        ? { camera, width: frameWidth, height: frameHeight }
        : undefined;
    this.webgpuPreview?.setBridgeCoverage(visibility.bridgeCoverage);
    const garageDepth = this.garageDepthProof;
    const validGarageDepth =
      garageDepth &&
      !moving &&
      garageShell &&
      sameStreetOcclusionView(camera, garageDepth.camera) &&
      frameWidth === garageDepth.width &&
      frameHeight === garageDepth.height &&
      this.webgpuPreview?.retainsGarageShell(garageShell, garageDepth.draws)
        ? garageDepth
        : undefined;
    if (garageDepth && !validGarageDepth) this.clearGarageDepthProof();
    const garageMotion = this.garageMotionProof;
    const validGarageMotion =
      garageMotion &&
      rendererReview.garageMotionOcclusion &&
      garageShell?.includes(garageMotion.proxy[0]) &&
      garageMotion.contains(camera) &&
      this.webgpuPreview?.retainsGarageShell(garageMotion.proxy, garageMotion.draws)
        ? garageMotion
        : undefined;
    if (garageMotion && !validGarageMotion) this.garageMotionProof = undefined;
    const priorOcclusion = this.opaqueOcclusion;
    const occlusionMaterials = this.reflectionMaterials;
    const solidStream = this.solidStreamPlan;
    const meshForSolidOwner = (id: string) => this.chunks.get(id)?.mesh;
    let retainedStreamDraws: readonly StreetSolidDepthDraw[] | undefined;
    if (solidStream) {
      if (
        !canUseOpaqueProof ||
        moving ||
        !sameStreetOcclusionView(camera, this.streamDepthCamera) ||
        solidStream.width !== frameWidth ||
        solidStream.height !== frameHeight ||
        !this.webgpuPreview?.retainsSolidGeometry(solidStream.draws, meshForSolidOwner)
      )
        this.invalidateStreamingDepth();
      else retainedStreamDraws = solidStream.draws;
    }
    const validStockOcclusion =
      canUseOpaqueProof &&
      !moving &&
      !garageShell &&
      !priorOcclusion?.garageSupport &&
      priorOcclusion?.plan === visibility &&
      sameStreetOcclusionView(camera, priorOcclusion.camera) &&
      priorOcclusion.materials === occlusionMaterials &&
      priorOcclusion.width === frameWidth &&
      priorOcclusion.height === frameHeight &&
      (!rendererReview.solidDepthOcclusion ||
        !priorOcclusion.hidden.size ||
        priorOcclusion.solidProof) &&
      (!priorOcclusion.solidProof ||
        priorOcclusion.solidProof.draws === retainedStreamDraws ||
        this.webgpuPreview?.retainsSolidGeometry(
          priorOcclusion.solidProof.draws,
          meshForSolidOwner,
        ));
    const validOcclusion = Boolean(validGarageDepth || validStockOcclusion);
    let garageHidden: Set<Chunk> | undefined;
    this.garageMotionHiddenChunks = 0;
    if (validGarageDepth && garageShell) {
      if (
        priorOcclusion?.garageSupport === validGarageDepth.draws &&
        priorOcclusion.plan === visibility
      ) {
        garageHidden = priorOcclusion.hidden;
      } else {
        garageHidden = new Set();
        const { hiddenByChunk, occludes } = validGarageDepth;
        for (const chunk of visibility.visible) {
          let hidden = hiddenByChunk.get(chunk);
          if (hidden === undefined) {
            const { mesh } = chunk;
            const { kind } = mesh;
            hidden =
              !garageShell.includes(mesh) &&
              !mesh.interior &&
              streetHasStaticOcclusionBounds(mesh) &&
              (kind === "structure" ||
                kind === "prop" ||
                kind === "foliage" ||
                kind === "skyline" ||
                kind === "terrain" ||
                kind === "road") &&
              occludes(chunk.bounds);
            hiddenByChunk.set(chunk, hidden);
          }
          if (hidden) garageHidden.add(chunk);
        }
        this.opaqueOcclusion = {
          plan: visibility,
          camera,
          materials: occlusionMaterials,
          width: frameWidth,
          height: frameHeight,
          hidden: garageHidden,
          garageSupport: validGarageDepth.draws,
          garageCovered: validGarageDepth.covered,
        };
      }
    }
    const seaLevel = this.oceanLevelMeters - this.origin[2];
    const aboveOcean = z - seaLevel > 0.3;
    // Reflection packets still require the camera loop to prepare their geometry.
    const reflectionCandidate =
      (garageHidden?.size ||
        validGarageDepth?.spanOccludes ||
        (moving && validGarageMotion) ||
        priorOcclusion?.hidden.size) &&
      lighting &&
      !this.loading &&
      aboveOcean &&
      z - seaLevel < reflectionSettings.maximumHeightMeters &&
      visibility.visible.some(({ mesh }) => mesh.id.startsWith("ocean:"))
        ? streetWaterReflectionCandidate(camera, seaLevel)
        : undefined;
    const needsReflectionPreparation =
      reflectionCandidate &&
      ((chunk: Chunk) =>
        reflectionCandidate(chunk) &&
        // Keep representation and room participants in the selection walk.
        (!validStockOcclusion ||
          !priorOcclusion.solidProof ||
          chunk.mesh.kind !== "structure" ||
          chunk.mesh.interior ||
          chunk.mesh.roller ||
          chunk.mesh.aggregate ||
          chunk.mesh.overview ||
          chunk.mesh.replaces ||
          chunk.mesh.placementLod ||
          chunk.lodParent ||
          chunk.lodClone ||
          streetWaterReflectionDrawable(chunk.mesh)));
    const needsShadowResidency = (chunk: Chunk) =>
      lighting &&
      this.webgpuPreview?.acceptsShadows &&
      (shadowCaster(chunk.mesh) || distantShadowCaster(chunk.mesh)) &&
      (!this.streamShadowAxes ||
        this.streamShadowAxes.some((axes) => streetShadowIntersectsBounds(axes, chunk.bounds)));
    const garageTextureHidden =
      validGarageDepth &&
      garageHidden &&
      rendererReview.garageStreaming &&
      !this.garageDeparture.departed
        ? (chunk: Chunk) =>
            (garageHidden.has(chunk) ||
              (validGarageDepth?.covered === true &&
                chunk.mesh.packedSlodCenter !== undefined &&
                !inView(chunk.bounds, chunk.horizon))) &&
            !keepNeighborhoodGarageTexture(eye, chunk.bounds) &&
            !needsReflectionPreparation?.(chunk) &&
            !needsShadowResidency(chunk)
        : undefined;
    const pendingSolidProof = validStockOcclusion ? priorOcclusion.solidProof : undefined;
    const pendingHidden =
      rendererReview.solidDepthOcclusion && validStockOcclusion && pendingSolidProof
        ? priorOcclusion.hidden
        : undefined;
    // Current depth needs all candidates, including draws hidden on an earlier frame.
    const occluded =
      validStockOcclusion && !pendingHidden && !rendererReview.onlyOpaqueSelection
        ? priorOcclusion.hidden
        : undefined;
    const confirmSolidDepth = pendingSolidProof && trackStreetSolidDepth(pendingSolidProof.draws);
    const activeGarageProof = validGarageDepth ?? (moving ? validGarageMotion : undefined);
    const confirmGarageDepth = activeGarageProof && trackStreetSolidDepth(activeGarageProof.draws);
    const verifiedHidden = pendingHidden && this.meshDebugEnabled ? new Set<Chunk>() : undefined;
    const cameraDepthReady = () =>
      Boolean(preview && confirmSolidDepth?.(preview.submittedSolidOccluders()));
    const garageDepthReady = () =>
      Boolean(preview && confirmGarageDepth?.(preview.submittedSolidOccluders()));
    const occludedSpans =
      rendererReview.spanDepthOcclusion && validStockOcclusion && !this.loading
        ? priorOcclusion.hiddenSpans
        : undefined;
    const needsSpanProof =
      !garageShell &&
      rendererReview.spanDepthOcclusion &&
      !occludedSpans &&
      !moving &&
      !this.loading;
    const needsStreamingProof =
      !garageShell &&
      rendererReview.occlusionStreamPriority &&
      this.streamShadowAxes !== undefined &&
      !this.solidStreamPlan;
    if (!validOcclusion && priorOcclusion) {
      this.opaqueOcclusion = undefined;
    }
    let preview: StreetWebgpuPreview | undefined;
    const interiorClips = visibility.interiorClips.size ? visibility.interiorClips : undefined;
    let portalClip: Float32Array | undefined,
      clipScaleSet = false;
    const useInteriorClip = (edges?: Float32Array) => {
      if (portalClip === edges) return;
      portalClip = edges;
      preview?.setInteriorClip(edges);
      if (edges) {
        if (!clipScaleSet) {
          legacyGl?.uniform2f(uniform("interiorClipScale"), 2 / frameWidth, 2 / frameHeight);
          clipScaleSet = true;
        }
        legacyGl?.uniform4fv(uniform("interiorClipEdges[0]"), edges);
      }
      legacyGl?.uniform1i(uniform("interiorClipEdgeCount"), (edges?.length ?? 0) / 4);
    };
    // Keep draw order independent of visibility order. Texture priority and
    // prefab matching use the same enumeration on every repaint.
    const {
      fallbackTerrain,
      aggregateFallback,
      replacements,
      bridgeFallbacks,
      bridgeParents,
      skylineChildren,
      skylineParents,
      terrainFillParents,
      skylineCoverage,
      pairedCanopyChildren,
      placedCanopyChildren,
      placedCanopyReplacements,
    } = visibility;
    const priorOrder = nativeRenderer ? visibility.drawOrder : undefined;
    let visible = streetFrameMeshes(
      visibility,
      this.cache,
      priorOrder?.selected,
      occluded,
      needsReflectionPreparation,
    );
    const families =
      priorOrder?.selected === visible
        ? priorOrder.families
        : streetSkylineCandidates(visible, aggregateFallback, eye);
    let instanceRanges = visibility.instanceRanges;
    const room = visibility.indoorFoliage;
    // A streamed or moving shell can expose areas beyond authored apertures.
    // Wait for its structural draws to be resident before pruning foliage.
    const roomReady =
      room &&
      this.interiorComplete &&
      !this.loading &&
      this.rollerOutsideView(camera) &&
      visible.some(
        (chunk) =>
          chunk.mesh.interior?.scene.id === room.scene.id && chunk.mesh.kind === "structure",
      ) &&
      !visible.some(
        (chunk) =>
          chunk.mesh.interior?.scene.id === room.scene.id &&
          chunk.mesh.kind === "structure" &&
          !this.cache.has(chunk),
      );
    const hiddenFoliage = roomReady
      ? hiddenExteriorFoliage(room, camera, frameWidth, frameHeight)
      : undefined;
    const propState = uniform("propLayerState");
    const parallaxMarch = uniform("propParallaxMarch");
    const staticLayerState = uniform("staticLayerState");
    const staticLayerDirt = uniform("staticLayerDirt");
    const staticLayerDirtUV1 = uniform("staticLayerDirtUV1");
    const staticLayerMarch = uniform("staticLayerMarch");
    const staticLayerControlChannels = uniform("staticLayerControlChannels");
    const staticLayerPaletteStrength = uniform("staticLayerPaletteStrength");
    const staticLayerSecondaryScale = uniform("staticLayerSecondaryScale");
    const staticLayerControlUV0 = uniform("staticLayerControlUV0");
    const staticLayerNormals = uniform("staticLayerNormals");
    const staticDetailUniforms = [uniform("staticDetail0"), uniform("staticDetail1")];
    const roomState = this.roomTexturesSupported ? uniform("roomState") : null;
    const roomHasProjection = roomState ? uniform("roomHasProjection") : null;
    const roomDensity = roomState ? uniform("roomDensity") : null,
      roomAbsorption = roomState ? uniform("roomAbsorption") : null;
    const readyPropMaterial = (gpu: Resident, authored: PropMaterialLayers) => {
      if (authored.dirt && !gpu.propDirtControls) return;
      const palette = gpu.propPalettes?.get(authored.paletteKey);
      if (!palette) return;
      const layers = propLayerTextures(authored).map((id) => this.terrainTextures.get(id));
      if (layers.every((layer) => layer !== undefined))
        return {
          palette,
          layers,
          width: authored.palette.length / 4,
          reciprocal: 1 / Math.max(0.001, authored.weightPower ** 2),
          parallax: authored.parallax?.march,
        };
    };
    const bindPropMaterial = ({
      palette,
      layers,
      width,
      reciprocal,
      parallax,
    }: NonNullable<ReturnType<typeof readyPropMaterial>>) => {
      for (const [index, texture] of layers.entries()) {
        legacyGl?.activeTexture(legacyGl.TEXTURE0 + (index < 5 ? index + 2 : index + 3));
        legacyGl?.bindTexture(legacyGl.TEXTURE_2D, texture?.webgl ?? null);
      }
      legacyGl?.activeTexture(legacyGl.TEXTURE7);
      legacyGl?.bindTexture(legacyGl.TEXTURE_2D, palette);
      legacyGl?.activeTexture(legacyGl.TEXTURE1);
      legacyGl?.uniform2f(propState, width, reciprocal);
      if (parallax) legacyGl?.uniform4f(parallaxMarch, ...parallax);
    };

    const overlays: StreetFrameOverlay[] = [],
      waterOverlays: StreetFrameOverlay[] = [];
    const water: StreetFrameWaterDraw[] = [];
    let animateWater = false;
    const waterWaveStrength = lighting?.waveStrength ?? 1;
    const stockWaterDepth =
      rendererReview.solidDepthOcclusion && validStockOcclusion
        ? priorOcclusion.solidProof
        : undefined;
    const scopedWaterDepth = validGarageDepth?.spanOccludes ? validGarageDepth : undefined;
    const waterOccludes = scopedWaterDepth?.spanOccludes ?? stockWaterDepth?.occludes;
    const waterDepthProof = Number.isFinite(Math.fround(waterWaveStrength))
      ? (scopedWaterDepth ?? stockWaterDepth)
      : undefined;
    const queueWater = (
      chunk: Chunk,
      gpu: Resident,
      first: number,
      count: number,
      ranges?: InstanceRange[],
    ) => {
      const previewFootprint = chunk.mesh.pauseMapWater;
      const directWaterPreview =
        previewFootprint !== undefined &&
        streetDistance(chunk.bounds, [eye[0], eye[1], chunk.bounds[2]]) < flightTerrainRadius ** 2;
      if (directWaterPreview) {
        count = Math.min(count, previewFootprint.directFootprintIndices - first);
        if (count <= 0) return;
      }
      const coarse =
        preview?.pacedWorker &&
        preview.selectionBudget.overloaded &&
        !first &&
        count === chunk.mesh.indices.length
          ? chunk.mesh.coarseCoast
          : undefined;
      water.push({
        gpu,
        mesh: coarse ?? chunk.mesh,
        first,
        count: coarse?.indices.length ?? count,
        ranges,
        ocean: chunk.mesh.id.startsWith("ocean:"),
        directWaterPreview,
        bounds: chunk.bounds,
        clip: interiorClips?.get(chunk),
        coveredByOpaqueDepth:
          (!coarse &&
            waterDepthProof &&
            waterOccludes?.(
              streetWaterReflectionReceiverBounds(chunk.bounds, waterWaveStrength),
            )) ??
          false,
      });
      if (chunk.drawDistance < streetWaterWave.farMeters ** 2) animateWater = true;
    };
    const fills: StreetFrameFill[] = [];
    const coveredOverviewCells = new Map<string, number>();
    const fallbackParents = new Map<string, Chunk[]>();
    const readyParents = new Set<Chunk>(),
      fallbackAtlases = new Set<string>();
    for (const parent of families.parents) {
      const keys = parent.fallbackAtlasKeys;
      if (!keys?.length) continue;
      // Keep the priority slots tied to the authored keys. A failed key
      // is already recorded in the texture cache and won't be requested again.
      if (!garageTextureHidden?.(parent))
        for (const id of keys) if (fallbackAtlases.size < 16) fallbackAtlases.add(id);
      if (!keys.every((id) => this.textures.get(id))) continue;
      readyParents.add(parent);
      const name = parent.mesh.modelName!;
      const group = fallbackParents.get(name) ?? [];
      group.push(parent);
      fallbackParents.set(name, group);
    }
    const coveredClones = new Set<Chunk>(),
      prefabClones = new Map<string, Array<StreetChunk["origin"]>>();
    if (fallbackParents.size)
      for (const chunk of families.clones) {
        const { lodParent, mesh } = chunk;
        const parents = fallbackParents.get(lodParent!);
        if (!parents) continue;
        const [left, bottom, low, right, top, high] = chunk.bounds;
        if (
          !parents.some(
            ({ bounds: b }) =>
              left >= b[0] - 0.5 &&
              bottom >= b[1] - 0.5 &&
              low >= b[2] - 0.5 &&
              right <= b[3] + 0.5 &&
              top <= b[4] + 0.5 &&
              high <= b[5] + 0.5,
          )
        )
          continue;
        coveredClones.add(chunk);
        const name = clonedPrefabName(mesh.modelName!);
        if (!name) continue;
        const positions = prefabClones.get(name) ?? [];
        positions.push(mesh.origin);
        prefabClones.set(name, positions);
      }
    const coveredPrefabs = new Set<Chunk>();
    if (prefabClones.size)
      for (const chunk of families.prefabs) {
        const clones = prefabClones.get(chunk.prefabTarget!);
        if (!clones) continue;
        const instances = chunk.mesh.instances!;
        const ranges: InstanceRange[] = [];
        const candidates = instanceRanges.get(chunk) ?? [
          { first: 0, count: instances.poses.length / streetRigidInstanceLayout.strideFloats },
        ];
        let suppressed = false;
        for (const { first, count } of candidates)
          for (let i = first; i < first + count; i++) {
            const at = i * 9;
            if (
              clones.some(
                (origin) =>
                  Math.hypot(
                    instances.poses[at] + this.origin[0] - origin[0],
                    instances.poses[at + 1] + this.origin[1] - origin[1],
                    instances.poses[at + 2] + this.origin[2] - origin[2],
                  ) < 0.025,
              )
            ) {
              suppressed = true;
              continue;
            }
            const prior = ranges.at(-1);
            if (prior && prior.first + prior.count === i) prior.count++;
            else ranges.push({ first: i, count: 1 });
          }
        if (!ranges.length) coveredPrefabs.add(chunk);
        else if (suppressed) {
          if (instanceRanges === visibility.instanceRanges)
            instanceRanges = new Map(instanceRanges);
          instanceRanges.set(chunk, ranges);
        }
      }
    const time = performance.now(),
      previous = this.textureView;
    const cameraOcclusion = occluded?.size ? occluded : undefined;
    // A solid proof validated later in the frame cannot trim this texture plan.
    const centerCutout = this.focusCutoutProof?.hits[0]?.span;
    const paced = paceStreetTextureSelection(this);
    const deferEdgeSamples =
      nativeRenderer && (moving || Boolean(paced && this.loading)) && previous !== undefined;
    const { interval: planInterval, due } = streetTexturePlanTiming(
      this,
      camera,
      moving,
      time,
      readyParents,
      cameraOcclusion,
      centerCutout,
      deferEdgeSamples,
    );
    if (due || this.pendingTexturePlan) {
      const preload = streetFrustum(camera, 1.18);
      const approaching = this.usesNativeRenderer
        ? []
        : [...this.chunks.values()].filter(
            ({ mesh, bounds }) =>
              (mesh.kind === "structure" || mesh.kind === "prop") &&
              !inView(bounds) &&
              preload(bounds),
          );
      const input: Parameters<StreetWorld["prepareTextures"]> = [
        [
          ...visible.filter(
            (chunk) =>
              (chunk.mesh.vegetationLod?.fallback || !replacements.has(chunk)) &&
              !garageTextureHidden?.(chunk) &&
              !coveredClones.has(chunk) &&
              !coveredPrefabs.has(chunk),
          ),
          ...approaching,
        ],
        camera,
        preload,
        [...fallbackAtlases],
        deferEdgeSamples,
        garageTextureHidden,
        cameraOcclusion,
      ];
      const view: NonNullable<StreetWorld["textureView"]> = {
        centerCutout,
        deferredEdgeSamples: deferEdgeSamples || undefined,
        x,
        y,
        z,
        yaw,
        pitch,
        aspect,
        roll: camera.roll,
        pixelHeight: camera.pixelHeight,
        fov,
        time,
        readyParents,
        cameraOcclusion,
      };
      this.textureSelectionDirty = false;
      // Fall through to the synchronous path if the camera outran the last
      // plan. Even continuous rapid turns must make progress on materials.
      if (paced && previous && !this.pendingTexturePlan && !garageTextureHidden) {
        this.pendingTexturePlan = { input, view, revision: this.chunkRevision };
      } else {
        this.pendingTexturePlan = undefined;
        const endTexturePlan = streetRendererTrace?.("Plan visible textures", "Visible scene");
        this.prepareTextures(...input);
        endTexturePlan?.();
        this.textureView = view;
      }
    }
    this.requestPlannedTextures();
    // Give visible ground and the closest foreground materials a refinement
    // slot while the remaining region and skyline are still streaming.
    for (const id of this.closeWanted) {
      const ground = this.closeGroundWanted.has(id),
        road = id.startsWith(roadSurfacePrefix);
      if (
        !ground &&
        !this.closeForegroundWanted.has(id) &&
        (this.loading || this.pending.size >= 2)
      )
        break;
      if (this.closeTextures.has(id) || this.closeRequested.has(id) || !this.textures.get(id))
        continue;
      // Allow the four authored layers of a road to refine together.
      if (this.closeRequested.size >= (road ? 4 : 1)) break;
      this.closeRequested.add(id);
      // Projected roads sample the coarsest mip as their color reference.
      // Generate the complete chain from the larger authored color image.
      const key = closeMaterialPrefix + id;
      this.requestTexture(key, ground, {
        compression: this.textureRequestCompression(key, ground),
      });
    }
    const lowMeshDetail =
      preview && (preview.distanceQuality || preview.meshLodScale === streetModelDistanceScale.low);
    const reviewCoarse = rendererReview.lod || lowMeshDetail ? new Set<Chunk>() : undefined;
    if (reviewCoarse && lowMeshDetail && preview) {
      for (const [parent, children] of replacements) {
        const child = children[0];
        const { mesh } = parent;
        if (
          children.length !== 1 ||
          preview.modelLodScaleAt(child.drawDistance) !== streetModelDistanceScale.low ||
          (mesh.kind !== "structure" && mesh.kind !== "prop") ||
          coveredClones.has(parent) ||
          coveredPrefabs.has(parent) ||
          occluded?.has(parent) ||
          mesh.interior ||
          child.mesh.interior ||
          mesh.instances ||
          child.mesh.instances ||
          mesh.modelName?.startsWith("veg_") ||
          mesh.indices.length >= child.mesh.indices.length ||
          child.drawDistance < streetMeshLodEconomy.minimumMeters ** 2
        )
          continue;
        const box = streetScreenBounds(child.bounds, camera);
        if (
          !box ||
          Math.max((box[2] - box[0]) * frameWidth, (box[3] - box[1]) * frameHeight) * 0.5 >
            streetMeshLodEconomy.maximumPixels
        )
          continue;
        const textures: StreetTextureHandle[] = [];
        const spans = mesh.appearance?.spans;
        if (
          !spans?.length ||
          !spans.every((span) => {
            if (
              span.overlay ||
              span.water ||
              span.cutout ||
              span.staticLayers ||
              span.room ||
              span.fallback
            )
              return false;
            if (!span.texture) return Boolean(span.vertexPalette);
            const handle = this.closeTextures.get(span.texture) ?? this.textures.get(span.texture);
            if (!handle) return false;
            textures.push(handle);
            return true;
          })
        )
          continue;
        if (preview.hasResidentModel(mesh, textures)) reviewCoarse.add(child);
      }
    }
    if (reviewCoarse && rendererReview.lod) {
      for (const [parent, children] of replacements) {
        if (
          children.length !== 1 ||
          !parent.mesh.vegetationLod?.fallback ||
          !this.cache.has(parent) ||
          coveredClones.has(parent) ||
          coveredPrefabs.has(parent)
        )
          continue;
        const child = children[0];
        if (
          !pairedCanopyChildren.has(child) ||
          parent.mesh.indices.length >= child.mesh.indices.length ||
          streetDistance(child.bounds, eye) < 64 ** 2
        )
          continue;
        const ranges = instanceRanges.get(parent) ?? visibility.canopyTiles?.get(parent)?.ranges(),
          placements = parent.mesh.instances?.ordinals?.length;
        if (
          !placements ||
          (ranges &&
            (ranges.length !== 1 || ranges[0].first !== 0 || ranges[0].count !== placements))
        )
          continue;
        const [left, bottom, low, right, top, high] = parent.bounds;
        const fullOpacity = parent.mesh.vegetationFadeStart ?? parent.mesh.vegetation ?? 0;
        if (
          Math.hypot(
            Math.max(Math.abs(left - x), Math.abs(right - x)),
            Math.max(Math.abs(bottom - y), Math.abs(top - y)),
            Math.max(Math.abs(low - z), Math.abs(high - z)),
          ) > fullOpacity
        )
          continue;
        const spans = parent.mesh.appearance?.spans;
        if (
          !spans?.length ||
          spans.some(
            (span) =>
              span.overlay ||
              span.water ||
              span.fallback ||
              ((!span.vertexPalette || span.cutout) &&
                (!span.texture ||
                  !(span.texture.startsWith(canopyAtlasPrefix)
                    ? this.canopyTextures.get(span.texture)
                    : this.closeTextures.get(span.texture) || this.textures.get(span.texture)))),
          )
        )
          continue;
        const box = streetScreenBounds(child.bounds, camera);
        const coarseBox = streetScreenBounds(parent.bounds, camera);
        if (!box || !coarseBox) continue;
        const width =
          (Math.max(box[2], coarseBox[2]) - Math.min(box[0], coarseBox[0])) * frameWidth * 0.5;
        const height =
          (Math.max(box[3], coarseBox[3]) - Math.min(box[1], coarseBox[1])) * frameHeight * 0.5;
        if (Math.max(width, height) <= 24) reviewCoarse.add(child);
      }
    }
    const runOcclusion =
      (rendererReview.occlusion || rendererReview.foliageOcclusion) && !reviewCoarse?.size;
    const canSampleOcclusion =
      runOcclusion &&
      !moving &&
      !this.loading &&
      !this.pendingBoxes.size &&
      !visibility.indoorFoliage &&
      ![...this.rollerMotion.values()].some((state) => state.fraction !== 0 || state.to !== 0);
    if (gl && runOcclusion) this.occlusionReview ??= new StreetOcclusionReview(gl);
    if (this.occlusionReview) {
      if (this.occlusionLighting !== lighting) {
        this.occlusionLighting = lighting;
        this.occlusionRevision++;
      }
      const foliage = rendererReview.occlusion ? undefined : new Set<Resident>();
      if (foliage && canSampleOcclusion)
        for (const chunk of visible) {
          const gpu = chunk.mesh.kind === "foliage" && this.cache.get(chunk);
          if (gpu) foliage.add(gpu);
        }
      this.occlusionReview.begin(
        camera,
        this.occlusionRevision + this.shadowRevision,
        canSampleOcclusion,
        foliage,
      );
    }
    preview = !this.occlusionReview && !rendererReview.opaque ? this.webgpuPreview : undefined;
    const priorFocusProof = this.focusCutoutProof;
    const captureCutoutDepth =
      nativeRenderer &&
      (!moving || focusViewUnchanged) &&
      redraw &&
      preview?.canSampleOpaqueDepth(moving) &&
      !preview.filtersInspectedScene &&
      !(
        priorFocusProof?.plan === visibility &&
        priorFocusProof.materials === occlusionMaterials &&
        priorFocusProof.stable
      );
    const cutoutDraws = captureCutoutDepth ? new Map<Chunk, StreetFocusCutoutDraw[]>() : undefined;
    preview?.captureFocusCutouts(
      cutoutDraws &&
        ((mesh, draw) => {
          const chunk = this.chunks.get(mesh.id);
          if (chunk?.mesh !== mesh) return;
          const draws = cutoutDraws.get(chunk);
          if (draws) draws.push(draw);
          else cutoutDraws.set(chunk, [draw]);
        }),
    );
    const drawLegacyOpaque = Boolean(legacyGl);
    const collectSolidOcclusion =
      canUseOpaqueProof &&
      !moving &&
      Boolean(
        this.solidStreamPlan ||
        (validStockOcclusion && priorOcclusion.solidProof) ||
        (redraw && (!validOcclusion || needsSpanProof || needsStreamingProof)),
      );
    if (
      rendererReview.garageShadowReceivers &&
      validGarageDepth &&
      validGarageDepth.nearShadows?.receiverRevision !== this.chunkRevision
    ) {
      this.queueGarageShadowProof(validGarageDepth);
    }
    if (preview && this.streamingDebug?.tint) {
      const tints = new Map<StreetChunk, { mesh?: GPUColor; spans?: Map<number, GPUColor> }>();
      for (const [index, item] of this.streamingDebug.items.entries()) {
        const { chunk, span } = item;
        const rank = index + 1;
        const tint = streetStreamingTint(this.streamingDebugRow(item, rank).status, rank);
        let meshTints = tints.get(chunk.mesh);
        if (!meshTints) tints.set(chunk.mesh, (meshTints = {}));
        if (span) (meshTints.spans ??= new Map()).set(span.first, tint);
        else meshTints.mesh = tint;
      }
      preview.setStreamingTints(tints);
    }
    preview?.begin(
      camera,
      frameWidth,
      frameHeight,
      lighting,
      this.origin,
      visible.length,
      visibility.interiorClipEdges,
      !this.loading,
      !moving,
      garageShell ?? collectSolidOcclusion,
      rendererReview.garageShadowReceivers &&
        validGarageDepth?.nearShadows?.receiverRevision === this.chunkRevision
        ? validGarageDepth.nearShadows.proof
        : undefined,
      visibility.interiorProjection,
      // A prepared plan can have a different eye, pitch and heading.
      visibility.camera,
    );
    if (gl && rendererReview.opaque) beginOpaque(gl);
    // Draw distances are stable within the visibility plan. Bridge residency
    // and skyline material readiness can still change its sorted draw order.
    if (
      priorOrder?.selected === visible &&
      priorOrder.ready.size === readyParents.size &&
      Array.from(readyParents).every((chunk) => priorOrder.ready.has(chunk))
    ) {
      visible = priorOrder.sorted;
    } else {
      // Never sort the selection shared with the visibility and reflection passes.
      const selected = visible;
      visible = selected.slice();
      // Upload replacements before spending the per-frame budget on other meshes.
      for (const chunk of visible) {
        const { mesh } = chunk,
          replaced = replacements.has(chunk);
        const lateSkyline =
          skylineChildren.has(chunk) ||
          terrainFillParents?.has(chunk) ||
          Boolean(skylineCoverage.get(chunk)?.read);
        chunk.drawOrder = streetFrameDrawOrder(
          chunk,
          lateSkyline,
          replaced,
          readyParents,
          fallbackTerrain,
        );
        chunk.drawRank =
          replaced || lateSkyline
            ? (mesh.vegetationLod?.level ?? mesh.placementLod?.level ?? chunk.lod?.rank ?? 0)
            : 0;
      }
      visible.sort(
        (a, b) =>
          a.drawOrder - b.drawOrder || a.drawRank - b.drawRank || a.drawDistance - b.drawDistance,
      );
      if (preview)
        visibility.drawOrder = { selected, sorted: visible, ready: readyParents, families };
    }
    const stencil =
      hasStencil &&
      (aggregateFallback.size > 0 ||
        fallbackTerrain.size > 0 ||
        visible.some(
          ({ mesh }) =>
            mesh.kind === "terrain" ||
            mesh.kind === "water" ||
            mesh.appearance?.spans.some((span) => span.water),
        ));
    if (legacyGl && stencil) {
      legacyGl?.stencilMask(0xff);
      legacyGl.clear(legacyGl.STENCIL_BUFFER_BIT);
    }
    let skyline = false,
      stencilSurface = -1,
      stencilFallback = false,
      stencilLod = false,
      settling = false,
      culling = false;
    let stencilRead = 0,
      stencilWrite = 0;
    let foliageLighting = false;
    const useFoliageLighting = (enabled: boolean) => {
      if (foliageLighting === enabled) return;
      foliageLighting = enabled;
      legacyGl?.uniform1i(uniform("foliageLighting"), Number(enabled));
    };
    const cullBackFaces = (enabled: boolean) => {
      if (!legacyGl || culling === enabled) return;
      culling = enabled;
      if (enabled) legacyGl?.enable(legacyGl.CULL_FACE);
      else legacyGl?.disable(legacyGl.CULL_FACE);
    };
    const waterLimit =
      preview?.pacedWorker && this.loading && stencil && !drawLegacyOpaque
        ? streetOpeningWaterLimit(visible, this.cache, streetBudgets.uploadCount)
        : streetBudgets.uploadCount;
    let uploadTime = 0,
      visibleCount = 0,
      visibleBytes = 0;
    const replacedBridges = new Set<Chunk>();
    const bridgesCoveredThisFrame = new Set<Chunk>();
    const drawableSkyline = new Set<Chunk>();
    const nativeDrawableSkyline = new Set<Chunk>();
    const nativeSkyline = preview?.acceptsStreamingSources ? preview : undefined;
    const drawableCanopy = new Map<Chunk, { missing: Set<string>; ranges: InstanceRange[] }>();
    preview?.beginTerrainCellBatch(!moving && !this.loading);
    const finishTerrainCellBatch = () => {
      const reduction = preview?.endTerrainCellBatch();
      if (!reduction) return;
      groundDraws -= reduction.ground;
      terrainDraws -= reduction.layered;
      roadDraws -= reduction.roads;
      textured -= reduction.roads;
    };
    const motionOcclusion = moving ? validGarageMotion : undefined;
    const handoffParents = new Map<Chunk, Chunk>();
    this.nativeLodHandoffInputs.clear();
    this.nearbyFoliageInputs?.clear();
    if (preview && !drawLegacyOpaque && !preview.filtersInspectedScene)
      for (const [parent, children] of replacements) {
        const [child] = children;
        const a = parent.mesh.placementLod;
        const b = child?.mesh.placementLod;
        if (
          children.length === 1 &&
          a &&
          b &&
          singleStreetLodReplacement(a, b) &&
          parent.mesh.kind === "structure" &&
          child.mesh.kind === "structure" &&
          !parent.mesh.instances &&
          !child.mesh.instances &&
          !parent.mesh.interior &&
          !child.mesh.interior &&
          !child.mesh.roller &&
          !occluded?.has(parent)
        )
          handoffParents.set(child, parent);
      }
    const terrainLimit =
      preview && stencil && !drawLegacyOpaque
        ? distantTerrainMeters(preview, frameHeight, fov)
        : Infinity;
    let collectingTerrain = Boolean(preview);
    const paintChunk = prepareStreetChunkPainter({
      get vegetationDraws() {
        return vegetationDraws;
      },
      set vegetationDraws(value) {
        vegetationDraws = value;
      },
      placedCanopyChildren,
      canopySampleCoverage,
      eye,
      plantProjection: plantProjectionScale(fov),
      preview,
      nativeSkyline,
      hasVisibleCanopyDetail,
      get foliageLighting() {
        return foliageLighting;
      },
      drawLegacyOpaque,
      get cutout() {
        return cutout;
      },
      set cutout(value) {
        cutout = value;
      },
      legacyGl,
      alphaLayer,
      get projection() {
        return projection;
      },
      set projection(value) {
        projection = value;
      },
      groundAtlas,
      get last() {
        return last;
      },
      set last(value) {
        last = value;
      },
      useMaterial,
      useDetailNormal,
      cullBackFaces,
      get groundDraws() {
        return groundDraws;
      },
      set groundDraws(value) {
        groundDraws = value;
      },
      get textured() {
        return textured;
      },
      set textured(value) {
        textured = value;
      },
      occludedSpans,
      inView,
      cameraDepthReady,
      queueWater,
      get terrainDraws() {
        return terrainDraws;
      },
      set terrainDraws(value) {
        terrainDraws = value;
      },
      uniform,
      get roadDraws() {
        return roadDraws;
      },
      set roadDraws(value) {
        roadDraws = value;
      },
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
      get draws() {
        return draws;
      },
      set draws(value) {
        draws = value;
      },
      get detailDraws() {
        return detailDraws;
      },
      set detailDraws(value) {
        detailDraws = value;
      },
      coveredOverviewCells,
    });
    for (const chunk of visible) {
      if (reviewCoarse?.has(chunk)) continue;
      const garageCovered = garageHidden?.has(chunk);
      const stockCovered = pendingHidden?.has(chunk);
      const reflection = (garageCovered || stockCovered) && needsReflectionPreparation?.(chunk);
      // Later depth writes can only put more opaque depth in front. Until the
      // supporting draws are recorded, keep the ordinary order and render.
      const depthHidden = stockCovered && !reflection && cameraDepthReady();
      let cameraHidden = depthHidden || (garageCovered && !reflection && garageDepthReady());
      if (!cameraHidden && motionOcclusion && garageShell) {
        const { hiddenByChunk, occludes } = motionOcclusion;
        let hidden = hiddenByChunk.get(chunk);
        if (hidden === undefined) {
          const { mesh } = chunk;
          hidden =
            !garageShell.includes(mesh) &&
            !mesh.interior &&
            streetHasStaticOcclusionBounds(mesh) &&
            !mesh.instances &&
            (mesh.kind === "structure" ||
              mesh.kind === "road" ||
              mesh.kind === "skyline" ||
              mesh.kind === "terrain") &&
            occludes(chunk.bounds);
          hiddenByChunk.set(chunk, hidden);
        }
        if (hidden && !needsReflectionPreparation?.(chunk) && garageDepthReady()) {
          this.garageMotionHiddenChunks++;
          cameraHidden = true;
        }
      }
      if (cameraHidden && !needsShadowResidency(chunk)) {
        if (depthHidden) verifiedHidden?.add(chunk);
        continue;
      }
      const kind = chunk.mesh.kind;
      if (
        collectingTerrain &&
        (kind !== "terrain" ||
          fallbackTerrain.has(chunk) ||
          chunk.mesh.overview ||
          interiorClips?.has(chunk))
      ) {
        finishTerrainCellBatch();
        collectingTerrain = false;
      }
      const skylineMesh = kind === "skyline";
      const lodFill = skylineMesh && readyParents.has(chunk);
      const aggregate = skylineMesh && aggregateFallback.has(chunk);
      const parents = chunk.lodParent && fallbackParents.get(chunk.lodParent);
      // Authored cloned LOD parts can cover the same surface as their parent
      // with slightly different depth. Keep one representation once the
      // complete parent atlas is ready and covers the cloned part.
      if (coveredClones.has(chunk) || coveredPrefabs.has(chunk)) continue;
      const handoffParent = handoffParents.get(chunk);
      if (
        handoffParent &&
        preview &&
        this.cache.get(handoffParent)?.opaqueCoverageFrame === this.frame - 1
      ) {
        // Keep the already-painted parent until the child's ordinary opaque
        // color inputs can be drawn together. Allow their usual upload and
        // reload paths to make progress even while the child is held back.
        let ready = true;
        for (const [index, span] of (chunk.mesh.appearance?.spans ?? []).entries()) {
          if (span.overlay || !span.count || !span.texture) continue;
          if (chunk.drawColorRoutes?.[index] !== streetDrawColorRoute.preferredRefinement) continue;
          const base = this.textures.get(span.texture);
          const refined = this.closeTextures.get(span.texture);
          const color =
            base && refined ? preview.preferRefinedColor(base, refined) : (refined ?? base);
          if (color && !preview.prepareLodHandoffColor(color)) {
            if (!preview.hasTextureInput(color))
              this.nativeLodHandoffInputs.set(color, chunk.drawDistance);
            ready = false;
          } else if (color === undefined) ready = false;
        }
        if (!ready) continue;
      }
      const fallbackBridge = bridgeFallbacks.get(chunk);
      const bridgeParent =
        fallbackBridge?.mesh.placementLod?.children === 1 ? fallbackBridge : undefined;
      if (
        bridgeParent &&
        (this.cache.get(bridgeParent)?.viewFrame === this.frame ||
          replacedBridges.has(bridgeParent))
      )
        continue;
      let parentReady = false;
      if (parents) {
        const [left, bottom, , right, top] = chunk.bounds;
        parentReady = parents.some(
          ({ bounds: b }) => left <= b[3] && right >= b[0] && bottom <= b[4] && top >= b[1],
        );
      }
      const children = replacements.get(chunk);
      let interiorLodClip: Float32Array | undefined;
      let cropStart = 0,
        cropEnd = 0;
      let ranges = instanceRanges.get(chunk);
      let parentTiles =
        chunk.parentCanopy && !ranges ? visibility.canopyTiles?.get(chunk) : undefined;
      if (ranges?.length === 0) continue;
      const attachedSkyline = skylineChildren.get(chunk);
      const webglSkylineCovered = Boolean(
        attachedSkyline?.every((child) => drawableSkyline.has(child)),
      );
      const webgpuSkylineCovered = Boolean(
        nativeSkyline && attachedSkyline?.every((child) => nativeDrawableSkyline.has(child)),
      );
      const drawNativeSkyline =
        nativeSkyline && skylineMesh && !webgpuSkylineCovered && !chunk.mesh.instances;
      if (webgpuSkylineCovered) nativeDrawableSkyline.add(chunk);
      if (webglSkylineCovered) {
        drawableSkyline.add(chunk);
        if (!drawNativeSkyline) continue;
      }
      if (bridgeParents.has(chunk)) {
        if (
          children?.every(
            (detail) =>
              this.cache.get(detail)?.viewFrame === this.frame || replacedBridges.has(detail),
          )
        ) {
          replacedBridges.add(chunk);
          continue;
        }
      } else if (chunk.mesh.vegetationLod?.fallback) {
        // A coarse preview can use the same materials as the detail mesh.
        // A missing shared texture gives the preview no additional coverage.
        const ready = (child: Chunk) => {
          const detail = drawableCanopy.get(child);
          return detail &&
            [...detail.missing].every((id) =>
              chunk.mesh.appearance?.spans.some(
                (span) => !span.overlay && !span.ground && !span.fallback && span.texture === id,
              ),
            )
            ? detail
            : undefined;
        };
        const paired = children?.length === 1 && pairedCanopyChildren.has(children[0]);
        if (
          (chunk.mesh.vegetationLod.instanceSlots || paired) &&
          (ranges || parentTiles) &&
          children?.length &&
          chunk.mesh.instances?.ordinals
        ) {
          const covered = new Set<number>();
          let allCovered = false;
          for (const child of children) {
            const placed = placedCanopyReplacements.get(chunk)?.get(child);
            if (placed) {
              const detail = drawableCanopy.get(child);
              if (detail && !detail.missing.size)
                for (const { ordinal, instance } of placed)
                  if (
                    detail.ranges.some(
                      ({ first, count }) => instance >= first && instance < first + count,
                    )
                  )
                    covered.add(ordinal);
              continue;
            }
            const detail = ready(child),
              lod = child.mesh.vegetationLod!,
              instances = child.mesh.instances;
            if (!detail || !instances?.affine || !instances.ordinals) continue;
            const indices = lod.parentIndices;
            if (indices?.length && indices.length !== lod.count) continue;
            const scale = child.mesh.vegetationLod?.fallback
              ? 1
              : (preview?.modelLodScaleAt(child.drawDistance, true) ?? 1);
            const threshold =
              (child.mesh.vegetationFadeStart ?? child.mesh.vegetation ?? 0) * scale;
            if (
              paired &&
              chunk.mesh.cropCanopy &&
              !detail.missing.size &&
              child.mesh.vegetationFadeStart !== undefined
            ) {
              cropStart = threshold;
              cropEnd = (child.mesh.vegetation ?? 0) * scale;
            }
            let fullyDrawn = 0;
            for (const { first, count } of detail.ranges)
              for (let index = first; index < first + count; index++) {
                const at = index * 16;
                if (
                  Math.hypot(
                    instances.poses[at] - x,
                    instances.poses[at + 1] - y,
                    instances.poses[at + 2] - z,
                  ) > threshold
                )
                  continue;
                fullyDrawn++;
                const ordinal = instances.ordinals[index];
                const selected = paired ? ordinal : indices?.[ordinal];
                if (selected !== undefined && selected >= 0) covered.add(selected);
              }
            if (!paired && fullyDrawn === lod.count) {
              if (indices?.length === 0) allCovered = true;
              else if (!indices && lod.parentInstance !== undefined)
                covered.add(lod.parentInstance);
            }
          }
          if (allCovered) continue;
          if (covered.size && parentTiles?.poseByOrdinal) {
            parentTiles = parentTiles.excluding(covered);
            if (!parentTiles) continue;
          } else if (covered.size) {
            ranges = uncoveredVegetationRanges(
              ranges ?? parentTiles!.ranges(),
              chunk.mesh.instances.ordinals,
              covered,
            );
            parentTiles = undefined;
            if (!ranges.length) continue;
          }
        } else if (
          !paired &&
          !chunk.mesh.vegetationLod.instanceSlots &&
          children?.length === 1 &&
          ready(children[0])
        )
          continue;
      } else if (
        children?.some((detail) => this.cache.get(detail)?.opaqueCoverageFrame === this.frame)
      ) {
        // Keep the coarse representation visible through any outdoor apertures.
        interiorLodClip = visibility.interiorLodExteriorClips?.get(chunk);
        if (!interiorLodClip) continue;
      }
      const ground = kind === "terrain";
      const foliage = kind === "foliage";
      const fallback = fallbackTerrain.has(chunk);
      if ((fallback || chunk.mesh.overview) && !stencil) continue;
      let gpu = this.cache.get(chunk);
      if (!gpu) {
        if (
          uploads >= (kind === "water" ? waterLimit : streetBudgets.uploadCount) ||
          (uploads && uploadTime >= streetBudgets.uploadMilliseconds)
        ) {
          settling = true;
          continue;
        }
        const started = performance.now();
        gpu = this.upload(chunk, !drawLegacyOpaque);
        this.cache.set(chunk, gpu);
        uploads++;
        uploadTime += performance.now() - started;
      }
      if (bridgesCoveredThisFrame.has(chunk)) {
        // The child already drew while this fallback was uploading. Switch
        // on the next frame, when the fallback is resident at selection time.
        replacedBridges.add(chunk);
        settling = true;
        continue;
      }
      gpu.frame = this.frame;
      visibleCount++;
      visibleBytes += gpu.bytes;
      if (gpu.shared && gpu.shared.visibleFrame !== this.frame) {
        gpu.shared.visibleFrame = this.frame;
        visibleBytes += gpu.shared.bytes;
      }
      // Shadow collection starts from this resident set, even when the
      // camera draw is hidden. Keep the caster without encoding its color.
      if (cameraHidden) {
        if (depthHidden) verifiedHidden?.add(chunk);
        continue;
      }
      gpu.viewFrame = this.frame;
      gpu.shadowOnly = undefined;
      if (bridgeParent) bridgesCoveredThisFrame.add(bridgeParent);
      // Representation selection and reflection residency have already run.
      // Only omit ordinary camera spans; the other material passes still run.
      const reflectionOnlyColor =
        preview &&
        needsReflectionPreparation?.(chunk) &&
        kind === "structure" &&
        !chunk.mesh.interior &&
        !chunk.mesh.instances &&
        !chunk.mesh.roller &&
        !chunk.mesh.aggregate &&
        !chunk.mesh.overview &&
        !chunk.mesh.replaces &&
        !fallbackBridge &&
        !interiorLodClip &&
        !interiorClips?.has(chunk);
      const reflectionWholeHidden =
        reflectionOnlyColor &&
        ((garageHidden?.has(chunk) && garageDepthReady()) ||
          (rendererReview.solidDepthOcclusion && pendingHidden?.has(chunk) && cameraDepthReady()));
      const garageReflectionProof =
        reflectionOnlyColor &&
        !reflectionWholeHidden &&
        !garageShell?.includes(chunk.mesh) &&
        garageDepthReady()
          ? validGarageDepth
          : undefined;
      if (chunk.mesh.overview) {
        fills.push({ gpu, chunk, first: 0, count: gpu.count, texture: null });
        continue;
      }
      if (kind === "water" && !chunk.mesh.appearance?.spans.some((span) => span.overlay)) {
        queueWater(chunk, gpu, 0, gpu.count, ranges);
        draws++;
        continue;
      }
      // Foliage occludes by depth. Building receivers keep priority over district proxies.
      const interiorClip = interiorLodClip ?? interiorClips?.get(chunk);
      useInteriorClip(interiorClip);
      const card = chunk.packedCanopy;
      const tiles = card && visibility.canopyTiles?.get(chunk);
      if (tiles) {
        const atlas = this.canopyTextures.get(card.texture);
        if (
          preview &&
          atlas &&
          !drawLegacyOpaque &&
          !ranges &&
          !fallback &&
          !interiorClip &&
          !skylineCoverage.has(chunk) &&
          !validGarageDepth &&
          !pendingSolidProof &&
          !occludedSpans?.has(chunk)
        ) {
          const detailed =
            preview.hasDetailedCanopyInput(atlas) && hasVisibleCanopyDetail(chunk, tiles);
          if (
            preview.drawCanopy(
              chunk.mesh,
              card.first,
              card.count,
              atlas,
              undefined,
              undefined,
              0,
              0,
              false,
              detailed,
              tiles,
            )
          )
            gpu.opaqueCoverageFrame = this.frame;
          draws++;
          textured++;
          vegetationDraws++;
          continue;
        }
        ranges ??= tiles.ranges();
      }
      if (ground && preview) {
        // A successful base draw already covered this fallback in the detail pass.
        if (fallback && gpu.distantTerrainFrame === this.frame) continue;
        if (
          !fallback &&
          !interiorClip &&
          chunk.drawDistance >= terrainLimit * terrainLimit &&
          drawDistantTerrainCell(this, preview, chunk, fallbackTerrain, terrainLimit)
        ) {
          groundDraws++;
          draws++;
          continue;
        }
      }
      const surface =
        foliage || kind === "navigation"
          ? 0
          : lodFill
            ? objectReceiver
            : aggregate
              ? aggregateReceiver
              : ground || fallback
                ? terrainReceiver
                : kind === "road"
                  ? groundReceiver
                  : objectReceiver;
      const coverage = skylineCoverage.get(chunk),
        read = coverage?.read ?? 0,
        write = coverage?.write ?? 0;
      const skylineState = skylineMesh
        ? streetSkylineStencil(
            surface,
            lodFill,
            fallback,
            read,
            write,
            stencil,
            Boolean(
              drawNativeSkyline &&
              !drawLegacyOpaque &&
              chunk.drawDistance > streetWebgpuInteractiveRanges[0].object.near ** 2,
            ),
          )
        : undefined;
      if (
        drawNativeSkyline &&
        skylineState &&
        aggregate &&
        !lodFill &&
        !drawLegacyOpaque &&
        !nativeSkyline.filtersInspectedScene &&
        chunk.skylineSlopes &&
        visibility.skylineBuildings
      )
        skylineState.coveredTriangles = coveredSkylineSlopes(
          chunk.skylineSlopes,
          visibility.skylineBuildings,
          this.cache,
          this.frame,
        );
      if (
        drawNativeSkyline &&
        skylineState &&
        skylineParents &&
        !drawLegacyOpaque &&
        !nativeSkyline.filtersInspectedScene &&
        streetSkylineBackdrop(chunk, skylineParents, this.cache, this.frame - 1, occluded)
      ) {
        // Skip unresolved spans both before decode and during GPU upload.
        // The existing coverage mask leaves just those pixels to the parent.
        parentReady = true;
        skylineState.preserveParent = true;
      }
      if (
        stencil &&
        (surface !== stencilSurface ||
          fallback !== stencilFallback ||
          lodFill !== stencilLod ||
          read !== stencilRead ||
          write !== stencilWrite)
      ) {
        stencilSurface = surface;
        stencilFallback = fallback;
        stencilLod = lodFill;
        stencilRead = read;
        stencilWrite = write;
        if (surface) {
          legacyGl?.enable(legacyGl.STENCIL_TEST);
          if (skylineState) {
            legacyGl?.stencilMask(skylineState.writeMask);
            legacyGl?.stencilFunc(
              skylineState.compare === "equal"
                ? legacyGl.EQUAL
                : skylineState.compare === "not-equal"
                  ? legacyGl.NOTEQUAL
                  : skylineState.compare === "greater"
                    ? legacyGl.GREATER
                    : legacyGl.ALWAYS,
              skylineState.reference,
              skylineState.readMask,
            );
          } else {
            legacyGl?.stencilMask(
              (surface & terrainCoverage ? surfaceStencil : surfaceReceiver) | write,
            );
            legacyGl?.stencilFunc(
              fallback ? legacyGl.NOTEQUAL : legacyGl.ALWAYS,
              surface | write,
              terrainCoverage,
            );
          }
          legacyGl?.stencilOp(legacyGl.KEEP, legacyGl.KEEP, legacyGl.REPLACE);
        } else legacyGl?.disable(legacyGl.STENCIL_TEST);
      }
      const offsetSkyline = skylineMesh && !lodFill;
      if (offsetSkyline !== skyline) {
        skyline = offsetSkyline;
        if (skyline) {
          legacyGl?.enable(legacyGl.POLYGON_OFFSET_FILL);
          legacyGl?.polygonOffset(streetSkylineDepthBias.slope, streetSkylineDepthBias.constant);
        } else legacyGl?.disable(legacyGl.POLYGON_OFFSET_FILL);
      }
      legacyGl?.bindVertexArray(gpu.vao);
      useFoliageLighting(foliage && this.lightingMaterials);
      if (packedSlodCenter !== chunk.mesh.packedSlodCenter) {
        packedSlodCenter = chunk.mesh.packedSlodCenter;
        if (packedSlodCenter) legacyGl?.uniform4f(packedSlodUniform, ...packedSlodCenter, 1);
        else legacyGl?.uniform4f(packedSlodUniform, 0, 0, 0, 0);
      }
      if (
        legacyGl &&
        packedSlodCenter &&
        packedSlodProjection !== chunk.mesh.packedSlodProjection
      ) {
        packedSlodProjection = chunk.mesh.packedSlodProjection;
        legacyGl.uniform2f(
          packedSlodProjectionUniform,
          packedSlodProjection?.[0] ?? 1,
          packedSlodProjection?.[1] ?? 1,
        );
      }
      const scale = chunk.mesh.vegetationLod?.fallback
        ? 1
        : (preview?.modelLodScaleAt(chunk.drawDistance, true) ?? 1);
      const from = (chunk.mesh.vegetationFadeStart ?? 0) * scale;
      const to =
        chunk.mesh.vegetationFadeStart === undefined ? 0 : (chunk.mesh.vegetation ?? 0) * scale;
      const linear = Number(Boolean(chunk.mesh.vegetationLinearFade));
      if (from !== fadeStart || to !== fadeEnd || linear !== linearFade) {
        legacyGl?.uniform3f(vegetationRange, from, to, linear);
        fadeStart = from;
        fadeEnd = to;
        linearFade = linear;
      }
      if (cropStart !== cropFadeStart || cropEnd !== cropFadeEnd) {
        legacyGl?.uniform2f(cropChildRange, cropStart, cropEnd);
        cropFadeStart = cropStart;
        cropFadeEnd = cropEnd;
      }
      if (drawBatch !== gpu.instanceMode) {
        drawBatch = gpu.instanceMode;
        legacyGl?.uniform1i(instanced, drawBatch);
      }
      if (kind === "navigation") {
        if (preview) {
          if (preview.draw(chunk.mesh, 0, gpu.count, null, false, false, "navigation"))
            navigationDraws++;
        } else if (gl && gpu.indexType !== undefined) {
          useDetailNormal();
          if (rendererReview.opaque && gpu.vao) chooseOpaque(gl, gpu.vao);
          gl.drawElements(gl.LINES, gpu.count, gpu.indexType, 0);
          navigationDraws++;
        }
        continue;
      }
      if (
        parentTiles &&
        (drawLegacyOpaque ||
          interiorClip ||
          fallback ||
          lodFill ||
          read ||
          write ||
          validGarageDepth ||
          pendingSolidProof ||
          occludedSpans?.has(chunk))
      ) {
        ranges = parentTiles.ranges();
        parentTiles = undefined;
      }
      let colorRanges =
        hiddenFoliage &&
        foliage &&
        gpu.instances &&
        !chunk.mesh.interior &&
        !chunk.mesh.packedSlodCenter &&
        !chunk.mesh.vegetationLod?.fallback &&
        !chunk.mesh.appearance?.spans.some((span) =>
          span.texture?.startsWith(nativeCanopyAtlasPrefix),
        )
          ? visibleIndoorFoliage(ranges, chunk.tiles, chunk.bounds, gpu.instances, hiddenFoliage)
          : ranges;
      if (
        (validGarageDepth?.spanOccludes || pendingSolidProof) &&
        !this.loading &&
        gpu.instances &&
        chunk.tiles &&
        chunk.nativeFoliage &&
        !chunk.mesh.interior &&
        !chunk.mesh.vegetationLod &&
        !placedCanopyChildren.has(chunk) &&
        !placedCanopyReplacements.has(chunk) &&
        streetHasStaticOcclusionBounds(chunk.mesh)
      ) {
        const occludes =
          (validGarageDepth?.spanOccludes && garageDepthReady()
            ? validGarageDepth.spanOccludes
            : undefined) ??
          (pendingSolidProof && cameraDepthReady() ? pendingSolidProof.occludes : undefined);
        if (occludes) {
          let covered = this.foliageTileCoverage.get(occludes);
          if (!covered) {
            const coverage = new WeakMap<Bounds, boolean>();
            covered = (bounds) => {
              const known = coverage.get(bounds);
              if (known !== undefined) return known;
              const hidden = occludes(bounds);
              coverage.set(bounds, hidden);
              return hidden;
            };
            this.foliageTileCoverage.set(occludes, covered);
          }
          // Limit only the camera ranges. Cascades still visit the ordinary
          // resident tiles, and canopy replacement decisions keep their input.
          colorRanges = visibleIndoorFoliage(
            colorRanges,
            chunk.tiles,
            chunk.bounds,
            gpu.instances,
            covered,
          );
          if (colorRanges?.length === 0) continue;
        }
      }
      paintChunk.call(this, {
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
        colorRanges,
        parentTiles,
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
      });
    }
    return finishStreetWorldFrame.call(this, {
      finishTerrainCellBatch,
      preview,
      useInteriorClip,
      cullBackFaces,
      useFoliageLighting,
      packedSlodCenter,
      legacyGl,
      packedSlodUniform,
      stencil,
      skyline,
      fills,
      useDetailNormal,
      alphaLayer,
      instanced,
      uniform,
      visibility,
      coveredOverviewCells,
      get groundDraws() {
        return groundDraws;
      },
      set groundDraws(value) {
        groundDraws = value;
      },
      drawLegacyOpaque,
      useMaterial,
      groundAtlas,
      get roadDecals() {
        return roadDecals;
      },
      set roadDecals(value) {
        roadDecals = value;
      },
      bindPropMaterial,
      propState,
      gl,
      camera,
      visible,
      canSampleOcclusion,
      settling,
      uploads,
      redraw,
      validGarageDepth,
      garageDepthReady,
      validGarageMotion,
      activeGarageProof,
      solidStream,
      pendingSolidProof,
      cameraDepthReady,
      validStockOcclusion,
      priorOcclusion,
      moving,
      validOcclusion,
      needsSpanProof,
      needsStreamingProof,
      cutoutDraws,
      occlusionMaterials,
      occluded,
      garageShell,
      cameraSolidOcclusion,
      water: preferAuthoredWater(water, Boolean(preview) && !rendererReview.waterHeightCoverage),
      drawSky,
      overlays,
      aboveOcean,
      get animateWater() {
        return animateWater;
      },
      lighting,
      time,
      allowWaterReplay,
      waterDepthProof,
      z,
      seaLevel,
      verifiedHidden,
      program,
      eye,
      yaw,
      pitch,
      aspect,
      fov,
      waterOverlays,
      fadeEnd,
      vegetationRange,
      cropFadeEnd,
      cropChildRange,
      inView,
      visibleCount,
      visibleBytes,
      planInterval,
      get draws() {
        return draws;
      },
      get textured() {
        return textured;
      },
      detailDraws,
      navigationDraws,
      get roadDraws() {
        return roadDraws;
      },
      get terrainDraws() {
        return terrainDraws;
      },
      get vegetationDraws() {
        return vegetationDraws;
      },
    });
  },
};
