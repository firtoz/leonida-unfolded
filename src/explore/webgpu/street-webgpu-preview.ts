import { StreetBufferUpdates } from "./street-webgpu-buffer-updates.hot";
import { StreetSelectionBudget } from "./street-webgpu-selection-budget.hot";
import type { StreetOpaqueSelection } from "./street-webgpu-opaque-selection.hot";
import type { StreetCanopyCulling } from "./street-webgpu-canopy-culling.hot";
import type { StreetPlantSelection } from "./street-webgpu-plant-levels.hot";
import type { StreetSceneBundles, StreetScenePass } from "./street-webgpu-scene-bundles.hot";
import { releaseStreetScene, type StreetRetainedScene } from "./street-webgpu-retained-scene.hot";
import type { StreetPipelineVariants } from "./street-webgpu-pipeline-variants";
import { exploreMemory, type MemoryListener } from "./street-webgpu-memory";
import { GeometryAdmission } from "./street-webgpu-geometry-admission.hot";
import { ResidencyPressure } from "./street-webgpu-pressure";
import { installRendererMethods } from "../renderer-methods";
import { StreetWebgpuPipelineTimer } from "./street-webgpu-pipeline-timer";
import type { TerrainTableMaterial, TerrainTableTexture } from "./street-webgpu-terrain-table.hot";
import {
  createTerrainScatterPipeline,
  terrainIndexStorageUsage,
} from "./street-webgpu-terrain-scatter";
import { StreetTerrainIndexScatter } from "./street-webgpu-terrain-scatter.hot";
import type { StreetWebgpuTerrainInputs } from "./street-webgpu-terrain";
import type { StreetSceneDraws } from "../inspection/street-draw-chart";
import type {
  StreetTerrainIndexRange,
  StreetTerrainRoadRow,
} from "./street-webgpu-terrain-batch.hot";
import { StreetFrameInspector } from "../inspection/street-frame-inspector";
import { StreetFrameInspectorTextureReader } from "../inspection/street-frame-inspector-texture";
import { StreetWebgpuMeshMap } from "./street-webgpu-mesh-map";
import { StreetWebgpuVertexPacker } from "./street-webgpu-vertex-packing";
import {
  StreetVisibleInstances,
  type StreetInstanceMotionSample,
} from "../world/street-visible-instances";
import {
  StreetWebgpuTextureAdmission,
  StreetWebgpuTextureRecoveryLeases,
} from "./street-webgpu-texture-admission";
import type { StreetWebgpuTextureFeedback } from "./street-webgpu-texture-feedback.hot";
import { StreetWebgpuBlockUntile } from "./street-webgpu-block-untile";
import type { StreetTextureHandle } from "../materials/street-texture-handle";
import { StreetWebgpuAntialiasingPass } from "./street-webgpu-antialiasing";
import {
  streetDetailAtDistance,
  streetModelDistanceScale,
  type StreetWebgpuAntialiasing,
  type StreetWebgpuQualityOptions,
} from "./street-webgpu-quality";
import type { StreetStreamView } from "../streaming/street-priority";
import { StreetWebgpuDirectionalAmbient } from "./street-webgpu-directional-ambient";
import { StreetWebgpuContactShadows } from "./street-webgpu-contact-shadows";
import { StreetWebgpuFoliageCoverage } from "./street-webgpu-foliage-coverage";
import { StreetWebgpuFoliageRays } from "./street-webgpu-foliage-rays";
import {
  StreetWebgpuOcclusion,
  StreetWebgpuSolidDepth,
  type StreetSolidDepthDraw,
} from "./street-webgpu-occlusion";
import { StreetWebgpuCompactMip } from "./street-webgpu-compact-mip";
import { StreetWebgpuInteriorClips } from "./street-webgpu-interior";
import type { StreetWebgpuCanopyEnvironment } from "./street-webgpu-canopy";
import { StreetWebgpuWaterReflection } from "./street-webgpu-water-reflection";
import type { StreetOceanWave } from "../water/street-ocean-waves";
import type { StreetWebgpuMotionField } from "./street-webgpu-motion-field";
import { StreetWebgpuShadows } from "./street-webgpu-shadows";
import type { StreetShadowSample } from "../lighting/street-shadows";
import { StreetWebgpuSky, type StreetWebgpuSkyMotion } from "./street-webgpu-sky";
import { StreetWebgpuWater } from "./street-webgpu-water";
import { StreetWaterPackets } from "../water/street-water-packets.hot";
import { StreetOceanDrawBatch } from "../water/street-ocean-draw-batch";
import type { StreetWaterMaterials } from "../water/street-water-materials";
import type { StreetWaterOptics } from "../water/street-water-optics";
import type { StreetCloudAssets } from "../environment/street-cloud-assets";
import type { StreetLighting } from "../lighting/street-lighting";
import type { StreetChunk, StreetRoomMaterial } from "../assets/street-mesh";
import {
  type StreetWebgpuResidency,
  streetWebgpuFrameFloats,
  streetTerrainNoise,
} from "./street-webgpu-constants";
import { prepareStreetWebgpu } from "./street-webgpu-pipeline-setup";
import type { StreetWebgpuStartup } from "./street-webgpu-startup";
import type {
  OrderedMeshSurface,
  StreetFocusCutoutDraw,
  SurfacePipelines,
  BindlessOpaque,
  SkylinePipeline,
  PropVertexMode,
  SurfacePipeline,
  FoliageEdgePipeline,
  FoliageEdgePass,
} from "./street-webgpu-pipeline-types";
import {
  type StreetWebgpuInspectionMethods,
  streetWebgpuInspection,
} from "./street-webgpu-inspection";
import {
  type StreetWebgpuTextureResidencyHotMethods,
  streetWebgpuTextureResidencyHot,
} from "./street-webgpu-texture-residency.hot";
import {
  streetWebgpuCacheLimits,
  streetWebgpuFixedTextureBudget,
  type StreetWebgpuCacheLimits,
} from "./street-webgpu-cache-budget";
import { type StreetWebgpuFrameHotMethods, streetWebgpuFrameHot } from "./street-webgpu-frame.hot";
import {
  type StreetWebgpuWaterPassHotMethods,
  streetWebgpuWaterPassHot,
} from "./street-webgpu-water-pass.hot";
import {
  type StreetWebgpuShadowPassHotMethods,
  streetWebgpuShadowPassHot,
} from "./street-webgpu-shadow-pass.hot";
import {
  type StreetWebgpuGeometryHotMethods,
  streetWebgpuGeometryHot,
} from "./street-webgpu-geometry.hot";
import {
  type StreetWebgpuTerrainPassesHotMethods,
  streetWebgpuTerrainPassesHot,
} from "./street-webgpu-terrain-passes.hot";
import {
  type StreetWebgpuObjectPassHotMethods,
  streetWebgpuObjectPassHot,
} from "./street-webgpu-object-pass.hot";
import {
  type StreetWebgpuLayeredPassHotMethods,
  streetWebgpuLayeredPassHot,
} from "./street-webgpu-layered-pass.hot";
import {
  type StreetWebgpuTextureSourcesMethods,
  streetWebgpuTextureSources,
} from "./street-webgpu-texture-sources";
import type {
  OrderedMeshInput,
  OrderedMeshResident,
  OrderedMeshPage,
  LayeredTerrainBindings,
  PendingTerrainEntry,
  ResidentTerrainBatch,
  ResidentTerrainTable,
  NativeTextureInput,
  GpuGeometry,
  ResolvedOpaqueDraw,
  GpuDiffuse,
  GpuTextureSource,
  GpuDetailArray,
  SkylineAtlasInput,
  DetailedCanopyInput,
  ShadowMaskInput,
  StreetMeshDebugDraw,
} from "./street-webgpu-resources";
export type { ResolvedOpaqueDraw } from "./street-webgpu-resources";
export type { StreetMeshDebugDraw } from "./street-webgpu-resources";
export type { StreetWebgpuPropInputs } from "./street-webgpu-resources";

export type { SurfaceState } from "./street-webgpu-pipeline-types";
export { surfacesByKind } from "./street-webgpu-pipeline-types";
export type { StreetWebgpuSurface } from "./street-webgpu-pipeline-types";
export { decalBlend } from "./street-webgpu-pipeline-types";
export type { LayeredPipeline } from "./street-webgpu-pipeline-types";
export type { SkylinePipeline } from "./street-webgpu-pipeline-types";
export type { FoliageEdgePass } from "./street-webgpu-pipeline-types";
export type { FoliageEdgePipeline } from "./street-webgpu-pipeline-types";
export type { SurfacePipeline } from "./street-webgpu-pipeline-types";
export type { BindlessOpaque } from "./street-webgpu-pipeline-types";
export type { OrderedMeshSurface } from "./street-webgpu-pipeline-types";
export type { PropVertexMode } from "./street-webgpu-pipeline-types";
export type { StreetFocusCutoutDraw } from "./street-webgpu-pipeline-types";
export class StreetWebgpuPreview {
  readonly residency: StreetWebgpuCacheLimits;
  orderedSurfacePipelines?: ReadonlyMap<
    OrderedMeshSurface,
    NonNullable<StreetWebgpuPreview["terrainCellBatchPipeline"]>
  >;
  pendingOrderedMeshes?: OrderedMeshInput[];
  readonly orderedMeshCache = new Map<StreetChunk, Map<number, OrderedMeshResident>>();
  readonly orderedMeshPages = new Set<OrderedMeshPage>();
  orderedMeshTextureBytes = 0;
  orderedMeshBuilds = 0;
  terrainCellBatchPipeline?: {
    layout: GPUBindGroupLayout;
    variants: readonly GPURenderPipeline[];
  };
  unifiedTerrainPipeline?: {
    layout: GPUBindGroupLayout;
    variants: readonly GPURenderPipeline[];
  };
  readonly layeredTerrainBindings = new WeakMap<GPUBindGroup, LayeredTerrainBindings>();
  readonly terrainRoadRows = new WeakMap<GPUBindGroup, StreetTerrainRoadRow>();
  readonly layeredViewTextures = new WeakMap<GPUTextureView, GPUTexture>();
  pendingTerrain?: { draws: PendingTerrainEntry[]; allowBuild: boolean };
  terrainBatchesMayBuild = false;
  terrainCellBatch?: ResidentTerrainBatch;
  seabedBatch?: {
    meshes: readonly StreetChunk[];
    vertices: GPUBuffer;
    indices: GPUBuffer;
    indexCount: number;
    geometryBytes: number;
    frame: number;
  };
  overviewBatchPipeline?: { layout: GPUBindGroupLayout; pipeline: GPURenderPipeline };
  overviewBatch?: {
    frame: number;
    origin: readonly [number, number, number];
    blocks: Map<StreetChunk, { base: number; row: number; first?: number; mask?: number }>;
    vertices: GPUBuffer;
    tileIds: GPUBuffer;
    indices: GPUBuffer;
    indexCount: number;
    coverage: GPUBuffer;
    coverageData: ArrayBuffer;
    group: GPUBindGroup;
    vertexCount: number;
    geometryBytes: number;
    draw?: {
      meshes: readonly StreetChunk[];
      masks: readonly number[];
      ranges: readonly StreetTerrainIndexRange[];
    };
  };
  readonly terrainTableBatches = new Set<ResidentTerrainTable>();
  terrainIndexScatter?: StreetTerrainIndexScatter;
  terrainTableRebuilt = false;
  terrainTableTextureBytes = 0;
  readonly terrainTableTextures = new Map<GPUTexture, { references: number; bytes: number }>();
  terrainTableSurface?: GPUBindGroup;
  readonly ordinaryTerrainTableRows = new WeakMap<GPUTexture, Map<number, TerrainTableMaterial>>();
  readonly projectedRoadTableRows = new WeakMap<
    StreetTerrainRoadRow,
    WeakMap<GPUTexture, Map<number, TerrainTableMaterial>>
  >();
  readonly terrainTableSources = new WeakMap<GPUTextureView, TerrainTableTexture>();
  readonly terrainTableDetailSources = new WeakMap<GPUTextureView, GPUTexture>();
  terrainTablePipeline?: {
    layout: GPUBindGroupLayout;
    variants: readonly GPURenderPipeline[];
    arrayBindings: readonly number[];
  };
  retiredTerrainTextures?: GPUTexture[];
  canopyAtlasKeys: ReadonlySet<string> = new Set();
  visibleCanopyAtlasRank = new Map<string, number>();
  canopyAtlasSourceBytes = 0;
  readonly rejectedCanopySources = new WeakMap<
    NativeTextureInput,
    { sourceKey: string; bytes: number }
  >();
  canopyAtlasTextureBytes = 0;
  reclaimCanopyAtlasBytes = 0;
  readonly canopyAtlasReclaims = new Map<NativeTextureInput, { key: string; bytes: number }>();
  skyMotion?: StreetWebgpuSkyMotion;
  canopyCulling?: StreetCanopyCulling;
  plantSelection?: StreetPlantSelection;
  canopyBandIndices?: GPUBuffer;
  canopyRemapScratch = new Uint32Array(0);
  instancePreparation?: StreetVisibleInstances<GpuGeometry>;
  prepareInstancesThisFrame = false;
  garageInstancePreparation = false;
  instanceMotionSample?: StreetInstanceMotionSample;
  previousInstanceView?: { camera: StreetStreamView; time: number };
  instancePreparationWake?: () => void;
  visiblePoseRevision = 0;
  poseCopyBytes = 0;
  poseCopies = 0;
  readonly instanceDrawStats = { uploadedBytes: 0, uploads: 0, hits: 0, savedDraws: 0 };
  canopyEnvironment?: StreetWebgpuCanopyEnvironment;
  waitingCanopies?: WeakSet<StreetChunk>;
  readonly canopyParameters = new WeakMap<
    StreetChunk,
    {
      buffer: GPUBuffer;
      group: GPUBindGroup;
      values?: Float32Array;
      hasExtents: boolean;
      fadeUntil: number;
    }
  >();
  nearShadow?: StreetShadowSample;
  detailShadow?: StreetShadowSample;
  overheadOcclusion?: StreetShadowSample;
  distantShadow?: StreetShadowSample;
  readonly geometry = new Map<StreetChunk, GpuGeometry>();
  geometrySequence?: number;
  staticSpanQualityRevision = 0;
  staticSpanCapture?: {
    mesh: StreetChunk;
    missingNormal?: StreetTextureHandle;
    draw?: ResolvedOpaqueDraw;
  };
  readonly oceanDrawBatch = new StreetOceanDrawBatch();
  readonly waterPackets = new StreetWaterPackets();
  readonly textures = new Map<NativeTextureInput, GpuDiffuse>();
  textureSequence?: number;
  // A later source or eviction may invalidate a touch earlier in this frame.
  textureInputChangeFrame = 0;
  textureFeedback?: StreetWebgpuTextureFeedback;
  readonly textureAdmission?: StreetWebgpuTextureAdmission<NativeTextureInput, GpuDiffuse>;
  readonly textureRecoveryLeases = new StreetWebgpuTextureRecoveryLeases<
    StreetTextureHandle,
    GpuTextureSource
  >();
  readonly ordinaryTextureDraws = new WeakSet<StreetTextureHandle>();
  memoryListener?: MemoryListener;
  nextMemorySample = 0;
  readonly pressure = new ResidencyPressure();
  readonly geometryAdmission: GeometryAdmission;
  textureAdmissionWake?: () => void;
  textureReloadRecipe?: (handle: StreetTextureHandle) => object | undefined;
  geometryEvictionListener?: (owner: string) => void;
  readonly detailArrays = new Map<string, GpuDetailArray>();
  readonly parallaxControlViews = new WeakMap<GPUTexture, GPUTextureView>();
  readonly detailIds = new WeakMap<StreetTextureHandle, number>();
  nextDetailId = 0;
  geometryBytes = 0;
  placedDecalGeometryBytes = 0;
  placedDecalSources: ReadonlySet<string> = new Set();
  textureBytes = 0;
  readonly textureSources = new Map<NativeTextureInput, GpuTextureSource>();
  readonly skylineAtlasInputs = new Map<StreetTextureHandle, SkylineAtlasInput>();
  readonly missingSkylineAtlasInputs = new Set<StreetTextureHandle>();
  readonly detailedCanopyInputs = new WeakMap<StreetTextureHandle, DetailedCanopyInput>();
  readonly missingDetailedCanopyInputs = new Set<StreetTextureHandle>();
  skylineAtlasKeys: ReadonlyMap<string, number> = new Map();
  skylineAtlasSourceBytes = 0;
  skylineAtlasTextureBytes = 0;
  reclaimSkylineAtlasBytes = 0;
  readonly shadowMaskInputs = new Map<StreetTextureHandle, ShadowMaskInput>();
  nearShadowMasks: ReadonlySet<StreetTextureHandle> = new Set();
  nearCanopyShadows: ReadonlySet<StreetTextureHandle> = new Set();
  packedCanopyWanted = new Set<StreetTextureHandle>();
  packedCanopyWantedBytes = 0;
  packedCanopyBytes = 0;
  packedCanopyUniform?: GPUBuffer;
  readonly packedCanopyCosts = new WeakMap<StreetTextureHandle, number>();
  readonly packedCanopies = new Map<
    StreetTextureHandle,
    { texture: GPUTexture; group: GPUBindGroup; bytes: number }
  >();
  distantCanopyShadows: ReadonlySet<StreetTextureHandle> = new Set();
  distantShadowMasks: ReadonlySet<StreetTextureHandle> = new Set();
  shadowMaskSourceBytes = 0;
  shadowMaskTextureBytes = 0;
  reclaimShadowMaskBytes = 0;
  shadowMaskDeferred = false;
  drawingShadowGeometry = false;
  shadowGeometryReclaimPending = false;
  shadowGeometryUploadDeferred = false;
  shadowRetry = false;
  readonly missingShadowTextures = new WeakSet<NativeTextureInput>();
  textureSourceBytes = 0;
  surfaceSourceKeys: ReadonlySet<string> = new Set();
  compactMaterialSides: ReadonlyMap<string, number> = new Map();
  coarsePropKeys: ReadonlySet<string> = new Set();
  coarsePropBytes = 0;
  earlySurfaceSourceKeys: ReadonlySet<string> = new Set();
  foregroundSourceKeys: ReadonlySet<string> = new Set();
  foregroundTerrainPages: readonly StreetTextureHandle[] = [];
  foregroundTerrainPage?: StreetTextureHandle;
  groundSourceKeys: ReadonlySet<string> = new Set();
  meshSourceKeys: ReadonlySet<string> = new Set();
  frame = 0;
  framesInFlight = 0;
  wakeFrame?: () => void;
  worldOrigin: readonly [number, number, number] = [0, 0, 0];
  readonly atlasIndices = new Map<StreetChunk, number>();
  atlasOrigins?: GPUBuffer;
  atlasData = new Float32Array(0);
  cameraGroup?: GPUBindGroup;
  readonly interiorClips: StreetWebgpuInteriorClips;
  readonly cameraGroups: GPUBindGroup[] = [];
  foliageRayMask?: GPUTexture;
  foliageRayMaskView?: GPUTextureView;
  foliageRayViewKey?: string;
  foliageRaySampleKey?: string;
  foliageRaySampleApplied = false;
  foliageRayWarmup = false;
  portalIndex = 0;
  boundPortalIndex = 0;
  geometryUploadBytes = 0;
  initialSceneReady = false;
  textureUploadBytes = 0;
  deferredUpload = false;
  reclaimGeometryBytes = 0;
  sceneDraws?: StreetSceneDraws;
  onSceneDraws?: (counts: Readonly<StreetSceneDraws>) => void;
  terrainDebugDraws?: { encoding: Set<StreetChunk>; submitted: Set<StreetChunk> };
  meshMap?: StreetWebgpuMeshMap;
  meshDebugDraws?: {
    encoding: Map<StreetChunk, StreetMeshDebugDraw[]>;
    submitted: Map<StreetChunk, StreetMeshDebugDraw[]>;
  };
  reclaimTextureBytes = 0;
  reclaimReloadedTextureBytes = 0;
  reclaimForegroundTextureBytes = 0;
  // An urgent replacement retired a color used in this submitted frame.
  objectTextureReclaimFrame?: number;
  pendingPriorityTextures = new Set<NativeTextureInput>();
  readonly missingTextureInputs = new Set<StreetTextureHandle>();
  readonly missingVisibleColorInputs = new Set<StreetTextureHandle>();
  readonly reloadedTextureInputs = new WeakSet<NativeTextureInput>();
  residentEarlyTextures = new Set<NativeTextureInput>();
  depth?: GPUTexture;
  depthView?: GPUTextureView;
  opaqueOcclusion!: StreetWebgpuOcclusion;
  recordFocusCutout?: (mesh: StreetChunk, draw: StreetFocusCutoutDraw) => void;
  solidOcclusion?: { sampler: StreetWebgpuOcclusion; target: StreetWebgpuSolidDepth };
  solidFrame?: {
    eye: [number, number, number];
    draws: StreetSolidDepthDraw[];
    nearby: WeakMap<StreetChunk, boolean>;
    shell?: readonly StreetChunk[];
  };
  waterFrame?: {
    color: GPUTexture;
    camera: StreetStreamView;
    lighting?: StreetLighting;
    shadowGroup?: GPUBindGroup;
  };
  waterTime = 0;
  drewWater = false;
  encoder?: GPUCommandEncoder;
  mipEncoder?: GPUCommandEncoder;
  sceneBundles?: StreetSceneBundles;
  // Transfer tickets can outlive a change in motion preference. Keep their
  // upload mode fixed, but only defer scene work while frames are scheduled.
  interactiveWorker = false;
  pacedWorker = false;
  readonly selectionBudget = new StreetSelectionBudget();
  streamedPipelines?: StreetPipelineVariants;
  retainedScene?: StreetRetainedScene;
  overlayBundles?: StreetSceneBundles;
  historyBundles?: StreetSceneBundles;
  opaqueSelection?: StreetOpaqueSelection;
  requestedOpaqueSelection = false;
  pass?: StreetScenePass;
  pipeline?: GPURenderPipeline;
  boundGeometry?: GpuGeometry;
  auxiliaryVertexPass?: StreetScenePass;
  readonly auxiliaryVertexBuffers: GPUBuffer[] = [];
  roadGroup?: GPUBindGroup;
  readonly layeredMaterials = new WeakMap<
    object,
    {
      views: GPUTextureView[];
      mode: string;
      tintSampler: GPUSampler;
      maskSampler: GPUSampler;
      surfaceSampler: GPUSampler;
      terrainNormal?: GPUTextureView;
      controlView?: GPUTextureView;
      terrainLodDiffuse?: { primary: GpuDiffuse; secondary: GpuDiffuse };
      terrain?: {
        inputs: StreetWebgpuTerrainInputs;
        sources: { handle: StreetTextureHandle; diffuse: GpuDiffuse }[];
        control?: GpuDiffuse;
        checkedFrame: number;
      };
      group: GPUBindGroup;
    }[]
  >();
  materialFadeUntil = 0;
  readonly roomMaterials = new WeakMap<
    StreetRoomMaterial,
    {
      views: GPUTextureView[];
      projection: boolean;
      glass: boolean;
      base: boolean;
      light: boolean;
      arrival: Float32Array;
      group: GPUBindGroup;
    }
  >();
  diffuse?: GPUBindGroup;
  stencilReference?: number;
  bridgeCoverage?: ReadonlyMap<StreetChunk, number>;
  readonly cameraUpdates = new StreetBufferUpdates();
  readonly atlasUpdates = new StreetBufferUpdates();
  readonly frameUniform = new Float32Array(streetWebgpuFrameFloats);
  ready = false;
  disposed = false;
  quality: StreetWebgpuQualityOptions = {};
  readonly colorMipMaterials = new WeakMap<GpuDiffuse, Map<number, GpuDiffuse>>();
  readonly distanceMipSelections = new WeakMap<StreetChunk, { frame: number; mip: number }>();
  inspection?: StreetFrameInspector;
  inspectionImageReaders?: ((value: Blob | null) => void)[];
  inspectionReader?: StreetFrameInspectorTextureReader;
  readonly maskedPaletteGroups = new WeakMap<GPUTextureView, GPUBindGroup>();
  inspectionDescriptors?: WeakMap<GPURenderPipeline, GPURenderPipelineDescriptor>;
  readonly inspectionLayers = new WeakMap<GPUBindGroup, readonly GPUTexture[]>();

  antialiasingPass!: StreetWebgpuAntialiasingPass;
  workerFrameListener?: (time: number) => void;
  antialiasingFrame?: {
    destination: GPUTexture;
    mode: Exclude<StreetWebgpuAntialiasing, "off">;
  };

  private constructor(
    readonly canvas: HTMLCanvasElement | OffscreenCanvas,
    readonly context: GPUCanvasContext,
    readonly device: GPUDevice,
    readonly camera: GPUBuffer,
    readonly cameraLayout: GPUBindGroupLayout,
    readonly foliageCoverage: StreetWebgpuFoliageCoverage | undefined,
    readonly directionalAmbient: StreetWebgpuDirectionalAmbient | undefined,
    readonly textureLayout: GPUBindGroupLayout,
    readonly propTextureLayout: GPUBindGroupLayout,
    readonly propPaletteLayout: GPUBindGroupLayout,
    readonly maskedPaletteLayout: GPUBindGroupLayout,
    readonly sampler: GPUSampler,
    readonly clampSampler: GPUSampler,
    readonly roadSurfaceSampler: GPUSampler,
    readonly vegetationColorSampler: GPUSampler,
    readonly hasDiffuse: GPUBuffer,
    readonly redShadowMask: GPUBuffer | undefined,
    readonly pipelines: SurfacePipelines,
    readonly bindless: BindlessOpaque | undefined,
    readonly skylinePipeline: SkylinePipeline,
    readonly bridgeCoveragePipeline: (
      base: GPURenderPipeline,
      mask: number,
    ) => GPURenderPipeline | undefined,
    readonly propPipelines: ReadonlyMap<PropVertexMode, SurfacePipeline[]>,
    readonly foliageEdgePipeline: FoliageEdgePipeline,
    readonly rigidDecalPipelines: SurfacePipelines,
    readonly roadPipelines: SurfacePipelines,
    readonly terrainPipelines: SurfacePipelines,
    readonly staticPipelines: SurfacePipelines,
    readonly layeredDecalPipelines: SurfacePipelines,
    readonly compactDecalPipelines: SurfacePipelines,
    readonly placedLayeredDecals: ReadonlyMap<"rigid" | "affine", SurfacePipelines>,
    readonly roadLayout: GPUBindGroupLayout,
    readonly supportsTerrainSurfaceNormal: boolean,
    readonly supportsTerrainParallaxDetail: boolean,
    readonly roomPipelines: SurfacePipelines,
    readonly roomLayout: GPUBindGroupLayout,
    readonly mipPipelines: ReadonlyMap<GPUTextureFormat, GPURenderPipeline>,
    readonly mipSampler: GPUSampler,
    readonly compactMip: StreetWebgpuCompactMip,
    readonly blockUntile: StreetWebgpuBlockUntile,
    readonly vertexPacker: StreetWebgpuVertexPacker,
    readonly fallback: GpuDiffuse,
    readonly emptyDetailArray: GPUTextureView,
    readonly canopyPipeline: GPURenderPipeline,
    readonly canopyLayout: GPUBindGroupLayout,
    readonly canopyRemap:
      | { layout: GPUBindGroupLayout; pipeline: GPURenderPipeline; cull?: GPUComputePipeline }
      | undefined,
    readonly shadows: StreetWebgpuShadows | undefined,
    readonly supportsLocalShadowDetail: boolean,
    readonly supportsOverheadOcclusion: boolean,
    readonly supportsDirectFoliageRays: boolean,
    readonly motionField: StreetWebgpuMotionField,
    readonly terrainNoise: GPUBuffer,
    readonly sky: StreetWebgpuSky,
    readonly water: StreetWebgpuWater,
    readonly waterReflection: StreetWebgpuWaterReflection,
    readonly contactShadows: StreetWebgpuContactShadows,
    readonly foliageRays: StreetWebgpuFoliageRays | undefined,
    readonly portalPipeline: (base: GPURenderPipeline) => GPURenderPipeline | undefined,
    setting: StreetWebgpuResidency,
    readonly onError: (message: string) => void,
    readonly plantLevelPipeline?: GPUComputePipeline,
  ) {
    this.residency = streetWebgpuCacheLimits(setting, this, exploreMemory(device));
    if (setting === "uncapped" || typeof setting !== "string") this.geometrySequence = 0;
    this.geometryAdmission = new GeometryAdmission(
      device,
      (bytes) => this.pressure.recover(this, bytes),
      () => this.textureAdmissionWake?.(),
      (error) => this.fail(String(error)),
    );
    this.interiorClips = new StreetWebgpuInteriorClips(device);
    // Finite presets retain their existing synchronous admission accounting.
    if (setting === "uncapped" || typeof setting !== "string") {
      this.textureSequence = 0;
      this.textureAdmission = new StreetWebgpuTextureAdmission(
        device,
        (bytes) => this.pressure.recover(this, bytes),
        () => this.textureAdmissionWake?.(),
        (error) =>
          this.fail(
            error && typeof error === "object" && "message" in error
              ? String(error.message)
              : String(error),
          ),
        (key) => this.pressure.deferred.set(key, this.frame),
      );
    }
    device.addEventListener("uncapturederror", (event) => {
      event.preventDefault();
      this.fail(event.error.message);
    });
    void device.lost.then((info) => this.fail(info.message || "The WebGPU device was lost."));
  }

  static async requestCompatibleAdapter() {
    const adapter = await navigator.gpu?.requestAdapter({ powerPreference: "high-performance" });
    if (!adapter || adapter.info.isFallbackAdapter)
      throw Error("A hardware WebGPU adapter is unavailable.");
    if (!adapter.features.has("texture-compression-bc"))
      throw Error("The WebGPU adapter lacks BC texture compression.");
    if (!adapter.features.has("depth32float-stencil8"))
      throw Error("The WebGPU adapter lacks a float depth buffer with stencil.");
    return adapter;
  }

  static async create(
    canvas: HTMLCanvasElement | OffscreenCanvas,
    onError: (message: string) => void,
    residency: StreetWebgpuResidency,
    adapter: GPUAdapter,
    enableBindless: boolean,
    quality?: StreetWebgpuQualityOptions,
    onStartup?: (progress: StreetWebgpuStartup) => void,
    onPipelineReady?: () => void,
  ) {
    const resources = await prepareStreetWebgpu(
      canvas,
      onError,
      residency,
      adapter,
      enableBindless,
      quality,
      onStartup,
      onPipelineReady,
    );
    try {
      onStartup?.({ label: "Finalizing the renderer" });
      const preview = new StreetWebgpuPreview(...resources.constructorArgs);
      preview.streamedPipelines = resources.streamed;
      preview.antialiasingPass = resources.antialiasingPass;
      preview.opaqueOcclusion = resources.opaqueOcclusion;
      preview.inspectionDescriptors = resources.descriptors;
      preview.terrainTablePipeline = resources.terrainTablePipeline;
      if (preview.terrainTablePipeline && terrainIndexStorageUsage()) {
        const pipeline = await createTerrainScatterPipeline(preview.device).catch(() => undefined);
        if (pipeline)
          preview.terrainIndexScatter = new StreetTerrainIndexScatter(preview.device, pipeline);
      }
      preview.overviewBatchPipeline = resources.overviewBatchPipeline;
      preview.terrainCellBatchPipeline = resources.terrainCellBatchPipeline;
      preview.orderedSurfacePipelines = resources.orderedSurfacePipelines;
      preview.unifiedTerrainPipeline = resources.unifiedTerrainPipeline;
      if (import.meta.hot && resources.live)
        resources.live.onCommit = () => {
          if (preview.disposed) return;
          releaseStreetScene(preview);
          preview.sceneBundles = preview.overlayBundles = preview.historyBundles = undefined;
          preview.pipeline = undefined;
          preview.antialiasingPass.temporal?.camera.reset();
          preview.invalidateWaterReflection();
          preview.textureAdmissionWake?.();
        };
      preview.setLiveQuality(quality ?? {});
      return preview;
    } catch (error) {
      return resources.fail(error);
    }
  }

  setLiveQuality(quality: StreetWebgpuQualityOptions) {
    releaseStreetScene(this);
    this.staticSpanQualityRevision++;
    this.quality = quality;
    this.directionalAmbient?.setOcclusion(
      quality.directionalAmbientOcclusion === true,
      quality.directionalGroundOcclusion === true,
    );
    this.sky.setAtmosphereQuality(
      quality.highContrastClouds === true,
      quality.fullSkyScattering === true,
    );
  }

  get meshLodScale() {
    return streetModelDistanceScale[this.quality.meshLod ?? "standard"];
  }

  get foliageLodScale() {
    return streetModelDistanceScale[this.quality.foliageLod ?? "standard"];
  }

  get distanceQuality() {
    return this.quality.distanceQuality;
  }

  modelLodScaleAt(distanceSquared: number, foliage = false) {
    const bands = this.distanceQuality;
    const maximum = (foliage ? this.quality.foliageLod : this.quality.meshLod) ?? "standard";
    return bands
      ? streetModelDistanceScale[streetDetailAtDistance(distanceSquared, bands, maximum)]
      : streetModelDistanceScale[maximum];
  }

  get decalsEnabled() {
    return this.quality.decals !== false;
  }

  get authoredTerrainDetail() {
    return (
      this.quality.authoredTerrainDetail === true ||
      (this.quality.meshLod === "high" &&
        this.quality.textureQuality === "high" &&
        !this.quality.distanceQuality)
    );
  }

  get usesFoliageShadowHandoff() {
    return this.quality.foliageShadowHandoff === true;
  }

  get usesGrassCoverageGain() {
    return this.quality.stableGrassCoverage === true || this.quality.softFoliageEdges === true;
  }

  get authoredPavementDetail() {
    return this.quality.authoredPavementDetail === true;
  }

  get authoredGroundNormals() {
    return this.quality.authoredGroundNormals === true;
  }

  get authoredPropMaterials() {
    return this.quality.authoredPropMaterials === true;
  }

  get authoredBridgeMaterials() {
    return this.quality.authoredBridgeMaterials === true;
  }

  get preciseBridgeCoverage() {
    return this.quality.preciseBridgeCoverage === true;
  }

  setBridgeCoverage(coverage: ReadonlyMap<StreetChunk, number> | undefined) {
    this.bridgeCoverage = coverage;
  }

  get authoredTreeNormals() {
    return this.quality.authoredTreeNormals === true;
  }

  releaseInactiveTerrain?: () => void;

  get canRetainTerrainLayers() {
    return (
      this.acceptsStreamingSources &&
      this.flexibleTextureBudget &&
      !this.pressure.failures &&
      !this.pressure.recovery &&
      !this.reclaimGeometryBytes &&
      !this.reclaimTextureBytes
    );
  }

  inactiveTerrainAllocation(id: string, handle: StreetTextureHandle) {
    const allocation = this.textures.get(handle);
    if (
      allocation?.sourceKey === id &&
      !allocation.coarseProp &&
      !allocation.retired &&
      !this.textureAdmission?.pending(handle) &&
      !this.pendingPriorityTextures.has(handle) &&
      !this.residentEarlyTextures.has(handle) &&
      !this.reloadedTextureInputs.has(handle) &&
      !this.missingTextureInputs.has(handle) &&
      !this.missingVisibleColorInputs.has(handle) &&
      !this.shadowMaskInputs.has(handle) &&
      !this.detailIds.has(handle)
    )
      return allocation;
  }

  private get flexibleTextureBudget() {
    // After an allocation failure, stay within the learned working set.
    return !streetWebgpuFixedTextureBudget(this.residency) && !Number.isFinite(this.pressure.limit);
  }

  get recoverAllNearbyPlantMaps() {
    return this.authoredTreeNormals && this.flexibleTextureBudget;
  }

  get canRecoverVisiblePlantColor() {
    // The new limit is unknown while an allocation failure is being handled.
    return !this.pressure.recovery && this.flexibleTextureBudget;
  }

  get usesFoliageCoverage() {
    return this.quality.foliageCoverage === true;
  }

  pipelineTimer?: StreetWebgpuPipelineTimer;

  stopPipelineTiming() {
    this.pipelineTimer?.dispose();
    this.pipelineTimer = undefined;
  }

  updateFoliageCoverage(
    mesh: StreetChunk,
    bounds: readonly [number, number, number, number, number, number],
  ) {
    if (this.usesFoliageCoverage) this.foliageCoverage?.install(mesh, bounds);
  }

  removeFoliageCoverage(id: string) {
    this.foliageCoverage?.remove(id);
  }

  get acceptsShadows() {
    return Boolean(this.shadows) && !this.disposed;
  }
  get maxTextureDimension2D() {
    return this.device.limits.maxTextureDimension2D;
  }

  private noiseSource?: Uint8Array<ArrayBuffer>;
  setTerrainNoise(source: Uint8Array<ArrayBuffer>) {
    if (
      this.disposed ||
      this.noiseSource === source ||
      source.byteLength !== streetTerrainNoise.bytes
    )
      return false;
    this.device.queue.writeBuffer(this.terrainNoise, 0, source);
    this.noiseSource = source;
    return true;
  }
  setPlantMotion(source: Uint8Array<ArrayBuffer>) {
    return !this.disposed && this.motionField.upload(source);
  }
  setCloudNoise(noise: Uint8Array<ArrayBuffer>) {
    return !this.disposed && this.sky.setCloudNoise(noise);
  }
  setNativeClouds(assets: StreetCloudAssets) {
    return !this.disposed && this.sky.setNativeClouds(assets);
  }
  setSkyMotion(motion: StreetWebgpuSkyMotion) {
    this.skyMotion = motion;
  }

  get hasNativeWaterFrame() {
    return this.drewWater && !this.disposed;
  }

  setWaterMaterials(source: StreetWaterMaterials) {
    return !this.disposed && this.water.setMaterials(source);
  }
  setWaterOptics(source?: StreetWaterOptics, tile = false) {
    return !this.disposed && this.water.setOptics(source, tile);
  }
  setWaterTime(time: number) {
    this.waterTime = time;
  }

  async prepareOcean() {
    return !this.disposed && this.water.prepareOcean();
  }
  uploadOceanPhase(slot: 0 | 1, wave: StreetOceanWave) {
    if (!this.disposed) this.water.uploadOceanPhase(slot, wave);
  }

  get filtersInspectedScene() {
    return this.inspection?.filtersScene ?? false;
  }

  submittedSolidOccluders() {
    return this.solidFrame?.draws ?? [];
  }

  retainsSolidGeometry(
    draws: readonly StreetSolidDepthDraw[],
    meshForOwner: (owner: string) => StreetChunk | undefined,
  ) {
    let owner: string | undefined;
    let resident: GpuGeometry | undefined;
    for (const draw of draws) {
      if (owner !== draw.owner) {
        owner = draw.owner;
        const mesh = meshForOwner(owner);
        resident = mesh && this.geometry.get(mesh);
      }
      if (!resident || resident.vertices !== draw.vertices || resident.indices !== draw.indices)
        return false;
    }
    return true;
  }

  retainsGarageShell(shell: readonly StreetChunk[], draws: readonly StreetSolidDepthDraw[]) {
    let retained = 0;
    for (const mesh of shell) {
      const geometry = this.geometry.get(mesh);
      if (!geometry) return false;
      let owner = false;
      for (const draw of draws) {
        if (draw.owner !== mesh.id) continue;
        if (draw.vertices !== geometry.vertices || draw.indices !== geometry.indices) return false;
        owner = true;
        retained++;
      }
      if (!owner) return false;
    }
    return retained === draws.length && retained > 0;
  }

  readonly foliageEdgeDraws: {
    distance: number;
    paint: (pass: FoliageEdgePass) => void;
  }[] = [];

  fail(message: string) {
    if (this.disposed) return;
    this.dispose();
    this.onError(message);
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.streamedPipelines?.dispose();
    releaseStreetScene(this);
    this.overlayBundles = this.historyBundles = undefined;
    this.releaseInactiveTerrain?.();
    this.releaseInactiveTerrain = undefined;
    this.stopPipelineTiming();
    this.inspection?.clear();
    for (const resolve of this.inspectionImageReaders ?? []) resolve(null);
    this.inspectionImageReaders = undefined;
    this.inspectionReader?.dispose();
    if ("remove" in this.canvas) this.canvas.remove();
    this.wakeFrame = undefined;
    this.textureAdmissionWake = undefined;
    this.instancePreparationWake = undefined;
    this.instancePreparation?.dispose();
    this.textureReloadRecipe = undefined;
    this.geometryEvictionListener = undefined;
    this.textureFeedback?.dispose();
    this.textureAdmission?.dispose();
    this.textureRecoveryLeases.clear();
    this.waterFrame = undefined;
    this.antialiasingFrame = undefined;
    this.water.disposeOcean();
    this.waterReflection.dispose();
    this.antialiasingPass?.releaseTarget();
    this.context.unconfigure();
    this.meshMap?.dispose();
    this.compactMip.releaseSubmitted();
    this.geometryAdmission.dispose();
    this.opaqueSelection?.dispose();
    this.contactShadows.ground?.dispose();
    this.canopyCulling?.dispose();
    this.plantSelection?.dispose();
    this.shadows?.selection?.dispose();
    this.shadows?.lipSelection?.dispose();
    this.vertexPacker.dispose();
    this.sky.releaseSkyFields();
    this.solidOcclusion?.target.dispose();
    this.blockUntile.dispose();
    this.bindless?.textures.dispose();
    this.motionField.dispose();
    this.noiseSource = undefined;
    this.terrainNoise.destroy();
    this.foliageCoverage?.dispose();
    for (const batch of this.terrainTableBatches) this.releaseTerrainTable(batch);
    this.terrainIndexScatter?.dispose();
    this.releaseTerrainCellBatch();
    this.pendingTerrain = undefined;
    this.pendingOrderedMeshes = undefined;
    this.releaseOrderedMeshBatches();
    this.releaseSeabedBatch();
    this.releaseOverviewBatch();
    this.device.destroy();
    this.retiredTerrainTextures = undefined;
    this.geometry.clear();
    this.textures.clear();
    this.detailArrays.clear();
    this.pendingPriorityTextures.clear();
    this.textureSources.clear();
    this.atlasIndices.clear();
    this.residentEarlyTextures.clear();
    this.missingTextureInputs.clear();
    this.missingVisibleColorInputs.clear();
    this.skylineAtlasInputs.clear();
    this.missingSkylineAtlasInputs.clear();
    this.missingDetailedCanopyInputs.clear();
    this.shadowMaskInputs.clear();
    this.nearShadowMasks = new Set();
    this.distantShadowMasks = new Set();
    this.nearCanopyShadows = new Set();
    this.distantCanopyShadows = new Set();
    this.packedCanopies.clear();
    this.packedCanopyWanted = new Set();
    this.packedCanopyWantedBytes = 0;
    this.packedCanopyBytes = 0;
    this.textureSourceBytes = 0;
    this.textureBytes = 0;
    this.encoder = undefined;
    this.mipEncoder = undefined;
    this.sceneBundles = undefined;
    this.pass = undefined;
    this.auxiliaryVertexPass = undefined;
    this.auxiliaryVertexBuffers.length = 0;
  }
}

export interface StreetWebgpuPreview
  extends
    StreetWebgpuInspectionMethods,
    StreetWebgpuTextureResidencyHotMethods,
    StreetWebgpuFrameHotMethods,
    StreetWebgpuWaterPassHotMethods,
    StreetWebgpuShadowPassHotMethods,
    StreetWebgpuGeometryHotMethods,
    StreetWebgpuTerrainPassesHotMethods,
    StreetWebgpuObjectPassHotMethods,
    StreetWebgpuLayeredPassHotMethods,
    StreetWebgpuTextureSourcesMethods {}

installRendererMethods(
  StreetWebgpuPreview.prototype,
  streetWebgpuInspection,
  streetWebgpuTextureResidencyHot,
  streetWebgpuFrameHot,
  streetWebgpuWaterPassHot,
  streetWebgpuShadowPassHot,
  streetWebgpuGeometryHot,
  streetWebgpuTerrainPassesHot,
  streetWebgpuObjectPassHot,
  streetWebgpuLayeredPassHot,
  streetWebgpuTextureSources,
);
