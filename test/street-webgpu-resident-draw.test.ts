import { expect, test } from "bun:test";
import { StreetWebgpuPreview } from "../src/explore/webgpu/street-webgpu-preview";

function residentDraw(kind: "structure" | "terrain", levels: number) {
  const mesh = { kind },
    handle = {};
  const pipeline = {},
    original = {},
    lower = {};
  const calls: unknown[][] = [];
  let group: unknown;
  let mipReads = 0;
  const material = {
    frame: 1,
    group: original,
    texture: {
      get mipLevelCount() {
        mipReads++;
        return levels;
      },
    },
  };
  const geometry = { frame: 1, vertices: {}, indices: {}, indexFormat: "uint16" };
  const variants = [pipeline, pipeline, pipeline, pipeline];
  const gpu = Object.assign(Object.create(StreetWebgpuPreview.prototype), {
    frame: 1,
    quality: { textureQuality: "high" },
    textureSources: new Map(),
    textures: new Map([[handle, material]]),
    geometry: new Map([[mesh, geometry]]),
    colorMipMaterials: new WeakMap([
      [material, new Map([[2, { group: lower, texture: material.texture }]])],
    ]),
    pipelines: new Map([
      ["object", variants],
      ["terrain", variants],
    ]),
    ordinaryTextureDraws: new Set(),
    pass: {
      setPipeline() {},
      setVertexBuffer() {},
      setIndexBuffer() {},
      setStencilReference() {},
      setBindGroup(index: number, binding: unknown) {
        if (index === 1) group = binding;
      },
      drawIndexed(...args: number[]) {
        calls.push([group, ...args]);
      },
    },
  });
  return { gpu, mesh, handle, original, lower, calls, mipReads: () => mipReads };
}

test("resident draws read the mip count only for a requested reduction and respect single-level textures", () => {
  for (const levels of [1, 3]) {
    const { gpu, mesh, handle, original, lower, calls, mipReads } = residentDraw(
      "structure",
      levels,
    );
    expect(gpu.draw(mesh, 6, 12, handle, false, false)).toBeTrue();
    const atlas = gpu.textures.get(handle);
    expect(gpu.colorMipMaterial(atlas, 0, true)).toBe(atlas);
    expect(mipReads()).toBe(0);
    expect(calls[0][0]).toBe(original);
    gpu.quality.textureQuality = "low";
    expect(gpu.draw(mesh, 6, 12, handle, false, false)).toBeTrue();
    expect(calls[1][0]).toBe(levels === 1 ? original : lower);
    gpu.quality.meshTextureQuality = "high";
    expect(gpu.draw(mesh, 6, 12, handle, false, false)).toBeTrue();
    expect(calls[2][0]).toBe(original);
  }
});

test("queued terrain fallback retains the original subrange and material", () => {
  const { gpu, mesh, handle, calls, original } = residentDraw("terrain", 1);
  gpu.pendingTerrain = { draws: [] };
  expect(gpu.draw(mesh, 6, 12, handle, false, true, "terrain")).toBeTrue();
  expect(calls).toHaveLength(0);
  const [queued] = gpu.pendingTerrain.draws;
  expect(queued.kind).toBe("fallback");
  gpu.pendingTerrain = undefined;
  queued.paint();
  expect(calls).toHaveLength(1);
  expect(calls[0][0]).toBe(original);
  expect(calls[0].slice(1)).toEqual([12, 1, 6, 0, 0]);
});

test("queued terrain skips mip metadata at full resolution and clamps reduced levels", () => {
  for (const levels of [1, 3]) {
    const { gpu, mesh, handle, mipReads } = residentDraw("terrain", levels);
    gpu.pendingTerrain = { draws: [] };
    const draw = () => gpu.draw(mesh, 6, 12, handle, false, false, "terrain");
    expect(draw()).toBeTrue();
    expect(gpu.pendingTerrain.draws[0].mip).toBe(0);
    expect(mipReads()).toBe(0);
    gpu.quality.textureQuality = "low";
    expect(draw()).toBeTrue();
    expect(gpu.pendingTerrain.draws[1].mip).toBe(levels - 1);
  }
});
