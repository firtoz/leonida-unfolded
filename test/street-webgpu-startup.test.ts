import { expect, test } from "bun:test";
import { streetWebgpuFramePacing } from "../src/explore/webgpu/street-webgpu-constants";
import { StreetWebgpuPreview } from "../src/explore/webgpu/street-webgpu-preview";
import { StreetWebgpuSky } from "../src/explore/webgpu/street-webgpu-sky";
import {
  streetWebgpuStartupBatch,
  streetWebgpuStartupCompiler,
  type StreetWebgpuStartup,
} from "../src/explore/webgpu/street-webgpu-startup";

test("large startup groups share slots in order and release them after failures", async () => {
  const limit = streetWebgpuFramePacing.concurrentStartupPipelines;
  const queue = Array.from({ length: limit + 2 }, () => Promise.withResolvers<GPURenderPipeline>());
  const started: number[] = [];
  const compile = streetWebgpuStartupCompiler({
    createRenderPipelineAsync({ label }: GPURenderPipelineDescriptor) {
      const index = Number(label);
      started.push(index);
      return queue[index].promise;
    },
  } as GPUDevice);
  const jobs = queue.map((_, i) => compile({ label: String(i) } as GPURenderPipelineDescriptor));
  expect(started).toEqual(Array.from({ length: limit }, (_, i) => i));
  const error = new Error("invalid shader");
  queue[0].reject(error);
  await expect(jobs[0]).rejects.toBe(error);
  expect(started.at(-1)).toBe(limit);
  const pipeline = {} as GPURenderPipeline;
  queue[limit].resolve(pipeline);
  expect(await jobs[limit]).toBe(pipeline);
  expect(started.at(-1)).toBe(limit + 1);
  for (const job of queue.slice(1)) job.resolve(pipeline);
  expect(await Promise.all(jobs.slice(1))).toEqual(Array(limit + 1).fill(pipeline));
});

test("the device stage is visible while the request is pending and keeps its error", async () => {
  const events: StreetWebgpuStartup[] = [];
  const request = Promise.withResolvers<GPUDevice>();
  const adapter = {
    features: new Set(),
    limits: { maxSampledTexturesPerShaderStage: 16 },
    requestDevice: () => request.promise,
  } as unknown as GPUAdapter;
  const canvas = { getContext: () => ({}) } as unknown as OffscreenCanvas;
  const preview = StreetWebgpuPreview.create(
    canvas,
    () => {},
    "uncapped",
    adapter,
    false,
    undefined,
    (progress) => events.push(progress),
  );
  expect(events).toEqual([{ label: "Requesting the GPU device" }]);
  const error = Error("Device unavailable");
  request.reject(error);
  await expect(preview).rejects.toBe(error);
  expect(events).toHaveLength(1);
});

test("shader counts follow completed jobs and keep each unfinished family visible", async () => {
  const events: StreetWebgpuStartup[] = [];
  const batch = streetWebgpuStartupBatch("Scene", (progress) => events.push(progress));
  const water = Promise.withResolvers<string>();
  const terrain = Promise.withResolvers<string>();
  const otherTerrain = Promise.withResolvers<string>();
  const work = batch.all([
    batch.track("water", water.promise),
    batch.track("terrain", terrain.promise),
    undefined,
    batch.track("terrain", otherTerrain.promise),
  ]);
  const both = "Waiting for water and terrain";
  expect(events).toEqual([{ label: "Scene", detail: both, done: 0, total: 3 }]);
  otherTerrain.resolve("tiles");
  await otherTerrain.promise;
  expect(events.at(-1)).toEqual({ label: "Scene", detail: both, done: 1, total: 3 });
  water.resolve("ocean");
  await water.promise;
  expect(events.at(-1)).toEqual({
    label: "Scene",
    detail: "Waiting for terrain",
    done: 2,
    total: 3,
  });
  terrain.resolve("layers");
  expect(await work).toEqual(["ocean", "layers", undefined, "tiles"]);
  expect(events.at(-1)).toEqual({ label: "Scene", done: 3, total: 3 });
});

test("a failed sky batch cannot overwrite the next startup attempt", async () => {
  const events: StreetWebgpuStartup[] = [];
  const bake = Promise.withResolvers<GPURenderPipeline>();
  const screen = Promise.withResolvers<GPURenderPipeline>();
  const mip = Promise.withResolvers<GPURenderPipeline>();
  const render = [bake, screen, mip];
  const compute = Promise.withResolvers<GPUComputePipeline>();
  const device = {
    createShaderModule: () => ({}),
    createRenderPipelineAsync: () => render.shift()!.promise,
    createComputePipelineAsync: () => compute.promise,
  } as unknown as GPUDevice;
  const sky = StreetWebgpuSky.create(device, "bgra8unorm", undefined, (p) => events.push(p));
  expect(render).toHaveLength(0);
  expect(events[0]).toMatchObject({ label: "Compiling sky shaders", done: 0, total: 7 });
  screen.resolve({} as GPURenderPipeline);
  await screen.promise;
  expect(events.at(-1)?.done).toBe(1);
  const error = Error("Shader unavailable");
  bake.reject(error);
  await expect(sky).rejects.toBe(error);
  mip.resolve({} as GPURenderPipeline);
  compute.reject(error);
  await mip.promise;
  expect(events).toHaveLength(2);
});

test("optional fallbacks count once and unobserved jobs retain their identity", async () => {
  const events: StreetWebgpuStartup[] = [];
  const scene = streetWebgpuStartupBatch("Scene", (progress) => events.push(progress));
  const optional = Promise.reject(Error("Unsupported")).catch(() => undefined);
  expect(await scene.all([scene.track("trees", optional), undefined])).toEqual([
    undefined,
    undefined,
  ]);
  expect(events.map(({ done, total }) => [done, total])).toEqual([
    [0, 1],
    [1, 1],
  ]);
  const silent = streetWebgpuStartupBatch("Scene");
  expect(silent.track("trees", optional)).toBe(optional);
});
