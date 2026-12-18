import { expect, test } from "bun:test";
import { requestWaterFingerprints } from "../src/explore/water/street-water-tiles.disk";
import { sampleStreetWaterTiles } from "../src/explore/webgpu/street-webgpu-water-fingerprints";

function tile(columns = 2, rows = 1) {
  const width = columns * 16;
  const height = rows * 16;
  return { columns, rows, source: { width, height, bytes: new Uint8Array(width * height) } };
}

test("a lost renderer, a missing BC feature and a failed pipeline leave the fallback inputs intact", async () => {
  const input = tile();
  const inputs = [input];
  const unsupported = { features: new Set() } as unknown as GPUDevice;
  const lost = {
    features: new Set(["texture-compression-bc"]),
    createShaderModule() {
      return {};
    },
    async createComputePipelineAsync() {
      throw Error("device lost");
    },
  } as unknown as GPUDevice;
  for (const device of [undefined, unsupported, lost])
    expect(
      await requestWaterFingerprints(inputs, (port) => sampleStreetWaterTiles(device, port)),
    ).toBeUndefined();
  expect(
    await requestWaterFingerprints(inputs, () => {
      throw Error("worker stopped");
    }),
  ).toBeUndefined();
  expect(input.source.bytes.byteLength).toBe(512);
});

test("water samples keep their grid order and release resources before replying", async () => {
  const constants = {
    GPUBufferUsage: { STORAGE: 1, COPY_SRC: 2, COPY_DST: 4, MAP_READ: 8 },
    GPUTextureUsage: { COPY_DST: 1, TEXTURE_BINDING: 2 },
    GPUMapMode: { READ: 1 },
  };
  const previous = Object.getOwnPropertyDescriptors(globalThis);
  for (const [key, value] of Object.entries(constants))
    Object.defineProperty(globalThis, key, { value, configurable: true });
  let destroyed = 0,
    scopes = 0;
  let allocationFailed = false;
  const groups: number[][] = [];
  const uploads: number[] = [];
  const mapped: number[] = [];
  const device = {
    features: new Set(["texture-compression-bc"]),
    createShaderModule() {
      return {};
    },
    async createComputePipelineAsync() {
      return { getBindGroupLayout() {} };
    },
    createBindGroup() {},
    createCommandEncoder() {
      return {
        beginComputePass: () => ({
          setBindGroup() {},
          setPipeline() {},
          dispatchWorkgroups(x: number, y: number) {
            groups.push([x, y]);
          },
          end() {},
        }),
        copyBufferToBuffer() {},
        finish() {},
      };
    },
    queue: {
      writeTexture(_: unknown, bytes: Uint8Array, layout: { bytesPerRow: number }) {
        uploads.push(bytes.byteLength, layout.bytesPerRow);
      },
      submit() {},
    },
    pushErrorScope() {
      scopes++;
    },
    async popErrorScope() {
      scopes--;
      return allocationFailed && scopes === 1 ? Error("allocation failed") : null;
    },
    createTexture() {
      return {
        createView() {},
        destroy() {
          destroyed++;
        },
      };
    },
    createBuffer({ size }: { size: number }) {
      return {
        async mapAsync() {
          mapped.push(scopes);
        },
        getMappedRange() {
          return new Float32Array(size / 4).fill(groups.length).buffer;
        },
        destroy() {
          destroyed++;
        },
      };
    },
  } as unknown as GPUDevice;
  try {
    const result = await requestWaterFingerprints([tile(), tile(1, 3)], (port) =>
      sampleStreetWaterTiles(device, port),
    );
    expect(groups).toEqual([
      [2, 1],
      [1, 3],
    ]);
    expect(uploads).toEqual([512, 128, 768, 64]);
    expect(mapped).toEqual([0, 0]);
    expect(result).toEqual([new Float32Array(96).fill(1), new Float32Array(144).fill(2)]);
    expect(destroyed).toBe(6);
    const invalid = tile();
    invalid.source.width--;
    expect(
      await requestWaterFingerprints([invalid], (port) => sampleStreetWaterTiles(device, port)),
    ).toBeUndefined();
    expect(destroyed).toBe(6);
    allocationFailed = true;
    expect(
      await requestWaterFingerprints([tile()], (port) => sampleStreetWaterTiles(device, port)),
    ).toBeUndefined();
    expect(destroyed).toBe(9);
    expect(scopes).toBe(0);
    expect(mapped).toEqual([0, 0]);
  } finally {
    for (const key of Object.keys(constants)) {
      if (previous[key]) Object.defineProperty(globalThis, key, previous[key]);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
});
