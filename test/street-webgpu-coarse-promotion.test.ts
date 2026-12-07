import assert from "node:assert/strict";
import { test } from "bun:test";
import { streetWebgpuCoarseProps } from "../src/explore/webgpu/street-webgpu-constants";
import { StreetWebgpuPreview } from "../src/explore/webgpu/street-webgpu-preview";

const name = "0x1234";
const coarseBytes = 16;
const base = { width: 8, height: 8, bytes: Uint8Array.from({ length: 32 }, (_, n) => n + 1) };
const mip = { width: 4, height: 4, bytes: new Uint8Array([33, 34, 35, 36, 37, 38, 39, 40]) };
const originalBytes = base.bytes.length + mip.bytes.length;
const recipeIdentity = {};
function withTextureUsage(check: () => void) {
  const original = Object.getOwnPropertyDescriptor(globalThis, "GPUTextureUsage");
  Object.defineProperty(globalThis, "GPUTextureUsage", {
    configurable: true,
    value: { COPY_DST: 1, TEXTURE_BINDING: 2, RENDER_ATTACHMENT: 4 },
  });
  try {
    check();
  } finally {
    if (original) Object.defineProperty(globalThis, "GPUTextureUsage", original);
    else Reflect.deleteProperty(globalThis, "GPUTextureUsage");
  }
}
function build({
  pending = false,
  staged = true,
  admit = true,
  async = true,
  limit = Infinity,
} = {}) {
  const handle = { webgl: null },
    extraResources = [];
  let destroyed = 0,
    ticket: any;
  const old = {
    frame: 4,
    objectFrame: undefined as number | undefined,
    bytes: coarseBytes,
    coarseProp: true,
    sourceKey: name,
    texture: {
      destroy() {
        destroyed++;
      },
    },
  };
  const source = {
    sourceKey: name,
    levels: [base, mip],
    format: "bc1-rgba-unorm-srgb",
    bytes: originalBytes,
    sourceBytes: originalBytes,
    mipLevelCount: 2,
    blockSide: 4,
    blockBytes: 8,
    frame: 0,
  };
  const g = Object.assign(Object.create(StreetWebgpuPreview.prototype), {
    frame: 4,
    textures: new Map([[handle, old]]),
    textureBytes: coarseBytes,
    residency: { textureBytes: limit },
    coarsePropBytes: coarseBytes,
    textureSources: new Map(staged ? [[handle, source]] : []),
    textureSourceBytes: staged ? originalBytes : 0,
    coarsePropKeys: new Set([name]),
    pendingPriorityTextures: new Set(),
    reloadedTextureInputs: new WeakSet(),
    missingTextureInputs: new Set(),
    missingVisibleColorInputs: new Set(),
    missingShadowTextures: new WeakSet(),
    shadowMaskInputs: new Map(),
    shadowRetry: false,
    surfaceSourceKeys: new Set(),
    compactMaterialSides: new Map(),
    earlySurfaceSourceKeys: new Set(),
    foregroundSourceKeys: new Set(),
    visibleCanopyAtlasRank: new Map(),
    meshSourceKeys: new Set(),
    packedCanopyWantedBytes: 0,
    packedCanopyBytes: 0,
    textureUploadBytes: 0,
    reclaimTextureBytes: 0,
    residentEarlyTextures: new Set(),
    textureReloadRecipe: () => recipeIdentity,
    textureRecoveryLeases: { get: () => undefined, release: () => {} },
    residentTextureLimit: () => limit,
    textureAdmission: async
      ? {
          pending: () => pending,
          enqueue: (value: any) => {
            if (admit) ticket = value;
            return admit;
          },
        }
      : undefined,
    device: {
      createTexture(descriptor: any) {
        const texture = { descriptor, createView: () => ({ descriptor }) };
        extraResources.push(["texture", descriptor]);
        return texture;
      },
      createBindGroup: () => ({}),
      queue: {
        writeTexture: (_target: unknown, arr: Uint8Array) =>
          extraResources.push(["upload", Array.from(arr)]),
      },
    },
  });
  const update = (coarse: boolean) =>
    g.setSurfaceSourceKeys(
      new Set(),
      new Set(),
      new Set(),
      new Set(),
      new Map(),
      new Set(),
      new Map(),
      [],
      new Set(coarse ? [name] : []),
    );
  update(false);
  assert.equal(destroyed, 0, "Plan membership alone cannot evict the last frame's resident");
  g.frame++;
  return {
    g,
    handle,
    old,
    source,
    update,
    ticket: () => ticket,
    destroyed: () => destroyed,
    extraResources,
  };
}
test("coarse promotion keeps the old texture until the full authored mip chain publishes", () =>
  withTextureUsage(() => {
    const { g, handle, old, ticket, destroyed, extraResources } = build();
    assert.equal(g.textureForDraw(handle), old);
    const attempt = ticket();
    assert(attempt.valid());
    const replacement = attempt.upload(attempt.allocate());
    assert.equal(g.textures.get(handle), old);
    assert.equal(g.textureBytes, coarseBytes);
    assert.deepEqual(extraResources, [
      ["texture", { size: [8, 8, 1], format: "bc1-rgba-unorm-srgb", mipLevelCount: 2, usage: 3 }],
      ["upload", Array.from(base.bytes)],
      ["upload", Array.from(mip.bytes)],
    ]);
    attempt.publish(replacement);
    assert.equal(g.textures.get(handle), replacement);
    assert.equal(g.coarsePropBytes, 0);
    assert.equal(g.textureBytes, originalBytes);
    assert.equal(destroyed(), 1);
    assert.equal(g.takeShadowRetry(), false);
  }));

test("publishing an ordinary alpha texture requested by a cascade schedules one retry", () =>
  withTextureUsage(() => {
    const { g, handle, ticket } = build();
    g.textures.delete(handle);
    g.textureBytes = 0;
    g.coarsePropBytes = 0;
    g.mesh = () => ({});
    const caster = { mesh: { kind: "structure" }, mask: handle };
    assert.equal(g.shadowCaster(caster), undefined);
    assert.equal(g.takeShadowRetry(), false);

    const upload = ticket();
    const resident = upload.upload(upload.allocate());
    assert.equal(g.takeShadowRetry(), false);
    upload.publish(resident);
    assert.equal(g.takeShadowRetry(), true);
    assert.equal(g.takeShadowRetry(), false);
    assert.equal(g.shadowCaster(caster).mask, resident.group);
  }));
test("a screen mip upgrade replaces the resident only after upload", () =>
  withTextureUsage(() => {
    const { g, handle, old, source, ticket, destroyed } = build();
    Object.assign(old.texture, { width: 4, height: 4 });
    old.coarseProp = false;
    Object.assign(source, { screenUpgrade: true });
    assert.equal(g.textureForDraw(handle), old);
    const upgrade = ticket();
    assert(upgrade.valid());
    const replacement = upgrade.upload(upgrade.allocate());
    assert.equal(g.textures.get(handle), old);
    assert.equal(destroyed(), 0);
    upgrade.publish(replacement);
    assert.equal(g.textures.get(handle), replacement);
    assert.equal(destroyed(), 1);
  }));
test("a screen mip upgrade waits while the prop still requests a compact texture", () =>
  withTextureUsage(() => {
    const { g, handle, old, source, ticket, update } = build();
    Object.assign(old.texture, { width: 64, height: 128 });
    old.coarseProp = false;
    g.compactMip = { canStage: () => true };
    const bytes = new Uint8Array(256 * 512 * 4);
    Object.assign(source, {
      screenUpgrade: true,
      levels: [{ width: 256, height: 512, bytes }],
      format: "rgba8unorm",
      bytes: bytes.length,
      sourceBytes: bytes.length,
      mipLevelCount: 10,
      blockSide: 1,
      blockBytes: 4,
    });
    update(true);
    assert.equal(g.textureForDraw(handle), old);
    assert.equal(ticket(), undefined, "A direct 256×512 upload cannot target a 64×128 texture");
    update(false);
    g.frame++;
    assert.equal(g.textureForDraw(handle), old);
    const upgrade = ticket();
    assert(upgrade.valid());
    assert.deepEqual(upgrade.allocate().descriptor.size, [256, 512, 1]);
    update(true);
    assert.equal(upgrade.valid(), false, "A queued upgrade must also respect the new view");
  }));
test("a stale coarse promotion cannot replace a newer resident texture", () =>
  withTextureUsage(() => {
    const { g, handle, old, ticket, update, destroyed } = build();
    assert.equal(g.textureForDraw(handle), old);
    const attempt = ticket();
    update(true);
    assert.equal(attempt.valid(), false);
    assert.equal(g.textures.get(handle), old);
    update(false);
    assert.equal(attempt.valid(), true);
    const unrelated = { ...old };
    g.textures.set(handle, unrelated);
    assert.equal(attempt.valid(), false);
    assert.equal(g.textures.get(handle), unrelated);
    assert.equal(destroyed(), 0);
  }));
test("missing sources, waiting admission and insufficient headroom retain the coarse draw", () =>
  withTextureUsage(() => {
    for (const settings of [{ pending: true }, { admit: false }, { limit: originalBytes }]) {
      const { g, handle, old, ticket, destroyed, extraResources } = build(settings);
      assert.equal(g.textureForDraw(handle), old);
      assert.equal(g.textureForDraw(handle), old);
      assert(!ticket() && !extraResources.length);
      assert.equal(g.textureBytes, coarseBytes);
      assert.equal(destroyed(), 0);
    }
    {
      const { g, handle, old, destroyed } = build({ staged: false });
      assert(g.hasTextureInput(handle));
      assert(!g.hasTextureReloadInput(handle));
      assert.equal(g.textureForDraw(handle), old);
      assert(g.requestedTextureInputs.has(handle) && g.wantsVisibleColorTexture(handle));
      assert.equal(destroyed(), 0);
    }
  }));
test("finite residency charges both textures before the synchronous replacement", () =>
  withTextureUsage(() => {
    const { g, handle, old, destroyed } = build({
      async: false,
      limit: coarseBytes + originalBytes,
    });
    const result = g.textureForDraw(handle);
    assert.notEqual(result, old);
    assert.equal(g.textureBytes, originalBytes);
    assert.equal(g.coarsePropBytes, 0);
    assert.equal(destroyed(), 1);
  }));
test("the uncapped plan retires a coarse texture without a recent object draw", () => {
  const { g, handle, update, destroyed } = build();
  g.frame++;
  update(false);
  assert(!g.textures.has(handle));
  assert.equal(g.textureBytes, 0);
  assert.equal(destroyed(), 1);
});

test("the finite plan retires an unused coarse texture even after a recent object draw", () => {
  const { g, handle, old, update, destroyed } = build({ limit: coarseBytes + originalBytes });
  old.objectFrame = g.frame - 1;
  update(false);
  assert(!g.textures.has(handle));
  assert.equal(g.textureBytes, 0);
  assert.equal(destroyed(), 1);
});

test("the uncapped plan retains a recently drawn coarse texture until its turn window expires", () => {
  const { g, handle, old, update, destroyed } = build();
  old.objectFrame = g.frame - 1;
  g.frame = old.objectFrame + streetWebgpuCoarseProps.recentDrawRetentionFrames;
  update(false);
  assert.equal(g.textures.get(handle), old);
  assert.equal(g.textureBytes, coarseBytes);
  assert.equal(destroyed(), 0);
  g.frame++;
  update(false);
  assert(!g.textures.has(handle));
  assert.equal(g.textureBytes, 0);
  assert.equal(destroyed(), 1);
});
