export const pauseMapBuildingMaterial = "buildings_std";
export const pauseMapVertexLayout = { strideBytes: 16, colorOffsetBytes: 12 } as const;

export const pauseMapBuildingPalette = {
  ordinary: [155, 172, 193],
  exteriorEntry: [72, 107, 154],
} as const;

export const pauseMapEntryMatching = {
  cellMeters: 64,
  insetMeters: 1,
  roofHeightToleranceMeters: 0.5,
} as const;

export const pauseMapWater = {
  baseSurfaceMaterial: "water_std",
  baseSurfaceResource: "maptile_3d01_water_std.#dr\0",
  routeSurfaceMaterial: "water_routes_std",
  shallowsMaterial: "water_shallows_std",
  routeSurfaceResource: "maptile_3d01_water_routes_std.#dr\0",
  shallowsResource: "maptile_3d01_water_shallows_std.#dr\0",
  // Skip the nearly sea-level presentation layers. Explore already has ocean.
  minimumRaisedSurfaceMeters: 0.5,
  // Pause Map can offset its overlapping deep and shallow layers by centimeters.
  adjoiningAltitudeToleranceMeters: 0.15,
} as const;

export const pauseMapLoading = {
  // How long the reader collects geometry before sending the next piece.
  partIntervalMs: 60,
  // Geometry is unpacked in parallel, leaving cores for the page and the reader.
  maxDecoders: 6,
  // The land rises into place once, when a folder's map is first shown.
  riseMs: 450,
} as const;
