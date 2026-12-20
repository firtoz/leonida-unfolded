import { expect, test } from "bun:test";
import { StreetFrameInspector } from "../src/explore/inspection/street-frame-inspector";
import { streetTerrainLodEconomy } from "../src/explore/webgpu/street-webgpu-quality";
import {
  distantTerrainMeters,
  drawDistantTerrainCell,
  hasStreetTerrainBase,
  hasStreetTerrainOverview,
} from "../src/explore/world/street-world-terrain-lod.hot";
import { StreetWorld } from "../src/explore/world/street-world";
import type { StreetChunk } from "../src/explore/assets/street-mesh";
import type { StreetWebgpuPreview } from "../src/explore/webgpu/street-webgpu-preview";

function scene() {
  const world = new StreetWorld(
    null,
    [0, 0, 0],
    () => {},
    () => {},
  );
  function cell(id: string, replaces?: string): StreetChunk {
    return {
      id,
      replaces,
      kind: "terrain",
      origin: [0, 0, 0],
      bounds: [0, 0, 0, 8, 8, 0],
      vertices: new Float32Array([0, 0, 0, 0, 8, 0, 0, 0, 0, 8, 0, 0]),
      indices: new Uint16Array([0, 1, 2]),
      appearance: {
        uv: new Float32Array(6),
        spans: [
          { first: 0, count: 3, texture: "color", terrainLodDiffuse: { secondary: "second" } },
        ],
      },
    };
  }
  const base = world.locate(cell("cell"));
  const detail = world.locate(cell("cell:detail", "cell"));
  world.frame = 5;
  world.loading = false;
  const resident = world.upload(base);
  resident.opaqueCoverageFrame = world.frame - 1;
  world.cache.set(base, resident);
  world.chunks.set(base.mesh.id, base);
  const fallback = new Set([base]);
  const primary = { webgl: null },
    secondary = { webgl: null };
  world.groundTextures.set("color", primary);
  world.groundTextures.set("second", secondary);
  const distance = (meters: number) => {
    base.drawDistance = detail.drawDistance = meters ** 2;
  };
  const { minimumMeters, entryMarginMeters } = streetTerrainLodEconomy;
  distance(minimumMeters + entryMarginMeters);
  const calls: unknown[][] = [];
  const gpu: Pick<StreetWebgpuPreview, "drawTerrainLodDiffuse" | "hasResidentModel"> = {
    hasResidentModel: (mesh, textures) =>
      mesh === base.mesh && textures[0] === primary && textures[1] === secondary,
    drawTerrainLodDiffuse(...args) {
      calls.push(args);
      return true;
    },
  };
  const draw = () => drawDistantTerrainCell(world, gpu, detail, fallback, minimumMeters);
  return {
    world,
    primary,
    secondary,
    base,
    detail,
    resident,
    fallback,
    gpu,
    calls,
    draw,
    distance,
  };
}

test("far base and detail cells need a recent overview draw, including neighbouring raster edges", () => {
  const { world, base, detail } = scene();
  base.mesh.id = "0,0";
  detail.mesh.id = "0,0:detail";
  const overview = world.locate({
    ...base.mesh,
    id: "overview:0,0",
    overview: true,
    bounds: [1, 0, 0, 513, 512, 4],
  });
  const adjacent = world.locate({
    ...base.mesh,
    id: "overview:-1,0",
    overview: true,
    bounds: [-511, 0, 0, 1, 512, 4],
  });
  for (const tile of [overview, adjacent]) {
    world.chunks.set(tile.mesh.id, tile);
    world.cache.set(tile, world.upload(tile));
  }
  expect(hasStreetTerrainOverview(world, base)).toBeFalse();
  world.cache.get(overview)!.overviewDrawFrame = world.frame - 1;
  expect(hasStreetTerrainOverview(world, base)).toBeFalse();
  world.cache.get(adjacent)!.overviewDrawFrame = world.frame;
  expect(hasStreetTerrainOverview(world, base)).toBeTrue();
  expect(hasStreetTerrainOverview(world, detail)).toBeTrue();
  expect(hasStreetTerrainOverview(world, overview)).toBeFalse();
  world.frame++;
  expect(hasStreetTerrainOverview(world, detail)).toBeFalse();
});

test("interactive distance cuts need recent opaque coverage of the entire terrain cell", () => {
  const { world, base, detail, resident } = scene();
  const ready = () => hasStreetTerrainBase(world, detail);
  expect(ready()).toBeTrue();
  expect(hasStreetTerrainBase(world, base)).toBeFalse();
  world.frame++;
  expect(ready()).toBeFalse();
  resident.opaqueCoverageFrame = world.frame;
  expect(ready()).toBeTrue();
  expect(hasStreetTerrainBase(world, { ...detail, bounds: [-0.0001, 0, 0, 8, 8, 0] })).toBeTrue();
  expect(hasStreetTerrainBase(world, { ...detail, bounds: [0, 0, 0, 8, 8.01, 0] })).toBeFalse();
  expect(hasStreetTerrainBase(world, { ...detail, bounds: [-1, 0, 0, 8, 8, 0] })).toBeFalse();
  world.cache.delete(base);
  expect(ready()).toBeFalse();
  world.chunks.clear();
  expect(ready()).toBeFalse();
});

test("full terrain detail follows zoom, resolution, quality settings and the far band", () => {
  const limit = distantTerrainMeters({ quality: {} }, 1080, 74);
  expect(limit).toBe(streetTerrainLodEconomy.minimumMeters);
  const inspection = new StreetFrameInspector({} as GPUDevice, () => undefined);
  const preview = { quality: {}, inspection };
  expect(distantTerrainMeters(preview, 1080, 74)).toBe(limit);
  inspection.setStreamingTints(new Map([[{ id: "cell", kind: "terrain" }, {}]]));
  expect(distantTerrainMeters(preview, 1080, 74)).toBe(Infinity);
  expect(distantTerrainMeters({ quality: {} }, 1080, 24)).toBeGreaterThan(limit);
  expect(distantTerrainMeters({ quality: {} }, 2160, 74)).toBeGreaterThan(limit);
  expect(
    distantTerrainMeters(
      { quality: { distanceQuality: { nearMeters: 50, farMeters: 350 } } },
      1080,
      74,
    ),
  ).toBe(350);
  for (const quality of [
    { meshLod: "high" },
    { authoredTerrainDetail: true },
    { authoredPavementDetail: true },
    { authoredGroundNormals: true },
    { terrainLipShadows: true },
  ] as const)
    expect(distantTerrainMeters({ quality }, 1080, 74)).toBe(Infinity);
});

test("distant terrain switches with overlap only after a resident base draw succeeds", () => {
  const { base, primary, secondary, world, draw, distance, gpu, calls, resident } = scene();
  const { minimumMeters, entryMarginMeters } = streetTerrainLodEconomy;
  const recorded = gpu.drawTerrainLodDiffuse;
  gpu.drawTerrainLodDiffuse = () => false;
  expect(draw()).toBeFalse();
  expect(resident.distantTerrainFrame).toBeUndefined();
  expect(resident.opaqueCoverageFrame).toBe(world.frame - 1);
  gpu.drawTerrainLodDiffuse = recorded;
  distance(minimumMeters + entryMarginMeters - 1);
  expect(draw()).toBeFalse();
  distance(minimumMeters + entryMarginMeters);
  expect(draw()).toBeTrue();
  expect(calls).toEqual([
    [base.mesh, 0, 3, false, "terrainFallback", { secondary: "second" }, primary, secondary],
  ]);
  expect(resident.distantTerrainFrame).toBe(world.frame);
  world.frame++;
  distance(minimumMeters);
  expect(draw()).toBeTrue();
  world.frame++;
  distance(minimumMeters - 1);
  expect(draw()).toBeFalse();
  expect(calls).toHaveLength(2);
});

test("the overlap cannot mask a lost layer or an interrupted base draw", () => {
  const { draw, distance, world, secondary, resident, calls } = scene();
  const { minimumMeters, entryMarginMeters } = streetTerrainLodEconomy;
  expect(draw()).toBeTrue();
  world.frame++;
  distance(minimumMeters);
  world.groundTextures.delete("second");
  expect(draw()).toBeFalse();
  expect(resident.distantTerrainFrame).toBe(world.frame - 1);
  world.groundTextures.set("second", secondary);
  resident.opaqueCoverageFrame = world.frame;
  world.frame++;
  expect(draw()).toBeFalse();
  distance(minimumMeters + entryMarginMeters);
  expect(draw()).toBeTrue();
  expect(calls).toHaveLength(2);
});

test("only immutable footprint and mixed span checks survive across terrain draws", () => {
  const { base, detail, world, resident, gpu, draw, fallback, calls } = scene();
  let checks = 0;
  detail.mesh.appearance!.spans.push({
    first: 3,
    count: 3,
    texture: "extra",
    get water() {
      checks++;
      return false;
    },
  });
  expect(draw()).toBeTrue();
  world.frame++;
  expect(draw()).toBeTrue();
  expect(checks).toBe(1);
  world.frame++;
  gpu.hasResidentModel = () => false;
  expect(draw()).toBeFalse();
  expect(resident.opaqueCoverageFrame).toBe(world.frame - 1);
  gpu.hasResidentModel = () => true;
  // A streamed replacement can have the same ID but an incomplete footprint.
  const partial = scene().base;
  partial.bounds[3] -= 1;
  fallback.add(partial);
  world.chunks.set(base.mesh.id, partial);
  const record = world.upload(partial);
  record.opaqueCoverageFrame = world.frame - 1;
  world.cache.set(partial, record);
  expect(draw()).toBeFalse();
  expect(record.distantTerrainFrame).toBeUndefined();
  world.chunks.set(base.mesh.id, base);
  const mixed = scene().detail;
  mixed.mesh.appearance!.spans[0].water = true;
  expect(
    drawDistantTerrainCell(world, gpu, mixed, fallback, streetTerrainLodEconomy.minimumMeters),
  ).toBeFalse();
  expect(draw()).toBeTrue();
  expect(calls).toHaveLength(3);
  expect(checks).toBe(1);
});

test("unavailable, partial or mixed terrain leaves the detail pass intact", () => {
  for (const change of [
    ({ world }) => {
      world.loading = true;
    },
    ({ world }) => {
      world.chunks.clear();
    },
    ({ fallback }) => {
      fallback.clear();
    },
    ({ resident }) => {
      resident.opaqueCoverageFrame = undefined;
    },
    ({ base }) => {
      base.mesh.appearance!.spans.push({ first: 3, count: 3, texture: null });
    },
    ({ base }) => {
      base.bounds[0] += 1;
    },
    ({ base }) => {
      base.bounds[4] -= 0.01;
    },
    ({ base }) => {
      base.mesh.indexedTerrain = "supplement";
    },
    ({ detail }) => {
      detail.mesh.id = "unrelated";
    },
    ({ detail }) => {
      detail.mesh.indexedTerrain = "replacement";
    },
    ({ detail }) => {
      detail.mesh.appearance!.spans[0].water = true;
    },
    ({ base }) => {
      base.mesh.appearance!.spans[0].count = 2;
    },
    ({ base }) => {
      base.mesh.appearance!.spans[0].overlay = true;
    },
    ({ base }) => {
      base.drawDistance = 0;
    },
    ({ world }) => {
      world.groundTextures.delete("second");
    },
    ({ gpu }) => {
      gpu.hasResidentModel = () => false;
    },
  ] satisfies ((data: ReturnType<typeof scene>) => void)[]) {
    const state = scene();
    change(state);
    expect(state.draw()).toBeFalse();
    expect(state.calls).toHaveLength(0);
    expect(state.resident.distantTerrainFrame).toBeUndefined();
  }
});
