export const streetShadowMap = {
  nearDefaultSize: 2048,
  nearHighSize: 3072,
  distantSize: 1024,
  highTierMemoryGiB: 8,
  highTierThreads: 8,
  nearSamplerUnit: 16,
  distantSamplerUnit: 22,
  groundExtentMeters: 140,
  centerSnapMeters: 8,
  transitionMs: 180,
  slopeBias: 1.6,
  depthBias: 2,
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

// Keep pivots near the cutoff in the draw so the f32 shader remains authoritative.
export const streetWebgpuShadowRangePadding = {
  absoluteMeters: 0.01,
  relative: 0.00001,
} as const;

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

export const streetDirectionalAmbient = {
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
