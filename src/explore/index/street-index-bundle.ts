import { streetIndexBundleHeader } from "../assets/street-cache-versions";
import type { IndexedPlacement } from "./street-index-placement";
import type { Footprint, IndexedVegetation } from "./street-index-scan";
import type { VegetationModel } from "../foliage/street-vegetation";
import type { StreetAsset } from "../assets/street-mesh";

export const indexFileName = "terrain-street.terrain-index";
export const indexFileExtension = ".terrain-index";
export const indexBundleMagic = streetIndexBundleHeader.magic;
export const indexShardSize = 256;
type Span = [number, number];
export type IndexManifest = {
  archive: { size: number; fingerprint: string };
  scanVersion?: number;
  terrain?: true;
  terrainLinks?: true;
  placementLods?: true;
  authoredLods?: true;
  stagedMaps?: true;
  propLods?: true;
  total: number;
  maps: number;
  vegetation: number;
  models: number;
  placements: number;
  plants: VegetationModel[];
  shards: Record<string, Span>;
};
export type IndexShard = {
  entities: IndexedPlacement[];
  models: VegetationModel[];
  vegetation: IndexedVegetation[];
};
export type ProxyShard = { skyline: StreetAsset[]; bridge: StreetAsset[] };
export function indexShardKey(x: number, y: number) {
  return `${Math.floor(x / indexShardSize)},${Math.floor(y / indexShardSize)}`;
}
export function* indexShardKeys([left, bottom, right, top]: Footprint) {
  for (let y = Math.floor(bottom / indexShardSize); y <= Math.floor(top / indexShardSize); y++)
    for (let x = Math.floor(left / indexShardSize); x <= Math.floor(right / indexShardSize); x++)
      yield `${x},${y}`;
}
