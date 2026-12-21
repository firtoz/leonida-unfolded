import { expect, test } from "bun:test";
import { setStreetRendererTrace } from "../src/explore/inspection/street-pipeline-trace";
import {
  dynamicTerrainPrefix,
  terrainNormalPrefix,
} from "../src/explore/terrain/street-terrain-material";
import { nativeCanopyAtlasPrefix } from "../src/explore/foliage/street-canopy-atlas";
import { streetWebgpuCanopyResidency } from "../src/explore/webgpu/street-webgpu-constants";
import { StreetWorld } from "../src/explore/world/street-world";
import { StreetMaterialMap } from "../src/explore/world/street-world-material-map.hot";
import { StreetInstalledMaterials } from "../src/explore/world/street-world-installed-materials.hot";
import { canopyTextureLimit } from "../src/explore/world/street-world-render-inputs.hot";
import type { Chunk, TexturePlan } from "../src/explore/world/street-world-types";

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

test("uncapped turns retain a loaded canopy atlas only while its tree remains installed", () => {
  for (const textureBytes of [Infinity, 1024]) {
    const { world, requests } = fixture();
    const installedMaterials = new StreetInstalledMaterials();
    Object.assign(world, { installedMaterials });
    Object.assign(world.webgpuPreview!, { residency: { textureBytes }, deleteTexture() {} });
    const id = nativeCanopyAtlasPrefix + "palm";
    const card = {
      mesh: { id: "tree", appearance: { spans: [{ texture: id }] } },
    } as unknown as Chunk;
    installedMaterials.install(card);
    const original = texture();
    world.canopyTextures.set(id, original);
    for (let i = 1; i < canopyTextureLimit; ++i) {
      const key = nativeCanopyAtlasPrefix + i;
      world.canopyTextures.set(key, texture());
      world.canopyWanted.add(key);
    }
    const arriving = nativeCanopyAtlasPrefix + "new";
    world.canopyWanted.add(arriving);
    world.requestCanopyTextures();
    expect(requests).toEqual([[arriving, false, undefined]]);
    expect(world.canopyTextures.get(id)).toBe(textureBytes === Infinity ? original : undefined);
    if (textureBytes === Infinity) {
      world.canopyWanted.add(id);
      world.requestCanopyTextures();
      expect(requests).toHaveLength(1);
      world.canopyWanted.delete(id);
      installedMaterials.remove(card);
      world.requestCanopyTextures();
      expect(world.canopyTextures.has(id)).toBeFalse();
    }
  }
});

test("offscreen canopy retention is bounded and never requests a new atlas", () => {
  const { world, requests } = fixture();
  const installedMaterials = new StreetInstalledMaterials();
  Object.assign(world, { installedMaterials });
  Object.assign(world.webgpuPreview!, {
    residency: { textureBytes: Infinity },
    deleteTexture() {},
  });
  const { atlasGroups } = streetWebgpuCanopyResidency;
  const spans = Array.from({ length: atlasGroups + 3 }, (_, i) => ({
    texture: nativeCanopyAtlasPrefix + "offscreen-" + i,
  }));
  installedMaterials.install({ mesh: { id: "grove", appearance: { spans } } } as unknown as Chunk);
  for (const span of spans) world.canopyTextures.set(span.texture, texture());
  for (let i = 0; i < canopyTextureLimit; i++) {
    const id = nativeCanopyAtlasPrefix + i;
    world.canopyWanted.add(id);
    if (i) world.canopyTextures.set(id, texture());
  }
  world.requestCanopyTextures();
  expect(spans.filter(({ texture }) => world.canopyTextures.has(texture))).toHaveLength(
    atlasGroups,
  );
  expect(requests).toEqual([[nativeCanopyAtlasPrefix + "0", false, undefined]]);
});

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
  world.materialMipTargets.set(color, 64);
  run();
  expect(run()).toBe(0);
  world.materialMipTargets.set(color, 256);
  expect(run()).toBe(2);
  expect(requests).toEqual([[color, false, 256]]);
  world.pending.delete(color);
  world.materialMipUpgrades.delete(color);
  expect(run()).toBe(2);
  expect(requests).toEqual([
    [color, false, 256],
    [color, false, 256],
  ]);
  world.pending.clear();
  world.materialMipUpgrades.delete(color);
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
  expect(requests.map(([id]) => id)).toEqual([color, color, page, page]);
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

class ObservedTargets extends StreetMaterialMap<string, number> {
  sweeps = 0;
  override [Symbol.iterator]() {
    this.sweeps++;
    return super[Symbol.iterator]();
  }
}

test("quiet material mips still allow other lanes to fill and retry canceled reads", () => {
  const { world, requests, run } = fixture();
  const targets = new ObservedTargets();
  world.materialMipTargets = targets;
  world.terrainPending.add("busy");
  expect(run()).toBe(2);
  world.groundPlan = plan(["ground"]);
  expect(run()).toBe(2);
  world.groundPending.clear();
  world.terrainPending.clear();
  expect(run()).toBe(2);
  expect(requests).toEqual([
    ["ground", true, undefined],
    ["ground", true, undefined],
  ]);
  world.groundTextures.set("ground", texture());
  world.groundPending.clear();
  expect(run()).toBe(2);
  expect(run()).toBe(0);
  expect(targets.sweeps).toBe(1);
});

test("only the active, unchanged material plan can skip mip work", () => {
  const { world, run } = fixture();
  const targets = new ObservedTargets();
  world.materialMipTargets = targets;
  world.canopyPending.add("busy");
  let sweeps = 0;
  const expectSweep = () => {
    run();
    expect(targets.sweeps).toBe(++sweeps);
  };
  expectSweep();
  run();
  expect(targets.sweeps).toBe(sweeps);
  world.requestTextureSet(false, plan());
  expect(targets.sweeps).toBe(++sweeps);
  world.materialPlan = plan();
  expectSweep();
  targets.set("color", 64);
  expectSweep();
  targets.set("color", 256);
  expectSweep();
  targets.clear();
  expectSweep();
  world.textures.set("color", texture());
  expectSweep();
  world.textures.set("color", texture());
  expectSweep();
  world.closeTextures.set("color", texture());
  expectSweep();
  world.closeTextures.delete("color");
  expectSweep();
  world.textureSelectionDirty = "camera";
  expectSweep();
  world.textureSelectionDirty = false;
  expectSweep();
  world.pending.add("pending");
  expectSweep();
  world.pending.clear();
  expectSweep();
  const preview = { acceptsStreamingSources: true };
  Object.assign(world, { webgpuPreview: preview });
  expectSweep();
  preview.acceptsStreamingSources = false;
  expectSweep();
  preview.acceptsStreamingSources = true;
  expectSweep();
  run();
  expect(targets.sweeps).toBe(sweeps);
});
