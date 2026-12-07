import assert from "node:assert/strict";
import { test } from "bun:test";
import { StreetWebgpuPreview } from "../src/explore/webgpu/street-webgpu-preview";
import {
  streetWebgpuTextureSourceBudgetBytes,
  streetWebgpuTextureUploadBytesPerFrame,
} from "../src/explore/webgpu/street-webgpu-constants";

const groundId = "0x5";
const otherId = "other";
const bytes = new Uint8Array([1, 2, 3, 255]);
const levels = [{ width: 1, height: 1, bytes }];

function fixture(available = bytes.length * 2) {
  const gpu = Object.assign(Object.create(StreetWebgpuPreview.prototype), {
    frame: 4,
    textures: new Map(),
    textureSources: new Map(),
    textureSourceBytes: streetWebgpuTextureSourceBudgetBytes - available,
    textureBytes: 0,
    textureUploadBytes: 0,
    coarsePropKeys: new Set(),
    surfaceSourceKeys: new Set(),
    earlySurfaceSourceKeys: new Set(),
    meshSourceKeys: new Set(),
    foregroundSourceKeys: new Set(),
    compactMaterialSides: new Map(),
    residentEarlyTextures: new Set(),
    detailIds: new WeakMap(),
    visibleCanopyAtlasRank: new Map(),
    pendingPriorityTextures: new Set(),
    missingVisibleColorInputs: new Set(),
    missingShadowTextures: new WeakSet(),
    reloadedTextureInputs: new WeakSet(),
    missingTextureInputs: new Set(),
    textureRecoveryLeases: { replaceSource() {}, release() {} },
    residentTextureLimit: () => Infinity,
    device: { createTexture: () => ({ createView: () => ({}) }), createBindGroup: () => ({}) },
    writeTextureLevels() {},
  });
  function stage(id: string, groundColor = false) {
    const handle = { webgl: null };
    gpu.installTextureSource(
      handle,
      levels,
      "rgba8unorm",
      1,
      bytes.length,
      false,
      id,
      Infinity,
      undefined,
      undefined,
      undefined,
      false,
      groundColor,
    );
    return handle;
  }
  gpu.setGroundTextureDemand(new Set([groundId]));
  const ground = stage(groundId, true);
  return { gpu, ground, stage };
}

test("visible ground staging survives a paced first upload under ordinary pressure", () => {
  const { gpu, ground, stage } = fixture();
  const evictable = stage(otherId);
  gpu.frame++;
  gpu.textureUploadBytes = streetWebgpuTextureUploadBytesPerFrame;
  assert.equal(gpu.textureForDraw(ground), undefined);
  assert(gpu.deferredUpload);
  const incoming = stage("incoming");
  assert(gpu.textureSources.has(ground) && gpu.textureSources.has(incoming));
  assert(!gpu.textureSources.has(evictable));
  assert.equal(gpu.textureSourceBytes, streetWebgpuTextureSourceBudgetBytes);

  const original = Object.getOwnPropertyDescriptor(globalThis, "GPUTextureUsage");
  Object.defineProperty(globalThis, "GPUTextureUsage", {
    configurable: true,
    value: { COPY_DST: 1, TEXTURE_BINDING: 2 },
  });
  try {
    gpu.frame++;
    gpu.textureUploadBytes = 0;
    const drawable = gpu.textureForDraw(ground);
    assert(drawable);
    assert.equal(drawable, gpu.textures.get(ground));
    assert.equal(gpu.textureUploadBytes, bytes.length);
    assert.equal(gpu.textureBytes, bytes.length);
    // Simulate the next frame's upkeep for the staging copy.
    const source = gpu.textureSources.get(ground);
    assert(!gpu.holdsGroundTextureSource(ground, source));
  } finally {
    if (original) Object.defineProperty(globalThis, "GPUTextureUsage", original);
    else Reflect.deleteProperty(globalThis, "GPUTextureUsage");
  }
});

test("new demanded ground reclaims only matching full resident staging copies", () => {
  const { gpu, ground, stage } = fixture(bytes.length * 3);
  gpu.surfaceSourceKeys = new Set(["coarse", "full"]);
  const coarse = stage("coarse");
  const full = stage("full");
  for (const [handle, id, mipLevelCount] of [
    [coarse, "coarse", 2],
    [full, "full", 1],
  ] as const)
    gpu.textures.set(handle, {
      sourceKey: id,
      bytes: bytes.length,
      texture: { width: 1, height: 1, mipLevelCount, format: "rgba8unorm" },
    });

  const nextGround = "0x6";
  gpu.setGroundTextureDemand(new Set([groundId, nextGround]));
  const next = stage(nextGround, true);
  assert(gpu.textureSources.has(ground) && gpu.textureSources.has(next));
  assert(gpu.textureSources.has(coarse) && !gpu.textureSources.has(full));
  assert(gpu.textures.has(coarse) && gpu.textures.has(full));
  assert.equal(gpu.textureSourceBytes, streetWebgpuTextureSourceBudgetBytes);

  const laterGround = "0x7";
  gpu.setGroundTextureDemand(new Set([groundId, nextGround, laterGround]));
  assert(!gpu.textureSources.has(stage(laterGround, true)));
  gpu.setGroundTextureDemand(new Set([nextGround, laterGround]));
  assert(gpu.textureSources.has(stage(laterGround, true)));
  assert(!gpu.textureSources.has(ground));
  assert.equal(gpu.textureSourceBytes, streetWebgpuTextureSourceBudgetBytes);
});

test("departed and undrawn ground sources release staging pressure", () => {
  for (const cause of ["departed", "undrawn"]) {
    const { gpu, ground, stage } = fixture(bytes.length);
    if (cause === "departed") gpu.setGroundTextureDemand(new Set());
    else gpu.frame += 2;
    assert(gpu.textureSources.has(stage("ordinary")));
    assert(!gpu.textureSources.has(ground));
    assert.equal(gpu.textureSourceBytes, streetWebgpuTextureSourceBudgetBytes);
  }
});

test("unprotected staging is reclaimed before visible first ground under hard surface pressure", () => {
  {
    const { gpu, ground, stage } = fixture();
    gpu.surfaceSourceKeys = new Set(["old-layer", "new-layer"]);
    const layer = stage("old-layer");
    assert(gpu.textureSources.has(stage("new-layer")));
    assert(gpu.textureSources.has(ground));
    assert(!gpu.textureSources.has(layer));
  }
  {
    const { gpu, ground, stage } = fixture(bytes.length);
    gpu.surfaceSourceKeys = new Set(["necessary-layer"]);
    assert(gpu.textureSources.has(stage("necessary-layer")));
    assert(!gpu.textureSources.has(ground));
    assert.equal(gpu.textureSourceBytes, streetWebgpuTextureSourceBudgetBytes);
  }
});
