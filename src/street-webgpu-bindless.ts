import { streetWebgpuBindless } from "./street-webgpu-constants";

// Chromium's resource table preview is not yet in the standard WebGPU types.
export type StreetGpuResourceTable = {
  insert(resource: GPUTextureView | GPUSampler): number;
  remove(slot: number): void;
  destroy(): void;
};

type ResourceTableDevice = GPUDevice & {
  createResourceTable?(descriptor: { size: number }): StreetGpuResourceTable;
};

export class StreetWebgpuTextureTable {
  private readonly slots = new WeakMap<GPUTexture, number>();
  private readonly retired: { slot: number; texture: GPUTexture }[] = [];
  private fullFrame = -1;

  constructor(
    readonly table: StreetGpuResourceTable,
    sampler: GPUSampler,
  ) {
    const slot = table.insert(sampler);
    if (slot !== streetWebgpuBindless.samplerSlot)
      throw Error("Unexpected sampler slot in the empty WebGPU texture table.");
  }

  slot(texture: GPUTexture, frame: number) {
    const assigned = this.slots.get(texture);
    if (assigned !== undefined) return assigned;
    if (this.fullFrame === frame) return undefined;
    try {
      // A table entry must be sampling-only, even if the texture was
      // also allocated as a render target for mip generation.
      const view = texture.createView({ usage: GPUTextureUsage.TEXTURE_BINDING });
      const slot = this.table.insert(view);
      this.slots.set(texture, slot);
      return slot;
    } catch (error) {
      if (!(error instanceof DOMException) || error.name !== "OperationError") throw error;
      this.fullFrame = frame;
      return undefined;
    }
  }

  retire(texture: GPUTexture, encoding: boolean) {
    const slot = this.slots.get(texture);
    if (slot === undefined) return false;
    this.slots.delete(texture);
    if (encoding) this.retired.push({ slot, texture });
    else {
      this.table.remove(slot);
      texture.destroy();
    }
    return true;
  }

  releaseSubmitted() {
    for (const { slot, texture } of this.retired) {
      this.table.remove(slot);
      texture.destroy();
    }
    this.retired.length = 0;
  }

  dispose() {
    this.table.destroy();
    this.retired.length = 0;
  }
}

export function createStreetGpuResourceTable(device: GPUDevice) {
  return (device as ResourceTableDevice).createResourceTable?.({
    size: streetWebgpuBindless.tableSlots,
  });
}
