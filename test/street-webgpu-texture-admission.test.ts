import { expect, test } from "bun:test";
import { nativeCanopyAtlasPrefix } from "../src/explore/foliage/street-canopy-atlas";
import { StreetWebgpuPreview } from "../src/explore/webgpu/street-webgpu-preview";
import { StreetWorld } from "../src/explore/world/street-world";
import {
  StreetWebgpuTextureAdmission,
  StreetWebgpuTextureRecoveryLeases,
} from "../src/explore/webgpu/street-webgpu-texture-admission";
import {
  streetWebgpuTextureAdmission,
  streetWebgpuCanopyResidency,
  streetWebgpuTextureUploadBytesPerFrame,
} from "../src/explore/webgpu/street-webgpu-constants";

class OutOfMemory extends Error {}
Object.assign(globalThis, { GPUOutOfMemoryError: OutOfMemory });
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

test("an authored LOD handoff gets its missing color before ordinary texture recovery", () => {
  const ordinary = {};
  const facade = {};
  const center = {};
  const handles = [ordinary, facade, center];
  const ids = ["ordinary", "facade", "center"];
  const run = (pendingHandoff: boolean) => {
    const requested: string[] = [];
    const state = Object.assign(Object.create(StreetWorld.prototype) as StreetWorld, {
      webgpuPreview: {
        acceptsStreamingSources: true,
        requestedTextureInputs: new Set(handles),
        wantsVisibleColorTexture: () => true,
        isCanopyShadowInput: () => false,
        requestedShadowMaskInputs: () => [],
        requestedDetailedCanopyInputs: [],
        requestedCanopyShadowInputs: () => [],
        requestedPackedCanopyShadowInputs: () => [],
        requestedSkylineTextureInputs: [],
      },
      nativeReloads: new Map(),
      nativeTextureRecipes: new WeakMap(
        handles.map((handle, index) => [handle, { id: ids[index], ground: false, kind: "color" }]),
      ),
      nativeReloadFocus: new Map([["center", 0]]),
      nativeReloadWanted: new Set(["center"]),
      nativeEarlyReloadWanted: new Set(),
      nativeMeshReloadWanted: new Set(),
      nativeLodHandoffInputs: pendingHandoff ? new Map([[facade, 1]]) : new Map(),
      nativeReloadAfter: new WeakMap(),
      nativeReloadNextBatch: 0,
      visibleReloadOrder: new WeakMap(),
      visibleReloadSequence: 0,
      visibleReloadNext: false,
      nativeReloadSerial: 0,
      requestTexture: (id: string) => requested.push(id),
    });
    StreetWorld.prototype["requestNativeTextureReloads"].call(state);
    return requested;
  };
  expect(run(true)).toEqual(["facade", "center"]);
  expect(run(false)).toEqual(["center", "ordinary"]);
});

test("a waiting foreground material can reclaim lower-priority textures from a full frame", () => {
  const bytes = streetWebgpuTextureUploadBytesPerFrame;
  const frame = 1;
  const entry = (sourceKey: string, surface = false) => ({
    bytes,
    frame,
    sourceKey,
    objectFrame: frame,
    surfaceFrame: surface ? frame : 0,
  });
  const surface = {},
    wanted = {},
    peripheral = {},
    reloadable = { webgl: null };
  const recipe = {};
  const leases = new StreetWebgpuTextureRecoveryLeases();
  const textures = new Map([
    [surface, entry("ground", true)],
    [wanted, entry("center")],
    [peripheral, entry("peripheral")],
    [reloadable, entry("reloadable")],
  ]);
  const sources = new Map(textures);
  sources.delete(reloadable);
  const state = {
    frame,
    textures,
    textureSources: sources,
    surfaceSourceKeys: new Set(["center"]),
    detailArrays: new Map(),
    terrainTableBatches: new Set(),
    reclaimTextureBytes: bytes * 2,
    reclaimForegroundTextureBytes: bytes * 2,
    reclaimReloadedTextureBytes: 0,
    reclaimRankedCanopyAtlases: () => 0,
    compactMeshSource: () => false,
    ordinaryTextureDraws: new Set([reloadable]),
    textureRecoveryLeases: leases,
    textureReloadRecipe: (handle: object) => (handle === reloadable ? recipe : undefined),
    evictTexture: (handle: object) => textures.delete(handle),
  } as unknown as StreetWebgpuPreview;
  expect(StreetWebgpuPreview.prototype["reclaimTextureSpace"].call(state)).toBeTrue();
  expect([...textures.keys()]).toEqual([surface, wanted]);
  const reloaded = {};
  leases.stage(reloadable, recipe, reloaded, bytes);
  expect(leases.get(reloadable, () => recipe)).toBe(reloaded);
});

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => (resolve = done));
  return { resolve, promise };
}

function fixture(reclaim: (bytes: number) => Promise<void> = async () => {}) {
  const calls: string[] = [],
    errors: unknown[] = [];
  const scopes: string[] = [];
  const pendingErrors: GPUError[] = [];
  let gate: Promise<void> | undefined;
  const device = {
    pushErrorScope(kind: string) {
      scopes.push(kind);
    },
    popErrorScope() {
      const kind = scopes.pop();
      if (!kind) throw Error("Unpaired error scope");
      const result = kind === "out-of-memory" ? (pendingErrors.shift() ?? null) : null;
      return gate ? gate.then(() => result) : Promise.resolve(result);
    },
  } as unknown as GPUDevice;
  const admission = new StreetWebgpuTextureAdmission<object, string>(
    device,
    reclaim,
    () => {},
    (cause) => errors.push(cause),
  );
  function enqueue(name: string, key = {}, bytes = 16, valid?: () => boolean) {
    return {
      key,
      accepted: admission.enqueue({
        key,
        bytes,
        valid,
        allocate: () => {
          calls.push("allocate:" + name);
          return { destroy: () => calls.push("discard:" + name) } as unknown as GPUTexture;
        },
        upload: () => {
          calls.push("upload:" + name);
          return name;
        },
        publish: (value) => calls.push("publish:" + value),
      }),
    };
  }
  return {
    admission,
    calls,
    errors,
    scopes,
    enqueue,
    nextError(value: GPUError) {
      pendingErrors.push(value);
    },
    waitScopes(value: Promise<void>) {
      gate = value;
    },
  };
}

test("confirmed texture writes use the remaining allowance after oversized scene uploads", () => {
  const limit = streetWebgpuTextureUploadBytesPerFrame;
  const accepted: boolean[] = [];
  const submissionOrder: string[] = [];
  const cleanup = { releaseSubmitted() {} };
  const frame = {
    pass: { end() {} },
    auxiliaryVertexBuffers: [{}],
    encoder: { finish() {} },
    atlasIndices: new Map(),
    canvas: {},
    textureRecoveryLeases: { staged: () => [] },
    device: {
      queue: {
        submit() {
          submissionOrder.push("submit");
        },
        onSubmittedWorkDone: () => Promise.resolve(),
      },
    },
    textureUploadBytes: limit + 16,
    deferredUpload: false,
    framesInFlight: 0,
    textureAdmission: {
      upload: (reserve: (bytes: number) => boolean) => accepted.push(reserve(16)),
      allocate() {},
    },
    compactMip: cleanup,
    blockUntile: cleanup,
    vertexPacker: {
      ...cleanup,
      flushBaseBatch() {
        submissionOrder.push("base geometry");
      },
    },
    reclaimGeometrySpace: () => false,
    reclaimTextureSpace: () => false,
    scheduleShadowRetry: StreetWebgpuPreview.prototype["scheduleShadowRetry"],
    sky: { needsFrame: false },
  };
  expect(StreetWebgpuPreview.prototype.present.call(frame as unknown as StreetWebgpuPreview)).toBe(
    true,
  );
  expect(accepted).toEqual([false]);
  expect(frame.auxiliaryVertexBuffers).toEqual([]);
  expect(frame.textureUploadBytes).toBe(limit + 16);
  expect(submissionOrder).toEqual(["base geometry", "submit"]);
});

function recoveryFixture(count: number) {
  const handles = Array.from({ length: count }, () => ({ webgl: {} })),
    recipe = {};
  const source = { bytes: 16, sourceKey: "0x1", mipLevelCount: 1, levels: [{}] };
  const textures = new Map(
    handles.map((handle) => [
      handle,
      { ordinaryDirect: true, frame: 0, bytes: 16, sourceKey: source.sourceKey },
    ]),
  );
  const textureRecoveryLeases = new StreetWebgpuTextureRecoveryLeases<object, object>();
  const evicted: object[] = [],
    fences: ReturnType<typeof deferred>[] = [];
  const preview = {
    frame: 1,
    textures,
    textureRecoveryLeases,
    textureReloadRecipe: () => recipe,
    textureSources: new Map(handles.map((handle) => [handle, source])),
    ordinaryTextureDraws: new WeakSet(handles),
    selectedShadowMask: () => false,
    evictTexture(handle: (typeof handles)[number]) {
      textures.delete(handle);
      evicted.push(handle);
    },
    device: {
      queue: {
        onSubmittedWorkDone: () => {
          const fence = deferred();
          fences.push(fence);
          return fence.promise;
        },
      },
    },
  };
  const reclaim = (bytes: number): Promise<void> =>
    Reflect.get(StreetWebgpuPreview.prototype, "reclaimTextureAdmission").call(preview, bytes);
  return { handles, recipe, source, textureRecoveryLeases, evicted, fences, reclaim };
}

test("insufficient reservable victims leave resident textures intact", async () => {
  const { handles, recipe, source, textureRecoveryLeases, evicted, fences, reclaim } =
    recoveryFixture(2);
  textureRecoveryLeases.reserve(handles[1], recipe, 16, source);
  await expect(reclaim(32)).rejects.toBeInstanceOf(OutOfMemory);
  expect(evicted).toEqual([]);
  expect(fences).toEqual([]);
  expect(textureRecoveryLeases.get(handles[0], () => recipe)).toBeUndefined();
  expect(textureRecoveryLeases.get(handles[1], () => recipe)).toBe(source);
});

test("two active OOM batches each retry while only the first victims hold payloads", async () => {
  const { texturesPerBatch, concurrentBatches } = streetWebgpuTextureAdmission;
  const count = texturesPerBatch * concurrentBatches;
  const { handles, recipe, source, textureRecoveryLeases, evicted, fences, reclaim } =
    recoveryFixture(count);
  const { admission, calls, errors, enqueue, nextError } = fixture(reclaim);
  for (let i = 0; i < count; i++) expect(enqueue(String(i)).accepted).toBe(true);
  for (let i = 0; i < concurrentBatches; i++) nextError(new OutOfMemory());
  admission.allocate();
  await settle();
  expect(fences).toHaveLength(1);
  expect(textureRecoveryLeases.available).toBe(0);
  expect(evicted).toEqual(handles.slice(0, texturesPerBatch));
  fences[0].resolve();
  await settle();
  expect(fences).toHaveLength(2);
  expect(evicted).toEqual(handles);
  expect(textureRecoveryLeases.available).toBe(0);
  expect(textureRecoveryLeases.get(handles[texturesPerBatch], () => recipe)).toBeUndefined();
  textureRecoveryLeases.release(handles[0], source);
  textureRecoveryLeases.stage(handles[texturesPerBatch], recipe, source, 16);
  expect(textureRecoveryLeases.get(handles[texturesPerBatch], () => recipe)).toBe(source);
  fences[1].resolve();
  await settle();
  admission.allocate();
  await settle();
  admission.upload(() => true);
  await settle();
  expect(errors).toEqual([]);
  for (let i = 0; i < count; i++) {
    expect(calls.filter((call) => call === "allocate:" + i)).toHaveLength(2);
    expect(calls.filter((call) => call === "publish:" + i)).toHaveLength(1);
  }
});

test("inactive source-less victim markers do not charge the payload pool", () => {
  const leases = new StreetWebgpuTextureRecoveryLeases<object, object>(),
    recipe = {},
    source = {};
  const count = streetWebgpuTextureAdmission.texturesPerBatch;
  const victims = Array.from({ length: count + 1 }, () => ({}));
  for (const victim of victims) expect(leases.reserve(victim, recipe, 16)).toBe(true);
  expect(leases.available).toBe(count);
  for (const victim of victims) leases.stage(victim, recipe, source, 16);
  expect([...leases.staged()]).toEqual(victims.slice(0, count));
  expect(leases.get(victims[count], () => recipe)).toBeUndefined();
  leases.release(victims[count], source);
  leases.release(victims[0], source);
  leases.stage(victims[count], recipe, source, 16);
  expect(leases.available).toBe(1);
});

test("confirmed allocations use frame pacing before uploads can publish", async () => {
  const { admission, calls, enqueue, scopes } = fixture();
  enqueue("first", {}, streetWebgpuTextureUploadBytesPerFrame);
  enqueue("second", {}, 16);
  admission.allocate();
  admission.upload(() => {
    throw Error("Allocation scope still pending");
  });
  expect(calls).toEqual(["allocate:first", "allocate:second"]);
  expect(scopes).toEqual([]);
  await settle();
  let bytes = 0;
  admission.upload((wanted) => {
    if (bytes) return false;
    bytes += wanted;
    return true;
  });
  expect(bytes).toBe(streetWebgpuTextureUploadBytesPerFrame);
  expect(calls).toEqual(["allocate:first", "allocate:second", "upload:first"]);
  await settle();
  expect(calls.at(-1)).toBe("publish:first");
  admission.upload(() => true);
  await settle();
  expect(calls.slice(-2)).toEqual(["upload:second", "publish:second"]);
});

test("typed allocation pressure discards a batch before one fenced retry", async () => {
  const fence = deferred(),
    reclaimed: number[] = [];
  const { admission, calls, enqueue, nextError, errors } = fixture((bytes) => {
    reclaimed.push(bytes);
    return fence.promise;
  });
  enqueue("first");
  enqueue("second");
  nextError(new OutOfMemory());
  admission.allocate();
  await settle();
  expect(calls).toEqual(["allocate:first", "allocate:second", "discard:first", "discard:second"]);
  expect(reclaimed).toEqual([32]);
  admission.allocate();
  admission.upload(() => true);
  expect(calls).toHaveLength(4);
  fence.resolve();
  await settle();
  admission.allocate();
  await settle();
  admission.upload(() => true);
  await settle();
  expect(calls.slice(4)).toEqual([
    "allocate:first",
    "allocate:second",
    "upload:first",
    "upload:second",
    "publish:first",
    "publish:second",
  ]);
  expect(errors).toEqual([]);
});

test("a canceled active scope remains charged and cannot publish a replaced texture", async () => {
  const scope = deferred(),
    { admission, calls, enqueue, waitScopes } = fixture();
  waitScopes(scope.promise);
  const keys = Array.from(
    {
      length:
        streetWebgpuTextureAdmission.texturesPerBatch *
        streetWebgpuTextureAdmission.concurrentBatches,
    },
    (_, i) => enqueue(String(i)).key,
  );
  admission.allocate();
  for (const key of keys) admission.cancel(key);
  expect(enqueue("new", keys[0]).accepted).toBe(false);
  scope.resolve();
  await settle();
  expect(calls.some((call) => call.startsWith("upload:") || call.startsWith("publish:"))).toBe(
    false,
  );
  expect(calls.filter((call) => call.startsWith("discard:"))).toHaveLength(keys.length);
  const newTicket = enqueue("new", keys[0]);
  expect(newTicket.accepted).toBe(true);
  admission.cancel(newTicket.key);
  admission.allocate();
  expect(calls.includes("allocate:new")).toBe(false);
});

test("an owner revision change between upload and scope resolution prevents publication", async () => {
  const { admission, calls, enqueue, waitScopes } = fixture(),
    scope = deferred();
  let current = true;
  const { key } = enqueue("old", {}, 16, () => current);
  admission.allocate();
  await settle();
  waitScopes(scope.promise);
  admission.upload(() => true);
  current = false;
  scope.resolve();
  await settle();
  expect(calls).toEqual(["allocate:old", "upload:old", "discard:old"]);
  expect(admission.pending(key)).toBe(false);
  expect(enqueue("replacement", key).accepted).toBe(true);
});

test("a failed upload cannot publish and repeated OOM stops the lane", async () => {
  const reclaimed: number[] = [];
  const { admission, calls, enqueue, nextError, errors } = fixture(async (bytes) => {
    reclaimed.push(bytes);
  });
  enqueue("first");
  admission.allocate();
  await settle();
  nextError(new OutOfMemory());
  admission.upload(() => true);
  await settle();
  expect(calls).toEqual(["allocate:first", "upload:first", "discard:first"]);
  expect(reclaimed).toEqual([16]);
  nextError(new OutOfMemory());
  admission.allocate();
  await settle();
  expect(calls.slice(3)).toEqual(["allocate:first", "discard:first"]);
  expect(errors[0]).toBeInstanceOf(OutOfMemory);
  expect(enqueue("unrelated").accepted).toBe(false);
});

test("validation and disposal cannot publish or trigger reclaim", async () => {
  const { admission, calls, enqueue, nextError, errors } = fixture(async () => {
    throw Error("Unexpected reclaim");
  });
  enqueue("invalid");
  nextError(new Error("invalid descriptor"));
  admission.allocate();
  await settle();
  expect(calls).toEqual(["allocate:invalid", "discard:invalid"]);
  expect(errors[0]).toBeInstanceOf(Error);
  const second = fixture(),
    scope = deferred();
  second.waitScopes(scope.promise);
  second.enqueue("disposed");
  second.admission.allocate();
  second.admission.dispose();
  scope.resolve();
  await settle();
  expect(second.calls).toEqual(["allocate:disposed", "discard:disposed"]);
  expect(second.errors).toEqual([]);
});

test("a victim lease survives deferral until the exact retained source is admitted", () => {
  const leases = new StreetWebgpuTextureRecoveryLeases<object, object>(),
    handle = {},
    recipe = {},
    source = {};
  leases.reserve(handle, recipe, 16);
  leases.stage(handle, recipe, source, 16);
  expect([...leases.staged()]).toEqual([handle]);
  expect(leases.get(handle, () => recipe)).toBe(source);
  leases.release(handle, {});
  expect(leases.get(handle, () => recipe)).toBe(source);
  leases.release(handle, source);
  expect(leases.get(handle, () => recipe)).toBeUndefined();
  expect(leases.available).toBe(streetWebgpuTextureAdmission.texturesPerBatch);
});

test("an already-staged victim retains its bytes without entering the worker reload queue", () => {
  const leases = new StreetWebgpuTextureRecoveryLeases<object, object>(),
    handle = {},
    recipe = {},
    source = {};
  leases.reserve(handle, recipe, 16, source);
  expect(leases.get(handle, () => recipe)).toBe(source);
  expect([...leases.staged()]).toEqual([]);
  leases.release(handle, source);
  expect(leases.get(handle, () => recipe)).toBeUndefined();
});

test("failed restore, source replacement and retired recipes do not retain a payload", () => {
  const leases = new StreetWebgpuTextureRecoveryLeases<object, object>(),
    handle = {},
    recipe = {},
    replacement = {},
    source = {};
  leases.stage(handle, recipe, source, 16);
  expect([...leases.staged()]).toEqual([]);
  leases.reserve(handle, recipe, 16);
  leases.stage(handle, recipe, source, 32);
  leases.stage(handle, replacement, source, 16);
  expect(leases.get(handle, () => recipe)).toBeUndefined();
  leases.stage(handle, recipe, source, 16);
  leases.replaceSource(handle);
  expect(leases.get(handle, () => recipe)).toBeUndefined();
  leases.stage(handle, recipe, source, 16);
  expect(leases.get(handle, () => replacement)).toBeUndefined();
  expect(leases.available).toBe(streetWebgpuTextureAdmission.texturesPerBatch);
  leases.reserve(handle, replacement, 16);
  leases.stage(handle, replacement, source, 16);
  leases.cancel(handle);
  expect([...leases.staged()]).toEqual([]);
});

test("canopy pressure reclaims a complete set of lower-ranked idle sources", () => {
  const entry = (name: string, frame: number) => ({
    sourceKey: nativeCanopyAtlasPrefix + name,
    frame,
    bytes: 8,
  });
  const frame = 2;
  const requested = { webgl: null };
  const shadow = { webgl: null };
  const ownBase = entry("requested", 1);
  const idle = entry("lower-ranked", 1);
  const current = entry("current", frame);
  const dependent = entry("shadow", 1);
  const outside = entry("outside", 1);
  const evicted: string[] = [];
  const state = {
    frame,
    canopyAtlasTextureBytes: streetWebgpuCanopyResidency.textureBudgetBytes - 1,
    visibleCanopyAtlasRank: new Map([
      [ownBase.sourceKey, 0],
      [idle.sourceKey, 1],
    ]),
    textures: new Map([
      [{ webgl: null }, ownBase],
      [{ webgl: null }, idle],
      [{ webgl: null }, current],
      [shadow, dependent],
      [{ webgl: null }, outside],
    ]),
    canopyAtlasReclaims: new Map([[requested, { key: ownBase.sourceKey, bytes: 18 }]]),
    isCanopyShadowInput: (handle: object) => handle === shadow,
    evictTexture: (_handle: object, { sourceKey }: { sourceKey: string }) =>
      evicted.push(sourceKey),
  };
  const preview: StreetWebgpuPreview = Object.setPrototypeOf(state, StreetWebgpuPreview.prototype);
  expect(preview["reclaimRankedCanopyAtlases"]()).toBe(0);
  expect(evicted).toEqual([]);

  state.canopyAtlasReclaims.set(requested, { key: ownBase.sourceKey, bytes: 16 });
  expect(preview["reclaimRankedCanopyAtlases"]()).toBe(16);
  expect(evicted).toEqual([outside.sourceKey, idle.sourceKey]);
});

test("terrain table reclamation keeps texture banks referenced by another ordered draw", () => {
  let destroyed = 0;
  const texture = { destroy: () => destroyed++ };
  const buffer = { destroy() {} };
  const batch = () => ({
    textures: [texture],
    geometryBytes: 32,
    vertices: buffer,
    road: buffer,
    metadata: buffer,
    indices: buffer,
    table: buffer,
    origins: buffer,
  });
  const a = batch();
  const b = batch();
  const state = {
    terrainTableBatches: new Set([a, b]),
    terrainTableTextures: new Map([[texture, { references: 2, bytes: 128 }]]),
    terrainTableTextureBytes: 128,
    textureBytes: 128,
    geometryBytes: 64,
  };
  const release = (entry: typeof a) =>
    StreetWebgpuPreview.prototype["releaseTerrainTable"].call(
      state as unknown as StreetWebgpuPreview,
      entry as unknown as Parameters<StreetWebgpuPreview["releaseTerrainTable"]>[0],
    );
  release(a);
  expect(destroyed).toBe(0);
  expect(state.textureBytes).toBe(128);
  expect(state.geometryBytes).toBe(32);
  release(b);
  expect(destroyed).toBe(1);
  expect(state.textureBytes).toBe(0);
  expect(state.terrainTableTextureBytes).toBe(0);
  expect(state.geometryBytes).toBe(0);
});

test("a submitted terrain rebuild retires unmatched old runs and preserves the handoff", () => {
  const current = { frame: 12 };
  const previous = { frame: 11 };
  const old = { frame: 10 };
  const state = {
    frame: 12,
    terrainTableRebuilt: true,
    terrainTableBatches: new Set([old, previous, current]),
    releaseTerrainTable(batch: typeof current) {
      this.terrainTableBatches.delete(batch);
    },
  };
  const preview: StreetWebgpuPreview = Object.setPrototypeOf(state, StreetWebgpuPreview.prototype);
  preview.retireUnusedTerrainTables();
  expect([...state.terrainTableBatches]).toEqual([previous, current]);
  expect(state.terrainTableRebuilt).toBe(false);
});

test("cache reservations survive cancellation until scoped GPU work finishes", async () => {
  const { admission, enqueue } = fixture();
  const current = enqueue("pending", {}, 64);
  const next = enqueue("waiting", {}, 32);
  expect(admission.reservedBytes).toBe(96);
  expect(admission.unallocatedBytes).toBe(96);
  admission.cancel(next.key);
  expect(admission.reservedBytes).toBe(64);
  admission.allocate();
  admission.cancel(current.key);
  expect(admission.unallocatedBytes).toBe(0);
  expect(admission.reservedBytes).toBe(64);
  await settle();
  expect(admission.reservedBytes).toBe(0);

  const key = {};
  expect(
    admission.enqueue({
      key,
      bytes: 80,
      residentBytes: 48,
      allocate: () => ({ destroy: () => {} }) as GPUTexture,
      upload: () => "prepared",
      publish: () => {},
    }),
  ).toBeTrue();
  admission.allocate();
  await settle();
  expect(admission.reservedBytes).toBe(48);
  admission.upload(() => true);
  expect(admission.reservedBytes).toBe(48);
  await settle();
  expect(admission.reservedBytes).toBe(0);
  enqueue("closed");
  admission.dispose();
  expect(admission.reservedBytes).toBe(0);
});
