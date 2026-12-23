import { expect, test } from "bun:test";
import { rendererReview } from "../src/explore/inspection/street-renderer-review";
import {
  streetDirectionalAmbient as ao,
  streetReflectionCones as cones,
} from "../src/explore/lighting/street-shadow-constants";
import {
  StreetWebgpuDirectionalAmbient,
  streetDirectionalAmbientShader,
} from "../src/explore/webgpu/street-webgpu-directional-ambient";
import { StreetRetainedScene } from "../src/explore/webgpu/street-webgpu-retained-scene.hot";
import type { StreetStreamView } from "../src/explore/streaming/street-priority";

const camera: StreetStreamView = { eye: [0, 0, 4], pitch: -0.2, yaw: 0.6, aspect: 16 / 9, fov: 52 };
const depth = (width = 3840, height = 2160) =>
  ({ width, height, createView: () => ({}) }) as unknown as GPUTexture;

function fixture(enabled: boolean) {
  const previous = globalThis.GPUBufferUsage;
  const old = rendererReview.groundCones;
  rendererReview.groundCones = enabled;
  globalThis.GPUBufferUsage = { UNIFORM: 1, STORAGE: 2, COPY_DST: 4 } as typeof GPUBufferUsage;
  const controls: Uint32Array[] = [];
  const bindings: number[] = [];
  const grid: number[][] = [];
  let count = 0;
  const device = {
    createBuffer({ size }: GPUBufferDescriptor) {
      return { size };
    },
    createShaderModule() {
      return {};
    },
    createComputePipeline() {
      const index = count++;
      return { getBindGroupLayout: () => index };
    },
    createBindGroup({ layout }: { layout: number }) {
      bindings.push(layout);
      return {};
    },
    queue: {
      writeBuffer(_: GPUBuffer, _start: number, data: ArrayBuffer) {
        controls.push(new Uint32Array(data.slice(0)));
      },
    },
  } as unknown as GPUDevice;
  const encoder = {
    beginComputePass() {
      return {
        setPipeline() {},
        setBindGroup() {},
        end() {},
        dispatchWorkgroups(...dispatch: number[]) {
          grid.push(dispatch);
        },
      };
    },
  } as unknown as GPUCommandEncoder;
  const ambient = new StreetWebgpuDirectionalAmbient(device, false);
  ambient.setOcclusion(false, false);
  function sample(texture: GPUTexture) {
    ambient.prepare(texture, camera, true);
    expect(ambient.applied).toBe(false);
    expect(ambient.shouldGather(9, false)).toBe(true);
    ambient.gather(encoder, texture, 9);
    expect(ambient.needsFrame).toBe(true);
    ambient.prepare(texture, camera, true);
    expect(ambient.applied).toBe(true);
    expect(ambient.shouldGather(9, false)).toBe(false);
    expect(ambient.shouldGather(10, false)).toBe(true);
    expect(ambient.shouldGather(9, true)).toBe(true);
    return controls.at(-1)!;
  }
  return {
    ambient,
    sample,
    grid,
    controls,
    bindings,
    encoder,
    count,
    [Symbol.dispose]() {
      rendererReview.groundCones = old;
      if (previous) globalThis.GPUBufferUsage = previous;
      else Reflect.deleteProperty(globalThis, "GPUBufferUsage");
    },
  };
}

test("ordinary views retain the reduced field and do not compile reflection tracing", () => {
  using f = fixture(false);
  expect(f.count).toBe(1);
  expect(f.ambient.field.size).toBe(ao.maxWidth * ao.maxHeight * 2 * Uint32Array.BYTES_PER_ELEMENT);
  expect(streetDirectionalAmbientShader()).not.toContain("fn groundReflectionVisibility");
  f.ambient.setOcclusion(true, true);
  expect(f.sample(depth())[7]).toBe(ao.source.hemisphere);
});

test("a live sky selection invalidates the previous depth interpretation and pipeline bindings", () => {
  using f = fixture(true);
  const d = depth();
  expect(f.ambient.field.size).toBe(cones.maximumSamples * Float32Array.BYTES_PER_ELEMENT);
  expect(streetDirectionalAmbientShader()).toContain("fn groundReflectionVisibility");
  const raw = f.sample(d);
  expect([raw[2], raw[3], raw[7]]).toEqual([d.width, d.height, ao.source.reflections]);
  expect(f.grid[0]).toEqual([d.width / ao.workgroupSide, d.height / ao.workgroupSide]);
  f.ambient.setOcclusion(true, true);
  const sky = f.sample(d);
  expect([sky[2], sky[3], sky[7]]).toEqual([ao.maxWidth, ao.maxHeight, ao.source.hemisphere]);
  expect(new Float32Array(sky.buffer)[11]).toBe(1);
  f.ambient.setOcclusion(false, false);
  expect(f.sample(d)[7]).toBe(ao.source.reflections);
  expect(f.bindings.length).toBe(3);
  expect(f.bindings[0]).not.toBe(f.bindings[1]);
  expect(f.bindings[0]).toBe(f.bindings[2]);
});

test("an oversized or moving view never uses stale depths, including after a camera roll", () => {
  using f = fixture(true);
  const d = depth(1537, 811);
  f.sample(d);
  expect(f.grid[0]).toEqual([
    Math.ceil(d.width / ao.workgroupSide),
    Math.ceil(d.height / ao.workgroupSide),
  ]);
  f.ambient.prepare(d, { ...camera, roll: 0.01 }, true);
  expect(f.ambient.applied).toBe(false);
  expect(f.ambient.shouldGather(9, false)).toBe(true);
  f.ambient.gather(f.encoder, d, 9);
  f.sample(d);
  f.ambient.prepare(depth(4096, 2160), camera, true);
  expect(f.ambient.applied).toBe(false);
  expect(f.ambient.shouldGather(9, true)).toBe(false);
  expect(f.controls.at(-1)![7]).toBe(ao.source.unavailable);
  f.sample(d);
  f.ambient.prepare(d, camera, false);
  expect(f.ambient.shouldGather(9, true)).toBe(false);
  expect(f.controls.at(-1)![7]).toBe(ao.source.unavailable);
  const scene = new StreetRetainedScene(camera, d.width, d.height, undefined, true);
  expect(scene.covers(camera, d.width, d.height, false)).toBe(true);
  expect(scene.covers({ ...camera, yaw: camera.yaw + 0.0001 }, d.width, d.height, false)).toBe(
    false,
  );
  expect(scene.covers({ ...camera, eye: [0, 0, 4.001] }, d.width, d.height, false)).toBe(false);
});
