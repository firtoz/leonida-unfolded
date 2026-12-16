import type { StreetTextureHandle } from "../materials/street-texture-handle";
import {
  streetDistance,
  streetGeometryApproach,
  type StreetStreamView,
} from "../streaming/street-priority";
import { streetTexturePlanning } from "../streaming/street-streaming-constants";
import {
  streetWebgpuCoarseProps,
  streetWebgpuMeshRecovery,
} from "../webgpu/street-webgpu-constants";
import { streetRigidInstanceLayout } from "./street-instance-layout";
import { textureOrder } from "./street-world-render-inputs.hot";
import type { Chunk } from "./street-world-types";

type Owner = "region" | "interior" | "vegetation";

export function streetChunkOwner({ mesh }: Chunk): Owner {
  return mesh.interior ? "interior" : mesh.vegetation !== undefined ? "vegetation" : "region";
}

function change(counts: Map<string, number>, id: string, delta: number) {
  const count = (counts.get(id) ?? 0) + delta;
  if (count) counts.set(id, count);
  else counts.delete(id);
}

// Account for every owner, including repeated references within a mesh.
// Sector detail is a live quality choice, so retain those counts separately.
export class StreetInstalledMaterials {
  readonly byOwner = {
    region: new Map<string, Chunk>(),
    interior: new Map<string, Chunk>(),
    vegetation: new Map<string, Chunk>(),
  };
  private readonly textures = new Map<string, number>();
  private readonly sectors = new Map<string, number>();
  private readonly packed = new Map<string, Chunk>();
  private readonly trees = new Set<Chunk>();
  private readonly coarseStructures = new Set<Chunk>();
  private readonly repeatedProps = new Set<Chunk>();
  private reorder = false;

  private count({ mesh }: Chunk, delta: number) {
    const uses = this.textures;
    for (const { texture, fallback, decalLayers, road, terrain } of mesh.appearance?.spans ?? []) {
      if (texture) change(uses, texture, delta);
      if (terrain?.sectorPage) change(this.sectors, terrain.sectorPage, delta);
      if (terrain?.sectorBlendPage) change(uses, terrain.sectorBlendPage, delta);
      if (fallback) change(uses, fallback, delta);
      if (decalLayers) for (const id of decalLayers) if (id) change(uses, id, delta);
      if (!road) continue;
      for (const id of road.textures) change(uses, id, delta);
      if (road.height) for (const id of road.height.textures) if (id) change(uses, id, delta);
      if (road.tint) change(uses, road.tint.texture, delta);
      if (road.parallax) change(uses, road.parallax.texture, delta);
    }
  }

  install(chunk: Chunk, previous?: Chunk) {
    const id = chunk.mesh.id;
    const owner = streetChunkOwner(chunk);
    if (previous) {
      this.trees.delete(previous);
      this.coarseStructures.delete(previous);
      this.repeatedProps.delete(previous);
      this.count(previous, -1);
      const before = streetChunkOwner(previous);
      if (before !== owner) this.byOwner[before].delete(id);
      // A replacement keeps the original key's position in the scene.
      if (!previous.mesh.packedSlodCenter && chunk.mesh.packedSlodCenter) this.reorder = true;
    }
    this.byOwner[owner].set(id, chunk);
    if (
      !chunk.mesh.packedSlodCenter &&
      !chunk.mesh.packedVegetationTint &&
      (chunk.nativeCanopyTexture || (chunk.nativeFoliage && chunk.textureDemand?.nativeMeshSpans))
    )
      this.trees.add(chunk);
    const { mesh } = chunk;
    if (
      mesh.kind === "structure" &&
      mesh.placementLod?.children === 1 &&
      mesh.appearance &&
      !mesh.interior &&
      !mesh.instances &&
      !mesh.packedSlodCenter &&
      !chunk.nativeFoliage
    )
      this.coarseStructures.add(chunk);
    if (
      mesh.kind === "prop" &&
      mesh.instances &&
      !mesh.instances.affine &&
      mesh.instances.poses.length > streetRigidInstanceLayout.strideFloats &&
      mesh.appearance &&
      !mesh.interior &&
      !chunk.nativeFoliage
    )
      this.repeatedProps.add(chunk);
    if (chunk.mesh.packedSlodCenter) this.packed.set(id, chunk);
    else if (previous?.mesh.packedSlodCenter) this.packed.delete(id);
    this.count(chunk, 1);
  }

  remove(chunk: Chunk) {
    this.trees.delete(chunk);
    this.coarseStructures.delete(chunk);
    this.repeatedProps.delete(chunk);
    this.byOwner[streetChunkOwner(chunk)].delete(chunk.mesh.id);
    if (chunk.mesh.packedSlodCenter) this.packed.delete(chunk.mesh.id);
    this.count(chunk, -1);
  }

  has(id: string, sectorDetail: boolean) {
    return this.textures.has(id) || (sectorDetail && this.sectors.has(id));
  }

  // A turn can expose nearby tree crowns before another read and upload
  // finish. Only visit installed tree groups, including placed trees whose
  // meshes arrive on the region stream instead of the vegetation stream.
  nearbyTrees(
    eye: StreetStreamView["eye"],
    textures: ReadonlyMap<string, StreetTextureHandle | null>,
    hidden?: (chunk: Chunk) => boolean,
  ) {
    const colors = new Map<string, number>();
    const atlases = new Map<string, number>();
    for (const chunk of this.trees) {
      const range = streetDistance(chunk.bounds, eye);
      if (range > streetWebgpuMeshRecovery.foliageRangeMeters ** 2 || hidden?.(chunk)) continue;
      const atlas = chunk.nativeCanopyTexture;
      if (atlas) {
        if (range < (atlases.get(atlas) ?? Infinity)) atlases.set(atlas, range);
        continue;
      }
      const spans = chunk.mesh.appearance!.spans;
      for (const index of chunk.textureDemand!.nativeMeshSpans!) {
        const id = spans[index].texture!;
        if (range < (colors.get(id) ?? Infinity) && textures.get(id) !== null)
          colors.set(id, range);
      }
    }
    return {
      colors: textureOrder(colors, streetTexturePlanning.nearbyTreeColors),
      atlases: textureOrder(atlases, streetTexturePlanning.nearbyCanopyAtlases),
    };
  }

  // A whole row of props can become visible together. Reserve separate
  // slots so a dense group cannot crowd out single-child structures.
  approachingOpaqueColors(
    camera: StreetStreamView,
    textures: ReadonlyMap<string, StreetTextureHandle | null>,
    hidden?: (chunk: Chunk) => boolean,
  ) {
    const approach = streetGeometryApproach(camera);
    const colors = new Map<string, number>();
    const include = (chunk: Chunk, maxRangeSquared: number) => {
      if (!approach(chunk.bounds)) return;
      const range = streetDistance(chunk.bounds, camera.eye);
      if (range > maxRangeSquared || hidden?.(chunk)) return;
      for (const { texture, count, overlay, cutout } of chunk.mesh.appearance!.spans) {
        if (
          count &&
          !overlay &&
          !cutout &&
          texture?.startsWith("0x") &&
          range < (colors.get(texture) ?? Infinity) &&
          textures.get(texture) !== null
        )
          colors.set(texture, range);
      }
    };
    for (const chunk of this.coarseStructures) include(chunk, Infinity);
    const result = textureOrder(colors, streetTexturePlanning.turnStructureColors);
    if (this.repeatedProps.size) {
      colors.clear();
      for (const chunk of this.repeatedProps)
        include(chunk, streetWebgpuCoarseProps.rangeMeters ** 2);
      for (const id of result) colors.delete(id);
      result.push(...textureOrder(colors, streetTexturePlanning.turnPropColors));
    }
    return result;
  }

  packedGroups(chunks: ReadonlyMap<string, Chunk>) {
    if (this.reorder) {
      this.packed.clear();
      for (const [id, chunk] of chunks) if (chunk.mesh.packedSlodCenter) this.packed.set(id, chunk);
      this.reorder = false;
    }
    return this.packed.values();
  }
}
