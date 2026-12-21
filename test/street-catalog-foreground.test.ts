import { expect, test } from "bun:test";
import { skylineMastPlan } from "../src/explore/environment/street-horizon";
import { aerialSkylineRadius, skylineRadius } from "../src/explore/world/street-grid";
import {
  streetFlightPreview,
  streetGeometryStreaming,
  streetSkylineMasts,
} from "../src/explore/streaming/street-streaming-constants";
import { StreetNativeCatalog } from "../src/explore/assets/street-native-catalog";
import { nearbyStructures, streetWideCatalog } from "../src/explore/streaming/street-region-assets";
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

test("flight preview fills the outer ring with shells and sector water without duplicating the near query", async () => {
  const catalog = new StreetNativeCatalog(new Blob(), new Blob());
  catalog["ready"] = Promise.resolve();
  const { nearbyCatalogRadius: near, structureRadius: far } = streetGeometryStreaming;
  const { firstLevel, firstLevelChildren, mapClass } = streetFlightPreview;
  const map: StreetArchiveMember = {
    type: 0x49,
    offset: 0,
    end: 64,
    mountBase: 0,
    mapClass,
    entityBounds: [0, 0, 0, streetFlightPreview.districtRadius + 1, 20, 6],
  };
  catalog["maps"].push(map);
  const rows: IndexedPlacement[] = [];
  catalog["placements"].set(map.offset, rows);
  function place(name: string, x: number, children = 3, level: number = firstLevel) {
    const hash = rows.length + 1;
    const offset = 128 * hash;
    rows.push({
      hash,
      key: hash.toString(16),
      at: hash,
      range: [map.offset],
      aggregate: true,
      placement: { position: [x, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1] },
      placementLod: { level, children, map: 1, ordinal: hash },
    });
    catalog["drawables"].set(BigInt(hash), [{ type: 2, offset, end: offset + 64, mountBase: 0 }]);
    catalog["models"].set(offset, [
      {
        name,
        hash,
        system: 1,
        streams: [[offset, 64, 96]],
        bounds: [-64, -8, 0, 64, 8, 6],
      },
    ]);
  }
  place("inside", near);
  place("transit", near + 1, firstLevelChildren);
  place("block", near + 1, firstLevelChildren + 1);
  place("district", far, firstLevelChildren + 1, firstLevel + 1);
  place("beyond", far + 1);
  place(
    "outer_district",
    streetFlightPreview.districtRadius,
    firstLevelChildren + 1,
    firstLevel + 1,
  );
  place("too_far", streetFlightPreview.districtRadius + 1, 3, firstLevel + 1);
  place("fine", near + 1, 3, firstLevel - 1);
  place("river_water_n01_w02_slod2", near + 1);
  place("pool_water_slod2", near + 1);
  place("prop_lamp", near + 1);
  const query = async (radius: number, preview: boolean) =>
    (await catalog.query([0, 0], radius, () => true, true, preview)).assets.map((a) => a.name);
  expect(await query(near, false)).toEqual(["inside"]);
  expect(await query(near, true)).toEqual([
    "inside",
    "transit",
    "district",
    "outer_district",
    "river_water_n01_w02_slod2",
  ]);
  const outer = (await catalog.query([0, 0], near, () => true, true, true)).assets.find(
    (asset) => asset.name === "outer_district",
  )!;
  expect(nearbyStructures(0, 0, [outer], true)).toHaveLength(0);
  expect(nearbyStructures(0, 0, [outer], true, true)).toHaveLength(1);
  expect(nearbyStructures(0, 0, [{ ...outer, kind: "structure" }], true, true)).toHaveLength(0);
  expect(await query(far, true)).toEqual(await query(far, false));
  const preview = (await catalog.query([0, 0], near, () => true, true, true)).assets;
  const full = (await catalog.query([0, 0], far, () => true, true)).assets;
  const ids = full.map((asset) => asset.id);
  const combined = streetWideCatalog([0, 0], far, preview, full);
  expect(combined.map((asset) => asset.id)).toEqual([...ids, outer.id]);
  expect(streetWideCatalog([0, 0], far, combined, full)).toEqual(combined);
  expect(streetWideCatalog([-1, 0], far, [outer], full)).toBe(full);
  expect(streetWideCatalog([0, 0], far, [{ ...outer, kind: "structure" }], full)).toBe(full);
  expect(streetWideCatalog([0, 0], far, [{ ...outer, placementLod: undefined }], full)).toBe(full);
  expect(await query(near, false)).toEqual(["inside"]);
});

test("optional aerial maps are bounded and failure or cancellation preserves nearby placements", async () => {
  const catalog = new StreetNativeCatalog(new Blob(), new Blob());
  catalog["ready"] = Promise.resolve();
  const { nearbyCatalogRadius: near, structureRadius: far } = streetGeometryStreaming;
  const { mapClass, maximumMaps } = streetFlightPreview;
  for (let i = 0; i < maximumMaps + 3; i++) {
    // Put the most distant eligible map first and the nearest one last.
    const x = i === 1 ? far + 1 : i === 2 ? far : i === maximumMaps + 2 ? near + 1 : near + 2;
    catalog["maps"].push({
      offset: i,
      end: i + 1,
      type: 0x49,
      mountBase: 0,
      mapClass: i ? mapClass : mapClass - 1,
      entityBounds: [x, 0, 0, x + 10, 12, 6],
    });
  }
  const nearby: StreetAsset = {
    name: "near",
    center: [0, 0],
    instance: [],
    streams: [],
    system: 0,
    at: 0,
    hash: 1,
  };
  let active = true;
  const reads: number[][] = [];
  catalog["resolve"] = async (maps, _include, _current, radius) => {
    if (radius === near) return { assets: [nearby], bytes: 0 };
    reads.push(maps.map((m) => m.offset));
    if (reads.length === 1) throw new Error("Missing optional scenery");
    active = false;
    return { assets: [{ ...nearby, kind: "skyline", name: "distant" }], bytes: 0 };
  };
  const load = () => catalog.query([0, 0], near, () => active, true, true);
  expect((await load()).assets).toEqual([nearby]);
  expect((await load()).assets).toEqual([nearby]);
  expect(reads).toHaveLength(2);
  for (const ids of reads) {
    expect(ids).toHaveLength(maximumMaps);
    expect(ids).not.toContain(0);
    expect(ids).not.toContain(1);
    expect(ids).not.toContain(2);
    expect(ids[0]).toBe(maximumMaps + 2);
  }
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
