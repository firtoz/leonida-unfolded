import { expect, test } from "bun:test";
import {
  StreetWebgpuTextureTable,
  type StreetGpuResourceTable,
} from "../src/explore/webgpu/street-webgpu-bindless";

test("a retired texture's binding survives until the current frame is submitted", () => {
  const removed: number[] = [];
  let next = 0;
  const table: StreetGpuResourceTable = {
    insert: () => next++,
    remove: (slot) => removed.push(slot),
    destroy() {},
  };
  const registry = new StreetWebgpuTextureTable(table, {} as GPUSampler);
  const destroyed: string[] = [];
  const texture = (name: string) =>
    ({
      createView: () => ({}) as GPUTextureView,
      destroy: () => destroyed.push(name),
    }) as GPUTexture;
  const previous = texture("previous");
  const replacement = texture("replacement");
  const createView = previous.createView;
  const views: GPUTextureViewDescriptor[] = [];
  previous.createView = (descriptor) => {
    views.push(descriptor!);
    return createView();
  };

  const previousUsage = globalThis.GPUTextureUsage;
  Object.defineProperty(globalThis, "GPUTextureUsage", {
    configurable: true,
    value: { TEXTURE_BINDING: 4 },
  });
  try {
    expect(registry.slot(previous, 1)).toBe(1);
    expect(registry.slot(previous, 1)).toBe(1);
    expect(views).toEqual([{ usage: GPUTextureUsage.TEXTURE_BINDING }]);
    expect(registry.retire(previous, true)).toBe(true);
    expect(registry.slot(replacement, 1)).toBe(2);
    expect(removed).toEqual([]);
    expect(destroyed).toEqual([]);
    registry.releaseSubmitted();
    expect(removed).toEqual([1]);
    expect(destroyed).toEqual(["previous"]);
    expect(registry.retire(previous, false)).toBe(false);
    expect(registry.retire(replacement, false)).toBe(true);
    expect(removed).toEqual([1, 2]);
  } finally {
    if (previousUsage)
      Object.defineProperty(globalThis, "GPUTextureUsage", {
        configurable: true,
        value: previousUsage,
      });
    else Reflect.deleteProperty(globalThis, "GPUTextureUsage");
  }
});
