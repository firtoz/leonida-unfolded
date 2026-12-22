import { expect, test } from "bun:test";
import { streetWebgpuMeshRecovery } from "../src/explore/webgpu/street-webgpu-constants";
import { StreetWorld } from "../src/explore/world/street-world";
import { terrainLoadingInputLimit } from "../src/explore/world/street-world-render-inputs.hot";
import {
  batchDetail,
  batchMasks,
  terrainNormalPrefix,
  type TerrainLayers,
} from "../src/explore/terrain/street-terrain-material";

test.each(["foreground", "layered", "ordinary"])(
  "a missing %s normal leaves the active terrain plan before the next rebuild",
  (route) => {
    const requests: string[] = [];
    const world = new StreetWorld(
      null,
      [0, 0, 0],
      () => {},
      (id) => requests.push(id),
    );
    const id = terrainNormalPrefix + "missing";
    const neighbor = terrainNormalPrefix + "pending";
    const select = () => {
      world.prepareTerrainTextures(
        [],
        route === "ordinary" ? [id, neighbor] : [],
        route === "ordinary"
          ? []
          : [{ ids: [id, neighbor], focus: route === "foreground" ? -1 : undefined }],
      );
    };
    select();
    world.requestPlannedTextures();
    expect(requests).toEqual([id, neighbor]);
    world.installTexture(id, null, false);
    expect(world.textureSelectionDirty).toBe(true);
    expect(world.terrainMissing.has(id)).toBe(true);
    expect(world.terrainPending.has(neighbor)).toBe(true);
    for (let frame = 0; frame < 5; frame++) world.requestPlannedTextures();
    expect(requests).toEqual([id, neighbor]);
    expect(world.foregroundTerrainTextures).not.toContain(id);
    expect(world.layeredMaterialWanted.has(id)).toBe(false);
    expect(world.terrainWanted.has(id)).toBe(false);
    select();
    world.requestPlannedTextures();
    expect(requests).toEqual([id, neighbor]);
    world.refreshTextures();
    select();
    world.requestPlannedTextures();
    expect(requests).toEqual([id, neighbor, id, neighbor]);
  },
);

test("local SPX control requests stay optional and inside the ground loading budget", () => {
  const world = new StreetWorld(
    null,
    [0, 0, 0],
    () => {},
    () => {},
  );
  const control = "terrain-layer:parallax-control:spx";
  const terrain: TerrainLayers = {
    textures: ["mask", "a", "b", "c", "d"],
    primary: [1, 1, 0, 0],
    heightGain: [1, 1, 1, 1],
    heightBias: [0, 0, 0, 0],
    powers: [1, 1, 1, 1],
    nativeLocalBlend: true,
    spxLocal: true,
    parallax: { control, center: [0.5, 0.5, 0.5, 0.5], depthScale: [1, 1, 1, 1] },
  };
  const native = new Set<string>();
  const select = () => {
    native.clear();
    world.prepareTerrainTextures([{ terrain, focus: 1 }], [], [], native);
  };
  select();
  expect(world.terrainWanted.has(control)).toBe(false);
  Object.assign(world, { webgpuPreview: {} });
  select();
  expect(native.has(control)).toBe(true);
  expect(world.terrainWanted.has(control)).toBe(true);
  world.terrainMissing.add(control);
  select();
  expect(world.terrainWanted).toEqual(new Set(terrain.textures));
  expect(native.has(control)).toBe(false);
  world.terrainMissing.clear();
  world.loading = true;
  terrain.textures = Array.from({ length: terrainLoadingInputLimit }, (_, i) => String(i));
  select();
  expect(world.terrainWanted).toEqual(new Set(terrain.textures));
  expect(native.has(control)).toBe(false);
});

test("the nearest layered arrays retain both parts independently of diffuse priority", () => {
  const world = new StreetWorld(
    null,
    [0, 0, 0],
    () => {},
    () => {},
  );
  world.loading = false;
  const early = new Set<string>();
  const limit = streetWebgpuMeshRecovery.foliageMaterials;
  const array = (prefix: string, count: number, i: number) =>
    prefix +
    Array(count)
      .fill("0x" + String(i).padStart(16, "0"))
      .join(":");
  const detail = (i: number) => array(batchDetail.prefix, batchDetail.count, i);
  const mask = (i: number) => array(batchMasks.prefix, batchMasks.count, i);
  const ordered = [terrainNormalPrefix + "ordinary", detail(0), mask(0), mask(0)];
  for (let i = 1; i <= limit + 1; i++) ordered.push(detail(i), mask(i));
  world.terrainMissing.add(detail(0));
  world.prepareTerrainTextures([], ordered, [], new Set(), [], undefined, early);
  expect(early.size).toBe(limit * 2);
  expect(early.has(detail(0))).toBeFalse();
  expect(early.has(detail(limit))).toBeTrue();
  expect(early.has(mask(limit - 1))).toBeTrue();
  expect(early.has(mask(limit))).toBeFalse();
  expect(world.terrainWanted.has(detail(limit + 1))).toBeTrue();
  expect(world.terrainWanted.has(ordered[0])).toBeTrue();
});
