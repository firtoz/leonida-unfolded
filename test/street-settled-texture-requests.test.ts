import { expect, test } from "bun:test";
import { setStreetRendererTrace } from "../src/explore/inspection/street-pipeline-trace";
import {
  dynamicTerrainPrefix,
  terrainNormalPrefix,
} from "../src/explore/terrain/street-terrain-material";
import { nativeCanopyAtlasPrefix } from "../src/explore/foliage/street-canopy-atlas";
import { StreetWorld } from "../src/explore/world/street-world";
import type { TexturePlan } from "../src/explore/world/street-world-types";

function plan(ids: string[] = []): TexturePlan {
  return { wanted: new Set(ids), queue: ids, foregroundRoad: [], dynamic: [] };
}
const texture = () => ({ webgl: null });
function fixture() {
  const requests: [string, boolean, number | undefined][] = [];
  const world = new StreetWorld(
    null,
    [0, 0, 0],
    () => {},
    (id, ground, options) => requests.push([id, ground, options?.mipSide]),
  );
  Object.assign(world, { webgpuPreview: { acceptsStreamingSources: true } });
  world.loading = false;
  world.materialPlan = plan();
  world.groundPlan = plan();
  const schedule = world.requestTextureSet;
  let calls = 0;
  world.requestTextureSet = (ground, plan) => {
    calls++;
    schedule.call(world, ground, plan);
  };
  const run = () => {
    const before = calls;
    world.requestPlannedTextures();
    return calls - before;
  };
  return { world, requests, run };
}

test("completed native texture queues stay idle until selection or bindings change", () => {
  const { world, requests, run } = fixture();
  expect(run()).toBe(2);
  expect(run()).toBe(0);
  world.refillTextureSlots();
  expect(run()).toBe(0);
  for (const table of [
    world.textures,
    world.groundTextures,
    world.closeTextures,
    world.terrainTextures,
    world.canopyTextures,
  ]) {
    table.set("fixture", texture());
    expect(run()).toBe(2);
    expect(run()).toBe(0);
    table.set("fixture", texture());
    expect(run()).toBe(2);
    table.delete("fixture");
    expect(run()).toBe(2);
  }
  world.materialPlan = plan(["color"]);
  world.groundPlan = plan(["ground"]);
  world.terrainWanted = new Set([terrainNormalPrefix + "surface"]);
  world.canopyWanted = new Set([nativeCanopyAtlasPrefix + "leaves"]);
  expect(run()).toBe(2);
  expect(requests).toEqual([
    ["ground", true, undefined],
    [terrainNormalPrefix + "surface", false, undefined],
    ["color", false, undefined],
    [nativeCanopyAtlasPrefix + "leaves", false, undefined],
  ]);
  expect(run()).toBe(2);
  expect(requests).toHaveLength(4);
});

test("material upgrades, terrain pages and replacements cannot be hidden by a completed pass", () => {
  const { world, requests, run } = fixture();
  const color = "0x1111",
    current = texture();
  world.textures.set(color, current);
  world.nativeTextureRecipes.set(current, {
    id: color,
    ground: false,
    kind: "color",
    mipSide: 64,
    baseOnly: false,
    srgb: true,
    authoredMips: true,
  });
  world.materialPlan = plan([color]);
  run();
  expect(run()).toBe(0);
  world.materialMipTargets = new Map([[color, 256]]);
  expect(run()).toBe(2);
  expect(requests).toEqual([[color, false, 256]]);
  world.pending.clear();
  world.materialMipAttempts.set(current, 256);
  run();
  expect(run()).toBe(0);
  const page = dynamicTerrainPrefix + "center";
  world.materialPlan = { ...plan([color]), dynamic: [page], centerTerrainPage: page };
  run();
  expect(requests.at(-1)?.[0]).toBe(page);
  world.pending.delete(page);
  world.textures.set(page, current);
  run();
  expect(run()).toBe(0);
  world.setTerrainScheduler(true);
  expect(run()).toBe(2);
  expect(world.terrainPageSchedulingActive).toBe(true);
  world.textures.delete(page);
  expect(run()).toBe(2);
  expect(requests.map(([id]) => id)).toEqual([color, page, page]);
});

test("loading, pending reads, dirty selections and traces continue servicing the queues", () => {
  const { world, run } = fixture();
  run();
  for (const pending of [
    world.pending,
    world.groundPending,
    world.terrainPending,
    world.canopyPending,
  ]) {
    pending.add("busy");
    expect(run()).toBe(2);
    expect(run()).toBe(2);
    pending.clear();
    expect(run()).toBe(2);
    expect(run()).toBe(0);
  }
  world.textureSelectionDirty = "camera";
  expect(run()).toBe(2);
  world.textureSelectionDirty = true;
  expect(run()).toBe(2);
  world.textureSelectionDirty = false;
  world.loading = true;
  expect(run()).toBe(2);
  world.loading = false;
  run();
  expect(run()).toBe(0);
  setStreetRendererTrace(() => () => {});
  try {
    expect(run()).toBe(2);
    expect(run()).toBe(2);
  } finally {
    setStreetRendererTrace(undefined);
  }
  Object.assign(world, { webgpuPreview: undefined });
  expect(run()).toBe(2);
  expect(run()).toBe(2);
});
