// Bound structured-clone input for one in-flight receiver batch.
export const streetShadowReceiverWorkerInputBytes = 8 * 1024 * 1024;

export const streetShadowMap = {
  interactiveSize: 1536,
  interactiveStillMilliseconds: 410,
  interactiveMovingMilliseconds: 840,
  interactiveDriftFraction: 0.15,
  nearDefaultSize: 2048,
  nearHighSize: 3072,
  distantSize: 1024,
  highTierMemoryGiB: 8,
  highTierThreads: 8,
  nearSamplerUnit: 16,
  distantSamplerUnit: 22,
  groundExtentMeters: 140,
  centerSnapMeters: 8,
  maximumDriftFraction: 0.2,
  transitionDriftFraction: 0.35,
  sunReuseCosine: 0.99998,
  sunTransitionCosine: Math.cos((2 * Math.PI) / 180),
  minimumSunZ: 0.1,
  fullShadowSunZ: 0.125,
  transitionMs: 180,
  transitionTickMs: 16,
  slopeBias: 1.6,
  depthBias: 2,
} as const;

export const streetOverheadOcclusion = {
  direction: [0, 0, 1],
  // Preserve the 12.5 cm texel pitch while adding space for the moving feather.
  interactiveSize: 1408,
  interactiveHalfExtentMeters: 88,
  halfExtentMeters: 140,
  // Reserve a margin for the cached projection's drift, snapping and side probe.
  fadeStartFraction: 0.5,
  fadeEndFraction: 0.75,
  borderTexels: 2,
  altitudeFadeMilliseconds: 420,
  sideOffsetMeters: 1.5,
  separationStartMeters: 0.5,
  separationFullMeters: 1.75,
  strength: 0.75,
  shelteredStrength: 0.9,
  shelteredDarkeningStart: 0.08,
  shelteredDarkeningFull: 0.3,
} as const;

export const streetSoftContactShadow = {
  minimumUpNormal: 0.73,
  radiusTexels: 2,
  falloff: 0.18,
  depthBias: 0.00003,
  // Bound the footprint inside the local map's guard band. Paired
  // offsets give a stable, centered disc without temporal noise.
  groundFilter: {
    maxRadiusTexels: 6,
    fullSupport: 1.5,
    maxWeight: 0.65,
    // Coarse map probe and projected filter footprint for tree shadows.
    far: {
      searchMeters: 20,
      separationStartMeters: 1.2,
      separationFullMeters: 4.8,
      maximumRadiusTexels: 16,
      relativeDepthThreshold: 0.22,
      canopyStartMeters: 10,
      canopyFullMeters: 18,
      branchRadiusScale: 1.5,
    },
    halfDisc: [
      [0.27, 0.85],
      [0.85, -0.27],
      [0.43, 0.24],
      [0.24, -0.43],
    ],
  },
  blocker: {
    radiusTexels: 1,
    minimumPlaneFacing: 0.15,
    separationStartMeters: 0.01,
    separationFullMeters: 0.04,
    fadeStartMeters: 0.85,
    fadeEndMeters: 1.6,
    supportStart: 0.1,
    supportFull: 0.7,
    strength: 0.88,
  },
} as const;

export const streetLocalShadow = {
  textureSize: 2048,
  halfExtentMeters: 21,
  centerSnapMeters: 2,
  maxAltitudeMeters: 40,
  stillUpdateMilliseconds: 150,
  movingUpdateMilliseconds: 360,
  normalOffsetMeters: 0.024,
  minimumPlaneFacing: 0.1,
  minimumDepthBias: 0.000014,
  filterOffsetTexels: 0.75,
} as const;

export const streetTerrainLipShadow = {
  radiusMeters: 18,
  weldPointsPerMeter: 1000,
  topNormalZMinimum: 0.8,
  wallNormalZMaximum: 0.65,
  maxEdgeRiseMeters: 0.09,
  minEdgeLengthMeters: 0.08,
  minLipWidthMeters: 0.04,
  maxLipWidthMeters: 0.55,
  minWallDropMeters: 0.045,
  maxWallDropMeters: 0.65,
  receiverOffsetMeters: 0.002,
} as const;

// One group classifies each dense terrain cell. Bound the immutable
// top and wall candidate table to four MiB per renderer.
export const streetTerrainLipSelection = {
  lanes: 64,
  minPairs: 64,
  maxCellPairs: 8192,
  maxPairs: 64 * 1024,
  maxCells: 64,
  relativeTolerance: 16 * 2 ** -23,
  highBits: 0xfffff000,
  edge: { words: 2, top: 0, wall: 1 },
  pair: { words: 16, first: 0, indices: 1, top: 4, wall: 10 },
  cell: { words: 8, eye: 0, eyeTail: 2, source: 4, count: 5, destination: 6, witness: 7 },
  commandBytes: 5 * Uint32Array.BYTES_PER_ELEMENT,
} as const;

// Keep pivots near the cutoff in the draw so the f32 shader remains authoritative.
export const streetWebgpuShadowRangePadding = {
  absoluteMeters: 0.01,
  relative: 0.00001,
} as const;

export const streetNearShadowRestorationSpanLimit = 32;
export const streetShadowDecalReceiverGroupTriangles = 32;

export const streetShadowReceiver = {
  nearNormalOffsetMeters: 0.035,
  nearFacingBiasTexels: 0.18,
  nearGrazingBiasTexels: 1.1,
  nearBlendInnerUv: 0.015,
  nearBlendOuterUv: 0.08,
  distantNormalOffsetMeters: 0.11,
  distantGrazingDepthBias: 0.0015,
  distantFacingDepthBias: 0.00065,
  distantBlendInnerUv: 0.02,
  distantBlendOuterUv: 0.14,
  distantMaximumWeight: 0.96,
} as const;

export const streetPackedCanopyShadowInputFlag = 3;

export const streetWebgpuShadowMasks = {
  nearInputs: 24,
  distantInputs: 8,
  nearCanopyAtlases: 16,
  distantCanopyAtlases: 12,
  sourceBudgetBytes: 4 * 1024 * 1024,
  textureBudgetBytes: 4 * 1024 * 1024,
  textureHeadroomBytes: 2 * 1024 * 1024,
  packedCanopyTextureBudgetBytes: 4 * 1024 * 1024,
  packedCanopyReceiverHeightMeters: 12,
} as const;

export const streetAmbientOcclusion = {
  reachMeters: 0.85,
  maxRadiusPixels: 64,
  directionCount: 8,
  ringCount: 2,
  ringSpacing: 0.42,
  minimumHeightMeters: 0.022,
  footprintHeightScale: 1.25,
  fadeStartMeters: 18,
  fadeEndMeters: 36,
  strength: 0.3,
} as const;

// Additional WebGPU depth samples for shelter beyond the contact radius.
export const streetWebgpuAmbientShelter = {
  reachMeters: 3,
  fullWeightMeters: 0.5,
  maxRadiusPixels: 128,
  ringFractions: [0.47, 0.94],
} as const;

export const streetContactShadow = {
  movingDivisor: 3,
  stillDivisor: 2,
  maximumWidth: 960,
  maximumHeight: 540,
  minimumSunElevation: 0.06,
  minimumSunlight: 0.16,
  sunlightOpacity: 0.28,
  cloudOpacityLoss: 0.42,
  ambientOpacity: 0.32,
  fadeStartMeters: 40,
  fadeEndMeters: 88,
  rayStepCount: 6,
} as const;

export const streetWebgpuAmbientQuality = {
  minimumGroundNormal: 0.65,
  minimumObstacleHeightMeters: 0.01,
  minimumObstacleFootprint: 0.8,
  lowRingSpacing: 0.25,
  lowGainMaxHeightMeters: 0.32,
  lowOcclusionGain: 1.6,
} as const;

// One row per shadow draw and one bounds record per mesh or tile. The
// compact pose buffer is shared by consecutive cascades in command order.
export const streetShadowSelection = {
  lanes: 64,
  maxDraws: 8192,
  maxBounds: 65536,
  maxPoseWords: 2 * 1024 * 1024,
  projectionEpsilon: 16 * 2 ** -23,
  view: { words: 16, draws: 12 },
  tile: { words: 8, first: 3, high: 4, count: 7 },
  draw: {
    words: 8,
    first: 0,
    count: 1,
    bounds: 2,
    instances: 3,
    tiles: 4,
    stride: 5,
    output: 6,
    spans: 7,
  },
  commandBytes: 5 * Uint32Array.BYTES_PER_ELEMENT,
} as const;

export const streetDirectionalAmbient = {
  source: { unavailable: 0, hemisphere: 1, reflections: 2 },
  fieldBinding: 5,
  controlBinding: 6,
  workgroupSide: 8,
  maskDivisor: 2,
  maxWidth: 640,
  maxHeight: 360,
  reachMeters: 3,
  maximumRadiusPixels: 128,
  fadeStartMeters: 15,
  fadeEndMeters: 35,
  receiverDepthToleranceMeters: 0.035,
  receiverDepthToleranceScale: 0.004,
  directionCount: 8,
  ringCount: 4,
  strength: 0.85,
} as const;

// Stationary, full-pixel depth for the optional ground reflection experiment.
// The reach and relative depth rejection are estimates, independent of the
// standard diffuse and contact settings.
export const streetReflectionCones = {
  maximumSamples: 3840 * 2160,
  radiusPixels: 18,
  referenceHeight: 1080,
  relativeDepthScale: 35,
  minimumOffsetPixels: 1.3,
  receiverToleranceMeters: 0.002,
  maximumSlopeMeters: 0.015,
  minimumLength: 0.01,
  minimumRoughness: 0.1,
  projectionFloor: 0.15,
} as const;
