import { expect, test } from "bun:test";
import { streetWebgpuObjectPassHot as pass } from "../src/explore/webgpu/street-webgpu-object-pass.hot";
import type { StreetWebgpuCanopyEnvironment } from "../src/explore/webgpu/street-webgpu-canopy";
type Args = Parameters<typeof pass.drawCanopy>;

test("canopy uniforms skip unchanged values and refresh packed and regular draws independently", () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, "GPUBufferUsage");
  Object.defineProperty(globalThis, "GPUBufferUsage", {
    configurable: true,
    value: { UNIFORM: 1, COPY_DST: 2 },
  });
  try {
    const writes: Float32Array[] = [];
    const state = {
      ...pass,
      pass: {
        setPipeline() {},
        setVertexBuffer() {},
        setIndexBuffer() {},
        setBindGroup() {},
        drawIndexed() {},
      },
      device: {
        createBuffer: () => ({}),
        createBindGroup: () => ({}),
        queue: {
          writeBuffer(_buffer: unknown, _offset: number, data: Float32Array) {
            writes.push(data.slice());
          },
        },
      },
      canopyEnvironment: undefined as StreetWebgpuCanopyEnvironment | undefined,
      waterFrame: { lighting: true },
      canopyParameters: new WeakMap(),
      canopyPipeline: {},
      bindInteriorClip() {},
      bindAuxiliaryVertexBuffer() {},
      textureFirstMip: () => 0,
      useTextureInput: () => true,
      textureForDraw: () => ({}),
      mesh: () => ({}),
      ensurePropGeometry: () => true,
      canopyShape: () => undefined,
      colorMipMaterial: () => ({ group: {} }),
    };
    const tree = {
      instances: { affine: true, poses: new Float32Array(16) },
      canopyCoverage: [0.5, 0.25],
    } as Args[0];
    const packed = {
      ...tree,
      packedSlodCenter: [1, 2, 3],
      packedSlodProjection: [2, 1],
    } as Args[0];
    const draw = (mesh: Args[0], start = 0) =>
      pass.drawCanopy.call(state, mesh, 0, 6, {} as Args[3], undefined, [90, 120, 1], start, 25);
    expect(draw(tree)).toBe(true);
    expect(draw(tree)).toBe(true);
    expect(writes).toHaveLength(1);
    expect(draw(tree, 10)).toBe(true);
    expect(writes).toHaveLength(2);
    state.canopyEnvironment = {
      octaViewWeights: [1, 2, 3, 4],
      octaDiffuseTint: { rgb: [0.5, 0.25, 0.125], start: 50, range: 4 },
    };
    expect(draw(packed)).toBe(true);
    expect(draw(packed, 10)).toBe(true);
    expect(writes).toHaveLength(3);
    expect([...writes[2]]).toEqual([
      1, 2, 3, 1, 90, 120, 1, 0, 2, 1, 0, 0, 1, 2, 3, 4, 0.5, 0.25, 0.125, 0, 50, 0.25, 0, 0,
    ]);
    state.canopyEnvironment = undefined;
    expect(draw(tree, 10)).toBe(true);
    expect(writes).toHaveLength(3);
    expect(draw(packed)).toBe(true);
    expect([...writes[3]]).toEqual([
      1, 2, 3, 1, 90, 120, 1, 0, 2, 1, 0, 0, 0, 0, 0, 0, 1, 1, 1, 0, 0, 0, 0, 0,
    ]);
  } finally {
    if (previous) Object.defineProperty(globalThis, "GPUBufferUsage", previous);
    else Reflect.deleteProperty(globalThis, "GPUBufferUsage");
  }
});
