import { StreetWorld } from "../src/explore/world/street-world";
import { compressedMaterialFormats as formats } from "../src/explore/streaming/street-capacity";
import {
  batchDetail,
  batchMasks,
  terrainColorPrefix,
  terrainNativeColorPrefix,
  type StreetBlockTexture,
} from "../src/explore/terrain/street-terrain-material";
import { expect, test } from "bun:test";
import { nativeCanopyAtlasPrefix } from "../src/explore/foliage/street-canopy-atlas";
import type { StreetChunk } from "../src/explore/assets/street-mesh";
import { streetWebgpuTextureResidencyHot } from "../src/explore/webgpu/street-webgpu-texture-residency.hot";
import { StreetWebgpuPreview } from "../src/explore/webgpu/street-webgpu-preview";
import {
  streetWebgpuCanopyResidency,
  streetWebgpuTextureSourceBudgetBytes,
  streetWebgpuTextureUploadBytesPerFrame,
} from "../src/explore/webgpu/street-webgpu-constants";

function stagingFixture() {
  const target = { webgl: null },
    ballast = { webgl: null },
    arrival = { webgl: null };
  const level = { width: 4, height: 8, bytes: new Uint8Array(4 * 8 * 4) };
  const budget = streetWebgpuTextureSourceBudgetBytes;
  const ballastBytes = budget - level.bytes.byteLength;
  const preview = Object.assign(Object.create(StreetWebgpuPreview.prototype), {
    frame: 1,
    textureSources: new Map(),
    textures: new Map(),
    textureSourceBytes: 0,
    textureBytes: 0,
    reloadedTextureInputs: new WeakSet(),
    missingVisibleColorInputs: new Set(),
    missingTextureInputs: new Set([target]),
    surfaceSourceKeys: new Set(["ballast"]),
    earlySurfaceSourceKeys: new Set(),
    meshSourceKeys: new Set(),
    residency: { textureBytes: Infinity },
    textureRecoveryLeases: { replaceSource: () => {} },
    foregroundSourceKeys: new Set(),
    compactMaterialSides: new Map(),
    skylineAtlasKeys: new Map(),
    visibleCanopyAtlasRank: new Map(),
    coarsePropKeys: new Set(),
    detailIds: new Map(),
    pendingPriorityTextures: new Set(),
    packedCanopyWantedBytes: 0,
    packedCanopyBytes: 0,
    textureUploadBytes: streetWebgpuTextureUploadBytesPerFrame,
  }) as StreetWebgpuPreview;
  preview["installTextureSource"](target, [level], "rgba8unorm", 1, 4, false, "target");
  preview.markReloadedTexture(target);
  // The next frame sees the staged input and clears the earlier miss.
  preview["missingTextureInputs"].clear();
  expect(preview["useTextureInput"](target)).toBeTrue();
  expect(preview["textureForDraw"](target)).toBeUndefined();
  expect(preview["deferredUpload"]).toBeTrue();
  preview["textureSources"].set(ballast, {
    format: "rgba8unorm",
    levels: [level],
    blockSide: 1,
    blockBytes: 4,
    sourceBytes: ballastBytes,
    bytes: ballastBytes,
    sourceKey: "ballast",
    mipLevelCount: 1,
    frame: 0,
  });
  preview["textureSourceBytes"] = budget;
  function install(hard = false) {
    if (hard) preview["surfaceSourceKeys"] = new Set(["ballast", "foreground"]);
    preview["installTextureSource"](
      arrival,
      [level],
      "rgba8unorm",
      1,
      4,
      false,
      hard ? "foreground" : "arrival",
    );
    expect(preview["textureSourceBytes"]).toBe(budget);
  }
  return { preview, target, arrival, install };
}

test("layered props charge and upload all array layers with one origin per plane per mip", () => {
  const { preview } = stagingFixture();
  preview["textureSources"].clear();
  preview["textureSourceBytes"] = 0;
  const writes: number[][] = [];
  const device = {
    device: {
      queue: {
        writeTexture({ origin, mipLevel }: GPUTexelCopyTextureInfo, bytes: Uint8Array) {
          writes.push([mipLevel ?? 0, (origin as number[])[2], bytes.byteLength, bytes[0]]);
        },
      },
    },
  } as unknown as ThisParameterType<typeof streetWebgpuTextureResidencyHot.writeTextureLevels>;
  let charge = 0;
  for (const { format, prefix, count } of [batchDetail, batchMasks]) {
    const key = prefix + Array(count).fill("0x0000000000000001").join(":");
    for (const block of [true, false]) {
      const size = block ? (format === "bc1" ? 8 : 16) : 4;
      const side = block ? 4 : 1;
      const kind = block ? (format === "bc1" ? "bc1-rgba-unorm" : "bc7-rgba-unorm") : "rgba8unorm";
      const expected: number[][] = [];
      const levels = [8, 4].map((width, mip) => {
        const part = (width * width * size) / (side * side);
        const bytes = new Uint8Array(count * part);
        for (let i = 0; i < count; i++) {
          bytes.fill(i + 1, part * i, part * (i + 1));
          expected.push([mip, i, part, i + 1]);
        }
        return { width, height: block ? width : width * count, bytes };
      });
      const bad = { webgl: null };
      preview["installTextureSource"](
        bad,
        [levels[0], { ...levels[1], bytes: levels[1].bytes.slice(1) }],
        kind,
        side,
        size,
        false,
        key,
      );
      expect(preview["textureSources"].has(bad)).toBeFalse();
      const handle = { webgl: null };
      preview["installTextureSource"](handle, levels, kind, side, size, false, key);
      const input = preview["textureSources"].get(handle)!;
      expect(input.arrayLayers).toBe(count);
      expect(input.levels.map((level) => level.height)).toEqual([8, 4]);
      expect(input.bytes).toBe(levels[0].bytes.length + levels[1].bytes.length);
      charge += input.bytes;
      expect(preview["textureSourceBytes"]).toBe(charge);
      writes.length = 0;
      streetWebgpuTextureResidencyHot.writeTextureLevels.call(device, {} as GPUTexture, input);
      expect(writes).toEqual(expected);
    }
  }
});

test("staging churn preserves a visible reload deferred by the current upload allowance", () => {
  const { preview, target, arrival, install } = stagingFixture();
  install();
  expect(preview["textureSources"].has(target)).toBeTrue();
  expect(preview["textureSources"].has(arrival)).toBeFalse();
});

test("the next frame can reclaim an unused reload and hard foreground pressure can reclaim either", () => {
  for (const hard of [false, true]) {
    const { preview, target, arrival, install } = stagingFixture();
    if (!hard) preview["frame"]++;
    install(hard);
    expect(preview["textureSources"].has(target)).toBeFalse();
    expect(preview["textureSources"].has(arrival)).toBeTrue();
  }
});

test("only an uncapped packed canopy draw recovers an unplanned visible atlas", () => {
  const { preview, target } = stagingFixture();
  preview["forgetTextureSource"](target);
  const mesh: StreetChunk = {
    id: "atlas",
    kind: "foliage",
    origin: [0, 0, 0],
    bounds: [0, 0, 0, 1, 1, 1],
    vertices: new Float32Array(16),
    indices: new Uint16Array([0, 1, 2, 0, 2, 3]),
    packedSlodCenter: [0, 0, 0],
    instances: { affine: true, poses: new Float32Array(16) },
  };
  Object.assign(preview, {
    pass: {},
    detailedCanopyInputs: new Map(),
  });
  const draw = (ranges?: { first: number; count: number }[]) =>
    preview.drawCanopy(mesh, 0, 6, target, ranges, undefined, 0, 0);
  expect(draw([])).toBeFalse();
  expect(preview.wantsVisibleColorTexture(target)).toBeFalse();
  expect(draw([{ first: 0, count: 1 }])).toBeFalse();
  expect(preview.wantsVisibleColorTexture(target)).toBeTrue();
  preview["missingVisibleColorInputs"].clear();
  Object.assign(preview, {
    residency: { textureBytes: streetWebgpuCanopyResidency.textureBudgetBytes },
  });
  expect(draw()).toBeFalse();
  expect(preview.wantsVisibleColorTexture(target)).toBeFalse();
});

test("canopy-only staging pressure keeps this frame's visible reload pending", () => {
  const { preview, target, arrival } = stagingFixture();
  const budget = streetWebgpuCanopyResidency.sourceBudgetBytes;
  const source = preview["textureSources"].get(target)!;
  Object.assign(preview, {
    canopyAtlasKeys: new Set(),
    canopyAtlasSourceBytes: budget,
    textureSourceBytes: budget,
    rejectedCanopySources: new WeakMap(),
  });
  const sourceKey = nativeCanopyAtlasPrefix + "target";
  Object.assign(source, { sourceKey, sourceBytes: budget, frame: 0 });
  preview["missingVisibleColorInputs"].add(target);
  const install = () =>
    preview["installTextureSource"](
      arrival,
      source.levels,
      "rgba8unorm",
      1,
      4,
      false,
      nativeCanopyAtlasPrefix + "arrival",
    );
  install();
  expect(preview["textureSources"].has(target)).toBeTrue();
  expect(preview["textureSources"].has(arrival)).toBeFalse();
  expect(preview["canopyAtlasSourceBytes"]).toBe(budget);
  preview["missingVisibleColorInputs"].clear();
  preview["frame"]++;
  install();
  expect(preview["textureSources"].has(target)).toBeFalse();
  expect(preview["textureSources"].has(arrival)).toBeTrue();
  expect(preview["canopyAtlasSourceBytes"]).toBe(source.levels[0].bytes.byteLength);
});

test("repeating a draw refreshes a replacement source installed in the same frame", () => {
  const { preview, target } = stagingFixture();
  const sources = preview["textureSources"];
  const initial = sources.get(target)!;
  const resident = {
    frame: 0,
    bytes: initial.bytes,
    texture: { destroy() {} } as GPUTexture,
    view: {} as GPUTextureView,
    group: {} as GPUBindGroup,
  };
  preview["textures"].set(target, resident);
  preview["textureBytes"] = resident.bytes;
  preview["frame"]++;
  const draw = () => preview["textureForDraw"](target);
  expect(draw()).toBe(resident);
  expect(initial.frame).toBe(preview["frame"]);
  expect(draw()).toBe(resident);
  preview["installTextureSource"](target, initial.levels, "rgba8unorm", 1, 4, false, "target");
  const replacement = sources.get(target)!;
  expect(replacement).not.toBe(initial);
  expect(replacement.frame).toBe(0);
  expect(draw()).toBe(resident);
  expect(replacement.frame).toBe(preview["frame"]);

  Object.assign(preview, { residentEarlyTextures: new Set() });
  preview["frame"]++;
  preview["evictTexture"](target, resident);
  expect(preview["textureInputChangeFrame"]).toBe(preview["frame"]);
});

test.each([false, true])(
  "terrain BC1 staging retains RGBA charges and view format, sRGB %j",
  (srgb) => {
    const { preview, target } = stagingFixture();
    preview["forgetTextureSource"](target);
    const [ballast] = preview["textureSources"].keys();
    const id = (srgb ? terrainNativeColorPrefix : terrainColorPrefix) + "fixture";
    Object.assign(preview, { residency: { textureBytes: streetWebgpuTextureSourceBudgetBytes } });
    const world = new StreetWorld(
      null,
      [0, 0, 0],
      () => {},
      () => {},
      undefined,
      false,
      undefined,
      undefined,
      undefined,
      preview,
    );
    expect(world.textureRequestCompression(id, false)).toBeUndefined();
    const calls: unknown[] = [];
    const descriptors: GPUTextureDescriptor[] = [];
    Object.assign(preview, {
      blockUntile: {
        terrainColors: {},
        decodeTerrainColor: (_encoder: unknown, _texture: unknown, levels: unknown) =>
          calls.push(levels),
      },
      device: {
        createTexture: (descriptor: GPUTextureDescriptor) => {
          descriptors.push(descriptor);
          return { createView: () => ({}) };
        },
        createBindGroup: () => ({}),
      },
      mipEncoder: {},
      missingShadowTextures: new WeakSet(),
      textureRecoveryLeases: { get: () => undefined, replaceSource: () => {}, release: () => {} },
    });
    expect(world.textureRequestCompression(id, false)).toBe(formats.bc1 | formats.tiled);
    expect(world.textureRequestCompression(id, true)).toBeUndefined();
    const chain: StreetBlockTexture = {
      format: "bc1",
      levels: [
        { width: 8, height: 8, blocks: new Uint8Array(32) },
        { width: 4, height: 4, blocks: new Uint8Array(8) },
      ],
    };
    world.terrainPending.add(id);
    world.terrainWanted.add(id);
    world.installTexture(id, null, false, chain);
    const handle = world.terrainTextures.get(id)!;
    const recipe = world.nativeTextureRecipes.get(handle)!;
    expect(world.terrainTextureBytes).toBe(320);
    expect(preview["textureSources"].has(handle)).toBe(false);
    // Only 128 bytes were free. Removing the protected entry makes space for a reload.
    preview["forgetTextureSource"](ballast);
    world.nativeReloadWanted = new Set([id]);
    world.nativeReloads.set(1, { handle, recipe });
    world.restoreNativeTexture(1, {
      width: 8,
      height: 8,
      rgba: new Uint8ClampedArray(256),
      authoredMips: [{ width: 4, height: 4, rgba: new Uint8ClampedArray(64) }],
    });
    const fallback = preview["textureSources"].get(handle)!;
    expect(fallback.terrainBc1).toBeUndefined();
    expect(fallback.bytes).toBe(320);
    preview["forgetTextureSource"](handle);
    world.nativeReloads.set(2, { handle, recipe });
    world.restoreNativeTexture(2, null, chain);
    const source = preview["textureSources"].get(handle)!;
    expect(source.terrainBc1).toBe(true);
    expect(source.format).toBe(fallback.format);
    expect(source.format).toBe(srgb ? "rgba8unorm-srgb" : "rgba8unorm");
    expect(source.sourceBytes).toBe(320);
    expect(source.bytes).toBe(320);
    expect(source.levels.map((mip) => mip.bytes.byteLength)).toEqual([32, 8]);
    expect(preview["textureForDraw"](handle)).toBeUndefined();
    expect(calls).toHaveLength(0);
    Object.assign(preview, {
      textureUploadBytes: 0,
      residentTextureLimit: () => 64,
      compactMaterialSides: new Map([[id, 4]]),
    });
    const previous = Object.getOwnPropertyDescriptor(globalThis, "GPUTextureUsage");
    Object.defineProperty(globalThis, "GPUTextureUsage", {
      configurable: true,
      value: { COPY_DST: 1, TEXTURE_BINDING: 2, RENDER_ATTACHMENT: 4, COPY_SRC: 8 },
    });
    try {
      expect(preview["textureForDraw"](handle)?.bytes).toBe(64);
      expect(calls).toEqual([[source.levels[1]]]);
      expect(descriptors[0].format).toBe(source.format);
      expect(descriptors[0].viewFormats).toEqual(srgb ? ["rgba8unorm"] : undefined);
      expect(descriptors[0].size).toEqual([4, 4, 1]);
      expect(descriptors[0].usage & 4).toBe(4);
      expect(preview["textureUploadBytes"]).toBe(64 + 8 + 16);
    } finally {
      if (previous) Object.defineProperty(globalThis, "GPUTextureUsage", previous);
      else Reflect.deleteProperty(globalThis, "GPUTextureUsage");
    }
    preview["forgetTextureSource"](handle);
    expect(preview["textureSourceBytes"]).toBe(0);
  },
);
