// Cache version changes invalidate persisted data. Keep independent formats separate.
export const streetMeshCacheVersions = {
  detailedTerrain: 95,
  overviewTerrain: 8,
  materialObject: 73,
  roadMaterial: 1,
  bridgeMaterial: 2,
  object: 35,
  inlandWater: 2,
  instanceTint: 5,
  instanceBounds: 1,
  placedNormals: 1,
  skylineNormals: 1,
  roller: 1,
  signFont: 2,
  affineCanopy: 2,
} as const;

export const decodedStreetDatabaseVersion = 1;
export const decodedStreetNamespaceVersion = 1;
export const streetIndexDatabaseVersion = 1;

// Version 9 bundles retain authored sign labels on their placement rows.
export const indexScanVersion = 9;
export const unversionedIndexScanVersion = 5;
export const legacyIndexScanVersions = [8, 6, unversionedIndexScanVersion] as const;

export const streetTextureCacheVersions = {
  screenColor: 1,
  nativeCanopyAtlas: 5,
  waterOptics: 2,
  roadHeightBlocks: 2,
  roadHeightRG: 3,
  roadColorBlocks: 1,
  terrainLayerBlocks: 1,
  terrainLayerTiles: 1,
  groundAuthoredMips: 1,
  materialRGBA: 4,
  nativeMaterialMips: 1,
  signGlyphAtlas: 1,
  closeColorBlocks: 1,
  dynamicTerrainPage: 4,
  composedTerrainPage: 1,
  sectorReliefImage: 2,
  sectorBlendPage: 1,
} as const;

export const streetProxyCacheVersions = { bridge: 5, horizon: 7 } as const;

export const streetIndexBundleHeader = {
  magic: "TAIDX001",
  lengthOffset: 8,
  byteLength: 12,
} as const;
