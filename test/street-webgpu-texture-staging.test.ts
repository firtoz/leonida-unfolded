import { expect, test } from "bun:test";
import { nativeCanopyAtlasPrefix } from "../src/explore/foliage/street-canopy-atlas";
import type { StreetChunk } from "../src/explore/assets/street-mesh";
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
  const mesh = {
    packedSlodCenter: [0, 0, 0],
    instances: { affine: true, poses: new Float32Array(16) },
  } as StreetChunk;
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
