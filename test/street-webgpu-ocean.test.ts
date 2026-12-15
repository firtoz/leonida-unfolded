import { afterEach, beforeEach, expect, test } from "bun:test";
import { streetOceanSpectrum as spectrum } from "../src/explore/water/street-water-constants";
import { prepareOceanResources } from "../src/explore/webgpu/street-webgpu-ocean";
import { StreetWebgpuOcean } from "../src/explore/webgpu/street-webgpu-ocean.hot";
import { StreetWebgpuWater } from "../src/explore/webgpu/street-webgpu-water";

const original = new Map<string, PropertyDescriptor | undefined>();
beforeEach(() => {
  for (const [key, value] of Object.entries({
    GPUBufferUsage: { STORAGE: 1, COPY_SRC: 2, COPY_DST: 4, UNIFORM: 8 },
    GPUShaderStage: { COMPUTE: 4 },
  })) {
    original.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { configurable: true, value });
  }
});
afterEach(() => {
  for (const [key, descriptor] of original) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
});

function recordingDevice() {
  const state = { created: 0, destroyed: 0, scopes: 0, allocationFailed: false };
  const writes: { buffer: GPUBuffer; words: Uint32Array }[] = [];
  const order: string[] = [];
  const limits = {
    maxComputeInvocationsPerWorkgroup: 256,
    maxComputeWorkgroupSizeX: 256,
    maxComputeWorkgroupsPerDimension: 65535,
    maxComputeWorkgroupStorageSize: 16384,
    maxStorageBuffersPerShaderStage: 8,
    maxBufferSize: 1 << 28,
    maxStorageBufferBindingSize: 1 << 27,
  };
  const device = {
    limits,
    createShaderModule() {},
    createBindGroupLayout() {},
    createPipelineLayout() {},
    createComputePipelineAsync({ compute }: GPUComputePipelineDescriptor) {
      return Promise.resolve(compute.entryPoint);
    },
    createBuffer({ size }: GPUBufferDescriptor) {
      state.created++;
      return {
        size,
        destroy() {
          state.destroyed++;
        },
      };
    },
    createBindGroup() {},
    pushErrorScope() {
      state.scopes++;
    },
    popErrorScope() {
      state.scopes--;
      return Promise.resolve(state.allocationFailed ? Error() : null);
    },
    queue: {
      writeBuffer(buffer: GPUBuffer, offset: number, source: Uint32Array | Float32Array) {
        expect(offset).toBe(0);
        expect(source.byteLength).toBeLessThanOrEqual(buffer.size);
        writes.push({ buffer, words: new Uint32Array(source.slice().buffer) });
      },
    },
  } as unknown as GPUDevice;
  const encoder = {
    beginComputePass() {
      return {
        setBindGroup() {},
        setPipeline(name: string) {
          order.push(name);
        },
        dispatchWorkgroups(x: number, y: number) {
          expect([x, y]).toEqual([spectrum.side, spectrum.bands]);
        },
        end() {
          order.push("end");
        },
      };
    },
    copyBufferToTexture(
      source: GPUTexelCopyBufferInfo,
      destination: GPUTexelCopyTextureInfo,
      size: GPUExtent3D,
    ) {
      expect(source.bytesPerRow).toBe(spectrum.side * 4);
      expect(source.rowsPerImage).toBe(spectrum.side);
      expect(size).toEqual([spectrum.side, spectrum.side, spectrum.bands]);
      order.push(destination.texture.label);
    },
  } as unknown as GPUCommandEncoder;
  return { device, encoder, limits, state, writes, order };
}

test("ocean compute orders both FFT axes before slopes and retains consecutive phases", async () => {
  const { device, encoder, state, writes, order } = recordingDevice();
  const resources = (await prepareOceanResources(device, () => true))!;
  const ocean = new StreetWebgpuOcean(device, resources);
  const seed = { coefficients: new Uint32Array(4), gradients: [0.5, 2, 3] };
  const first = { label: "first" } as GPUTexture,
    second = { label: "second" } as GPUTexture;
  writes.length = 0;
  expect(ocean.generate(encoder, seed, 0, 0, first)).toBeTrue();
  expect(ocean.generate(encoder, seed, 1, 1, second)).toBeTrue();
  const steps = ["transformRows", "transformColumns", "gradients", "end"];
  expect(order).toEqual([...steps, "first", ...steps, "second"]);
  expect(writes.map((w) => w.buffer)).toEqual([
    resources.coefficients,
    resources.slots[0].parameters,
    resources.slots[1].parameters,
  ]);
  expect(writes[1].buffer).not.toBe(writes[2].buffer);
  expect(writes[1].words[3]).toBe(0);
  expect(writes[2].words[3]).toBe(1);
  expect(Array.from(new Float32Array(writes[2].words.buffer, 0, 3))).toEqual(seed.gradients);
  expect(ocean.generate(encoder, seed, 1, 1, second)).toBeFalse();
  expect(writes.length).toBe(3);
  expect(ocean.generate(encoder, seed, 2, 0, first)).toBeTrue();
  expect(writes.length).toBe(4);
  expect(ocean.generate(encoder, seed, 2 ** 32 + 5, 1, second)).toBeTrue();
  expect(Array.from(writes[4].words.slice(3, 5))).toEqual([5, 1]);
  const changed = { ...seed };
  expect(ocean.generate(encoder, changed, 2, 0, first)).toBeTrue();
  expect(ocean.generate(encoder, changed, 2 ** 32 + 5, 1, second)).toBeTrue();
  expect(writes.filter((w) => w.buffer === resources.coefficients).length).toBe(2);
  ocean.dispose();
  expect(state.destroyed).toBe(state.created);
  expect(state.scopes).toBe(0);
});

test("an unsupported or retired ocean avoids allocations, failed setup frees all buffers", async () => {
  const { device, state, limits } = recordingDevice();
  expect(await prepareOceanResources(device, () => false)).toBeUndefined();
  limits.maxComputeInvocationsPerWorkgroup = 64;
  expect(await prepareOceanResources(device, () => true)).toBeUndefined();
  expect(state.created).toBe(0);
  limits.maxComputeInvocationsPerWorkgroup = 256;
  state.allocationFailed = true;
  expect(await prepareOceanResources(device, () => true)).toBeUndefined();
  expect(state.created).toBeGreaterThan(0);
  expect(state.destroyed).toBe(state.created);
  expect(state.scopes).toBe(0);
});

test("both ocean binding orders retain only current views and sky samplers", () => {
  const view = () => ({}) as GPUTextureView;
  const textures = [{ view: view() }, { view: view() }];
  const bindings: GPUBindGroupEntry[][] = [];
  const state = {
    frameViews: [],
    frameGroups: [],
    oceanTextures: textures,
    device: {
      createBindGroup({ entries }: GPUBindGroupDescriptor) {
        bindings.push(Array.from(entries));
        return {};
      },
      queue: { writeBuffer() {} },
    },
  };
  const water = Object.setPrototypeOf(
    state,
    StreetWebgpuWater.prototype,
  ) as unknown as StreetWebgpuWater;
  const sky = {
    current: view(),
    previous: view(),
    hdr: false,
    previousAmount: 0,
    sampler: {} as GPUSampler,
  };
  const select = (slot: 0 | 1) =>
    water["bindings"](
      {
        sky,
        origin: [0, 0, 0],
        time: 0,
        seaLevel: 0,
        camera: { eye: [0, 0, 3], yaw: 0, pitch: 0, aspect: 1, farPlane: 100 },
        color: { width: 1, height: 1 } as GPUTexture,
        depth: {} as GPUTexture,
        depthView: view(),
        cameraGroup: {} as GPUBindGroup,
        refraction: false,
        requireBottom: false,
        oceanPhase: { slots: [slot, slot ? 0 : 1], lengths: [1, 2, 3], blend: 0.5 },
      },
      undefined,
      () => {},
    );
  const a = select(0),
    b = select(1);
  expect(select(0)).toBe(a);
  expect(select(1)).toBe(b);
  expect(bindings.length).toBe(2);
  for (const [slot, entries] of bindings.entries()) {
    expect(entries.find((entry) => entry.binding === 14)?.resource).toBe(textures[slot].view);
    expect(entries.find((entry) => entry.binding === 15)?.resource).toBe(textures[1 - slot].view);
  }
  sky.sampler = {} as GPUSampler;
  expect(select(0)).not.toBe(a);
  expect(select(1)).not.toBe(b);
  const updated = select(0);
  textures[1].view = view();
  expect(select(0)).not.toBe(updated);
  expect(state.frameGroups.length).toBe(2);
});
