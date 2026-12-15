import { roadTintPrefix, type RoadLayers } from "../materials/street-road-material";
import type { StreetChunk } from "../assets/street-mesh";
import type { StreetWebgpuRoadInputs } from "../webgpu/street-webgpu-road";
import type { StreetTextureHandle } from "../materials/street-texture-handle";
import { streetTexturePlanning } from "../streaming/street-streaming-constants";
import type { StreetDrawSpan } from "./street-world-types";
import type { StreetWorld } from "./street-world";

type RoadSources = Pick<
  StreetWorld,
  | "textures"
  | "closeTextures"
  | "groundTextures"
  | "terrainTextures"
  | "compressedRoadHeights"
  | "roadColorLuminance"
  | "terrainDetailSupported"
>;

export function resolveStreetRoad(
  world: RoadSources,
  mesh: StreetChunk,
  span: StreetDrawSpan,
  road: RoadLayers,
) {
  const layers = road.textures
    .slice(road.vertexOnly ? 0 : 1)
    .map((id) => world.closeTextures.get(id) ?? world.textures.get(id));
  const mask = road.vertexOnly ? undefined : world.textures.get(road.textures[0]);
  const heights = road.height?.textures.map((id) => (id ? world.textures.get(id) : null));
  const authoredInputs = Boolean(
    mesh.terrainColors && (road.vertexOnly || mask) && heights?.every(Boolean),
  );
  const authoredLocal = Boolean(road.localVertexColor && authoredInputs);
  const tint = road.tint,
    tintTexture = tint && world.textures.get(tint.texture);
  const authoredTint = Boolean(tint?.vertexScale && tintTexture && authoredInputs);
  const projected = road.useProjectedColor && !authoredLocal && !authoredTint;
  const atlas = projected && span.fallback ? world.groundTextures.get(span.fallback) : undefined;
  const height =
    (road.localVertexColor && !authoredLocal) || (road.height?.optional && !heights?.every(Boolean))
      ? undefined
      : road.height;
  if (
    layers.every((layer) => layer) &&
    (road.vertexOnly || mask || atlas) &&
    (!projected || atlas) &&
    (!tint || tint.surfaceAlpha || tintTexture) &&
    (!height || height.textures.every((id, i) => !id || heights?.[i]))
  ) {
    const references = [
      world.roadColorLuminance.get(layers[0]!) ?? -1,
      world.roadColorLuminance.get(layers[1]!) ?? -1,
      world.roadColorLuminance.get(layers[2]!) ?? -1,
      world.roadColorLuminance.get(layers[3]!) ?? -1,
    ] as const;
    const packedHeight = [0, 1, 2, 3].map((i) =>
      Number(Boolean(heights?.[i] && world.compressedRoadHeights.has(heights[i]!))),
    );
    const detail = road.detail;
    const detailMaps = detail?.textures.map((id) => world.terrainTextures.get(id));
    const hasDetail = Boolean(
      (!road.localVertexColor || authoredLocal) && detailMaps?.every((map) => map !== undefined),
    );
    const normals = height && road.normals;
    const normalMaps = normals && normals.textures.map((id) => world.terrainTextures.get(id));
    const hasNormals = Boolean(
      world.terrainDetailSupported &&
      normalMaps &&
      normalMaps.every(Boolean) &&
      mesh.terrainTangents,
    );
    const parallax = authoredLocal && road.parallax;
    const control =
      parallax &&
      mesh.normals &&
      mesh.terrainSecondaryTangents &&
      mesh.decalOpacity &&
      world.textures.get(parallax.texture);
    const tintMode =
      tintTexture && tint?.vertexAmount && (!tint.vertexScale || authoredTint)
        ? authoredTint
          ? 3
          : 2
        : tintTexture && !tint?.surfaceAlpha
          ? 1
          : undefined;

    const inputs: StreetWebgpuRoadInputs = {
      material: road,
      colors: layers as StreetTextureHandle[],
      mask: mask || undefined,
      atlas: atlas || undefined,
      heights: height ? heights : undefined,
      references,
      packedHeight: [packedHeight[0], packedHeight[1], packedHeight[2], packedHeight[3]],
      heightMode: height ? (height.authored ? 2 : 1) : 0,
      localColor: authoredLocal,
      details: hasDetail ? (detailMaps as StreetTextureHandle[]) : undefined,
      normals: hasNormals ? (normalMaps as StreetTextureHandle[]) : undefined,
      tint: tintMode ? tintTexture || undefined : undefined,
      tintMode,
      tintClamp: tint?.texture.startsWith(roadTintPrefix),
      control: control || undefined,
    };
    return {
      inputs,
      layers,
      mask,
      heights,
      authoredLocal,
      tint,
      tintTexture,
      authoredTint,
      atlas,
      height,
      references,
      packedHeight,
      detail,
      detailMaps,
      hasDetail,
      normals,
      normalMaps,
      hasNormals,
      parallax,
      control,
    };
  }
}

type RoadSelection = {
  mesh: StreetChunk;
  material: RoadLayers;
  fallback?: string;
  detail: boolean;
  revision: number;
  selection: ReturnType<typeof resolveStreetRoad>;
};

const historySize = streetTexturePlanning.terrainLayerHistoryEntries;

// Record arrivals as well as removals. A close map or a newly decoded normal
// can change the selected layers even when the base texture stays resident.
export class StreetRoadLayers {
  private readonly spans = new WeakMap<StreetDrawSpan, RoadSelection>();
  private readonly changes: string[] = [];
  private revision = 0;

  constructor(private readonly world: RoadSources) {
    const changed = (id?: string) => {
      if (id === undefined) this.revision += historySize + 1;
      else this.changes[this.revision++ % historySize] = id;
    };
    world.textures.onChange =
      world.closeTextures.onChange =
      world.groundTextures.onChange =
      world.terrainTextures.onChange =
        changed;
  }

  private current(record: RoadSelection) {
    if (this.revision - record.revision > historySize) return false;
    const road = record.material;
    for (let i = record.revision; i < this.revision; i++) {
      const id = this.changes[i % historySize];
      if (
        id === record.fallback ||
        id === road.tint?.texture ||
        id === road.parallax?.texture ||
        road.textures.includes(id) ||
        road.height?.textures.includes(id) ||
        road.detail?.textures.includes(id) ||
        road.normals?.textures.includes(id)
      )
        return false;
    }
    record.revision = this.revision;
    return true;
  }

  resolve(mesh: StreetChunk, span: StreetDrawSpan, material: RoadLayers) {
    const detail = Boolean(this.world.terrainDetailSupported);
    const record = this.spans.get(span);
    if (
      record &&
      record.mesh === mesh &&
      record.material === material &&
      record.fallback === span.fallback &&
      record.detail === detail &&
      (record.revision === this.revision || this.current(record))
    )
      return record.selection;

    const selection = resolveStreetRoad(this.world, mesh, span, material);
    this.spans.set(span, {
      mesh,
      material,
      fallback: span.fallback,
      detail,
      revision: this.revision,
      selection,
    });
    return selection;
  }
}
