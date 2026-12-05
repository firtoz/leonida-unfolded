export const streetWaterMaterial = { local: 67, ocean: 71 } as const;

export const streetOceanRenderBatch = {
  maximumBytes: 4 * 1024 * 1024,
  rebuildIntervalMilliseconds: 150,
} as const;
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
  coverageBinding: { group: 1, texture: 0 },
} as const;
export const streetWaterWave = {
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
} as const;

export const streetOceanSpectrum = {
  side: 256,
  bands: 3,
  slopeChannels: 2,
  bytesPerSlope: 2,
  phaseStepMs: 100,
} as const;

export const streetWaterReflection = {
  maximumWidth: 640,
  maximumHeight: 360,
  sizeBucketPixels: 16,
  refreshMs: 120,
  settleDistanceSquared: 0.03,
  settleRotation: 0.002,
  immediateDistanceSquared: 400,
  immediateRotation: 0.2,
  maximumHeightMeters: 45,
  casterFrustumScale: 1.12,
  casterRadiusMeters: 580,
  casterPlaneClearanceMeters: 0.1,
  elevatedRoadMeters: 2,
  maximumIndices: 780000,
  maximumDraws: 220,
  alphaCutout: 0.48,
} as const;
