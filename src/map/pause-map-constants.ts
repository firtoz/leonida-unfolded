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
  // The file is searched in parallel, leaving cores for the page and the reader.
  maxWorkers: 6,
  // More stretches than workers, so one busy stretch does not hold up the rest.
  stretchesPerWorker: 3,
  // More than the largest resource takes up in the file.
  resourceBytes: 2 * 1024 * 1024,
  // The land rises into place once, when a folder's map is first shown.
  riseMs: 450,
} as const;
