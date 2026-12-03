export const streetGeometryStreaming = {
  detailPixels: 48,
  residentDetailPixels: 36,
  turnReplayMilliseconds: 40,
  foregroundDepthWaitMilliseconds: 320,
} as const;

export const streetTerrainIndexBlockSize = 256;

export const streetMaterialStreaming = {
  minimumSide: 128,
  texelsPerPixel: 1.5,
} as const;

export const streetTexturePlanning = {
  regularMilliseconds: 100,
  warmWebgpuMilliseconds: 200,
  immediateTurnRadians: 0.35,
  immediateMoveMeters: 8,
  immediateZoomDegrees: 2,
} as const;
