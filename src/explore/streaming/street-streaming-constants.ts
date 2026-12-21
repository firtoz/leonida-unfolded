// A district shell can turn several stepped storeys into one sloping face.
// Leave short ramps, roof details and near-vertical walls in the ordinary pass.
export const streetSkylineSlope = {
  minimumRiseMeters: 8,
  minimumRunMeters: 8,
  minimumBuildingFraction: 0.5,
  lastBuildingLevel: 1,
} as const;

export const streetSkylineMasts = {
  support: /_crane_tower_(?:base|section|collar)_\w+$/i,
  coarseArm: /_crane_tower_boom_\w+_lod\d*$/i,
  detailMapClass: 3,
  maximumMapSpanMeters: 256,
  maximumMaps: 64,
  maximumHeightMeters: 128,
  axisToleranceMeters: 0.1,
  jointToleranceMeters: 0.25,
  maximumSections: 12,
} as const;

export const streetFlightPreview = {
  mapClass: 6,
  maximumMaps: 192,
  // District centers can be beyond the structure radius while their
  // buildings and streets extend into the visible neighborhood.
  districtRadius: 900,
  minimumDistrictSpan: 225,
  firstLevel: 2,
  // At the first aggregate level, prefer compact groups such as transit
  // links. Dense blocks share surfaces with their district's coarser shell.
  firstLevelChildren: 16,
  // Water grouped by terrain sector can stand alone. Building pools
  // need their supporting geometry to arrive first.
  waterSector: /_[ns]\d+_[ew]\d+_slod\d+$/i,
} as const;

export const streetGeometryStreaming = {
  prdHeaderBytes: 0x50,
  // At top speed, replacing a request on each 64 m boundary gives the
  // worker only 32 ms before even an overview batch becomes obsolete.
  flightRegionIntervalMilliseconds: 320,
  flightTerrainCells: 24,
  flightVegetationIntervalMilliseconds: 175,
  // Leave time for the first woody batches to arrive during a diagonal
  // flight, but keep a slow cell crossing from holding up the next query.
  flightVegetationMaxIntervalMilliseconds: 600,
  meshBatchMilliseconds: 90,
  foregroundImmediateMeshes: 5,
  geometryLookaheadJobs: 8,
  geometryBypassesPerHead: 2,
  geometryBypassMaximumWaitMilliseconds: 12,
  catalogModelHeaderWindowsInFlight: 3,
  // Directory-sized drawable headers can span several ordinary scan pages.
  maximumDrawableHeaderBytes: 8 * 1024 * 1024,
  // Check output size between bounded slices of compressed input.
  compressedPageSliceBytes: 32 * 1024,
  nearbyCatalogRadius: 110,
  structureRadius: 450,
  catalogWindowScale: 2,
  foregroundCatalogRadiusMeters: 40,
  foregroundCatalogCheckMilliseconds: 100,
  foregroundCatalogMapLimit: 16,
  foregroundCatalogMapsPerPass: 8,
  foregroundCatalogHeadersPerPass: 8,
  foregroundCatalogHeaderSlots: 32,
  foregroundCatalogFinalPasses: 2,
  foregroundCatalogAnchorPaddingMeters: 4,
  foregroundCatalogMinPixels: 96,
  foregroundCatalogPrioritySlots: 16,
  foregroundCatalogMeshLimit: 40,
  foregroundCatalogMeshReads: 3,
  deferredVegetationBytes: 4 * 1024 * 1024,
  detailPixels: 48,
  residentDetailPixels: 36,
  turnFrustumMargin: 1.72,
  turnCanopyBatches: 24,
  turnCanopyRequests: 12,
  turnRadiusMeters: 155,
  turnMinExtentPerMeter: 0.055,
  turnReplayMilliseconds: 40,
  foregroundDepthWaitMilliseconds: 320,
  debugReadIntervalMilliseconds: 80,
  garageProofWaitMilliseconds: 640,
  garageExitPrewarmMeters: 24,
  garageExitPrewarmRetryMeters: 4,
  garageExitWoodyRangeMeters: 72,
  garageExitReplayWindowMilliseconds: 640,
} as const;

export const streetGeometryOrderParameter = "geometryReadyFirst";

export const streetTerrainIndexBlockSize = 256;

export const streetMaterialStreaming = {
  minimumSide: 128,
  texelsPerPixel: 1.5,
} as const;

export const terrainBakeHelperQuery = { key: "terrainBakeWorkers", enabledValue: "2" };

export const streetTexturePlanning = {
  interiorApproachMeters: 20,
  interiorApproachInputs: 128,
  nearbyTreeColors: 56,
  nearbyCanopyAtlases: 10,
  turnStructureColors: 32,
  turnPropColors: 16,
  turnColorSide: 256,
  visiblePlacedTreeColors: 20,
  terrainPagesInFlight: 4,
  backgroundTerrainPagesDuringGeometryLoad: 2,
  terrainPagesInFlightAfterFirstBake: 6,
  terrainScheduledPagesAfterFirstBake: 8,
  centerTerrainLocalReadsInFlight: 4,
  centerTerrainSectorMapReads: 2,
  terrainMaterialCacheBytes: 32 * 1024 * 1024,
  terrainMaterialCacheEntries: 256,
  terrainLayerHistoryEntries: 32,
  regularMilliseconds: 100,
  warmWebgpuMilliseconds: 200,
  smallMotionMilliseconds: 700,
  smallMoveMeters: 1.5,
  smallTurnRadians: (4 * Math.PI) / 180,
  smallTurnFovFraction: 0.06,
  immediateTurnRadians: 0.35,
  immediateMoveMeters: 8,
  immediateZoomDegrees: 2,
} as const;

const surfaceSampleOffset = 0.35;
const outerSurfaceSampleOffset = 0.8;
const centerSurfaceSamples = [
  [0, 0],
  [-surfaceSampleOffset, 0],
  [surfaceSampleOffset, 0],
  [0, -surfaceSampleOffset],
  [0, surfaceSampleOffset],
] as const;
const outerSurfaceSampleRows = [-surfaceSampleOffset, 0, surfaceSampleOffset];

export const streetStreamingFocus = {
  edgeDistanceMultiplier: 3,
  minimumDistanceMeters: 4,
  // NDC offsets sample the center and the edges of the viewport independently.
  surfaceSamples: [
    ...centerSurfaceSamples,
    ...outerSurfaceSampleRows.flatMap(
      (offset) =>
        [
          [offset, -outerSurfaceSampleOffset],
          [offset, outerSurfaceSampleOffset],
          [-outerSurfaceSampleOffset, offset],
          [outerSurfaceSampleOffset, offset],
        ] as const,
    ),
  ],
  centerSurfaceSamples: centerSurfaceSamples.length,
  // Scene projection and readback round differently on the CPU and GPU.
  surfaceDepthTolerance: 0.000002,
  triangleLeafSize: 48,
  triangleBoundsStride: 6,
  minimumIndexedTriangles: 144,
  triangleBoundsRoundoff: 32 * Number.EPSILON,
  movingEdgeSamplesPerPlan: 4,
  movingEdgeBudgetMilliseconds: 2,
} as const;

export const isolatedCenterTerrainPage = "isolated" as const;
export type CenterTerrainLookahead = true | typeof isolatedCenterTerrainPage;

export const streetTerrainArchiveReads = { inFlight: 4, backgroundInFlight: 3 } as const;

export const streetPipelineCapture = {
  // A cold full-engine capture has more than 100,000 events in its first 32 s.
  maxEvents: 240_000,
  trimEvents: 8000,
  gpuSampleIntervalMilliseconds: 250,
} as const;
