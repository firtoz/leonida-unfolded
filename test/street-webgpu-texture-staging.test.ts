import { expect, test } from "bun:test";
import { StreetWebgpuPreview } from "../src/explore/webgpu/street-webgpu-preview";
import {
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
