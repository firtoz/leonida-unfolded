import type { StreetChunk } from "../assets/street-mesh";
import type { StreetTextureHandle } from "../materials/street-texture-handle";
import { streetTexturePlanning } from "../streaming/street-streaming-constants";
import { terrainWeightPrefix, type TerrainLayers } from "../terrain/street-terrain-material";
import type { StreetWebgpuTerrainInputs } from "../webgpu/street-webgpu-terrain";
import type { StreetDrawSpan } from "./street-world-types";

const historySize = streetTexturePlanning.terrainLayerHistoryEntries;

type TerrainLayerSelection = {
  revision: number;
  mesh: StreetChunk;
  detail: boolean;
  layers: StreetTextureHandle[];
  wrapMask: boolean;
  readySpxNormals: boolean;
  inputs: StreetWebgpuTerrainInputs;
};

// A span can depend on optional normals or detail maps that were absent on
// its first draw. Invalidate on arrivals as well as replacements and eviction.
export class StreetTerrainTextures extends Map<string, StreetTextureHandle> {
  private selections?: WeakMap<StreetDrawSpan, TerrainLayerSelection>;
  private revision = 0;
  private readonly changes: string[] = [];

  override set(key: string, handle: StreetTextureHandle) {
    if (this.selections && this.get(key) !== handle)
      this.changes[this.revision++ % historySize] = key;
    return super.set(key, handle);
  }

  override delete(key: string) {
    const removed = super.delete(key);
    if (removed && this.selections) this.changes[this.revision++ % historySize] = key;
    return removed;
  }

  override clear() {
    this.selections = undefined;
    this.revision = 0;
    this.changes.length = 0;
    super.clear();
  }

  // A few changed handles should not evict every visible layer. Recheck
  // only the changed keys, falling back to fresh inputs after long absences.
  private current(selection: TerrainLayerSelection, material: TerrainLayers) {
    if (this.revision - selection.revision > historySize) return false;
    for (let i = selection.revision; i < this.revision; i++) {
      const id = this.changes[i % historySize];
      if (
        id === material.tint?.texture ||
        id === material.parallax?.control ||
        id === material.surfaceNormal?.texture ||
        material.textures.includes(id) ||
        material.normals?.textures.includes(id) ||
        (selection.detail && material.detail?.textures.includes(id))
      )
        return false;
    }
    selection.revision = this.revision;
    return true;
  }

  resolve(
    mesh: StreetChunk,
    span: StreetDrawSpan,
    material: TerrainLayers,
    detail: boolean,
    native: boolean,
    atlas: StreetTextureHandle | undefined,
    blendPage: StreetTextureHandle | undefined,
  ) {
    // The projected atlas and sector page live in separate texture maps.
    const prior = native && this.selections?.get(span);
    if (
      prior &&
      prior.mesh === mesh &&
      prior.detail === detail &&
      prior.inputs.material === material &&
      prior.inputs.atlas === atlas &&
      prior.inputs.sectorBlend?.texture === blendPage &&
      (prior.revision === this.revision || this.current(prior, material))
    )
      return prior;
    if (prior) this.selections!.delete(span);

    const sectorBlend =
      native && blendPage && span.textureBounds
        ? { texture: blendPage, bounds: span.textureBounds }
        : undefined;
    const tint = material.tint;
    const tintTexture = tint && this.get(tint.texture);
    const parallaxControl = material.parallax && this.get(material.parallax.control);
    if (
      (material.sectorBlendPage && !sectorBlend) ||
      (material.parallax && (!parallaxControl || (!tintTexture && (!native || tint)))) ||
      ((material.projectedDetail || material.spxStatic) && !atlas) ||
      ((material.vertexWeightUV || material.nativeLocalBlend || material.standaloneDpm) &&
        tint &&
        !tintTexture)
    )
      return;
    const layers = material.textures.map((id) => this.get(id));
    if (!layers.every((layer) => layer !== undefined)) return;

    const first = material.vertexWeightUV ? 0 : 1;
    const wrapMask = Boolean(
      material.standaloneDpm ||
      ((material.nativeLocalBlend || material.parallax) && material.maskUV === 3),
    );
    const maps = detail ? material.detail?.textures.map((id) => this.get(id)) : undefined;
    const normal = material.normals;
    const normals =
      mesh.terrainTangents && normal
        ? normal.textures.map((id, i) => (normal.strength[i] > 0 ? this.get(id) : undefined))
        : undefined;
    const hasNormals = normals?.some(Boolean);
    const selection: TerrainLayerSelection = {
      revision: this.revision,
      mesh,
      detail,
      layers,
      wrapMask,
      readySpxNormals:
        !material.spxStatic ||
        Boolean(normals && normal?.strength.every((gain, i) => gain === 0 || normals[i])),
      inputs: {
        material,
        colors: layers.slice(first, first + 4),
        heights: layers.length === first + 8 ? layers.slice(first + 4) : undefined,
        mask: material.vertexWeightUV ? undefined : layers[0],
        maskClamp:
          material.maskClamp ||
          (!wrapMask && material.textures[0]?.startsWith(terrainWeightPrefix)),
        atlas,
        sectorBlend,
        parallaxControl,
        surfaceNormal:
          hasNormals && material.surfaceNormal
            ? this.get(material.surfaceNormal.texture)
            : undefined,
        details: maps?.every((map) => map !== undefined) ? maps : undefined,
        normals: hasNormals ? normals : undefined,
        tint: tintTexture,
        vertexTint: Boolean(material.vertexTint && mesh.terrainColors),
      },
    };
    if (native) (this.selections ??= new WeakMap()).set(span, selection);
    return selection;
  }
}
