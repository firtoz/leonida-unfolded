export const streetSkyEnvironment = {
  legacyScatteringWeight: 0.64,
  width: 1024,
  height: 256,
  mipLevels: 6,
  rowsPerFrame: 64,
  blendMs: 220,
  movingRebakeKm: 0.32,
  settledRebakeKm: 0.1,
} as const;

export const streetCloudVolume = {
  mapSide: 256,
  densitySlices: 16,
  noiseSide: 128,
  profiles: 4,
  controlsPerProfile: 5,
} as const;

export const streetCloudContrast = {
  clearSkyRadiance: 0.42,
  cloudRadiance: 0.72,
  opticalDensity: 8,
} as const;

export const streetCloudShadow = {
  side: 128,
  spanKm: 8,
  snapKm: 2,
  samples: 8,
  minimumSunElevation: 0.16,
  fadeUv: 0.09,
} as const;

export function streetCloudShadowRegion(xKm: number, yKm: number) {
  const { snapKm, spanKm } = streetCloudShadow;
  const left = Math.round(xKm / snapKm) * snapKm - spanKm / 2;
  const bottom = Math.round(yKm / snapKm) * snapKm - spanKm / 2;
  return [left, bottom, spanKm] as const;
}
