export type DetailCell = readonly [number, number];
export const streetTerrainTileSize = 128;
export const detailCellSize = 8;
// Broad-phase spacing for tile groups. Individual tile bounds still decide each cut.
export const packedVisibilityCellMeters = 256;
// Reuse nearby chunks across steps, with a tighter window for individual
// triangles. Both include the entire query, even on a long movement segment.
export const streetCollisionWindow = {
  chunkPaddingMeters: 8,
  facePaddingMeters: 1.5,
  cachedMeshes: 24,
} as const;
export const oceanRadius = 3600;
export const overviewTerrainRadius = 3200;
export const flightTerrainRadius = 840;
export const flightTerrainAltitude = 52;
export const skylineRadius = 3200;
// Authored daytime far_clip in the clear, scattered and mixed weather presets.
export const streetFarPlane = 10000;
export const aerialSkylineRadius = 5000;
export const streetNearPlane = 0.24;
export const streetNearPlaneRange = { minimum: 0.01, maximum: 1, step: 0.01 } as const;

export function validStreetNearPlane(meters: number) {
  const { minimum, maximum } = streetNearPlaneRange;
  return meters >= minimum && meters <= maximum && Math.round(meters * 100) / 100 === meters;
}
export const overviewTerrainTileSize = 512;
export const terrainSectorMeters = 512;

export function terrainSectorName([east, north]: readonly [number, number]) {
  const axis = (coordinate: number, positive: string, negative: string) => {
    const index = Math.floor(coordinate / terrainSectorMeters);
    return (
      (index < 0 ? negative : positive) + String(index < 0 ? -index : index + 1).padStart(2, "0")
    );
  };
  return `${axis(north, "n", "s")}_${axis(east, "e", "w")}`;
}

export function detailShardKey([column, row]: DetailCell) {
  return `${Math.floor(column / detailCellSize)}_${Math.floor(row / detailCellSize)}`;
}

export function terrainSectorBounds(
  north: string,
  east: string,
): readonly [number, number, number, number] {
  const index = (key: string, negative: string) => {
    const value = Number(key.slice(1));
    return key[0] === negative ? -value : value - 1;
  };
  const x = index(east, "w") * terrainSectorMeters,
    y = index(north, "s") * terrainSectorMeters;
  return [x, y, x + terrainSectorMeters, y + terrainSectorMeters];
}
