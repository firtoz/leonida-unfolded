import type { StreetChunk } from "../assets/street-mesh";
import type { StreetTextureHandle } from "../materials/street-texture-handle";
import { terrainWeightPrefix, type TerrainLayers } from "../terrain/street-terrain-material";
import type { StreetWebgpuTerrainInputs } from "../webgpu/street-webgpu-terrain";
import type { StreetDrawSpan } from "./street-world-types";

type TerrainLayerSelection = {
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

  override set(key: string, handle: StreetTextureHandle) {
    if (this.selections && this.get(key) !== handle) this.selections = undefined;
    return super.set(key, handle);
  }

  override delete(key: string) {
    const removed = super.delete(key);
    if (removed) this.selections = undefined;
    return removed;
  }

  override clear() {
    this.selections = undefined;
    super.clear();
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
      prior.inputs.sectorBlend?.texture === blendPage
    )
      return prior;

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
