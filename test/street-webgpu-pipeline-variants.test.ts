import { expect, test } from "bun:test";
import {
  prepareSkylineVariants,
  StreetPipelineVariants,
} from "../src/explore/webgpu/street-webgpu-pipeline-variants";
import {
  aggregateReceiver,
  objectReceiver,
  skylineCoverageBits,
  streetSkylineStencil,
  type StreetSkylineStencil,
} from "../src/explore/world/street-stencil-constants";
import { streetWebgpuFramePacing } from "../src/explore/webgpu/street-webgpu-constants";
import { streetWebgpuGeometryHot } from "../src/explore/webgpu/street-webgpu-geometry.hot";

function harness() {
  const compiles: PromiseWithResolvers<GPURenderPipeline>[] = [];
  const descriptors = new WeakMap<GPURenderPipeline, GPURenderPipelineDescriptor>();
  const errors: string[] = [];
  const device = {
    createRenderPipeline: () => ({ label: "synchronous" }),
    createRenderPipelineAsync() {
      const job = Promise.withResolvers<GPURenderPipeline>();
      compiles.push(job);
      return job.promise;
    },
  } as unknown as GPUDevice;
  const variants = new StreetPipelineVariants(device, descriptors, (error) => errors.push(error));
  return { variants, descriptors, compiles, errors };
}

test("a pending variant preserves its resolver and publishes just once", async () => {
  const { variants, descriptors, compiles } = harness();
  let wakes = 0;
  variants.onReady = () => wakes++;
  const descriptor = { label: "leaves" } as GPURenderPipelineDescriptor;
  const list = [variants.create(descriptor)];
  const select = () => streetWebgpuGeometryHot.surfacePipeline(list, false);
  expect(select()).toBeUndefined();
  expect(select()).toBeUndefined();
  expect(compiles).toHaveLength(1);
  const result = {} as GPURenderPipeline;
  compiles[0].resolve(result);
  await compiles[0].promise;
  expect(select()).toBe(result);
  expect(select()).toBe(result);
  expect(list[0]).toBe(result);
  expect(descriptors.get(result)).toBe(descriptor);
  expect(wakes).toBe(1);
});

test("background pipelines bound concurrency and abandon queued work on teardown", async () => {
  const { variants, compiles, errors } = harness();
  const limit = streetWebgpuFramePacing.concurrentPipelineCompilations;
  let wakes = 0;
  variants.onReady = () => wakes++;
  for (let i = 0; i < limit + 3; i++)
    variants.create({ label: String(i) } as GPURenderPipelineDescriptor)();
  expect(compiles).toHaveLength(limit);
  compiles[0].reject(new Error("invalid material"));
  await compiles[0].promise.catch(() => {});
  expect(errors).toEqual(["Error: invalid material"]);
  expect(compiles).toHaveLength(limit + 1);
  variants.dispose();
  for (const job of compiles.slice(1)) job.resolve({} as GPURenderPipeline);
  await Promise.allSettled(compiles.map((job) => job.promise));
  expect(compiles).toHaveLength(limit + 1);
  expect(wakes).toBe(0);
});

test("an unpaced view resolves the variant synchronously", () => {
  const { variants, compiles } = harness();
  const resolve = variants.create({} as GPURenderPipelineDescriptor);
  expect(resolve()?.label).toBe("synchronous");
  expect(resolve()).toBe(resolve());
  expect(compiles).toHaveLength(0);
});

test("reassigning skyline branches keeps resident buildings on screen until each pipeline is ready", async () => {
  const { variants, compiles } = harness();
  let wakes = 0;
  variants.onReady = () => wakes++;
  const describe = (state: StreetSkylineStencil, singleSided: boolean, cutout: boolean) =>
    ({
      label: [
        state.compare,
        state.readMask,
        state.writeMask,
        state.offset,
        singleSided,
        cutout,
      ].join("/"),
    }) as GPURenderPipelineDescriptor;
  const select = await prepareSkylineVariants(
    variants,
    describe,
    async ({ label }) => ({ label }) as GPURenderPipeline,
  );
  const [a, b, c] = skylineCoverageBits;
  for (const [surface, attachment, distant] of [
    [objectReceiver, false, false],
    [objectReceiver, true, false],
    [aggregateReceiver, false, false],
    [aggregateReceiver, false, true],
  ] as const) {
    const state = (read: number, write: number) =>
      streetSkylineStencil(surface, attachment, false, read, write, true, distant);
    for (const sided of [false, true])
      for (const cutout of [false, true]) {
        const base = select(state(0, 0), sided, cutout);
        expect(base?.label).toBe(describe(state(0, 0), sided, cutout).label);
        for (const [read, write] of [
          [a, b | c],
          [c, a],
        ]) {
          const before = compiles.length;
          const active = state(read, write);
          expect(select(active, sided, cutout)).toBe(base);
          expect(select(active, sided, cutout)).toBe(base);
          expect(compiles).toHaveLength(before + 1);
          const pipeline = {} as GPURenderPipeline;
          compiles[before].resolve(pipeline);
          await compiles[before].promise;
          expect(select(active, sided, cutout)).toBe(pipeline);
        }
      }
  }
  expect(wakes).toBe(compiles.length);
});

test("synchronous skyline views use the exact coupled stencil without warming variants", async () => {
  const { variants, compiles } = harness();
  const state = streetSkylineStencil(
    aggregateReceiver,
    false,
    false,
    skylineCoverageBits[1],
    skylineCoverageBits[2],
    true,
  );
  let calls = 0;
  const select = await prepareSkylineVariants(variants, (requested) => {
    expect(requested).toBe(state);
    calls++;
    return {} as GPURenderPipelineDescriptor;
  });
  expect(select(state, true, false)?.label).toBe("synchronous");
  expect(select(state, true, false)).toBe(select(state, true, false));
  expect(calls).toBe(1);
  expect(compiles).toHaveLength(0);
});
