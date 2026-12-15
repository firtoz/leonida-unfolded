export const streetSkyEnvironment = {
  legacyScatteringWeight: 0.64,
  displayRadianceShoulder: 0.58,
  width: 1024,
  height: 256,
  mipLevels: 6,
  rowsPerFrame: 64,
  blendMs: 220,
  movingRebakeKm: 0.32,
  settledRebakeKm: 0.1,
} as const;

export const streetCloudNoiseGrid = {
  side: 48,
  cells: 6,
  channels: 2,
  nearScale: 0.87,
  gapScale: 1.55,
  workgroupSide: 4,
} as const;

export const streetSkyScattering = {
  altitudes: 16,
  solarSamples: [-0.12, -0.06, 0, 0.1, 0.25, 0.45, 0.65, 0.8, 0.95, 1],
  elevationSamples: 12,
  azimuthSamples: 8,
  raySamples: 24,
  minimumMiePhase: 0.001,
  minimumReturn: 0.1,
} as const;

export const streetCloudVolume = {
  mapSide: 256,
  densitySlices: 16,
  noiseSide: 128,
  shadowNoiseMip: 2,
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

// The directional light transmittance LUT stores quartically spaced heights.
// The preview integrates the authored clear-air layers on the CPU.
export const streetSolarTransmittance = {
  entries: 16,
  maximumHeightMeters: 8000,
  integrationSteps: 32,
} as const;

export const streetAerialHaze = {
  fallbackAirExtinctionPerMeter: 0.000105,
  minimumLocalFalloffMeters: 0.0001,
  thinLayerLimit: 0.01,
} as const;

// Native sky-to-SH samples the upper hemisphere with a 32-point bit-reversed set.
export const streetSkyIrradianceProjectionBasis = [
  ".375+1.875*d.z*d.z",
  "2.0*d.x",
  "2.0*d.y",
  "2.0*d.z",
  "1.875*(d.x*d.x-d.z*d.z)",
  "1.875*(d.y*d.y-d.z*d.z)",
  "3.75*d.x*d.y",
  "3.75*d.x*d.z",
  "3.75*d.y*d.z",
] as const;
export const streetSkyIrradianceSurfaceBasis = [
  "1.0",
  "n.x",
  "n.y",
  "n.z",
  "n.x*n.x",
  "n.y*n.y",
  "n.x*n.y",
  "n.x*n.z",
  "n.y*n.z",
] as const;
export const streetSkyIrradiance = {
  directions: 32,
  coefficients: streetSkyIrradianceProjectionBasis.length,
} as const;
