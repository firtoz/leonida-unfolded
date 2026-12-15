import { expect, test } from "bun:test";
import type {
  StreetAtmosphere,
  StreetEnvironment,
} from "../src/explore/environment/street-environment";
import {
  streetSkyScatteringAltitudes,
  streetSkyScatteringGrid,
  streetSkySolarBracket,
} from "../src/explore/environment/street-sky-scattering";
import { streetCloudNoiseSide } from "../src/explore/environment/street-cloud-noise";
import { streetLighting } from "../src/explore/lighting/street-lighting";
import { StreetWebgpuSkyFields } from "../src/explore/webgpu/street-webgpu-sky-scattering";

const air: StreetAtmosphere = {
  height: 80,
  rayleigh: [0.006, 0.013, 0.034, 8],
  mie: [0.005, 0.004, 0.003, 1],
  absorption: [0.001, 0.002, 0.001, 0.81],
};
const layer = {
  density: 1,
  base: [200],
  top: [1500],
  planetRadius: 6360,
  preset: "clear",
  atmosphere: air,
};
const environment: StreetEnvironment = {
  clock: [],
  clouds: [
    { ...layer, cover: 0.25 },
    { ...layer, cover: 0.75, planetRadius: 6371 },
  ],
};
const { solarSamples } = streetSkyScatteringGrid;
const levels = streetSkyScatteringAltitudes;

test("lighting retains the two source atmospheres until host scattering is available", () => {
  const { skyProfiles, skyScatter, sunDirection } = streetLighting(720, 0.375, environment);
  expect(skyScatter).toBeUndefined();
  expect(skyProfiles).toEqual({
    lower: { atmosphere: air, planetRadius: 6360 },
    upper: { atmosphere: air, planetRadius: 6371 },
    weatherMix: 0.25,
    sunZ: sunDirection[2],
  });
  const clouds = environment.clouds.map((item, i) => ({
    ...item,
    scatterTable: new Float32Array(solarSamples.length * levels * 3).fill(i),
  }));
  const host = streetLighting(720, 0.375, { ...environment, clouds });
  expect(host.skyProfiles).toBeUndefined();
  expect(host.skyScatter).toEqual(new Float32Array(levels * 3).fill(0.25));
  expect(streetSkySolarBracket(-1)).toEqual({ lowerIndex: 0, upperIndex: 0, solarMix: 0 });
  expect(streetSkySolarBracket(1).solarMix).toBe(1);
});

test("optional sky compute falls back on small limits and rejected pipelines", async () => {
  const limits = { maxStorageBufferBindingSize: 32 };
  const device = {
    limits,
    createShaderModule: () => ({}),
    createComputePipelineAsync: async () => {
      throw Error("unsupported");
    },
  } as unknown as GPUDevice;
  expect(await StreetWebgpuSkyFields.create(device)).toBeUndefined();
  limits.maxStorageBufferBindingSize = 1 << 27;
  expect(await StreetWebgpuSkyFields.create(device)).toBeUndefined();
});

test("sky dispatches reuse profile tables, restore uniform rows and retire transient volumes", async () => {
  const original = ["GPUBufferUsage", "GPUTextureUsage"].map((key) => ({
    key,
    descriptor: Object.getOwnPropertyDescriptor(globalThis, key),
  }));
  for (const { key } of original)
    Object.defineProperty(globalThis, key, {
      configurable: true,
      value: { COPY_SRC: 1, COPY_DST: 2, STORAGE: 4, TEXTURE_BINDING: 8 },
    });
  const calls: [string, ...number[]][] = [],
    copies: number[][] = [];
  let retired = 0,
    writes = 0,
    name = "";
  const encoder = {
    beginComputePass: () => ({
      setPipeline: (pipeline: { name: string }) => {
        name = pipeline.name;
      },
      setBindGroup() {},
      dispatchWorkgroups: (...shape: number[]) => {
        calls.push([name, ...shape]);
      },
      end() {},
    }),
    copyBufferToBuffer: (
      _: GPUBuffer,
      first: number,
      _to: GPUBuffer,
      offset: number,
      size: number,
    ) => copies.push([first, offset, size]),
    copyBufferToTexture: (
      src: { bytesPerRow: number; rowsPerImage: number },
      _: unknown,
      size: number[],
    ) => {
      expect(src.bytesPerRow % 256).toBe(0);
      expect(src.rowsPerImage).toBe(streetCloudNoiseSide);
      expect(size).toEqual(Array(3).fill(streetCloudNoiseSide));
    },
    finish() {},
  } as unknown as GPUCommandEncoder;
  const device = {
    limits: { maxStorageBufferBindingSize: 1 << 27 },
    createShaderModule: () => ({}),
    createComputePipelineAsync: async ({ compute }: GPUComputePipelineDescriptor) => ({
      name: compute.entryPoint,
      getBindGroupLayout: () => ({}),
    }),
    createBuffer: ({ size }: GPUBufferDescriptor) => ({
      getMappedRange: () => new ArrayBuffer(size),
      unmap() {},
      destroy() {
        retired++;
      },
    }),
    createTexture: ({ format }: GPUTextureDescriptor) => {
      expect(format).toBe("rg8unorm");
      return {
        createView: () => ({}),
        destroy() {
          retired++;
        },
      };
    },
    createCommandEncoder: () => encoder,
    createBindGroup: () => ({}),
    queue: {
      writeBuffer() {
        writes++;
      },
      submit() {},
    },
  } as unknown as GPUDevice;
  try {
    const fields = await StreetWebgpuSkyFields.create(device);
    if (!fields) throw Error("Sky compute missing");
    const material = streetLighting(720, 0.375, environment).skyProfiles!;
    const buffer = {} as GPUBuffer;
    const offset = 256;
    fields.write(encoder, material, buffer, offset);
    fields.write(encoder, material, buffer, offset);
    fields.write(encoder, { ...material }, buffer, offset);
    fields.write(encoder, { ...material, sunZ: 0.1 }, buffer, offset);
    fields.write(encoder, { ...material, upper: material.lower }, buffer, offset);
    fields.write(encoder, { ...material, upper: material.lower, weatherMix: 0.9 }, buffer, offset);
    expect(writes).toBe(3);
    expect(calls).toEqual([
      ["scatter", levels, solarSamples.length, 2],
      ["interpolate", 1],
      ["interpolate", 1],
      ["scatter", levels, solarSamples.length, 1],
      ["interpolate", 1],
    ]);
    const bytes = levels * 4 * Float32Array.BYTES_PER_ELEMENT;
    expect(copies).toEqual(Array(6).fill([bytes * 2 * solarSamples.length, offset, bytes]));
    const noise = fields.bakeNoise();
    const [, x, y, z] = calls.at(-1)!;
    expect(x * 2).toBe(y);
    expect(y).toBe(z);
    expect(retired).toBe(2);
    noise.texture.destroy();
    const interrupted = new Error("Device lost");
    device.createTexture = () => {
      throw interrupted;
    };
    expect(() => fields.bakeNoise()).toThrow(interrupted);
    expect(retired).toBe(5);
    fields.dispose();
    expect(retired).toBe(7);
  } finally {
    for (const { key, descriptor } of original) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
});
