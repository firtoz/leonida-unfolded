import { expect, test } from "bun:test";
import {
  compactCanopyAtlasImage,
  nativeCanopyAtlasPrefix,
} from "../src/explore/foliage/street-canopy-atlas";
import { rendererReview } from "../src/explore/inspection/street-renderer-review";
import {
  streetWebgpuCanopyResidency,
  streetWebgpuGeometryUploadBytesPerFrame,
} from "../src/explore/webgpu/street-webgpu-constants";
import { StreetWebgpuPreview } from "../src/explore/webgpu/street-webgpu-preview";
import { StreetWorld } from "../src/explore/world/street-world";

function reloadFixture(
  canReloadCanopySource: StreetWebgpuPreview["canReloadCanopySource"] = () => true,
) {
  const requested: { id: string; serial: number; mipSide?: number }[] = [];
  const planned = new Set<string>();
  const visible = new Set();
  const inputs = new Set();
  const detailInputs = new Set();
  const installed: object[] = [];
  const preview = {
    acceptsStreamingSources: true,
    requestedTextureInputs: inputs,
    wantsVisibleColorTexture: (handle: object) => visible.has(handle),
    isCanopyShadowInput: () => false,
    canReloadCanopySource,
    requestedShadowMaskInputs: () => [],
    requestedDetailedCanopyInputs: detailInputs,
    requestedCanopyShadowInputs: () => [],
    requestedPackedCanopyShadowInputs: () => [],
    requestedSkylineTextureInputs: [],
    setTextureReloadRecipe: () => {},
    setGeometryEvictionListener: () => {},
    hasTextureReloadInput: () => false,
    installTexture: (handle: object) => installed.push(handle),
    markReloadedTexture: () => {},
  } as unknown as StreetWebgpuPreview;
  const world = new StreetWorld(
    null,
    [0, 0, 0],
    () => {},
    (id, _ground, options) => {
      requested.push({ id, serial: options!.nativeReload!, mipSide: options?.mipSide });
    },
    undefined,
    false,
    undefined,
    undefined,
    undefined,
    preview,
  );
  world["nativeReloadWanted"] = planned;
  function demand(id: string, lane: "planned" | "visible") {
    const handle = { webgl: null };
    world["nativeTextureRecipes"].set(handle, {
      kind: "color",
      id,
      ground: false,
      srgb: true,
      baseOnly: false,
      authoredMips: false,
    });
    if (lane === "planned") planned.add(id);
    else visible.add(handle);
    inputs.add(handle);
    return handle;
  }
  function batch() {
    world["nativeReloadNextBatch"] = 0;
    world["requestNativeTextureReloads"]();
    return requested.splice(0);
  }
  return { world, inputs, detailInputs, demand, batch, installed };
}

test("persistent visible reloads get a turn even if only one slot becomes free", () => {
  const { world, inputs, demand, batch } = reloadFixture();
  const occupied = demand("occupied", "planned");
  const [longRequest] = batch();
  expect(longRequest.id).toBe("occupied");
  inputs.delete(occupied);

  const first = demand("visible first", "visible");
  const second = demand("visible second", "visible");
  for (const id of ["planned first", "planned second", "planned third"]) demand(id, "planned");

  const result: string[] = [];
  for (let i = 0; i < 4; i++) {
    const requests = batch();
    expect(requests).toHaveLength(1);
    const [{ id, serial }] = requests;
    result.push(id);
    world["nativeReloads"].delete(serial);
    if (id === "visible first") {
      // The first reply failed and retried while input enumeration changed.
      world["nativeReloadAfter"].delete(first);
      inputs.delete(second);
      inputs.add(second);
    }
  }
  expect(result).toEqual(["planned first", "visible first", "planned second", "visible second"]);
  expect(world["nativeReloads"].has(longRequest.serial)).toBeTrue();
});

test("nearby foliage yields an ordinary turn across handoffs, focus and repeated retries", () => {
  const { world, inputs, demand, batch } = reloadFixture();
  const occupied = demand("occupied", "planned");
  batch();
  inputs.delete(occupied);

  demand("ordinary", "visible");
  demand("waiting", "visible");
  const near = demand("near", "visible");
  const second = demand("second", "visible");
  world.nearbyFoliageInputs = new Set([second, near]);
  demand("planned", "planned");
  const turn = () => {
    const requests = batch();
    expect(requests).toHaveLength(1);
    const [{ id, serial }] = requests;
    world.nativeReloads.delete(serial);
    return id;
  };

  expect(turn()).toBe("planned");
  expect(turn()).toBe("near");
  // The first nearby request failed and its cooldown has elapsed.
  world.nativeReloadAfter.set(near, 0);
  const handoff = demand("handoff", "visible");
  world.nativeLodHandoffInputs.set(handoff, 1);
  demand("center", "visible");
  world.nativeReloadFocus.set("center", 0);
  expect(turn()).toBe("handoff");
  expect(turn()).toBe("center");
  expect(turn()).toBe("ordinary");
  expect(turn()).toBe("second");
  expect(turn()).toBe("waiting");
  expect(turn()).toBe("near");
});

test("a blocked canopy retains its visible turn after a nearby promotion", () => {
  const { world, inputs, demand, batch } = reloadFixture();
  const occupied = demand("occupied", "planned");
  const [initial] = batch();
  inputs.delete(occupied);

  const waiting = nativeCanopyAtlasPrefix + "waiting";
  const active = nativeCanopyAtlasPrefix + "planned";
  demand(waiting, "visible");
  const near = demand("near", "visible");
  world.nearbyFoliageInputs = new Set([near]);
  const [first] = batch();
  expect(first.id).toBe("near");

  world.nativeReloads.delete(initial.serial);
  demand(active, "planned");
  const [canopy] = batch();
  expect(canopy.id).toBe(active);

  // A second atlas must wait while the planned one is in flight.
  world.nativeReloads.delete(first.serial);
  demand("ordinary", "visible");
  world.nearbyFoliageInputs.add(demand("next", "visible"));
  expect(batch()[0].id).toBe("ordinary");
  world.nativeReloads.delete(canopy.serial);
  expect(batch()[0].id).toBe(waiting);
});

test("refreshing textures drops the old visible turn and nearby handles", () => {
  const { world, inputs, demand, batch } = reloadFixture();
  demand("plan", "planned");
  demand("ordinary", "visible");
  const near = demand("near", "visible");
  world.nearbyFoliageInputs = new Set([near]);
  expect(batch().map(({ id }) => id)).toEqual(["plan", "near"]);

  world.refreshTextures();
  inputs.clear();
  demand("new plan", "planned");
  demand("new ordinary", "visible");
  world.nearbyFoliageInputs.add(demand("new near", "visible"));
  expect(batch().map(({ id }) => id)).toEqual(["new plan", "new near"]);
  expect(world.nearbyFoliageInputs.has(near)).toBeFalse();
});

test("two free reload slots serve both lanes while preserving planned priority", () => {
  const { world, demand, batch } = reloadFixture();
  demand("normal plan", "planned");
  demand("early plan", "planned");
  demand("visible", "visible");
  world["nativeEarlyReloadWanted"] = new Set(["early plan"]);
  expect(batch().map(({ id }) => id)).toEqual(["early plan", "visible"]);
  expect(batch()).toEqual([]);
});

test("an empty lane leaves both slots available to the other lane", () => {
  const { demand, batch } = reloadFixture();
  demand("first", "visible");
  demand("second", "visible");
  expect(batch().map(({ id }) => id)).toEqual(["first", "second"]);
});

test("a newly centered texture gets the next reload slot before peripheral work", () => {
  const { world, inputs, demand, batch } = reloadFixture();
  const occupied = demand("occupied", "planned");
  const [longRequest] = batch();
  inputs.delete(occupied);

  demand("peripheral", "visible");
  demand("near center", "planned");
  demand("center", "visible");
  world["nativeReloadFocus"] = new Map([
    ["near center", -0.1],
    ["center", -1],
  ]);
  world["visibleReloadNext"] = true;
  const [center] = batch();
  expect(center.id).toBe("center");
  world["nativeReloads"].delete(center.serial);
  const [near] = batch();
  expect(near.id).toBe("near center");
  world["nativeReloads"].delete(near.serial);
  expect(batch().map(({ id }) => id)).toEqual(["peripheral"]);
  expect(world["nativeReloads"].has(longRequest.serial)).toBeTrue();
});

test("a centered reload can install without broader demand and expires on a turn", () => {
  const { world, demand, batch, installed } = reloadFixture();
  const center = demand("center", "visible");
  const elsewhere = demand("other centered input", "visible");
  world["nativeReloadFocus"] = new Map([
    ["center", -1],
    ["other centered input", -0.1],
  ]);
  const [first, second] = batch();
  const image = { width: 1, height: 1, rgba: new Uint8ClampedArray(4) };
  world["restoreNativeTexture"](first.serial, image);
  world["nativeReloadFocus"].clear();
  world["restoreNativeTexture"](second.serial, image);
  expect(installed).toEqual([center]);
  expect(installed).not.toContain(elsewhere);
});

test("shadow geometry denied by upload pacing schedules a cached cascade retry", () => {
  const preview = Object.assign(Object.create(StreetWebgpuPreview.prototype), {
    residency: { geometryBytes: Infinity },
    geometryBytes: 0,
    geometryUploadBytes: streetWebgpuGeometryUploadBytesPerFrame,
    reclaimGeometryBytes: 0,
    placedDecalSources: new Set(),
    shadowRetry: false,
  }) as StreetWebgpuPreview;
  expect(preview["geometryRoom"](4)).toBeFalse();
  preview["scheduleShadowRetry"](false, false);
  expect(preview.takeShadowRetry()).toBeFalse();

  preview["drawingShadowGeometry"] = true;
  expect(preview["geometryRoom"](4)).toBeFalse();
  preview["scheduleShadowRetry"](false, false);
  expect(preview.takeShadowRetry()).toBeTrue();
  expect(preview.takeShadowRetry()).toBeFalse();
});

test("shadow geometry waiting for residency retries only when geometry is reclaimed", () => {
  const preview = Object.assign(Object.create(StreetWebgpuPreview.prototype), {
    residency: { geometryBytes: 16 },
    geometryBytes: 16,
    geometryUploadBytes: 0,
    reclaimGeometryBytes: 0,
    placedDecalSources: new Set(),
    drawingShadowGeometry: true,
    shadowRetry: false,
  }) as StreetWebgpuPreview;
  expect(preview["geometryRoom"](4)).toBeFalse();
  expect(preview["reclaimGeometryBytes"]).toBe(4);
  preview["scheduleShadowRetry"](false, true);
  expect(preview.takeShadowRetry()).toBeFalse();
  preview["scheduleShadowRetry"](true, false);
  expect(preview.takeShadowRetry()).toBeTrue();
});

test("a canopy source budget rejection delays its reload until an atlas can be reclaimed", () => {
  const id = nativeCanopyAtlasPrefix + "candidate";
  const otherId = nativeCanopyAtlasPrefix + "incumbent";
  const incumbent = { webgl: null };
  const limit = streetWebgpuCanopyResidency.sourceBudgetBytes;
  const preview: StreetWebgpuPreview = Object.setPrototypeOf(
    {
      residency: { textureBytes: limit },
      canopyAtlasKeys: new Set([otherId]),
      canopyAtlasSourceBytes: limit,
      textureSourceBytes: limit,
      textureSources: new Map([[incumbent, { sourceKey: otherId, sourceBytes: limit }]]),
      rejectedCanopySources: new WeakMap(),
      detailedCanopyInputs: new WeakMap(),
      reloadedTextureInputs: new WeakSet(),
      textureRecoveryLeases: { replaceSource() {} },
      nearShadow: undefined,
      distantShadow: undefined,
      surfaceSourceKeys: new Set(),
      meshSourceKeys: new Set(),
    },
    StreetWebgpuPreview.prototype,
  );
  const { demand, batch } = reloadFixture(preview.canReloadCanopySource.bind(preview));
  const handle = demand(id, "planned");
  const detail = { canopyDetailOf: handle };
  preview["detailedCanopyInputs"].set(handle, detail);
  const image = [{ width: 1, height: 1, bytes: new Uint8Array([1, 2, 3, 4]) }];
  preview["installTextureSource"](handle, image, "rgba8unorm", 1, 4, false, id);

  const previous = rendererReview.canopySourceBudget;
  try {
    rendererReview.canopySourceBudget = true;
    expect(preview["textureSources"].has(handle)).toBe(false);
    expect(preview.canReloadCanopySource(handle, id, true)).toBe(true);
    expect(batch()).toEqual([]);
    demand("ordinary material", "visible");
    expect(batch().map(({ id }) => id)).toEqual(["ordinary material"]);

    preview["canopyAtlasKeys"] = new Set();
    expect(batch().map(({ id }) => id)).toEqual([id]);
  } finally {
    rendererReview.canopySourceBudget = previous;
  }
});

test("only a base canopy reload requests the same compact mips used by the renderer", () => {
  const { world, inputs, detailInputs, demand, batch } = reloadFixture();
  const id = nativeCanopyAtlasPrefix + "canopy";
  const handle = demand(id, "planned");
  const previous = rendererReview.canopyCompactReload;
  try {
    rendererReview.canopyCompactReload = true;
    const [base] = batch();
    const width = streetWebgpuCanopyResidency.maximumWidth;
    expect(base?.mipSide).toBe(width);
    world["nativeReloads"].delete(base.serial);
    world["nativeReloadAfter"].delete(handle);
    inputs.delete(handle);
    detailInputs.add(handle);
    expect(batch()[0]?.mipSide).toBeUndefined();

    const level = (width: number) => ({
      width,
      height: 1,
      rgba: new Uint8ClampedArray(width * 4),
    });
    const mips = [level(width), level(width / 2)];
    const full = { ...level(width * 2), authoredMips: mips, alphaCutout: true };
    const compact = compactCanopyAtlasImage(full, base.mipSide);
    expect(compact.rgba).toBe(mips[0].rgba);
    expect(compact.authoredMips).toEqual(mips.slice(1));
    expect(compact.alphaCutout).toBe(true);
    expect(compactCanopyAtlasImage(full)).toBe(full);
    expect(compactCanopyAtlasImage(full, width / 4)).toBe(full);
  } finally {
    rendererReview.canopyCompactReload = previous;
  }
});
