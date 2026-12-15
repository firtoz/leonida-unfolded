import { afterEach, beforeEach, expect, test } from "bun:test";
import { rendererReview } from "../src/explore/inspection/street-renderer-review";
import { streetWaterReflection as settings } from "../src/explore/water/street-water-constants";
import {
  StreetWebgpuWaterReflection,
  type StreetWebgpuReflectionPacket,
} from "../src/explore/webgpu/street-webgpu-water-reflection";
import {
  reflectionCommandBytes,
  StreetWaterSelection,
} from "../src/explore/webgpu/street-webgpu-water-selection.hot";
import type { StreetLighting } from "../src/explore/lighting/street-lighting";
import type { Bounds } from "../src/map/native-spatial";

const descriptors = new Map<string, PropertyDescriptor | undefined>();
const original = rendererReview.waterReflectionSelection;
beforeEach(() => {
  for (const [key, value] of Object.entries({
    GPUBufferUsage: { STORAGE: 1, COPY_DST: 2, UNIFORM: 4, INDIRECT: 8 },
    GPUTextureUsage: { RENDER_ATTACHMENT: 1, TEXTURE_BINDING: 2 },
    GPUShaderStage: { VERTEX: 1, FRAGMENT: 2 },
  })) {
    descriptors.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { configurable: true, value });
  }
});
afterEach(() => {
  rendererReview.waterReflectionSelection = original;
  for (const [key, desc] of descriptors)
    if (desc) Object.defineProperty(globalThis, key, desc);
    else Reflect.deleteProperty(globalThis, key);
});

function fixture() {
  const uploads: { offset: number; words: Uint32Array }[] = [];
  const calls: string[] = [];
  const pipeline = { getBindGroupLayout() {} } as unknown as GPUComputePipeline;
  const device = {
    createShaderModule() {},
    async createComputePipelineAsync() {
      calls.push("pipeline");
      return pipeline;
    },
    async createRenderPipelineAsync() {
      return {};
    },
    createPipelineLayout() {},
    createBindGroupLayout() {},
    createBindGroup() {},
    createBuffer({ size }: GPUBufferDescriptor) {
      return {
        size,
        destroy() {
          calls.push("free");
        },
      };
    },
    createTexture({ size: [width, height] }: { size: number[] }) {
      return {
        width,
        height,
        createView() {
          return {};
        },
        destroy() {},
      };
    },
    queue: {
      writeBuffer(
        buffer: GPUBuffer,
        offset: number,
        source: Uint32Array | Float32Array,
        first = 0,
        count = source.length,
      ) {
        expect(offset + count * 4).toBeLessThanOrEqual(buffer.size);
        uploads.push({ offset, words: new Uint32Array(source.slice(first, first + count).buffer) });
      },
    },
  } as unknown as GPUDevice;
  const encoder = {
    beginComputePass() {
      calls.push("compute");
      return {
        setPipeline() {},
        setBindGroup() {},
        dispatchWorkgroups(groups: number) {
          calls.push("groups:" + groups);
        },
        end() {
          calls.push("ready");
        },
      };
    },
    beginRenderPass() {
      calls.push("render");
      return {
        setPipeline() {},
        setBindGroup() {},
        setVertexBuffer() {},
        setIndexBuffer() {},
        drawIndexed(_count: number, _instances: number, first: number) {
          calls.push("direct:" + first);
        },
        drawIndexedIndirect(_commands: GPUBuffer, offset: number) {
          calls.push("indirect:" + offset);
        },
        end() {
          calls.push("done");
        },
      };
    },
  } as unknown as GPUCommandEncoder;
  return { device, pipeline, encoder, uploads, calls };
}

test("reflection selection uploads only changed static rows and keeps dynamic fallbacks", () => {
  const { device, pipeline, encoder, uploads, calls } = fixture();
  const selection = new StreetWaterSelection(device, pipeline, {} as GPUBuffer);
  const bounds: Bounds = [-3, 2, 1, 4, 5, 6];
  const draws = [
    { first: 0, count: 6, bounds },
    { first: 6, count: 3 },
    { first: 9, count: 3, bounds },
  ];
  const commands = selection.encode(encoder, draws)!;
  expect(commands.size).toBe(settings.maximumDraws * reflectionCommandBytes);
  const { tile } = settings.selection;
  const words = uploads[0].words;
  const coordinates = new Float32Array(words.buffer);
  expect(words.length).toBe(tile.words * draws.length);
  expect(coordinates[0]).toBe(-3);
  expect(coordinates[tile.high + 2]).toBe(6);
  expect(words[tile.count]).toBe(6);
  expect(words[tile.words + tile.first]).toBe(6);
  expect(coordinates[tile.words]).toBeGreaterThan(coordinates[tile.words + tile.high]);
  expect(selection.encode(encoder, draws)).toBe(commands);
  expect(uploads.length).toBe(1);
  draws[1] = { first: 21, count: 6, bounds };
  selection.encode(encoder, draws);
  expect(uploads[1].offset).toBe(tile.words * 4);
  expect(uploads[1].words.length).toBe(tile.words);
  expect(uploads[1].words[tile.first]).toBe(21);
  draws[1] = { first: 21, count: 6, bounds: [0, 1, 2, Infinity, 1, 2] };
  selection.encode(encoder, draws);
  const fallback = new Float32Array(uploads[2].words.buffer);
  expect(fallback[0]).toBeGreaterThan(fallback[tile.high]);
  expect(
    selection.encode(encoder, Array(settings.maximumDraws + 1).fill(draws[0])),
  ).toBeUndefined();
  selection.dispose();
  expect(calls.filter((name) => name === "free").length).toBe(2);
});

test("reflection refresh keeps sparse draws direct and preserves dense command order", async () => {
  rendererReview.waterReflectionSelection = true;
  const { device, encoder, calls } = fixture();
  const reflection = await StreetWebgpuWaterReflection.create(
    device,
    {} as GPUShaderModule,
    {} as GPUBindGroupLayout,
    {} as GPUBindGroupLayout,
  );
  const count = settings.selection.minimumDraws;
  const span = Math.ceil(settings.selection.minimumIndices / count / 3) * 3;
  const bounds: Bounds = [4, -2, 0, 8, 3, 10];
  const packets = Array.from({ length: count }, (_, i) => ({
    bounds,
    first: i * span,
    count: span,
    cutout: false,
    texture: null,
    mesh: {} as StreetWebgpuReflectionPacket["mesh"],
  }));
  const camera = { eye: [0, 0, 2] as const, yaw: 0, pitch: 0, aspect: 1 };
  const lighting = {} as StreetLighting;
  const geometry = {
    vertices: {} as GPUBuffer,
    indices: {} as GPUBuffer,
    indexFormat: "uint32" as const,
  };
  const material = {} as GPUBindGroup;
  const draw = (n: number) => {
    reflection.invalidate();
    calls.length = 0;
    reflection.draw(
      encoder,
      { plane: 0, now: 0, moving: false, revision: "a", packets: () => packets.slice(0, n) },
      camera,
      lighting,
      material,
      () => new Float32Array(16),
      (packet) => ({ ...packet, geometry, material }),
      () => calls.push("mips"),
    );
  };
  draw(1);
  expect(calls).toEqual(["render", "direct:0", "done", "mips"]);
  draw(count);
  expect(calls[0]).toBe("pipeline");
  expect(calls[2]).toBe("direct:0");
  await Promise.resolve();
  draw(count);
  expect(calls).toEqual([
    "compute",
    "groups:" + Math.ceil(count / settings.selection.workgroup),
    "ready",
    "render",
    ...packets.map((_, i) => "indirect:" + i * reflectionCommandBytes),
    "done",
    "mips",
  ]);
  draw(1);
  expect(calls).toEqual(["render", "direct:0", "done", "mips"]);
  rendererReview.waterReflectionSelection = false;
  draw(count);
  expect(calls).toEqual([
    "render",
    ...packets.map(({ first }) => "direct:" + first),
    "done",
    "mips",
  ]);
  reflection.dispose();
});
