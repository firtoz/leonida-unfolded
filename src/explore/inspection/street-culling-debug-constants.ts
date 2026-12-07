export const streetMeshMapDepthFormat = "depth24plus";
export const streetMeshMapDepthBias = 0.000002;
export const streetMeshMapDepthToleranceMeters = 0.12;
export const streetMeshMapContextOpacity = 0.38;
export const streetMeshMapMinimumRadiusMeters = 0.05;
export const streetMeshMapMaximumRadiusMeters = 12_000;
export const streetMeshMapDefaultZoom = 0.5;
export const streetMeshMapWheelZoomStep = 0.025;
export const streetTerrainStreamingViewportPages = 6;
export const streetStreamingTintBands = [
  { maximumRank: streetTerrainStreamingViewportPages, strength: 1 },
  { maximumRank: 32, strength: 0.7 },
  { maximumRank: Infinity, strength: 0.45 },
] as const;
