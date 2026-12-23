import { streetSceneAttachments } from "./street-webgpu-scene-attachments.hot";
import { StreetSceneBundles, type StreetScenePass } from "./street-webgpu-scene-bundles.hot";
import { createOpaqueSelectionPipeline } from "./street-webgpu-opaque-selection";
import { StreetOpaqueSelection } from "./street-webgpu-opaque-selection.hot";
import { streetMotionBindings } from "./street-webgpu-constants";
import { exploreMemory, memorySampleIntervalMs } from "./street-webgpu-memory";
import { submitStreetFrame } from "./street-webgpu-submit.hot";
import { StreetWebgpuPipelineTimer } from "./street-webgpu-pipeline-timer";
import { streetGpuTrace, streetRendererTrace } from "../inspection/street-pipeline-trace";
import { emptyStreetSceneDraws } from "../inspection/street-draw-chart";
import { rendererReview } from "../inspection/street-renderer-review";
import {
  mayPrepareStreetInstanceRanges,
  StreetVisibleInstances,
} from "../world/street-visible-instances";
import type { StreetGpuResourceTable } from "./street-webgpu-bindless";
import {
  canRetainStreetScene,
  releaseStreetScene,
  resolveStreetTarget,
  streetColorTarget,
  StreetRetainedScene,
  trackStreetSubmission,
} from "./street-webgpu-retained-scene.hot";
import type { StreetStreamView } from "../streaming/street-priority";
import type { StreetFoliageRaySource } from "./street-webgpu-foliage-rays";
import { streetWebgpuFoliageRays as foliageRayConstants } from "./street-webgpu-foliage-ray-constants";
import {
  sameStreetOcclusionView,
  StreetWebgpuSolidDepth,
  type StreetDepthTiles,
  type StreetSolidDepthDraw,
} from "./street-webgpu-occlusion";
import {
  streetWebgpuShadowBindGroup,
  type StreetNearShadowOmission,
} from "./street-webgpu-shadows";
import { streetReversedDepthProjection } from "../view/street-camera-projection.hot";
import type { StreetLighting } from "../lighting/street-lighting";
import type { StreetChunk } from "../assets/street-mesh";
import {
  streetWebgpuFoliageEdgePass,
  streetWebgpuDepthClear,
  streetWebgpuOpaqueSelection,
  streetWebgpuDepthFormat,
  streetWebgpuMaxFramesInFlight,
  streetWebgpuFrameQuality,
  streetWebgpuTextureUploadBytesPerFrame,
  streetWebgpuTerrainTable as terrainTable,
  streetWebgpuOverviewBatch as overviewBatch,
  streetWebgpuOrderedMeshBatch as orderedMesh,
  streetWebgpuFrameAirExtinctionWord,
  streetWebgpuMaterialArrival,
  streetWebgpuFrameSunTransmittanceWord,
  streetWebgpuFrameSkyIrradianceWord,
} from "./street-webgpu-constants";
import type { StreetFocusCutoutDraw } from "./street-webgpu-pipeline-types";
import { texturesInUseOrder } from "./street-webgpu-pressure";
import type { StreetWebgpuPreview } from "./street-webgpu-preview";
import type { NativeTextureInput } from "./street-webgpu-resources";
import type { StreetInteriorProjection } from "../world/street-interior-projection.hot";

export interface StreetWebgpuFrameHotMethods {
  begin(
    camera: StreetStreamView,
    width: number,
    height: number,
    lighting: StreetLighting | undefined,
    origin: readonly [number, number, number],
    atlasCapacity?: number,
    interiorClips?: Iterable<Float32Array>,
    sceneReady?: boolean,
    stationary?: boolean,
    collectSolidOcclusion?: boolean | readonly StreetChunk[],
    nearShadowProof?: StreetNearShadowOmission & {
      camera: StreetStreamView;
      origin: StreetStreamView["eye"];
      width: number;
      height: number;
    },
    interiorProjection?: StreetInteriorProjection,
    selectionCamera?: StreetStreamView,
  ): void;
  resumeWritableScene(stage: "overlay" | "history"): void;
  finishScenePass(pass: StreetScenePass): void;
  drawContactShadows(
    revision: number,
    moving: boolean,
    loading: boolean,
    depthChanged: boolean,
  ): boolean;
  readonly needsDirectionalAmbientFrame: boolean;
  readonly needsMaterialFrame: boolean;
  readonly directionalAmbientApplied: boolean;
  readonly usesFoliageRayShadows: boolean;
  readonly foliageRayMaterialMode: 0 | 1 | 2;
  drawFoliageRayShadows(
    revision: number,
    moving: boolean,
    sources: () => Iterable<StreetFoliageRaySource>,
  ): void;
  canSampleOpaqueDepth(focusOnly: boolean): boolean;
  captureFocusCutouts(record?: (mesh: StreetChunk, draw: StreetFocusCutoutDraw) => void): void;
  sampleOpaqueOcclusion(
    receive: (tiles: StreetDepthTiles, draws?: readonly StreetSolidDepthDraw[]) => void,
    focusOnly?: boolean,
  ): void;
  deferFrame(wake: () => void): boolean;
  present(): boolean | undefined;
}

export const streetWebgpuFrameHot: StreetWebgpuFrameHotMethods & ThisType<StreetWebgpuPreview> = {
  begin(
    camera: StreetStreamView,
    width: number,
    height: number,
    lighting: StreetLighting | undefined,
    origin: readonly [number, number, number],
    atlasCapacity = 1,
    interiorClips?: Iterable<Float32Array>,
    sceneReady = false,
    stationary = true,
    collectSolidOcclusion: boolean | readonly StreetChunk[] = false,
    nearShadowProof?: StreetNearShadowOmission & {
      camera: StreetStreamView;
      origin: StreetStreamView["eye"];
      width: number;
      height: number;
    },
    interiorProjection?: StreetInteriorProjection,
    selectionCamera = camera,
  ) {
    const [x, y, z] = camera.eye;
    if (this.retainedScene) releaseStreetScene(this);
    this.solidFrame =
      collectSolidOcclusion &&
      (typeof collectSolidOcclusion !== "boolean" ||
        rendererReview.solidDepthOcclusion ||
        rendererReview.solidDepthStreaming ||
        rendererReview.spanDepthOcclusion)
        ? {
            eye: [origin[0] + x, origin[1] + y, origin[2] + z],
            draws: [],
            nearby: new WeakMap(),
            shell: typeof collectSolidOcclusion === "boolean" ? undefined : collectSolidOcclusion,
          }
        : undefined;
    this.ready = false;
    this.foliageEdgeDraws.length = 0;
    this.drewWater = false;
    this.missingTextureInputs.clear();
    this.missingVisibleColorInputs.clear();
    this.missingSkylineAtlasInputs.clear();
    this.missingDetailedCanopyInputs.clear();
    const drawable = !this.disposed && Boolean(width && height) && camera.farPlane !== undefined;
    if (
      rendererReview.garageInstanceRanges ||
      this.garageInstancePreparation ||
      (this.previousInstanceView && !rendererReview.asyncInstanceRanges)
    )
      this.updateInstancePreparationScope(camera, origin, drawable);
    if (!drawable) return;
    this.frame++;
    this.terrainTableRebuilt = false;
    this.orderedMeshBuilds = 0;
    if (this.overviewBatch && this.frame - this.overviewBatch.frame >= overviewBatch.idleFrames)
      this.releaseOverviewBatch();
    for (const batch of this.terrainTableBatches)
      if (this.frame - batch.frame >= terrainTable.idleFrames) this.releaseTerrainTable(batch);
    if (this.orderedMeshCache.size && this.frame % orderedMesh.idleFrames === 0)
      this.releaseOrderedMeshBatches(this.frame - orderedMesh.idleFrames);
    if (this.seabedBatch && this.frame - this.seabedBatch.frame >= orderedMesh.idleFrames)
      this.releaseSeabedBatch();
    this.initialSceneReady ||= sceneReady;
    if (this.usesAsyncInstancePreparation) {
      this.instancePreparation ??= new StreetVisibleInstances(() =>
        this.instancePreparationWake?.(),
      );
      const time = performance.now();
      const prepareWhileMoving =
        rendererReview.stableAsyncInstanceRanges || this.garageInstancePreparation;
      const requestPreparation =
        this.initialSceneReady &&
        !this.inspection?.filtersScene &&
        !this.inspection?.capturing &&
        (stationary || prepareWhileMoving);
      this.prepareInstancesThisFrame =
        requestPreparation &&
        mayPrepareStreetInstanceRanges(camera, stationary, this.previousInstanceView, time);
      // A settled camera may need one more frame after a resize or zoom.
      if (requestPreparation && stationary && !this.prepareInstancesThisFrame)
        this.instancePreparationWake?.();
      this.instanceMotionSample =
        prepareWhileMoving && !stationary ? { frame: this.frame, time } : undefined;
      this.previousInstanceView = { camera, time };
    }
    this.worldOrigin = origin;
    this.atlasIndices.clear();
    this.reserveAtlasOrigins(atlasCapacity);
    if (this.interiorClips.prepare(interiorClips)) this.cameraGroups.length = 0;
    const rayMask = this.foliageRayMaterialMode ? this.foliageRays?.materialMask : undefined;
    const mask =
      rayMask?.width === Math.ceil(width / foliageRayConstants.divisor) &&
      rayMask.height === Math.ceil(height / foliageRayConstants.divisor)
        ? rayMask
        : undefined;
    if (mask !== this.foliageRayMask) {
      this.foliageRayMask = mask;
      this.foliageRayMaskView = mask?.createView();
      this.cameraGroups.length = 0;
    }
    this.cameraGroup = this.cameraBindings(0);
    this.portalIndex = 0;
    this.boundPortalIndex = 0;
    this.geometryUploadBytes = 0;
    this.poseCopyBytes = this.poseCopies = 0;
    this.textureUploadBytes = 0;
    this.deferredUpload = false;
    this.reclaimGeometryBytes = 0;
    this.reclaimTextureBytes = Math.max(
      0,
      this.textureBytes +
        this.packedCanopyWantedBytes -
        this.packedCanopyBytes -
        this.residency.textureBytes,
    );
    this.reclaimReloadedTextureBytes = 0;
    this.reclaimForegroundTextureBytes = 0;
    this.reclaimShadowMaskBytes = 0;
    this.reclaimSkylineAtlasBytes = 0;
    this.reclaimCanopyAtlasBytes = 0;
    this.canopyAtlasReclaims.clear();
    this.shadowMaskDeferred = false;
    this.shadowGeometryReclaimPending = false;
    this.shadowGeometryUploadDeferred = false;
    const { canvas, device } = this;
    if (!this.depth || canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
      this.depth?.destroy();
      this.antialiasingPass?.releaseTarget();
      this.depth = device.createTexture({
        size: [width, height],
        format: streetWebgpuDepthFormat,
        usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
      });
      this.depthView = this.depth.createView();
      this.contactShadows.ground?.resize(this.depth, this.camera);
    }
    const uniform = this.frameUniform;
    uniform.set(streetReversedDepthProjection(camera));
    uniform.set(camera.eye, 16);
    uniform[19] = Number(Boolean(lighting));
    uniform[23] = lighting?.plantWind?.[0] ?? 0;
    uniform[27] = lighting?.plantWind?.[1] ?? 0;
    const motion = this.motionField;
    const phase = lighting?.plantWindPhase;
    const clock =
      phase === undefined || !motion.available
        ? 0
        : Math.fround(phase + streetMotionBindings.phaseOffset);
    const values = motion.values;
    const response = lighting?.plantWindResponse;
    const tree = Math.fround(response?.[0] ?? 0);
    const grass = Math.fround(response?.[1] ?? 0);
    const flutter = Math.fround(response?.[2] ?? 0);
    if (
      tree !== values[4] ||
      grass !== values[5] ||
      flutter !== values[6] ||
      clock !== values[3] ||
      (clock !== 0 &&
        (Math.fround(origin[0]) !== values[0] ||
          Math.fround(origin[1]) !== values[1] ||
          Math.fround(origin[2]) !== values[2]))
    ) {
      values.set(origin);
      values[3] = clock;
      values[4] = tree;
      values[5] = grass;
      values[6] = flutter;
      device.queue.writeBuffer(motion.controls, 0, values);
    }
    uniform[31] = lighting?.wetness ?? 0;
    uniform[35] = lighting?.filmGain ?? 0;
    if (lighting) {
      uniform.set(lighting.sunDirection, 20);
      uniform.set(lighting.incidentSun ?? lighting.sunlight, 24);
      uniform.set(
        lighting.skyLight.map((value, i) => value * lighting.ambientSkyGain[i]),
        28,
      );
      uniform.set(lighting.groundLight, 32);
      uniform.set(lighting.horizonColor, 36);
      uniform.set(lighting.zenithColor, 40);
      uniform.set(lighting.fogProfile, 44);
      uniform.set(lighting.hazeAirProfile, streetWebgpuFrameAirExtinctionWord);
      uniform.set(lighting.solarTransmittance, streetWebgpuFrameSunTransmittanceWord);
      uniform[47] = camera.eye[2] + origin[2];
    }
    uniform[streetWebgpuMaterialArrival.clockWord] = performance.now();
    uniform.set([width, height], streetWebgpuOpaqueSelection.viewportWord);
    this.foliageRayViewKey =
      this.foliageRayMaterialMode && stationary && sceneReady && lighting
        ? [
            this.foliageRayMaterialMode,
            width,
            height,
            ...uniform.subarray(0, 16),
            ...origin,
            ...lighting.sunDirection,
          ].join(",")
        : undefined;
    if (!this.foliageRayViewKey) this.foliageRaySampleKey = undefined;
    this.foliageRayWarmup = false;
    this.foliageRaySampleApplied =
      mask !== undefined &&
      this.foliageRayViewKey !== undefined &&
      this.foliageRayViewKey === this.foliageRaySampleKey;
    const quality = streetWebgpuFrameQuality;
    uniform[quality.word] =
      (this.usesFoliageCoverage ? quality.foliageCoverage : 0) |
      (this.quality.shadowDetail === "soft-contact" ? quality.softContact : 0) |
      (this.quality.shadowDetail === "depth-contact" ? quality.depthContact : 0);
    uniform[quality.directFoliageRaysWord] = this.foliageRaySampleApplied
      ? this.foliageRayMaterialMode
      : 0;
    const inspection = this.inspection?.active ? this.inspection : undefined;
    if (inspection) {
      inspection.begin(width, height);
      for (const [mesh, geometry] of this.geometry) inspection.registerMesh(geometry.indices, mesh);
      if (inspection.capturing) {
        for (const entry of texturesInUseOrder(this).values())
          inspection.registerTexture(entry.texture, entry.sourceKey);
        for (const entry of this.detailArrays.values())
          inspection.registerTexture(entry.texture, "Material detail atlas");
        for (const entry of this.packedCanopies.values())
          inspection.registerTexture(entry.texture, "Packed canopy coverage");
      }
    }
    const sceneEncoder = device.createCommandEncoder();
    const encoder = inspection?.wrap(sceneEncoder) ?? sceneEncoder;
    this.directionalAmbient?.prepare(
      this.depth,
      camera,
      Boolean(
        (this.quality.directionalAmbientOcclusion || rendererReview.groundCones) &&
        lighting &&
        sceneReady &&
        stationary,
      ),
    );
    if (lighting && this.usesFoliageCoverage) this.foliageCoverage?.prepare(encoder, camera.eye);
    this.sky.prepare(encoder, camera, lighting, origin, this.skyMotion);
    const irradianceBlend = this.sky.copyIrradiance(encoder, this.camera);
    if (lighting) uniform.set(lighting.ambientSkyGain, streetWebgpuFrameSkyIrradianceWord);
    uniform[streetWebgpuFrameSkyIrradianceWord + 3] = irradianceBlend;
    // Ground effects use the same world origin even with clouds disabled.
    uniform[56] = origin[0];
    uniform[57] = origin[1];
    uniform[55] = 0;
    if (this.sky.cloudShadowSample && lighting) {
      uniform.set(this.sky.cloudShadowSample, 52);
      uniform[58] = lighting.cloudLayer[0];
      uniform[59] = lighting.cloudLayer[1];
    }
    const color = streetColorTarget(this, camera, width, height);
    if (lighting && this.shadows) {
      this.drawingShadowGeometry = true;
      try {
        this.shadows.paint(
          encoder,
          (caster) => this.shadowCaster(caster),
          this.usesFoliageShadowHandoff,
          stationary &&
            sceneReady &&
            !this.inspection?.filtersScene &&
            nearShadowProof?.width === width &&
            nearShadowProof.height === height &&
            nearShadowProof.origin.every((value, axis) => value === origin[axis]) &&
            sameStreetOcclusionView(camera, nearShadowProof.camera)
            ? nearShadowProof
            : undefined,
          lighting.plantWind,
        );
      } finally {
        this.drawingShadowGeometry = false;
      }
    }
    const shadowGroup = this.shadows?.bindings(
      this.nearShadow,
      this.distantShadow,
      this.detailShadow,
      this.overheadOcclusion,
      this.usesTerrainLipShadows,
      this.usesLocalShadowDetail,
    );
    this.waterFrame = { color, camera, lighting, shadowGroup };
    const colorView = color.createView();
    const attachments: GPURenderPassDescriptor & { resourceTable?: StreetGpuResourceTable } = {
      label: "Scene · Opaque and decals",
      resourceTable: this.activeBindless?.textures.table,
      colorAttachments: streetSceneAttachments(
        colorView,
        "clear",
        this.contactShadows.ground?.view,
      ),
      depthStencilAttachment: {
        view: this.depthView!,
        depthClearValue: streetWebgpuDepthClear,
        depthLoadOp: "clear",
        depthStoreOp: "store",
        stencilClearValue: 0,
        stencilLoadOp: "clear",
        stencilStoreOp: "store",
      },
    };
    const scene = encoder.beginRenderPass(attachments);
    let pass: StreetScenePass = scene;
    if ((!interiorClips || interiorProjection) && canRetainStreetScene(this))
      this.retainedScene = new StreetRetainedScene(
        selectionCamera,
        width,
        height,
        lighting,
        stationary,
        interiorProjection,
        origin[2],
      );
    if ((sceneReady || this.retainedScene) && !inspection) {
      const usesResourceTable = Boolean(this.activeBindless);
      if (
        this.sceneBundles?.format !== color.format ||
        this.sceneBundles.usesResourceTable !== usesResourceTable
      )
        this.sceneBundles = new StreetSceneBundles(device, color.format, usesResourceTable);
      // Depth selection reopens the pass without a texture table. Direct
      // opaque draws and retained bundles inherit the original pass table.
      const selectOpaque = rendererReview.opaqueSelection && !this.activeBindless;
      if (selectOpaque && !this.requestedOpaqueSelection) {
        this.requestedOpaqueSelection = true;
        void createOpaqueSelectionPipeline(device)
          .then((pipeline) => {
            if (this.disposed) return;
            this.opaqueSelection = new StreetOpaqueSelection(
              device,
              this.camera,
              this.opaqueOcclusion.pipeline,
              pipeline,
            );
          })
          .catch(() => {
            /* Keep the ordinary retained draw path. */
          });
      }
      const selection =
        selectOpaque && !camera.roll && !this.solidFrame
          ? this.opaqueSelection?.begin(
              encoder,
              colorView,
              this.depth,
              this.depthView!,
              this.contactShadows.ground?.view,
            )
          : undefined;
      pass = this.sceneBundles.begin(scene, selection, this.retainedScene?.color);
    } else this.sceneBundles = undefined;
    pass.setBindGroup(0, this.cameraGroup!);
    if (shadowGroup) pass.setBindGroup(streetWebgpuShadowBindGroup, shadowGroup);
    this.encoder = encoder;
    this.pass = pass;
    if (this.onSceneDraws) this.sceneDraws = emptyStreetSceneDraws();
    this.terrainDebugDraws?.encoding.clear();
    this.meshDebugDraws?.encoding.clear();
    this.pipeline = undefined;
    this.boundGeometry = undefined;
    this.diffuse = undefined;
    this.roadGroup = undefined;
    this.stencilReference = undefined;
    // Residency can change between texture plans. Skip pages already uploaded
    // and handles whose backing source is still waiting to be staged.
    const terrainPage = this.foregroundTerrainPages.find((handle) => {
      const source = this.textureSources.get(handle);
      return (
        source &&
        !this.textures.has(handle) &&
        source.bytes <= this.residentTextureLimit(true, true)
      );
    });
    this.foregroundTerrainPage = terrainPage;
    // Keep the compact inputs of a planned close surface until its other maps arrive.
    for (const handle of this.residentEarlyTextures) {
      const key = this.textures.get(handle)?.sourceKey;
      if (!key || !this.earlySurfaceSourceKeys.has(key)) this.residentEarlyTextures.delete(handle);
      else this.textureForDraw(handle);
    }
    if (terrainPage || this.pendingPriorityTextures.size) {
      const pending = this.pendingPriorityTextures;
      this.pendingPriorityTextures = new Set();
      // Foreground props have their own headroom, including on the frame
      // after a streaming reply competes with the layered surface queue.
      for (const handle of pending) {
        const source = this.textureSources.get(handle);
        if (!source?.sourceKey || !this.foregroundSourceKeys.has(source.sourceKey)) continue;
        pending.delete(handle);
        this.textureForDraw(handle);
      }
      if (terrainPage) {
        pending.delete(terrainPage);
        this.textureForDraw(terrainPage);
      }
      const canopy: { handle: NativeTextureInput; rank: number }[] = [];
      for (const handle of pending) {
        const key = this.textureSources.get(handle)?.sourceKey;
        const rank = key === undefined ? undefined : this.visibleCanopyAtlasRank.get(key);
        if (rank === undefined) continue;
        canopy.push({ handle, rank });
        pending.delete(handle);
      }
      canopy.sort((a, b) => a.rank - b.rank);
      for (const { handle } of canopy) this.textureForDraw(handle);
      for (const handle of pending) {
        const key = this.textureSources.get(handle)?.sourceKey;
        if (key && this.surfaceSourceKeys.has(key)) this.textureForDraw(handle);
      }
      // Give waiting meshes the space reclaimed for them before ordinary draws
      // refill it. Process visible layered surfaces and foreground props first.
      for (const handle of pending) {
        const source = this.textureSources.get(handle);
        if (
          source &&
          (this.compactMeshSource(source.sourceKey, source.bytes) ||
            (source.sourceKey && this.coarsePropKeys.has(source.sourceKey)))
        )
          this.textureForDraw(handle);
      }
    }
  },

  finishScenePass(pass: StreetScenePass) {
    // Pending surface draws belong to this pass, before effects sample its attachments.
    if (this.pendingOrderedMeshes?.length) this.flushOrderedMeshBatch();
    pass.end();
  },

  drawContactShadows(revision: number, moving: boolean, loading: boolean, depthChanged: boolean) {
    const frame = this.waterFrame;
    if (!this.pass || !this.encoder || !this.depth || !frame?.lighting || !this.ready) {
      this.contactShadows.invalidate();
      return false;
    }
    // The material target was generated with this frame's geometry, so its
    // resolve can run during streaming, independently of the cached AO mask.
    const ground =
      this.contactShadows.ground?.receiverFrame === this.frame &&
      frame.lighting.sunDirection[2] > 0 &&
      !this.inspection?.active;
    if (loading) this.contactShadows.invalidate();
    const parameters = loading
      ? undefined
      : this.contactShadows.prepare(
          this.depth,
          frame.camera,
          frame.lighting,
          revision,
          moving,
          depthChanged || this.geometryUploadBytes > 0 || this.textureUploadBytes > 0,
          this.quality.ambientOcclusion,
        );
    const directionalAmbient = this.directionalAmbient;
    const gather =
      !loading &&
      directionalAmbient?.shouldGather(
        revision,
        depthChanged || this.geometryUploadBytes > 0 || this.textureUploadBytes > 0,
      );
    if (!parameters && !gather && !ground) return false;
    if (parameters && this.retainedScene) this.retainedScene.contactRevision = revision;
    this.finishScenePass(this.pass);
    if (gather && directionalAmbient) directionalAmbient.gather(this.encoder, this.depth, revision);
    this.pass = this.contactShadows.paint(this.encoder, frame.color, parameters, ground);
    return true;
  },

  get needsDirectionalAmbientFrame() {
    return this.foliageRayWarmup || this.directionalAmbient?.needsFrame === true;
  },

  get needsMaterialFrame() {
    return this.materialFadeUntil > this.frameUniform[streetWebgpuMaterialArrival.clockWord];
  },

  get directionalAmbientApplied() {
    return this.directionalAmbient?.applied === true;
  },

  get usesFoliageRayShadows() {
    return (
      this.foliageRays !== undefined &&
      (this.quality.foliageRayShadows === true || this.foliageRayMaterialMode !== 0)
    );
  },

  get foliageRayMaterialMode() {
    if (!this.supportsDirectFoliageRays) return 0;
    if (this.quality.skyFoliageRayOcclusion) return foliageRayConstants.skyMaterialMode;
    return this.quality.directFoliageRayShadows ? foliageRayConstants.directMaterialMode : 0;
  },

  drawFoliageRayShadows(
    revision: number,
    moving: boolean,
    sources: () => Iterable<StreetFoliageRaySource>,
  ) {
    const frame = this.waterFrame;
    const materialMaskOnly = this.foliageRayMaterialMode !== 0;
    if (
      !this.foliageRays ||
      !this.pass ||
      !this.encoder ||
      !this.depth ||
      !frame?.lighting ||
      !this.ready ||
      (materialMaskOnly && !this.foliageRayViewKey)
    )
      return;
    const parameters = this.foliageRays.prepare(
      this.depth,
      frame.camera,
      frame.lighting,
      this.worldOrigin,
      revision,
      moving,
      sources,
      materialMaskOnly,
      this.foliageRayMaterialMode === foliageRayConstants.skyMaterialMode,
    );
    if (!parameters) {
      this.foliageRaySampleKey = undefined;
      return;
    }
    this.finishScenePass(this.pass);
    this.pass = this.foliageRays.paint(this.encoder, frame.color, parameters, !materialMaskOnly);
    if (materialMaskOnly) {
      this.foliageRayWarmup = !this.foliageRaySampleApplied;
      this.foliageRaySampleKey = this.foliageRayViewKey;
    }
  },

  canSampleOpaqueDepth(focusOnly: boolean) {
    if (this.disposed) return false;
    const sampler = this.opaqueOcclusion;
    return focusOnly ? sampler.focusAvailable : sampler.available;
  },

  captureFocusCutouts(record?: (mesh: StreetChunk, draw: StreetFocusCutoutDraw) => void) {
    this.recordFocusCutout = record;
  },

  sampleOpaqueOcclusion(
    receive: (tiles: StreetDepthTiles, draws?: readonly StreetSolidDepthDraw[]) => void,
    focusOnly = false,
  ) {
    const { pass, encoder, depth, depthView, waterFrame } = this;
    if (!pass || !encoder || !depth || !depthView || !waterFrame || this.disposed) return;
    if (!this.canSampleOpaqueDepth(focusOnly)) return;
    this.finishScenePass(pass);
    const draws = focusOnly ? undefined : this.solidFrame?.draws;
    const original = (tiles?: StreetDepthTiles) => {
      if (tiles && !this.disposed && !this.inspection?.filtersScene)
        receive(tiles, tiles.solid ? draws : undefined);
    };
    if (draws?.length) {
      this.solidOcclusion ??= {
        sampler: this.opaqueOcclusion.independentSampler(),
        target: new StreetWebgpuSolidDepth(this.device, this.camera),
      };
    }
    const solid =
      draws?.length && this.solidOcclusion?.sampler.available ? this.solidOcclusion : undefined;
    if (solid) {
      const target = solid.target.draw(encoder, depth.width, depth.height, draws!);
      let base: StreetDepthTiles | undefined;
      let cached: StreetDepthTiles | undefined;
      let pending = 2;
      const complete = () => {
        if (--pending === 0 && base) original({ ...base, solid: cached?.values });
      };
      this.opaqueOcclusion.sample(encoder, depth, (tiles) => {
        base = tiles;
        complete();
      });
      solid.sampler.sample(encoder, target, (tiles) => {
        cached = tiles;
        complete();
      });
    } else this.opaqueOcclusion.sample(encoder, depth, original, focusOnly);
    this.resumeWritableScene("overlay");
  },

  resumeWritableScene(stage: "overlay" | "history") {
    const { encoder, waterFrame, depthView } = this;
    if (!encoder || !waterFrame || !depthView) throw Error("Missing scene attachments");
    const attachments: GPURenderPassDescriptor & { resourceTable?: StreetGpuResourceTable } = {
      label: stage === "history" ? "Scene · Foliage history depth" : "Scene · After depth sampling",
      resourceTable: this.activeBindless?.textures.table,
      colorAttachments: streetSceneAttachments(
        waterFrame.color.createView(),
        "load",
        this.contactShadows.ground?.view,
      ),
      depthStencilAttachment: {
        view: depthView,
        depthLoadOp: "load",
        depthStoreOp: "store",
        stencilLoadOp: "load",
        stencilStoreOp: "store",
      },
    };
    const pass = encoder.beginRenderPass(attachments);
    this.pass = pass;
    if (this.retainedScene) {
      const history = stage === "history";
      const slot = history ? "historyBundles" : "overlayBundles";
      const bundles = (this[slot] ??= new StreetSceneBundles(this.device, waterFrame.color.format));
      this.pass = bundles.begin(
        pass,
        undefined,
        history ? this.retainedScene.historyDepth : this.retainedScene.color,
      );
    }
    this.pass.setBindGroup(0, this.cameraGroup!);
    if (waterFrame.shadowGroup)
      this.pass.setBindGroup(streetWebgpuShadowBindGroup, waterFrame.shadowGroup);
    this.pipeline = undefined;
    this.boundGeometry = undefined;
    this.diffuse = undefined;
    this.roadGroup = undefined;
    this.stencilReference = undefined;
    this.boundPortalIndex = 0;
  },

  deferFrame(wake: () => void) {
    if (this.disposed || this.framesInFlight < streetWebgpuMaxFramesInFlight) return false;
    this.wakeFrame = wake;
    return true;
  },

  present() {
    if (!this.pass || !this.encoder) return;
    if (this.pendingOrderedMeshes?.length) this.flushOrderedMeshBatch();
    // Resolve majority coverage only after all transparent color, including
    // water. Fractional foliage must not occlude the background during blending.
    if (this.antialiasingFrame?.mode === "temporal" && this.foliageEdgeDraws.length) {
      this.finishScenePass(this.pass);
      this.resumeWritableScene("history");
      for (const { paint } of this.foliageEdgeDraws)
        paint(streetWebgpuFoliageEdgePass.historyDepth);
      this.foliageEdgeDraws.length = 0;
    }
    // Only recovery victims with accepted stock replies try the remaining
    // allowance, after the regular scene selections.
    for (const handle of this.textureRecoveryLeases.staged()) {
      if (this.textureRecoverySource(handle)) this.textureForDraw(handle);
    }
    // Give the regular scene its existing first chance at the frame allowance.
    this.textureAdmission?.upload((bytes) => {
      if (
        this.textureUploadBytes &&
        this.textureUploadBytes + bytes > streetWebgpuTextureUploadBytesPerFrame
      ) {
        this.deferredUpload = true;
        return false;
      }
      this.textureUploadBytes += bytes;
      return true;
    });
    const uploads = () =>
      (this.mipEncoder ??= this.device.createCommandEncoder({ label: "Explore uploads" }));
    this.vertexPacker.flushBaseBatch(uploads);
    this.terrainIndexScatter?.encode(uploads);
    this.canopyCulling?.encode(uploads);
    this.plantSelection?.encode(uploads);
    this.pass.end();
    resolveStreetTarget(this, this.encoder);
    const collectTextureFeedback = this.textureFeedback?.encode(this.encoder);
    this.inspection?.resolveProbe(this.encoder);
    if (streetGpuTrace && this.device.features.has("timestamp-query"))
      this.pipelineTimer ??= new StreetWebgpuPipelineTimer(this.device);
    const gpuSample = streetGpuTrace
      ? this.pipelineTimer?.sample(this.encoder, this.frame, streetGpuTrace)
      : undefined;
    const endSubmit = streetRendererTrace?.("Submit frame", String(this.frame));
    submitStreetFrame(
      this.device.queue,
      this.encoder,
      this.mipEncoder,
      this.atlasUpdates,
      this.atlasOrigins,
      this.atlasData,
      this.atlasIndices.size,
      gpuSample?.start,
    );
    const submitted = performance.now();
    // These inputs belong only to the upload command buffer. The retained
    // render pass references the outputs, even for very large terrain cells.
    this.vertexPacker.releaseSubmitted();
    this.compactMip.releaseSubmitted();
    this.blockUntile.releaseSubmitted();
    if (this.retainedScene) {
      this.retainedScene.submittedAt = submitted;
      exploreMemory(this.device)?.retainScene();
    }
    this.workerFrameListener?.(performance.timeOrigin + submitted);
    endSubmit?.();
    gpuSample?.collect();
    collectTextureFeedback?.();
    for (const texture of this.retiredTerrainTextures ?? []) texture.destroy();
    this.retiredTerrainTextures = undefined;
    if (this.terrainCellBatch?.invalid) this.releaseTerrainCellBatch();
    if (this.inspection?.active) this.inspection.finish();
    if (this.terrainTableRebuilt) this.retireUnusedTerrainTables();
    if (this.inspectionImageReaders?.length) {
      const readers = this.inspectionImageReaders;
      this.inspectionImageReaders = undefined;
      void this.captureFrameInspectionImage()
        .catch(() => null)
        .then((image) => readers.forEach((resolve) => resolve(image)));
    }
    this.bindless?.textures.releaseSubmitted();
    if (this.sceneDraws) this.onSceneDraws?.(this.sceneDraws);
    const terrain = this.terrainDebugDraws;
    if (terrain) [terrain.encoding, terrain.submitted] = [terrain.submitted, terrain.encoding];
    const meshes = this.meshDebugDraws;
    if (meshes) [meshes.encoding, meshes.submitted] = [meshes.submitted, meshes.encoding];
    if (!this.pressure?.recovery) this.textureAdmission?.allocate();
    this.instancePreparation?.submit();
    trackStreetSubmission(this);
    this.geometryAdmission?.sweep(this.frame);
    if (this.pressure?.deferred.size)
      for (const [key, last] of this.pressure.deferred)
        if (last < this.frame) this.pressure.deferred.delete(key);
    if (this.memoryListener && performance.now() >= this.nextMemorySample) {
      this.nextMemorySample = performance.now() + memorySampleIntervalMs;
      const m = exploreMemory(this.device);
      if (m)
        this.memoryListener({
          total: m.total,
          peak: m.peak,
          buffers: m.buffers,
          textures: m.textures,
          targets: m.targets,
          geometry: this.geometryBytes,
          materials: this.textureBytes,
          packing: m.packing,
          pending: this.geometryAdmission.pending,
          deferred: this.pressure.deferred.size + this.geometryAdmission.deferredCount,
          failures: this.pressure.failures,
          reclaimed: this.pressure.reclaimed,
          limit: this.pressure.limit,
          target: this.residency?.sharedBytes,
          paused: !!this.pressure.recovery,
        });
    }
    this.encoder = undefined;
    this.mipEncoder = undefined;
    this.pass = undefined;
    this.auxiliaryVertexPass = undefined;
    this.auxiliaryVertexBuffers.length = 0;
    this.waterFrame = undefined;
    if ("hidden" in this.canvas) this.canvas.hidden = !this.ready;
    const geometryReclaimed = this.reclaimGeometrySpace();
    const textureReclaimed = this.reclaimTextureSpace();
    const borrowed = !geometryReclaimed && !textureReclaimed && this.pressure?.rebalance(this);
    this.scheduleShadowRetry(geometryReclaimed || !!borrowed, textureReclaimed || !!borrowed);
    return (
      geometryReclaimed ||
      textureReclaimed ||
      borrowed ||
      this.deferredUpload ||
      this.shadowRetry ||
      this.sky.needsFrame
    );
  },
};
