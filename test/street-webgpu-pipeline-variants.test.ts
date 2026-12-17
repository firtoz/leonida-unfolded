import { expect, test } from "bun:test";
import { StreetPipelineVariants } from "../src/explore/webgpu/street-webgpu-pipeline-variants";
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
