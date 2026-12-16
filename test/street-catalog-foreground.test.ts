import { expect, test } from "bun:test";
import { skylineMastPlan } from "../src/explore/environment/street-horizon";
import { aerialSkylineRadius, skylineRadius } from "../src/explore/world/street-grid";
import { streetSkylineMasts } from "../src/explore/streaming/street-streaming-constants";
import { StreetNativeCatalog } from "../src/explore/assets/street-native-catalog";
import type { IndexedPlacement } from "../src/explore/index/street-index-placement";
import type { StreetAsset } from "../src/explore/assets/street-mesh";
import type { StreetArchiveMember } from "../src/explore/assets/street-rpf9";

test("a skyline arm only takes a complete column at its own pivot", () => {
  const piece = (name: string, lower: number, upper: number, x = 5): StreetAsset => ({
    name: "example_crane_tower_" + name + "_a",
    id: name + lower,
    indexed: true,
    center: [x, 5],
    instance: [],
    streams: [],
    system: 0,
    at: 0,
    hash: 0,
    placement: { position: [x, 5, lower], rotation: [0, 0, 0, 1], scale: [1, 1] },
    coverage: [x - 1, 4, lower, x + 1, 6, upper],
  });
  const arm = piece("boom", 45, 52);
  arm.name += "_slod";
  const base = piece("base", 1, 5),
    first = piece("section", 5, 23),
    second = piece("section", 23, 41),
    collar = piece("collar", 41, 46);
  expect(skylineMastPlan([arm], [9999, 5])).toBeUndefined();
  expect(skylineMastPlan([base], [5, 5])).toBeUndefined();
  const plan = skylineMastPlan([arm], [5, 505])!;
  const map: StreetArchiveMember = {
    type: 0,
    offset: 32,
    end: 64,
    mountBase: 0,
    mapClass: 3,
    entityBounds: [-5, -5, 0, 15, 15, 47],
  };
  expect(plan.overlaps(map)).toBeTrue();
  expect(plan.overlaps({ ...map, mapClass: 5 })).toBeFalse();
  expect(plan.overlaps({ ...map, entityBounds: [0, 0, 0, 1200, 500, 47] })).toBeFalse();
  expect(plan.includes([5, 5, 12])).toBeTrue();
  expect(plan.includes([5, 5, 50])).toBeFalse();
  expect(plan.includes([5, 9, 12])).toBeFalse();
  for (const parts of [
    [first, second, collar],
    [base, first, collar],
    [base, first, second],
    [base, first, first, second, collar],
    [base, first, piece("section", 25, 41), collar],
    [base, first, piece("section", 23, 41, 6), collar],
    [base, first, second, piece("collar", 41, 44)],
  ]) {
    plan.attach(parts);
    expect(arm.skylineSupports).toBeUndefined();
  }
  plan.attach([second, collar, piece("marker", 12, 18), first, base, piece("section", 23, 41, 6)]);
  expect(arm.skylineSupports).toEqual([base, first, second, collar]);
});

test("optional mast reads are bounded and cannot discard the skyline", async () => {
  const catalog = new StreetNativeCatalog(new Blob(), new Blob());
  catalog["ready"] = Promise.resolve();
  const arm: StreetAsset = {
    name: "example_crane_tower_boom_a_slod",
    kind: "skyline",
    center: [4, 5],
    instance: [],
    streams: [],
    system: 0,
    at: 0,
    hash: 0,
    placement: { position: [4, 5, 41], rotation: [0, 0, 0, 1], scale: [1, 1] },
    coverage: [0, 0, 36, 6, 6, 51],
  };
  for (let i = 0; i <= streetSkylineMasts.maximumMaps; i++)
    catalog["maps"].push({
      offset: i,
      end: i + 1,
      type: 0,
      mountBase: 0,
      mapClass: 3,
      entityBounds: [0, 0, 0, 20, 20, 42],
    });
  let additional = 0;
  catalog["resolve"] = async (maps) => {
    if (!maps.length) return { assets: [arm], bytes: 10 };
    additional += maps.length;
    throw new Error("Missing optional map");
  };
  const load = (radius: number, active = true) =>
    catalog.queryHorizon([5, 505, 60], radius, () => active);
  await load(skylineRadius);
  await load(aerialSkylineRadius, false);
  expect(additional).toBe(0);
  const result = await load(aerialSkylineRadius);
  expect(result.assets).toEqual([arm]);
  expect(additional).toBe(streetSkylineMasts.maximumMaps);
  expect(result.maps).toBe(additional);
});

test("foreground publishes direct drawables as they register and keeps authored placement IDs", async () => {
  const catalog = new StreetNativeCatalog(new Blob(), new Blob());
  catalog["ready"] = Promise.withResolvers<void>().promise;
  const map: StreetArchiveMember = {
    type: 0x49,
    offset: 128,
    end: 256,
    mountBase: 0,
    entityBounds: [-16, -16, -16, 16, 16, 16],
  };
  const model = (offset: number): StreetArchiveMember => ({
    type: 2,
    offset,
    end: offset + 128,
    mountBase: 0,
  });
  const first = model(512);
  const second = model(768);
  const placement = (at: number): IndexedPlacement => ({
    at,
    key: at.toString(16),
    hash: at,
    range: [map.offset],
    placement: { position: [8, at - 1, 0], rotation: [0, 0, 0, 1], scale: [1, 1] },
  });
  catalog["maps"].push(map);
  catalog["placements"].set(map.offset, [placement(1), placement(2)]);
  catalog["drawables"].set(1n, [first]);
  const reads: StreetArchiveMember[][] = [];
  catalog["readModels"] = async (members) => {
    reads.push(members);
    for (const { offset } of members) {
      const hash = offset === first.offset ? 1 : 2;
      catalog["models"].set(offset, [
        {
          name: hash === 1 ? "example_shell" : "prop_example",
          hash,
          system: 1,
          streams: [[offset, 64, 96]],
          bounds: [-2, -2, -2, 2, 2, 2],
        },
      ]);
    }
  };
  const batches: StreetAsset[][] = [];
  const camera = { eye: [0, 0, 0] as const, yaw: 0, pitch: 0, aspect: 1.6, pixelHeight: 960 };
  await catalog.streamForeground(
    camera,
    () => batches.length < 2,
    (assets) => {
      batches.push(assets);
      catalog["drawables"].set(2n, [second]);
    },
  );
  expect(batches.map((assets) => assets.map(({ id }) => id))).toEqual([
    ["native:80-1"],
    ["native:80-2"],
  ]);
  expect(reads).toEqual([[first], [second]]);
});
