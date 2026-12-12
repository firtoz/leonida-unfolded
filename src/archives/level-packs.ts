// Optional platform content. Preserve the original levels offsets for saved indexes.
// Blob parts let geometry workers address both files without copying their payloads.
export const storyPackPath = "pack/story000/story000.rpf";
export const storyTerrainImages = "data/ttdb/terrain/story000/ttdb_terrain_image_based.ttpf";
export const storyMaps = "data/ttdb/maps/story000/ttdb_maps.ttpf";
export function levelData(levels: Blob, story?: Blob) {
  return story?.size ? new Blob([levels, story]) : levels;
}
