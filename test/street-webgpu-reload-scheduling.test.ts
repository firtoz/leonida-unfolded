import { expect, test } from "bun:test";
import { StreetWorld } from "../src/street-world";
import type { StreetWebgpuPreview } from "../src/street-webgpu-preview";

function reloadFixture() {
  const requested: { id: string; serial: number }[] = [];
  const planned = new Set<string>();
  const visible = new Set();
  const inputs = new Set();
  const preview = {
    acceptsStreamingSources: true,
    requestedTextureInputs: inputs,
    wantsVisibleColorTexture: (handle: object) => visible.has(handle),
    isCanopyShadowInput: () => false,
    requestedShadowMaskInputs: () => [],
    requestedDetailedCanopyInputs: [],
    requestedCanopyShadowInputs: () => [],
    requestedPackedCanopyShadowInputs: () => [],
    requestedSkylineTextureInputs: [],
    setTextureReloadRecipe: () => {},
  } as unknown as StreetWebgpuPreview;
  const world = new StreetWorld(
    null,
    [0, 0, 0],
    () => {},
    (id, _ground, _compression, serial) => {
      requested.push({ id, serial: serial! });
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
  return { world, inputs, demand, batch };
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
