export const streetWaterOpticalDepth = {
  inlandFallbackMeters: 1.25,
  // Approximate wet diffuse response in the viewer's linear color space.
  wetBedTransmission: [0.12, 0.24, 0.27],
  saturatedBedDepthMeters: 0.25,
  reflectionFadeFraction: 0.9,
  refractiveIndex: 1.333,
} as const;

export const streetWaterRoughness = {
  bindings: { moments: 17, momentSampler: 18, reflectance: 19 },
  // Thirteen existing water fragment textures, before coverage and shadows.
  textureSlots: { smooth: 13, additional: 2 },
  lutSide: 33,
  sampleCount: 1024,
  workgroup: 8,
  anisotropy: 4,
  slopeCenter: [0.4713, 0.626],
  slopeScale: 1.47,
} as const;

export const streetWaterMaterial = { local: 67, ocean: 71 } as const;

export const streetOceanRenderBatch = {
  maximumBytes: 4 * 1024 * 1024,
  rebuildIntervalMilliseconds: 150,
} as const;
// Two nearby 3 x 3 shoreline neighborhoods, with a separate byte ceiling
// for densely tessellated coasts.
export const streetOceanShorelineCache = {
  maximumTiles: 18,
  maximumBytes: 16 * 1024 * 1024,
} as const;
// A fine coast can contain hundreds of thousands of triangles per tile.
// Supply the original elevation grid as a second LOD only for dense tiles.
export const streetCoarseCoast = { minimumTriangles: 16 * 1024, sampleStride: 8 } as const;
export const streetWaterOpticsRegion = { radiusTiles: 2, retainedRegions: 2 } as const;
// A 4 × 4 grid of RGB triplets for each tile in both optics maps.
export const waterFingerprintChannels = 4 * 4 * 3;
// A renderer change can close the far end of a pending one-shot request.
export const streetWaterSampleTimeoutMilliseconds = 3500;
export const streetWaterAnimation = {
  framesPerSecond: 30,
  settledNativeFramesPerSecond: 20,
  minimumTimerDelayMilliseconds: 1,
} as const;
export const streetWaterHeightCoveragePrefix = "water-height-coverage:";
export const streetInlandWater = {
  effect: 0x7f3a6aa9,
  reflection: {
    bufferPointer: 8,
    tablePointer: 0x20,
    textureCount: 1,
    entryCount: 4,
    headerBytes: 8,
    entryBytes: 8,
    textureIndexStride: 4,
    maximumTextureSlots: 32,
    bufferIndexMask: 0xff,
    offsetShift: 8,
    offsetMask: 0x3fff,
    componentShift: 22,
    uv0Descriptor: 0x0c,
  },
  height: {
    mode: 0x1b0,
    format: 54,
    tileMode: 1,
    side: 128,
    tileWidth: 64,
    tileHeight: 32,
    tileBytes: 4096,
    halfMagnitudeMask: 0x7fff,
    halfOne: 0x3c00,
    coveredByte: 255,
  },
  materialMediumOverride: 0x7c9d1a97,
  coverageBinding: { group: 1, texture: 0 },
} as const;
export const streetWaterOwnership = {
  binding: 1,
  cellMeters: 8,
  headerWords: 5,
  triangleWords: 6,
} as const;
export const streetWaterWave = {
  // At grazing angles a pixel spans more water along the view than across it.
  maxAnisotropy: 4,
  // Approximate short-fetch water using the depth of the ocean mesh. Keep
  // some ripples at the shore and recover the full spectrum offshore.
  shallowSlopeGain: 0.4,
  shallowMeters: 4,
  offshoreMeters: 18,
  nearMeters: 35,
  farMeters: 240,
  primary: [0.121, 0.169],
  secondary: [-0.21, 0.075],
  primaryHeight: 0.1,
  secondaryHeight: 0.055,
  primarySpeed: 1.01,
  secondarySpeed: 0.73,
  vertexFadeStartMeters: 95,
  vertexFadeEndMeters: 230,
  // Keep short ripples on top of the wind spectrum while they are resolved.
  rippleSlopeGain: 0.67,
  swellSlopeGain: 1.95,
  // Approximate the unresolved distribution of facet slopes in a grazing pixel.
  roughnessSlope: 0.08,
  maskedSkyFraction: 0.18,
  horizonBlendSine: 0.18,
  averagedSkyFraction: 0.8,
  filterStartMetersPerPixel: 0.24,
  filterEndMetersPerPixel: 4,
  // Width of the unresolved wave slopes in the direct solar reflection.
  glint: {
    roughness: 0.11,
    minWindScale: 0.5,
    maxWindScale: 1.5,
    filterStartMetersPerPixel: 0.08,
    filterEndMetersPerPixel: 3,
    farVarianceScale: 3,
    intensity: 0.24,
  },
} as const;

export const streetOceanSpectrum = {
  side: 256,
  bands: 3,
  slopeChannels: 2,
  bytesPerSlope: 2,
  phaseStepMs: 100,
  startupBlendMs: 600,
  coefficientWords: 4,
  // vec3 gradient scales followed by the low and high step words, padded
  // to the uniform struct's 16 byte alignment.
  phaseWords: 8,
  phaseFractionBits: 16,
  complexChannels: 2,
} as const;

export const streetOceanCompute = {
  bindings: { spectrum: 0, twiddles: 1, rows: 2, displacement: 3, slopes: 4, phase: 5 },
} as const;

const reflectionRadiusMeters = 580;
export const streetWaterReflection = {
  maximumWidth: 640,
  maximumHeight: 360,
  sizeBucketPixels: 16,
  refreshMs: 120,
  settleDistanceSquared: 0.03,
  settleRotation: 0.002,
  immediateDistanceSquared: 400,
  immediateRotation: 0.2,
  maximumHeightMeters: reflectionRadiusMeters,
  casterFrustumScale: 1.12,
  casterRadiusMeters: reflectionRadiusMeters,
  casterPlaneClearanceMeters: 0.1,
  elevatedRoadMeters: 2,
  maximumIndices: 780000,
  maximumDraws: 220,
  alphaCutout: 0.48,
  parameters: { words: 20, plane: 16, drawCount: 17 },
  selection: {
    minimumDraws: 32,
    minimumIndices: 96 * 1024,
    workgroup: 64,
    tile: { words: 8, first: 3, high: 4, count: 7 },
    commandWords: 5,
    tolerance: 16 * 2 ** -23,
  },
} as const;
