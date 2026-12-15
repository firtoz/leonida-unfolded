import type { StreetTextureHandle } from "../materials/street-texture-handle";
import {
  terrainHeightPrefix,
  terrainNormalPrefix,
  terrainColorPrefix,
  terrainNativeColorPrefix,
} from "../terrain/street-terrain-material";
import type { StreetWebgpuPreview } from "../webgpu/street-webgpu-preview";
import type { GpuDiffuse } from "../webgpu/street-webgpu-resources";
import type { StreetWorld } from "./street-world";
import { terrainReturnBudget, terrainTextureBudget } from "./street-world-render-inputs.hot";
import type { NativeTextureRecipe } from "./street-world-types";

const layerPrefixes = [
  terrainColorPrefix,
  terrainNativeColorPrefix,
  terrainHeightPrefix,
  terrainNormalPrefix,
];

type InactiveLayer = {
  handle: StreetTextureHandle;
  recipe: NativeTextureRecipe;
  allocation: GpuDiffuse;
  size: number;
  bytes: number;
};

// A small camera turn can drop a whole layer group from the next plan.
// Detach it from all material lookup maps while retaining the GPU allocation.
export class StreetTerrainReturns {
  private readonly layers = new Map<string, InactiveLayer>();
  private bytes = 0;
  private peak = 0;

  constructor(
    private readonly world: StreetWorld,
    private readonly preview: StreetWebgpuPreview,
  ) {}

  private release(id: string, layer: InactiveLayer) {
    this.layers.delete(id);
    this.bytes -= layer.bytes;
    this.world.deleteMaterialTexture(layer.handle);
  }

  clear() {
    for (const [id, layer] of this.layers) this.release(id, layer);
    this.peak = 0;
  }

  private get enabled() {
    return (
      !this.world.loading && this.world.usesNativeRenderer && this.preview.canRetainTerrainLayers
    );
  }

  private valid(id: string, layer: InactiveLayer) {
    const { world, preview } = this;
    return (
      !world.terrainMissing.has(id) &&
      !world.terrainPending.has(id) &&
      !world.terrainTextures.has(id) &&
      preview.inactiveTerrainAllocation(id, layer.handle) === layer.allocation
    );
  }

  // Foreground selection precedes publication of the next plan.
  willReturn(id: string) {
    const layer = this.layers.get(id);
    return Boolean(
      layer && this.enabled && !this.world.terrainWanted.has(id) && this.valid(id, layer),
    );
  }

  prepare(previous?: ReadonlySet<string>) {
    const { world } = this;
    if (!this.enabled) {
      this.clear();
      return;
    }
    if (previous) {
      for (const [id, layer] of this.layers) {
        if (!this.valid(id, layer)) {
          this.release(id, layer);
          continue;
        }
        if (previous.has(id) || !world.terrainWanted.has(id)) continue;
        this.layers.delete(id);
        this.bytes -= layer.bytes;
        world.nativeTextureRecipes.set(layer.handle, layer.recipe);
        world.terrainTextures.set(id, layer.handle);
        world.terrainTextureSizes.set(id, layer.size);
        world.terrainTextureBytes += layer.size;
      }
    }
    return this;
  }

  keep(id: string, handle: StreetTextureHandle, size: number) {
    const { world, preview } = this;
    if (
      handle.webgl ||
      !Number.isFinite(size) ||
      size <= 0 ||
      size > terrainTextureBudget ||
      world.terrainPending.has(id) ||
      world.terrainMissing.has(id) ||
      !layerPrefixes.some((prefix) => id.startsWith(prefix))
    )
      return false;
    const recipe = world.nativeTextureRecipes.get(handle);
    if (!recipe || recipe.id !== id || recipe.ground) return false;
    const allocation = preview.inactiveTerrainAllocation(id, handle);
    if (!allocation || !Number.isFinite(allocation.bytes) || allocation.bytes <= 0) return false;
    for (const reload of world.nativeReloads.values()) if (reload.handle === handle) return false;
    const bytes = Math.max(size, allocation.bytes);
    if (bytes > terrainTextureBudget) return false;
    // No speculative uploads or recovery reads while the layer is inactive.
    world.nativeTextureRecipes.delete(handle);
    preview.forgetTextureSource(handle);
    this.layers.set(id, { handle, recipe, allocation, size, bytes });
    this.bytes += bytes;
    return true;
  }

  balance() {
    const active = this.world.terrainTextureBytes;
    const { maximumBytes, maximumOverlapBytes, overlapFraction } = terrainReturnBudget;
    const overlap = Math.min(maximumOverlapBytes, Math.floor(this.peak * overlapFraction));
    const available = Math.min(maximumBytes, this.peak + overlap - active);
    // Inactive layers never raise the peak or trigger a new allocation.
    for (const [id, layer] of this.layers) {
      if (this.bytes <= available) break;
      this.release(id, layer);
    }
    this.peak = Math.max(this.peak, active);
  }
}
