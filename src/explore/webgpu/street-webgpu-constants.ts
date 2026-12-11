import { streetSkyIrradiance, streetSolarTransmittance } from "../environment/street-sky-constants";
export const streetWebgpuRendererParameter = "exploreRenderer";
export const streetWebgpuRendererValue = "webgpu";
export const streetWebgpuWorkerRendererValue = "webgpu-worker";
export const streetWebglRendererValue = "webgl";
export const streetAutoRendererValue = "auto";
export type StreetRendererPreference =
  | typeof streetWebgpuRendererValue
  | typeof streetWebgpuWorkerRendererValue
  | typeof streetWebglRendererValue
  | typeof streetAutoRendererValue;
export function isStreetRendererPreference(
  value: string | null,
): value is StreetRendererPreference {
  return (
    value === streetAutoRendererValue ||
    value === streetWebgpuRendererValue ||
    value === streetWebgpuWorkerRendererValue ||
    value === streetWebglRendererValue
  );
}
export const streetWebgpuResidencyParameter = "webgpuResidency";
export const streetWebgpuWorkerParameter = "webgpuWorker";
export const streetWebgpuResidency = {
  standard: { geometryBytes: 128 * 1024 * 1024, textureBytes: 192 * 1024 * 1024 },
  extended: { geometryBytes: 192 * 1024 * 1024, textureBytes: 320 * 1024 * 1024 },
  high: { geometryBytes: 320 * 1024 * 1024, textureBytes: 640 * 1024 * 1024 },
  uncapped: { geometryBytes: Infinity, textureBytes: Infinity },
} as const;
export type StreetWebgpuResidency = keyof typeof streetWebgpuResidency;
export const streetWebgpuDefaultResidency: StreetWebgpuResidency = "uncapped";
export function isStreetWebgpuResidency(value: string | null): value is StreetWebgpuResidency {
  return value !== null && Object.hasOwn(streetWebgpuResidency, value);
}
export const streetWebgpuGeometryUploadBytesPerFrame = 16 * 1024 * 1024;
export const streetWebgpuPlacedDecalGeometryHeadroomBytes = 8 * 1024 * 1024;
export const streetWebgpuMaxFramesInFlight = 2;
// Allow two 60 Hz refresh intervals before waking a stalled worker callback.
export const streetWebgpuWorkerFrameWakeMilliseconds = 1000 / 30;
export const streetWebgpuInstancePreparation = {
  maximumInputBytesPerBatch: 256 * 1024,
  movingInputBytesPerBatch: 64 * 1024,
  workerSourceCacheBytes: 4 * 1024 * 1024,
  workerSourceCacheEntries: 512,
  minimumMovingRangeFrames: 3,
  movingRangeStabilityMilliseconds: 120,
  jobsPerBatch: 24,
  maximumRangesPerJob: 64,
  maximumSampleMilliseconds: 250,
  maximumSpeedMetersPerSecond: 4,
  maximumTurnRadiansPerSecond: Math.PI / 3,
} as const;
export const streetWebgpuTextureReturnHeadroomBytes = 4 * 1024 * 1024;
export const streetWebgpuTextureReturnReclaimBytes = 2 * 1024 * 1024;
export const streetWebgpuNearRoadDecalMaskGroups = 2;
export const streetWebgpuVisibleRoadDecalGroups = 4;
export const streetWebgpuStaticLayerRetentionMeters = 32;
export const streetWebgpuTextureSourceBudgetBytes = 96 * 1024 * 1024;
export const streetWebgpuTextureUploadBytesPerFrame = 8 * 1024 * 1024;
export const streetWebgpuTextureAdmission = {
  texturesPerBatch: 4,
  concurrentBatches: 2,
  maximumDirectTextureBytes: 512 * 1024,
} as const;
export const streetWebgpuTextureReloadSlots = 2;
export const streetWebgpuTextureReloadRetryMs = 1200;
export const streetWebgpuTextureReloadIntervalMs = 100;
export const streetWebgpuEarlyUncompressedSurfaceBytes = 1 * 1024 * 1024;
export const streetWebgpuForegroundTextureHeadroomBytes = 2 * 1024 * 1024;
export const streetWebgpuDepthFormat = "depth24plus-stencil8";
export const streetWebgpuVertexLayout = {
  strideBytes: 36,
  pointOffsetBytes: 0,
  uvOffsetBytes: 16,
  normalOffsetBytes: 24,
  tintOffsetBytes: 32,
} as const;
export const streetWebgpuFrameAirExtinctionWord = 60;
export const streetWebgpuFrameSunTransmittanceWord = streetWebgpuFrameAirExtinctionWord + 4;
export const streetWebgpuFrameSkyIrradianceWord =
  streetWebgpuFrameSunTransmittanceWord + 4 * streetSolarTransmittance.entries;
export const streetWebgpuFrameFloats = streetWebgpuFrameSkyIrradianceWord + 4;
export const streetWebgpuFrameGpuFloats =
  streetWebgpuFrameFloats + 8 * streetSkyIrradiance.coefficients;
export const streetWebgpuFrameQuality = {
  word: 50,
  foliageCoverage: 1 << 0,
  softContact: 1 << 1,
  depthContact: 1 << 2,
  directFoliageRaysWord: 51,
} as const;
export const streetWebgpuAtlasOriginFloats = 2;
// Reuse the fourth lane of the packed normal without rounding byte opacity.
export const streetWebgpuOpacityByteScale = 128;
export const streetWebgpuOpacitySnormDecode = 32767 / (255 * streetWebgpuOpacityByteScale);
export const streetWebgpuRoadVertexLayout = {
  strideBytes: 40,
  secondaryUvOffsetBytes: 0,
  thirdUvOffsetBytes: 8,
  weightsOffsetBytes: 16,
  tangentOffsetBytes: 20,
  secondaryTangentOffsetBytes: 28,
  decalBlendOffsetBytes: 36,
} as const;
export const streetWebgpuVertexPacking = {
  minimumBaseVertices: 16384,
  minimumRoadVertices: 16384,
  minimumBatchedBaseVertices: 512,
  batchedBaseLimitBytes: 8 * 1024 * 1024,
  baseBatchHeaderWords: 1,
  baseBatchJobWords: 8,
  baseBatchOutputWord: 6,
  baseBatchFirstWorkgroupWord: 7,
  baseLaneBytes: [16, 8, 6, 4, 1],
  roadLaneBytes: [8, 8, 4, 8, 8, 1],
  workgroupSize: 64,
  parameterWords: 8,
  missingLane: 0xffffffff,
  defaultWeights: 0xff000000,
  defaultTint: 0xff000000,
} as const;
export const streetWebgpuDecalVertexLayout = {
  strideBytes: 12,
  uvOffsetBytes: 0,
  blendOffsetBytes: 8,
} as const;
export const streetWebgpuVertexFlags = { projected: 1, mirrored: 2 } as const;
export const streetWebgpuTerrainCellBatch = {
  materialLocation: 4,
  materialStrideBytes: 8,
  bindGroup: 2,
  primaryBinding: 0,
  secondaryBinding: 1,
  arrayFlag: 4,
  layerShift: 3,
} as const;
export const streetWebgpuTerrainBatchStreaming = {
  spareVertexBytes: 8 * 1024 * 1024,
  spareIndexBytes: 2 * 1024 * 1024,
  spareTextureBytes: 24 * 1024 * 1024,
  spareLayersPerArray: 4,
  spareAtlasOrigins: 16,
  admissionsPerFrame: 1,
} as const;
export const streetWebgpuUnifiedTerrain = {
  tableBinding: 2,
  samplerBinding: 3,
  textureBindingStart: 4,
  textureSlots: 12,
  materialShift: 16,
  vertexStrideBytes: 28,
  secondaryUvLocation: 5,
  thirdUvLocation: 6,
  weightsLocation: 7,
  secondaryUvOffsetBytes: 8,
  thirdUvOffsetBytes: 16,
  weightsOffsetBytes: 24,
  tableSlotWords: 12,
} as const;
export const streetWebgpuLayeredPlacementAttributes = {
  secondaryUv: 4,
  position: 5,
  rotationOrRow0: 6,
  scaleOrRow1: 7,
  row2: 8,
  blend: 9,
} as const;
export const streetWebgpuRoadTextureBindings = 15;
export const streetWebgpuRoadDetailArrayBinding = 10;
export const streetWebgpuRoadTintSamplerBinding = 16;
export const streetWebgpuOverviewBatch = {
  coverageBinding: 0,
  coverageGroup: 2,
  tileLocation: 4,
  vertexStrideBytes: 4,
  coverageStrideBytes: 16,
  capacityGrowth: 2,
  idleFrames: 180,
} as const;
export const streetWebgpuTerrainTable = {
  tableBinding: 0,
  metadataLocation: 10,
  metadataStrideBytes: 8,
  metadataCullBackBit: 0x10000,
  vertexCullBackBit: 4,
  materialShift: 16,
  layerMask: 0xffff,
  textureWords: 20,
  detailTextureStart: 16,
  detailLayerUniformWord: 40,
  detailLayerCount: 4,
  projectedColor: 9,
  modeWord: 15,
  ordinaryMode: 1,
  roadMode: 2,
  modeMask: 3,
  clampTintBit: 4,
  clampMaskBit: 8,
  idleFrames: 180,
  maxGeometryBuildBytes: 32 * 1024 * 1024,
} as const;
export const streetWebgpuOrderedMeshBatch = {
  textureBanks: 4,
  bankShift: 1,
  bankMask: 3,
  spansPerDraw: 32,
  buildsPerFrame: 2,
  layersPerPage: 16,
  geometryBytesPerBatch: 2 * 1024 * 1024,
  textureBytesPerBatch: 12 * 1024 * 1024,
  textureBytesTotal: 128 * 1024 * 1024,
  idleFrames: 180,
} as const;
export const streetWebgpuSurfaceMaterialBytes = 64;
export const streetWebgpuSurfaceCutout = {
  parametersWord: 4,
  modeWord: 10,
  authoredThreshold: 1,
  grassCoverage: 2,
  treeCoverage: 3,
} as const;
export const streetWebgpuGrassCoveragePhasePixels = 50.29413986206055;
export const streetWebgpuSurfaceDecalOpacityReductionWord = 11;
export const streetWebgpuTerrainMaskSamplerBinding = 17;
export const streetWebgpuRoadSurfaceSamplerBinding = 21;
export const streetWebgpuRoadSurfaceAnisotropy = 4;
export const streetWebgpuVegetationColorAnisotropy = 2;
export const streetWebgpuFoliageEdgePass = { cutout: 0, core: 1, edge: 2 } as const;
export const streetWebgpuFoliageEdgeAlpha = { start: 0.35, end: 0.65 } as const;
export const streetWebgpuInstancePaletteLayout = {
  paletteBinding: 18,
  placementBinding: 19,
  maskBinding: 20,
  widthWord: 0,
  zeroDirtWord: 1,
  maskScaleWord: 2,
  backBlendWord: 3,
  headerWords: 4,
  selectorLimit: 128,
  variantShiftBase: 8,
  variantShiftMask: 7,
} as const;
// Masked vertex tint uses alternate.xy on the dedicated prop pipelines.
export const streetWebgpuMaskedPaletteUniform = { maskScaleWord: 4, backBlendWord: 5 } as const;
// Slots in the shared layered material uniform used by the sector-only pass.
export const streetWebgpuTerrainSectorPageUniform = {
  projection: 0, // primary.xy = origin, primary.zw = inverse span size
  reliefProjection: 4, // secondary.xy = sector UV at page origin, secondary.zw = UV span
  active: 8 * 4 + 3, // flags.w
  floats: 9 * 4,
} as const;
export const streetWebgpuTerrainProjectionMode = { none: 0, detail: 1, spxStatic: 2 } as const;
export const streetWebgpuTerrainSectorPageMode = { baked: 1, relief: 2, blend: 3 } as const;
export const streetWebgpuTerrainReliefTextureSlot = 5;
export const streetWebgpuTerrainMaterialFloats = 31 * 4;
export const streetWebgpuDetailNormalStrengthWord = 14 * 4;
export const streetWebgpuStaticLayerModeWord = streetWebgpuTerrainMaterialFloats + 7;
export const streetWebgpuStaticMaterialFloats = 38 * 4;
export const streetWebgpuStaticDirtTextureSlot = 7;
export const streetWebgpuLayeredMaterialFloats = 39 * 4;
export const streetWebgpuPropNormalMode = {
  none: 0,
  generated: 1,
  authored: 2,
  authoredTree: 3,
  vehiclePaint: 4,
} as const;
export const streetWebgpuPropTangentStrideBytes = 4 * Int16Array.BYTES_PER_ELEMENT;
export const streetWebgpuPackedTintAttributes = {
  instanceColor: 9,
  vertexTint: 10,
  vertexStrideBytes: 2 * Float32Array.BYTES_PER_ELEMENT,
} as const;
export const streetWebgpuNearPropPrefetchMeters = 12;
export const streetWebgpuNearPropPrefetchLimit = 2;
const coarsePropMaximumSide = 128;
export const streetWebgpuCoarseProps = {
  rangeMeters: 72,
  maximumSide: coarsePropMaximumSide,
  recentDrawRetentionFrames: 48,
  textureBudgetBytes: 16 * 1024 * 1024,
  headroomBytes: 6 * 1024 * 1024,
  estimatedTextureBytes: Math.ceil((coarsePropMaximumSide ** 2 * 4 * 4) / 3),
} as const;
export const streetWebgpuMeshRecovery = {
  foliageRangeMeters: 64,
  affineMaterials: 3,
  rigidMaterials: 8,
  foliageMaterials: 3,
  packedGrassMaterials: 12,
  foregroundFoliageGroups: 4,
  mixedFoliageGroups: 4,
  palettePropGroups: 3,
  signGroups: 4,

  maxTextureBytes: 2 * 1024 * 1024,
} as const;

export const streetWebgpuSkylineAtlas = {
  groups: 128,
  maximumSide: 256,
  sourceBudgetBytes: 16 * 1024 * 1024,
  textureBudgetBytes: 20 * 1024 * 1024,
} as const;

export const streetWebgpuCanopyResidency = {
  atlasGroups: 32,
  visibleAtlasHeadroomBytes: 12 * 1024 * 1024,
  maximumWidth: 512,
  detailRangeMeters: 40,
  detailMinimumProjectedPixels: 64,
  sourceBudgetBytes: 24 * 1024 * 1024,
  textureBudgetBytes: 24 * 1024 * 1024,
} as const;

export const streetWebgpuRoomRecovery = {
  visibleGroups: 6,
  minimumCubeMipSide: 128,
} as const;

export const streetWebgpuFacadeRecovery = {
  layeredGroups: 4,
  opaqueGroups: 6,
  distantGroups: 24,
  paletteCutoutGroups: 4,
  paletteCutoutDecalsPerGroup: 2,
  decalMaterials: 12,
  layeredDecalGroups: 4,
  minimumDirtMipSide: 256,
} as const;

export const streetWebgpuCompactMip = {
  minimumSide: 128,
  maximumFactor: 4,
  stagingBytesPerFrame: 4 * 1024 * 1024,
  headerWords: 2,
} as const;

export const streetWebgpuBlockUntile = {
  texelsPerBlock: 4,
  copyRowAlignmentBytes: 256,
  workgroupSide: 8,
  uniformWords: 8,
} as const;

export const streetWebgpuContactMask = {
  format: "rgba8unorm",
  workgroupSide: 8,
  uniformFloats: 20,
} as const;

export const streetWebgpuOcclusion = {
  tilePixels: 24,
  lanesPerGroup: 8,
  depthMargin: 0.000005,
  minimumObjectDepthMeters: 12,
  solidObjectDepthMeters: 32,
  maximumSolidDraws: 384,
  minimumHiddenChunks: 16,
  sampleIntervalMilliseconds: 300,
} as const;

export const streetWebgpuBindless = {
  feature: "chromium-experimental-sampling-resource-table",
  wgslExtension: "chromium_experimental_resource_table",
  tableSlots: 8192,
  samplerSlot: 0,
  shadowBindGroup: 1,
} as const;
