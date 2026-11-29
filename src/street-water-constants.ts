export const streetWaterMaterial={local:67,ocean:71} as const;
export const streetWaterWave={
  nearMeters:35,
  farMeters:240,
  primary:[0.121,0.169],
  secondary:[-0.21,0.075],
  primaryHeight:0.10,
  secondaryHeight:0.055,
  primarySpeed:1.01,
  secondarySpeed:0.73,
  vertexFadeStartMeters:95,
  vertexFadeEndMeters:230,
} as const;

export const streetOceanSpectrum={
  side:256,
  bands:3,
  slopeChannels:2,
  bytesPerSlope:2,
  phaseStepMs:100,
} as const;

export const streetWaterReflection={
  maximumWidth:640,
  maximumHeight:360,
  sizeBucketPixels:16,
  refreshMs:120,
  settleDistanceSquared:.03,
  settleRotation:.002,
  immediateDistanceSquared:400,
  immediateRotation:.2,
  maximumHeightMeters:45,
  casterFrustumScale:1.12,
  casterRadiusMeters:580,
  casterPlaneClearanceMeters:.1,
  elevatedRoadMeters:2,
  maximumIndices:780000,
  maximumDraws:220,
  alphaCutout:.48,
} as const;
