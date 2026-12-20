import { expect, test } from "bun:test";
import type { StreetChunk } from "../src/explore/assets/street-mesh-types";
import { streetWebgpuObjectPassHot } from "../src/explore/webgpu/street-webgpu-object-pass.hot";

test("packed cards use authored projection spans and preserve regular TreeInfo coverage", () => {
  const originalUsage = globalThis.GPUBufferUsage;
  globalThis.GPUBufferUsage = { UNIFORM: 1, COPY_DST: 2 } as typeof GPUBufferUsage;
  try {
    const uniforms: Float32Array[] = [];
    const submit = () => {};
    const preview = {
      pass: {
        setPipeline: submit,
        setVertexBuffer: submit,
        setIndexBuffer: submit,
        setBindGroup: submit,
        drawIndexed: submit,
      },
      useTextureInput: () => true,
      textureForDraw: () => ({ group: {} }),
      mesh: () => ({}),
      ensurePropGeometry: () => true,
      canopyShape: () => undefined,
      canopyPipeline: {},
      canopyParameters: new Map(),
      device: {
        createBuffer: () => ({}),
        createBindGroup: () => ({}),
        queue: {
          writeBuffer: (_buffer: unknown, _offset: number, values: Float32Array) =>
            uniforms.push(values.slice()),
        },
      },
      bindInteriorClip: submit,
      bindAuxiliaryVertexBuffer: submit,
      colorMipMaterial: (material: object) => material,
      textureFirstMip: () => 0,
    };
    const draw = (options: Partial<StreetChunk>) => {
      const mesh = {
        instances: { affine: true, poses: new Float32Array(16) },
        ...options,
      } as StreetChunk;
      expect(
        streetWebgpuObjectPassHot.drawCanopy.call(
          preview,
          mesh,
          0,
          6,
          { webgl: null },
          undefined,
          undefined,
          0,
          0,
        ),
      ).toBe(true);
    };
    const canopyCoverage = [0.1, 0.75] as const;
    draw({ canopyCoverage });
    draw({});
    draw({ canopyCoverage, cropCanopy: true });
    draw({ canopyCoverage, packedSlodCenter: [0, 0, 1] });
    draw({
      canopyCoverage,
      packedSlodCenter: [0, 0, 1],
      packedSlodProjection: [0.25, 1],
    });
    expect(uniforms.map((values) => [...values.slice(8, 10)])).toEqual([
      [0, 0],
      [0, 0],
      [0, 0],
      [1, 1],
      [0.25, 1],
    ]);
    expect(uniforms.map((values) => [...values.slice(22, 24)])).toEqual([
      [Math.fround(0.1), 0.75],
      [0, 0],
      [0, 0],
      [0, 0],
      [0, 0],
    ]);
  } finally {
    if (originalUsage) globalThis.GPUBufferUsage = originalUsage;
    else Reflect.deleteProperty(globalThis, "GPUBufferUsage");
  }
});
