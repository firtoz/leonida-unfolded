import { expect, test } from "bun:test";
import { StreetShadows } from "../src/explore/lighting/street-shadows";
import { streetShadowMap } from "../src/explore/lighting/street-shadow-constants";
import { streetBudgets } from "../src/explore/streaming/street-capacity";
import { StreetWebgpuAntialiasingPass } from "../src/explore/webgpu/street-webgpu-antialiasing";
import { StreetWebgpuOcclusion } from "../src/explore/webgpu/street-webgpu-occlusion";

test("interactive near shadows reuse small moves but follow jumps, sun changes and high detail", () => {
  const shadows = new StreetShadows(null);
  const sizes: number[] = [];
  const draw = (x: number, now: number, sun: readonly [number, number, number] = [0.6, 0, 0.8]) =>
    shadows.update(
      [x, 0, 2],
      [0, 0, 0],
      sun,
      1,
      now,
      now,
      false,
      0,
      0,
      () => null,
      (_, __, ___, target) => {
        sizes.push(target.size);
      },
    );
  shadows.setInteractive(true);
  draw(0, 0);
  draw(8, streetShadowMap.interactiveMovingMilliseconds - 1);
  expect(sizes).toEqual([streetShadowMap.interactiveSize]);
  draw(8, streetShadowMap.interactiveMovingMilliseconds);
  expect(sizes).toHaveLength(2);
  draw(64, streetShadowMap.interactiveMovingMilliseconds + 1);
  expect(sizes).toHaveLength(3);
  draw(64, streetShadowMap.interactiveMovingMilliseconds + 2, [0, 0.6, 0.8]);
  expect(sizes).toHaveLength(4);
  shadows.setInteractive(false);
  draw(64, streetShadowMap.interactiveMovingMilliseconds + 3, [0, 0.6, 0.8]);
  expect(sizes.at(-1)).toBe(streetBudgets.nearShadowSize);
});

test("overhead shadows can defer one revision but never a jump or a second refresh", () => {
  const shadows = new StreetShadows(null, false, undefined, "overhead");
  shadows.setInteractive(true);
  const interval = streetShadowMap.interactiveStillMilliseconds;
  let draws = 0;
  function update(x: number, now: number) {
    return shadows.update(
      [x, 0, 0],
      [0, 0, 0],
      [0, 0, 1],
      1,
      now,
      now,
      true,
      0,
      0,
      () => null,
      () => {
        draws++;
      },
      false,
      undefined,
      true,
    );
  }
  update(0, 0);
  expect(draws).toBe(1);
  expect(update(0, interval)).toBeDefined();
  expect(draws).toBe(1);
  expect(shadows.sample).toBeDefined();
  update(0, interval + 1);
  expect(draws).toBe(2);
  update(256, interval + 2);
  expect(draws).toBe(3);
});

test("resizing resets temporal history without rebuilding pipelines", async () => {
  const saved = new Map<string, PropertyDescriptor | undefined>();
  for (const [key, value] of Object.entries({
    GPUShaderStage: { FRAGMENT: 1 },
    GPUBufferUsage: { UNIFORM: 1, COPY_DST: 2 },
    GPUTextureUsage: { RENDER_ATTACHMENT: 1, TEXTURE_BINDING: 2, COPY_SRC: 4 },
  })) {
    saved.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { configurable: true, value });
  }
  try {
    let compiled = 0,
      textures = 0;
    const device = {
      createBindGroupLayout() {},
      createPipelineLayout() {},
      createShaderModule() {},
      createSampler() {},
      createBindGroup() {},
      createBuffer: () => ({ destroy() {} }),
      createTexture({ size: [width, height] }: { size: number[] }) {
        textures++;
        return {
          width,
          height,
          createView() {},
          destroy() {
            textures--;
          },
        };
      },
      async createRenderPipelineAsync() {
        compiled++;
        return { getBindGroupLayout() {} };
      },
    } as unknown as GPUDevice;
    const pass = await StreetWebgpuAntialiasingPass.create(device, "bgra8unorm");
    const depth = { createView() {} } as unknown as GPUTexture;
    const programs = compiled;
    expect(programs).toBeGreaterThan(0);
    const first = pass.target(1280, 720);
    const history = pass.setTemporal(true, depth);
    expect(history).toBeDefined();
    expect(pass.target(1280, 720)).toBe(first);
    expect(pass.setTemporal(true, depth)).toBe(history);
    expect(textures).toBe(3);
    expect(pass.target(960, 540)).not.toBe(first);
    expect(textures).toBe(1);
    expect(pass.setTemporal(true, depth)).not.toBe(history);
    expect(compiled).toBe(programs);
    pass.releaseTarget();
    expect(textures).toBe(0);
  } finally {
    for (const [key, value] of saved)
      if (value) Object.defineProperty(globalThis, key, value);
      else Reflect.deleteProperty(globalThis, key);
  }
});

test("solid depth uses an independent sampler with the same compiled programs", async () => {
  const entries: string[] = [];
  const device = {
    createShaderModule() {},
    async createComputePipelineAsync({ compute }: GPUComputePipelineDescriptor) {
      entries.push(compute.entryPoint!);
      return {};
    },
  } as unknown as GPUDevice;
  const sampler = await StreetWebgpuOcclusion.create(device);
  const solid = sampler.independentSampler();
  expect(solid).not.toBe(sampler);
  expect(solid.pipeline).toBe(sampler.pipeline);
  expect(entries).toEqual(["main", "focus"]);
});
