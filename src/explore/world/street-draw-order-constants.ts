// Within each pass draw replacements first, then terrain before other meshes.
export const streetDrawPass = {
  replacementTerrain: -1,
  ordinary: 0,
  fallbackTerrain: 1,
  replaced: 2,
  terrainAndReadyParents: 3,
  skyline: 4,
  lateSkyline: 5,
  overview: 6,
  tieCount: 4,
} as const;
