import { expect, test } from "bun:test";
import { StreetWebgpuPreview } from "../src/explore/webgpu/street-webgpu-preview";
import {
  aggregateReceiver,
  streetSkylineStencil,
} from "../src/explore/world/street-stencil-constants";

function residentDraw(kind: "structure" | "terrain" | "skyline", levels: number) {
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

test("skyline detail leaves unresolved pixels to its parent while requesting a compact atlas", () => {
  const { gpu, mesh, handle, calls, original } = residentDraw("skyline", 1);
  const missing = {},
    fallback = {};
  const state = streetSkylineStencil(aggregateReceiver, false, false, 0, 0, true);
  Object.assign(gpu, {
    fallback: { group: fallback },
    skylinePipeline: () => ({}),
    skylineAtlasInputs: new Map(),
    missingSkylineAtlasInputs: new Set(),
    useTextureInput: (key: unknown) => !key || gpu.textures.has(key),
    hasTextureInput: (key: unknown) => gpu.textures.has(key),
  });
  const draw = (texture: object | null, coarse?: object) =>
    gpu.drawSkyline(mesh, 0, 3, texture, false, false, false, state, coarse);
  expect(draw(missing)).toBeTrue();
  expect(calls[0][0]).toBe(fallback);
  state.preserveParent = true;
  gpu.missingSkylineAtlasInputs.clear();
  expect(draw(missing)).toBeFalse();
  expect(gpu.missingSkylineAtlasInputs.has(missing)).toBeTrue();
  expect(calls).toHaveLength(1);
  expect(draw(missing, handle)).toBeTrue();
  gpu.skylineAtlasInputs.set(missing, handle);
  expect(draw(missing)).toBeTrue();
  expect(draw(handle)).toBeTrue();
  expect(draw(null)).toBeTrue();
  expect(calls).toHaveLength(5);
  for (const [group] of calls.slice(1, 4)) expect(group).toBe(original);
  expect(calls[4][0]).toBe(fallback);
});

test("a covered skyline slope splits only the material spans it intersects", () => {
  const { gpu, mesh, handle, calls, original } = residentDraw("skyline", 1);
  const state = streetSkylineStencil(aggregateReceiver, false, false, 0, 0, true);
  gpu.skylinePipeline = () => ({});
  gpu.useTextureInput = () => true;
  gpu.atlasIndex = () => 7;
  state.coveredTriangles = [0, 9, 12, 18, 21, 36];
  const draw = (first: number, count: number) =>
    gpu.drawSkyline(mesh, first, count, handle, false, false, true, state);
  expect(draw(3, 18)).toBeTrue();
  expect(draw(21, 3)).toBeTrue();
  expect(draw(24, 12)).toBeTrue();
  expect(calls).toEqual([
    [original, 6, 1, 3, 0, 7],
    [original, 3, 1, 15, 0, 7],
    [original, 12, 1, 24, 0, 7],
  ]);
  state.coveredTriangles = undefined;
  expect(draw(3, 18)).toBeTrue();
  expect(calls.at(-1)).toEqual([original, 18, 1, 3, 0, 7]);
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
