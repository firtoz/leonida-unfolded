import { test, expect } from "bun:test";
import { streetWebgpuGeometryHot } from "../src/explore/webgpu/street-webgpu-geometry.hot";
import {
  streetWebgpuPlantSurface,
  streetWebgpuSurfaceCutout,
} from "../src/explore/webgpu/street-webgpu-constants";

const { propGroup } = streetWebgpuGeometryHot;
type Material = Parameters<typeof propGroup>[0];
type Inputs = Parameters<typeof propGroup>[2];
const material = () =>
  ({
    view: {},
    texture: {
      createView(descriptor: GPUTextureViewDescriptor) {
        expect(descriptor).toEqual({ dimension: "2d-array" });
        return {};
      },
    },
  }) as unknown as Material;

test("prop groups follow packed material values, sampler and all three texture views", () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, "GPUBufferUsage");
  Object.defineProperty(globalThis, "GPUBufferUsage", {
    configurable: true,
    value: { UNIFORM: 1, COPY_DST: 2 },
  });
  try {
    const diffuse = material(),
      normal = material();
    let spec: Material | undefined;
    const writes: Float32Array[] = [];
    const renderer = {
      fallback: material(),
      sampler: {},
      vegetationColorSampler: {},
      useTextureInput: () => !!spec,
      textureForDraw: () => spec,
      device: {
        createBuffer: () => ({}),
        queue: {
          writeBuffer(_buffer: unknown, _offset: number, data: ArrayBuffer) {
            writes.push(new Float32Array(data.slice(0)));
          },
        },
        createBindGroup: (descriptor: GPUBindGroupDescriptor) => ({
          entries: [...descriptor.entries],
        }),
      },
    };
    const group = (inputs: Inputs = {}, filter = true, n = normal) =>
      propGroup.call(renderer, diffuse, n, inputs, filter, true);
    const grass: Inputs = {
      grassCoverageGain: 0.6,
      vegetationFade: [40, 70, 2],
      foliageLighting: true,
      strength: 1,
      plantSurface: { spec: "surface", terrainNormalBlend: 0.75, grazing: 0.25 },
      plantSpec: {} as Inputs["plantSpec"],
    };
    const first = group(grass);
    const at = (g: GPUBindGroup, id: number) =>
      (g as unknown as { entries: GPUBindGroupEntry[] }).entries.find((e) => e.binding === id)
        ?.resource;
    expect(at(first, 3)).toBe(normal.plantView);
    expect(at(first, streetWebgpuPlantSurface.specBinding)).toBe(renderer.fallback.plantView);
    expect(normal.plantView).toBeDefined();
    expect(group({ ...grass, vegetationFade: [40, 70, 2] })).toBe(first);
    expect(writes).toHaveLength(1);
    expect(group({ ...grass, grassCoverageGain: 0.5 })).not.toBe(first);
    expect(group({ ...grass, vegetationFade: [39, 70, 2] })).not.toBe(first);
    expect(group({ ...grass, foliageLighting: false })).not.toBe(first);
    expect(group(grass, false)).not.toBe(first);
    expect(group(grass, true, material())).not.toBe(first);
    expect(group(grass)).toBe(first);
    spec = material();
    const late = group(grass);
    expect(late).not.toBe(first);
    expect(at(late, streetWebgpuPlantSurface.specBinding)).toBe(spec.plantView);
    expect(spec.plantView).toBeDefined();
    expect(writes.at(-1)![streetWebgpuPlantSurface.grazingWord]).toBe(0.25);
    expect(writes.at(-1)![streetWebgpuSurfaceCutout.modeWord]).toBe(
      streetWebgpuSurfaceCutout.grassCoverage,
    );
    spec = material();
    expect(group(grass)).not.toBe(late);
    const regular = group();
    expect(writes.at(-1)![streetWebgpuSurfaceCutout.modeWord]).toBe(0);
    expect(writes.at(-1)![streetWebgpuPlantSurface.terrainNormalBlendWord]).toBe(0);
    expect(writes.at(-1)![streetWebgpuPlantSurface.specPresentWord]).toBe(0);
    expect(group({ diffuseCutout: [0.2, 0.4, 0.9] })).not.toBe(regular);
    expect(group()).toBe(regular);
  } finally {
    if (previous) Object.defineProperty(globalThis, "GPUBufferUsage", previous);
    else Reflect.deleteProperty(globalThis, "GPUBufferUsage");
  }
});
