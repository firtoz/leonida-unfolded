import type { NativeTerrainCell } from "../terrain/street-native-terrain";
import { streetMeshCacheVersions } from "../assets/street-cache-versions";
import type { StreetAssetCache } from "../assets/street-asset-cache.idb";
import type { Archive } from "../../archives/archive.disk";
import type { DetailProfile } from "../assets/street-detail";
import { readPlacement } from "../assets/street-placement";
import type { StreetAsset, Vec3, AppearanceBuilder } from "../assets/street-mesh-types";
import { matchedGroundAtlas, chunk } from "../assets/street-mesh-placements";
import { indexedDrawableBlocks, drawableBlocks } from "../assets/street-drawable-resource.disk";
import { appendDrawable } from "../assets/street-drawable-mesh";
import { cachedMeshBytes } from "./street-region-assets";

export async function decodeStreetTerrainCell(
  col: number,
  row: number,
  source: NativeTerrainCell,
  detail: boolean,
  {
    archive,
    detailProfile,
    withMaterials,
    localCache,
    baseDrawable,
    instanceTable,
    noteSkipped,
    active,
  }: {
    archive: Archive;
    detailProfile: DetailProfile | undefined;
    withMaterials: boolean;
    localCache: StreetAssetCache | undefined;
    baseDrawable: (
      entry: StreetAsset,
    ) => Promise<
      readonly [ReturnType<typeof readPlacement>, Awaited<ReturnType<typeof indexedDrawableBlocks>>]
    >;
    instanceTable: (range: number[]) => Promise<DataView>;
    noteSkipped: () => void;
    active?: () => boolean;
  },
) {
  const id = `${col},${row}`;
  const key = `terrain-v${detail ? streetMeshCacheVersions.detailedTerrain : streetMeshCacheVersions.overviewTerrain}:${Number(withMaterials)}:${id}:${Number(detail)}:native`;
  const saved = await localCache?.get("mesh", key);
  if (saved) return saved;
  const origin: Vec3 = [col * 128, row * 128, 0],
    vertices: number[] = [],
    indices: number[] = [];
  const appearance: AppearanceBuilder = {
    uv: [],
    spans: [],
    normals: withMaterials ? [] : undefined,
  };
  let incomplete = false;
  for (const entry of source.assets) {
    if (active?.() === false) return;
    const { name } = entry;
    const v = vertices.length,
      i = indices.length;
    const spanCount = appearance.spans.length,
      last = appearance.spans.at(-1),
      lastCount = last?.count;
    const normalCount = appearance.normals?.length ?? 0;
    const tintUvCount = appearance.terrainTintUV?.length ?? 0;
    const blendCount = appearance.decalBlend?.length ?? 0;
    const restoreBase = () => {
      vertices.length = v;
      indices.length = i;
      appearance.uv.length = v / 2;
      appearance.spans.length = spanCount;
      if (appearance.normals) appearance.normals.length = normalCount;
      if (appearance.terrainTintUV) appearance.terrainTintUV.length = tintUvCount;
      if (appearance.decalBlend) appearance.decalBlend.length = blendCount;
      if (last && lastCount !== undefined) last.count = lastCount;
    };
    try {
      const high = detail ? detailProfile?.[name] : undefined;
      if (high) {
        let fallback: string | undefined;
        try {
          const [transform, blocks] = await baseDrawable(entry);
          if (active?.() === false) return;
          const lowVertices: number[] = [],
            lowAppearance: AppearanceBuilder = { uv: [], spans: [] };
          appendDrawable(
            blocks,
            entry,
            0,
            0,
            transform,
            origin,
            65,
            lowVertices,
            [],
            true,
            lowAppearance,
            undefined,
            entry.geometryDescriptor,
          );
          fallback = matchedGroundAtlas(lowVertices, lowAppearance);
        } catch {
          // The high-detail mesh can still use its own materials.
        }
        for (const part of Array.isArray(high) ? high : [high]) {
          const [transform, blocks] = part.indexed
            ? await baseDrawable(part)
            : await Promise.all([
                instanceTable(part.instance).then((data) =>
                  readPlacement(data, part.at, part.hash),
                ),
                drawableBlocks(archive, part.streams, part.system),
              ]);
          if (active?.() === false) return;
          appendDrawable(
            blocks,
            part.indexed ? part : part.name,
            0,
            0,
            transform,
            origin,
            65,
            vertices,
            indices,
            true,
            appearance,
            part.parts,
            part.geometryDescriptor,
            false,
            withMaterials,
            fallback,
          );
        }
      } else {
        const [transform, blocks] = await baseDrawable(entry);
        if (active?.() === false) return;
        appendDrawable(
          blocks,
          entry,
          0,
          0,
          transform,
          origin,
          65,
          vertices,
          indices,
          true,
          appearance,
          undefined,
          entry.geometryDescriptor,
          true,
        );
      }
    } catch {
      // Keep the complete LOD cell if any part of its replacement fails.
      noteSkipped();
      incomplete = true;
      if (detail) return;
      restoreBase();
    }
  }
  if (!indices.length) return;
  const sectorFallbacks = appearance.terrainSectorFallbacks;
  if (sectorFallbacks)
    for (const { terrain, fallback } of appearance.spans)
      // Local parallax layers have already resolved their own sector inputs.
      if (
        terrain?.sectorHeightBlend &&
        !terrain.parallax &&
        !terrain.standaloneDpm &&
        fallback &&
        sectorFallbacks.has(fallback)
      )
        terrain.projectedDetail = true;
  const result = chunk(
    detail ? `${id}:detail` : id,
    "terrain",
    origin,
    vertices,
    indices,
    appearance,
  );
  if (detail) result.replaces = id;
  if (!incomplete) localCache?.put("mesh", key, result, cachedMeshBytes(result));
  return result;
}
