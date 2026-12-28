import { installRendererMethods } from "../renderer-methods";
import type { SendStreetTextureRequest } from "../../viewer/protocol";
import { StreetTerrainLipShadows } from "../terrain/street-terrain-lip-shadows";
import type { StreetTextureHandle } from "../materials/street-texture-handle";
import type { StreetWebgpuPreview } from "../webgpu/street-webgpu-preview";
import { StreetFocusTriangleRange } from "../streaming/street-focus-index";
import { StreetOcclusionReview } from "../inspection/street-occlusion-review";
import { prepareGarageMotionOcclusion } from "./street-garage-motion";
import { StreetGarageDeparture } from "../streaming/street-garage-streaming";
import type { StreetDepthTiles, StreetSolidDepthDraw } from "../webgpu/street-webgpu-occlusion";
import type { StreetChunk } from "../assets/street-mesh";
import { streetRoomCubeUnit } from "../environment/street-cube-texture";
import { overviewTerrainTileSize } from "./street-grid";
import type { Bounds } from "../../map/native-spatial";
import type {
  StreetBlockTexture,
  StreetSectorReliefImage,
} from "../terrain/street-terrain-material";
import { StreetCollisionCache } from "./street-world-collision.hot";
import {
  streetScreenProjector,
  type StreetPendingBox,
  type StreetStreamView,
} from "../streaming/street-priority";
import { StreetTerrainThumbnails } from "../terrain/street-terrain-thumbnail";
import type { InteriorCamera } from "./street-interior";
import {
  compressedMaterialFormats,
  compressedRoadColorFormats,
} from "../streaming/street-capacity";
import { StreetWaterReflection } from "../water/street-water-reflection";
import type { StreetOceanWaves } from "../water/street-ocean-waves";
import type { StreetWaterOptics } from "../water/street-water-optics";
import type { StreetWaterMaterials } from "../water/street-water-materials";
import { StreetSceneDepth } from "./street-scene-depth";
import { StreetContactShadows } from "../lighting/street-contact-shadows";
import { StreetFrameSnapshot } from "../inspection/street-frame-snapshot";
import type { StreetLighting } from "../lighting/street-lighting";
import type {
  Chunk,
  VisibilityPlan,
  Resident,
  SharedGeometry,
  NativeTextureRecipe,
  NativeTextureReload,
  TexturePlan,
  StreamingDebugItem,
  StreetDrawSpan,
  CenterSurfaceHit,
  PackedTileCell,
  VisibilityCell,
} from "./street-world-types";
import { StreetInstalledMaterials } from "./street-world-installed-materials.hot";
import { StreetObjectSpans } from "./street-world-object-spans.hot";
import { StreetMaterialMap } from "./street-world-material-map.hot";
import { StreetTerrainTextures } from "./street-world-terrain-layers.hot";
import { StreetTerrainReturns } from "./street-world-terrain-returns.hot";
import { StreetRoadLayers } from "./street-world-road-layers.hot";
import { buildAttachedLodFamilies } from "./street-world-visibility.hot";
import { type StreetWorldFrameHotMethods, streetWorldFrameHot } from "./street-world-frame.hot";
import {
  type StreetWorldViewStreamingMethods,
  streetWorldViewStreaming,
} from "./street-world-view-streaming.hot";
import { type StreetWorldDebugMethods, streetWorldDebug } from "./street-world-debug";
import {
  type StreetMinimapLayers,
  type StreetWorldVisibilityIndexHotMethods,
  streetWorldVisibilityIndexHot,
} from "./street-world-visibility-index.hot";
import { type StreetWorldSceneMethods, streetWorldScene } from "./street-world-scene";
import {
  type StreetWorldOcclusionHotMethods,
  streetWorldOcclusionHot,
} from "./street-world-occlusion.hot";
import { type StreetWorldTexturesMethods, streetWorldTextures } from "./street-world-textures";
import {
  type SettledTextureRequests,
  type StreetWorldTextureDemandHotMethods,
  streetWorldTextureDemandHot,
} from "./street-world-texture-demand.hot";
import {
  type StreetWorldTextureSelectionHotMethods,
  streetWorldTextureSelectionHot,
} from "./street-world-texture-selection.hot";
import {
  type StreetWorldGeometryHotMethods,
  streetWorldGeometryHot,
} from "./street-world-geometry.hot";
import { type StreetWorldWaterHotMethods, streetWorldWaterHot } from "./street-world-water.hot";
import {
  type StreetWorldShadowsHotMethods,
  streetWorldShadowsHot,
} from "./street-world-shadows.hot";
import {
  type StreetWorldNavigationHotMethods,
  streetWorldNavigationHot,
} from "./street-world-navigation.hot";
import { chunkSize } from "./street-world-render-inputs.hot";
export { visibilityPlacement } from "./street-world-placement";
export { streetWaterBackdropUnit } from "./street-world-render-inputs.hot";

export { streetHorizon } from "../streaming/street-priority";

export class StreetWorld {
  shadowRevision = 0;
  lightingMaterials = false;
  shadowLightDirection?: StreetLighting["sunDirection"];
  shadowWind?: StreetLighting["plantWind"];
  shadowWindPhase?: number;
  shadowWindResponse?: StreetLighting["plantWindResponse"];
  occlusionWaveStrength = 1;
  get sectorTerrainDetail() {
    return this.webgpuPreview?.authoredTerrainDetail === true;
  }
  shadowMaterials?: Map<string, number>;
  flightTerrain = false;
  distantCanopy = false;
  readonly chunks = new Map<string, Chunk>();
  readonly outgoingTerrain = new Set<Chunk>();
  readonly installedMaterials?: StreetInstalledMaterials;
  readonly staticSpans = new StreetObjectSpans();
  readonly navigation = new Map<string, Chunk>();
  readonly cache = new Map<Chunk, Resident>();
  readonly sharedGeometry = new Map<string, SharedGeometry>();
  readonly canopyTransformMatches = new WeakMap<Chunk, WeakMap<Chunk, boolean>>();
  readonly collision = new StreetCollisionCache();
  readonly textures = this.staticSpans.base;
  readonly nativeTextureRecipes = new WeakMap<StreetTextureHandle, NativeTextureRecipe>();
  nativeReloadWanted: ReadonlySet<string> = new Set();
  nativeReloadFocus = new Map<string, number>();
  nativeEarlyReloadWanted: ReadonlySet<string> = new Set();
  nativeMeshReloadWanted: ReadonlySet<string> = new Set();
  nativeSkylineReloadWanted: ReadonlyMap<string, number> = new Map();
  readonly nativeReloads = new Map<number, NativeTextureReload>();
  readonly nativeLodHandoffInputs = new Map<StreetTextureHandle, number>();
  nearbyFoliageInputs?: Set<StreetTextureHandle>;
  yieldToVisibleQueue = false;
  readonly nativeReloadAfter = new WeakMap<StreetTextureHandle, number>();
  readonly visibleReloadOrder = new WeakMap<StreetTextureHandle, number>();
  nativeReloadSerial = 0;
  nativeReloadNextBatch = 0;
  visibleReloadNext = false;
  visibleReloadSequence = 0;
  readonly closeTextures = this.staticSpans.close;
  readonly canopyTextures = new StreetMaterialMap<string, StreetTextureHandle | null>();
  readonly canopyPending = new Set<string>();
  canopyWanted = new Set<string>();
  closeWanted = new Set<string>();
  closeGroundWanted = new Set<string>();
  closeForegroundWanted = new Set<string>();
  readonly closeRequested = new Set<string>();
  readonly detailNormals = new StreetMaterialMap<StreetTextureHandle, StreetTextureHandle>();
  readonly sectorReliefs = new Map<
    StreetTextureHandle,
    { image: StreetSectorReliefImage; packed: StreetTextureHandle; atlasIds: string[] }
  >();
  readonly alphaTextures = new WeakSet<StreetTextureHandle>();
  readonly compressedRoadHeights = new WeakSet<StreetTextureHandle>();
  readonly roadColorLuminance = new WeakMap<StreetTextureHandle, number>();
  readonly pending = new Set<string>();
  readonly foregroundRoadPending = new Set<string>();
  readonly groundTextures = new StreetMaterialMap<string, StreetTextureHandle | null>();
  readonly roadLayers?: StreetRoadLayers;
  readonly groundPending = new Set<string>();
  readonly terrainTextures = new StreetTerrainTextures();
  readonly terrainReturns?: StreetTerrainReturns;
  readonly nativeStaticTextureOwners = new WeakMap<StreetTextureHandle, Set<string>>();
  readonly materialMaskSlices = new Map<string, number | null>();
  readonly terrainTextureSizes = new Map<string, number>();
  terrainTextureBytes = 0;
  readonly terrainPending = new Set<string>();
  foregroundTerrainTextures: readonly string[] = [];
  readonly terrainMissing = new Set<string>();
  readonly terrainWeightSizes = new Map<string, number>();
  terrainWanted = new Set<string>();
  layeredMaterialWanted = new Set<string>();
  groundPlan?: TexturePlan;
  materialPlan?: TexturePlan;
  settledTextureRequests?: SettledTextureRequests;
  centerTerrainPending?: string;
  terrainPageSchedulingActive = false;
  lastTerrainPageOrder?: readonly string[];
  materialPlanCamera?: StreetStreamView;
  terrainPageOrderCamera?: StreetStreamView;
  terrainPageSubmissionWaits?: Map<string, () => void>;
  streamingDebug?: {
    tint: boolean;
    camera?: StreetStreamView;
    items: StreamingDebugItem[];
  };
  retireUnreferencedTextures = false;
  pendingTexturePlan?: {
    revision: number;
    input: Parameters<StreetWorldTextureSelectionHotMethods["prepareTextures"]>;
    view: NonNullable<StreetWorld["textureView"]>;
  };
  textureView?: {
    centerCutout?: StreetDrawSpan;
    deferredEdgeSamples?: true;
    x: number;
    y: number;
    z: number;
    yaw: number;
    pitch: number;
    aspect: number;
    roll?: number;
    pixelHeight: number | undefined;
    fov: number;
    time: number;
    readyParents: Set<Chunk>;
    cameraOcclusion?: Set<Chunk>;
  };
  // True requests a full priority update, including any outstanding movement.
  textureSelectionDirty: boolean | "camera" = false;
  readonly anisotropy: EXT_texture_filter_anisotropic | null;
  readonly groundAnisotropy: number;
  wrappingTerrainMask?: WebGLSampler;
  terrainDetailSupported?: boolean;
  readonly gpuMaterialFormats: Record<StreetBlockTexture["format"], number | undefined>;
  readonly roomGlassCompression?: number;
  readonly materialCompression: number;
  readonly roadColorCompression: number;
  readonly gpuRoadColorFormats: Record<StreetBlockTexture["format"], number | undefined>;
  oceanLevelMeters = 0;
  waterBackdropSupported?: boolean;
  waterBackdrop?: { texture: WebGLTexture; width: number; height: number };
  waveTexture?: WebGLTexture;
  waterOptics?: {
    source: StreetWaterOptics;
    scattering?: WebGLTexture;
    extinction?: WebGLTexture;
  };
  waterTileRegion?: StreetWorld["waterOptics"];
  waterMaterials?: {
    source: StreetWaterMaterials;
    bump?: WebGLTexture;
    foam?: WebGLTexture;
  };
  waterQuery?: { key: string; query: WebGLQuery };
  waterVisibility?: { key: string; visible: boolean };
  readonly waterReflection?: StreetWaterReflection;
  readonly sceneDepth?: StreetSceneDepth;
  readonly contactShadows?: StreetContactShadows;
  readonly roomTexturesSupported: boolean;
  frameSnapshot?: StreetFrameSnapshot;
  waterFrame?: { depth: WebGLTexture; draw: () => boolean };
  reflectionMaterials = 0;
  canopySampleCoverage?: boolean;
  meshBytes = 0;
  frame = 0;
  region = "";
  nextFlightRegion = -Infinity;
  lastVegetationRequest = -Infinity;
  readonly garageDeparture = new StreetGarageDeparture();
  navigationRegion = "";
  vegetationRegion = "";
  canopyView?: StreetStreamView;
  showNavigation = false;
  streamCamera?: StreetStreamView;
  streamDepthCamera?: StreetStreamView;
  streamShadowAxes?: number[][][];
  solidStreamPlan?: {
    draws: readonly StreetSolidDepthDraw[];
    owners: ReadonlySet<string>;
    width: number;
    height: number;
  };
  materialMipTargets = new StreetMaterialMap<string, number>();
  readonly materialMipAttempts = new WeakMap<StreetTextureHandle, number>();
  readonly materialMipUpgrades = new Map<string, number>();
  textureProjections?: {
    camera: StreetStreamView;
    project: ReturnType<typeof streetScreenProjector>;
    surfaces: WeakMap<Chunk, CenterSurfaceHit | null>[];
  };

  readonly focusTriangleRanges = new WeakMap<Chunk, (StreetFocusTriangleRange | undefined)[]>();
  readonly edgeFocusHits: (CenterSurfaceHit | undefined)[] = [];
  edgeFocusCursor = 0;
  focusView?: StreetStreamView;
  focusCutoutProof?: {
    plan: VisibilityPlan;
    camera: StreetStreamView;
    materials: number;
    stable: boolean;
    hits: readonly (CenterSurfaceHit | undefined)[];
  };
  visibilityPlan?: VisibilityPlan;
  visibilityPass = 0;
  opaqueOcclusion?: {
    plan: VisibilityPlan;
    camera: StreetStreamView;
    materials: number;
    width: number;
    height: number;
    hidden: Set<Chunk>;
    hiddenSpans?: ReadonlyMap<Chunk, Uint8Array>;
    solidProof?: {
      draws: readonly StreetSolidDepthDraw[];
      owners: ReadonlySet<string>;
      occludes: (bounds: Bounds) => boolean;
    };
    garageSupport?: readonly StreetSolidDepthDraw[];
    garageCovered?: boolean;
  };
  solidOcclusionFrame?: {
    camera: StreetStreamView;
    width: number;
    height: number;
  };
  garageDepthProof?: {
    camera: StreetStreamView;
    width: number;
    height: number;
    tiles: StreetDepthTiles;
    draws: readonly StreetSolidDepthDraw[];
    covered: boolean;
    occludes: (bounds: Bounds) => boolean;
    spanOccludes?: (bounds: Bounds) => boolean;
    hiddenByChunk: WeakMap<Chunk, boolean>;
    hiddenBySpan: WeakMap<Chunk, Uint8Array | null>;
    nearShadows?: {
      receiverRevision: number;
      proof: ReturnType<StreetWorld["makeGarageShadowProof"]>;
    };
  };
  garageShadowFallback = false;
  garageReceiverWorker?: Worker;
  chunkRevision = 0;
  garageReceiverBusy = false;
  garageReceiverUnavailable = false;
  readonly garageDecalGroups = new WeakMap<Chunk, Map<number, Bounds[]>>();
  garageMotionProof?: NonNullable<ReturnType<typeof prepareGarageMotionOcclusion>> & {
    hiddenByChunk: WeakMap<Chunk, boolean>;
  };
  garageMotionHiddenChunks = 0;
  readonly foliageTileCoverage = new WeakMap<
    (bounds: Bounds) => boolean,
    (bounds: Bounds) => boolean
  >();
  interiorCamera = new Map<string, InteriorCamera>();
  interiorComplete = false;
  readonly rollers = new Map<string, Chunk>();
  readonly openRollers = new Set<string>();
  readonly rollerMotion = new Map<
    string,
    {
      closed: Float32Array;
      fraction: number;
      from: number;
      to: number;
      started: number;
      duration: number;
    }
  >();
  readonly openRollerBounds = new WeakMap<Float32Array, Bounds | null>();
  attachedLodFamilies?: ReturnType<typeof buildAttachedLodFamilies>;
  occlusionReview?: StreetOcclusionReview;
  occlusionRevision = 0;
  occlusionLighting?: StreetLighting;
  readonly packedTileCells = new Map<string, PackedTileCell>();
  visibilityCells?: Map<string, VisibilityCell>;
  minimapLayers?: StreetMinimapLayers;
  readonly shadowFloorBounds = new Set<Bounds>();
  readonly visibilityFallback = new Set<Chunk>();
  visibilityOrder?: {
    chunks: Chunk[];
    masks: Map<VisibilityCell, number[]>;
    fallback: Uint32Array;
    candidates: Uint32Array;
    selected: Chunk[];
  };
  pendingBoxes = new Map<string, Pick<StreetPendingBox, "kind" | "bounds" | "archive">>();
  readingGeometry?: string;
  readingGeometryArchives = new Set<number>();
  readingTerrain: StreetPendingBox[] = [];
  terrainReadFailures = new Set<string>();
  terrainPlan: StreetPendingBox[] = [];
  readonly terrainThumbnails = new StreetTerrainThumbnails();
  legacyTerrainDraws?: Set<StreetChunk>;
  meshDebugEnabled = false;
  meshDebugFrame?: { plan: VisibilityPlan; occluded?: ReadonlySet<Chunk> };
  collectingLegacyTerrainDraws = false;
  boxBuffers?: { vao: WebGLVertexArrayObject; vertices: WebGLBuffer };
  scheduleTerrainPages = false;

  stopPipelineTiming() {
    this.terrainPageSubmissionWaits = undefined;
    this.webgpuPreview?.stopPipelineTiming();
  }

  setTerrainScheduler(enabled: boolean) {
    if (enabled === this.scheduleTerrainPages) return;
    this.scheduleTerrainPages = enabled;
    this.settledTextureRequests = undefined;
    if (!enabled) {
      this.terrainPageSchedulingActive = false;
      this.terrainPageOrderCamera = undefined;
      this.lastTerrainPageOrder = undefined;
      this.reportTerrainPageOrder?.([]);
    }
  }

  loading = true;
  error = "";

  constructor(
    readonly gl: WebGL2RenderingContext | null,
    readonly origin: readonly [number, number, number],
    public request: (point: readonly [number, number], known: string[]) => void,
    public requestTexture: SendStreetTextureRequest,
    public requestNavigation?: (point: readonly [number, number], known: string[]) => void,
    readonly karstWalk = false,
    public requestVegetation?: (
      point: readonly [number, number],
      known: string[],
      lookOnly?: true,
    ) => void,
    public reportView?: (view: StreetStreamView) => void,
    readonly oceanWaves?: StreetOceanWaves,
    readonly webgpuPreview?: StreetWebgpuPreview,
    public reportDepth?: (
      depth?: { camera: StreetStreamView; tiles: StreetDepthTiles },
      stockOnly?: true,
    ) => void,
    readonly requestFrame?: () => void,
    readonly reportTerrainPageOrder?: (pages: readonly string[]) => void,
  ) {
    if (webgpuPreview) {
      this.installedMaterials = new StreetInstalledMaterials();
      this.roadLayers = new StreetRoadLayers(this);
      if (webgpuPreview.canRetainTerrainLayers) {
        this.terrainReturns = new StreetTerrainReturns(this, webgpuPreview);
        webgpuPreview.releaseInactiveTerrain = () => this.terrainReturns?.clear();
      }
    }
    webgpuPreview?.setTextureReloadRecipe((handle) => {
      const recipe = this.nativeTextureRecipes.get(handle);
      return recipe?.kind === "color" && !recipe.ground ? recipe : undefined;
    });
    webgpuPreview?.setGeometryEvictionListener((owner) => this.invalidateOcclusionSupport(owner));
    if (gl) {
      this.waterReflection = new StreetWaterReflection(gl);
      this.sceneDepth = new StreetSceneDepth(gl);
      this.contactShadows = new StreetContactShadows(gl);
    }
    const srgbS3tc = gl?.getExtension("WEBGL_compressed_texture_s3tc_srgb");
    this.roomTexturesSupported = Boolean(
      webgpuPreview ||
      (gl && srgbS3tc && gl.getParameter(gl.MAX_TEXTURE_IMAGE_UNITS) > streetRoomCubeUnit),
    );
    this.anisotropy = gl?.getExtension("EXT_texture_filter_anisotropic") ?? null;
    this.groundAnisotropy =
      gl && this.anisotropy
        ? Math.min(8, gl.getParameter(this.anisotropy.MAX_TEXTURE_MAX_ANISOTROPY_EXT))
        : 1;
    const bptc = gl?.getExtension("EXT_texture_compression_bptc");
    this.roomGlassCompression = bptc?.COMPRESSED_SRGB_ALPHA_BPTC_UNORM_EXT;
    this.gpuMaterialFormats = {
      bc1: gl?.getExtension("WEBGL_compressed_texture_s3tc")?.COMPRESSED_RGBA_S3TC_DXT1_EXT,
      bc7: bptc?.COMPRESSED_RGBA_BPTC_UNORM_EXT,
    };
    this.materialCompression =
      (this.gpuMaterialFormats.bc1 ? compressedMaterialFormats.bc1 : 0) |
      (this.gpuMaterialFormats.bc7 ? compressedMaterialFormats.bc7 : 0);
    this.gpuRoadColorFormats = {
      bc1: srgbS3tc?.COMPRESSED_SRGB_ALPHA_S3TC_DXT1_EXT,
      bc7: this.roomGlassCompression,
    };
    this.roadColorCompression =
      (this.gpuRoadColorFormats.bc1 ? compressedRoadColorFormats.bc1 : 0) |
      (this.gpuRoadColorFormats.bc7 ? compressedRoadColorFormats.bc7 : 0);
  }

  hasOverviewGround(x: number, y: number) {
    const worldX = this.origin[0] + x,
      worldY = this.origin[1] + y;
    const base = `${Math.floor(worldX / chunkSize)},${Math.floor(worldY / chunkSize)}`;
    if (this.chunks.has(base) || this.chunks.has(`${base}:detail`)) return false;
    const tile = `overview:${Math.floor(worldX / overviewTerrainTileSize)},${Math.floor(worldY / overviewTerrainTileSize)}`;
    return this.chunks.has(tile);
  }

  readonly reprojectShadow = new WeakMap<StreetChunk, boolean>();

  readonly terrainLipShadows = new StreetTerrainLipShadows(() => {
    this.shadowRevision++;
    this.requestFrame?.();
  });

  dispose() {
    this.outgoingTerrain.clear();
    this.pendingTexturePlan = undefined;
    for (const end of this.terrainPageSubmissionWaits?.values() ?? []) end();
    this.terrainPageSubmissionWaits?.clear();
    if (this.lastTerrainPageOrder?.length) this.reportTerrainPageOrder?.([]);
    this.garageReceiverWorker?.terminate();
    this.webgpuPreview?.setGeometryEvictionListener(undefined);
    this.terrainReturns?.clear();
    if (this.terrainReturns && this.webgpuPreview)
      this.webgpuPreview.releaseInactiveTerrain = undefined;
    this.terrainLipShadows.stop();
    if (this.wrappingTerrainMask) this.gl?.deleteSampler(this.wrappingTerrainMask);
    this.occlusionReview?.dispose();
    if (this.boxBuffers) {
      this.gl?.deleteVertexArray(this.boxBuffers.vao);
      this.gl?.deleteBuffer(this.boxBuffers.vertices);
    }
    if (this.waterBackdrop) this.gl?.deleteTexture(this.waterBackdrop.texture);
    if (this.waveTexture) this.gl?.deleteTexture(this.waveTexture);
    this.deleteWaterOptics(this.waterOptics);
    this.deleteWaterOptics(this.waterTileRegion);
    if (this.waterMaterials?.bump) this.gl?.deleteTexture(this.waterMaterials.bump);
    if (this.waterMaterials?.foam) this.gl?.deleteTexture(this.waterMaterials.foam);
    if (this.waterQuery) this.gl?.deleteQuery(this.waterQuery.query);
    this.waterReflection?.dispose();
    this.oceanWaves?.dispose();
    this.sceneDepth?.dispose();
    this.contactShadows?.dispose();
    this.frameSnapshot?.dispose();
    for (const gpu of this.cache.values()) this.release(gpu);
    for (const texture of this.textures.values()) if (texture) this.deleteMaterialTexture(texture);
    for (const texture of this.closeTextures.values())
      if (texture) this.deleteMaterialTexture(texture);
    for (const texture of this.canopyTextures.values())
      if (texture) this.deleteMaterialTexture(texture);
    for (const texture of this.groundTextures.values())
      if (texture) this.deleteMaterialTexture(texture);
    for (const texture of this.terrainTextures.values())
      if (texture.webgl) this.gl?.deleteTexture(texture.webgl);
    this.webgpuPreview?.dispose();
  }
}

export interface StreetWorld
  extends
    StreetWorldFrameHotMethods,
    StreetWorldViewStreamingMethods,
    StreetWorldDebugMethods,
    StreetWorldVisibilityIndexHotMethods,
    StreetWorldSceneMethods,
    StreetWorldOcclusionHotMethods,
    StreetWorldTexturesMethods,
    StreetWorldTextureDemandHotMethods,
    StreetWorldTextureSelectionHotMethods,
    StreetWorldGeometryHotMethods,
    StreetWorldWaterHotMethods,
    StreetWorldShadowsHotMethods,
    StreetWorldNavigationHotMethods {}

installRendererMethods(
  StreetWorld.prototype,
  streetWorldFrameHot,
  streetWorldViewStreaming,
  streetWorldDebug,
  streetWorldVisibilityIndexHot,
  streetWorldScene,
  streetWorldOcclusionHot,
  streetWorldTextures,
  streetWorldTextureDemandHot,
  streetWorldTextureSelectionHot,
  streetWorldGeometryHot,
  streetWorldWaterHot,
  streetWorldShadowsHot,
  streetWorldNavigationHot,
);
