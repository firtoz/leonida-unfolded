import { expect, spyOn, test } from "bun:test";
import { StreetNativeCatalog } from "../src/explore/assets/street-native-catalog";
import type { StreetArchiveMember } from "../src/explore/assets/street-rpf9";
import type { StreetInterior, StreetInteriorInstance } from "../src/explore/world/street-interior";

const member = (offset: number, extra: Partial<StreetArchiveMember> = {}): StreetArchiveMember => ({
  offset,
  end: offset + 16,
  type: 0x49,
  mountBase: 0,
  ...extra,
});

test("the pause map finds direct and cross-mount interiors in map order", async () => {
  const catalog = new StreetNativeCatalog(new Blob(), new Blob());
  const interior = member(200, { type: 0x4a, mountBase: 1, nameHash: 2 });
  const local = member(216, { type: 0x4a, nameHash: 2 });
  const exterior = member(232, { type: 0x4a, nameHash: 4 });
  catalog["interiorMounts"].add(1);
  catalog["packs"].set(
    0,
    new Map([
      [2, local],
      [4, exterior],
    ]),
  );
  catalog["packs"].set(1, new Map([[2, interior]]));
  catalog["packsByName"].set(2, [local, interior]);
  catalog["packsByName"].set(4, [exterior]);
  const maps = [
    member(16, { archetypePack: 4 }),
    member(32, { mountBase: 1 }),
    member(48, { archetypePack: 2 }),
    member(64),
    member(80, { archetypeDependencies: [4, 2, 2] }),
    member(96, { interiorSpatial: { key: 3n, hash: 3 } }),
    member(112, { archetypeDependencies: [0, 4] }),
  ];
  catalog["maps"].push(...maps);
  const expected = maps.filter(
    (map) =>
      map.interiorSpatial ||
      catalog["interiorMounts"].has(map.mountBase) ||
      catalog["interiorPacksFor"](map).some((pack) =>
        catalog["interiorMounts"].has(pack.mountBase),
      ),
  );
  expect(expected.map((m) => m.offset)).toEqual([32, 48, 80, 96]);
  const reads = spyOn(catalog["directory"], "readMembers").mockImplementation(
    async (members, scope, _active, _visit, options) => {
      expect(members).toEqual(expected);
      expect(scope).toBe("sample");
      expect(options?.readAhead).toBeTrue();
      expect(options?.nativeInflate).toBeTrue();
      return { maps: [], models: [], vegetation: [], bytes: 0 };
    },
  );
  expect(await catalog["readPauseMapEntries"](() => true)).toEqual([]);
  expect(reads).toHaveBeenCalledTimes(1);
  expect(catalog["interiorPacksFor"](maps[2])).toEqual([interior, local]);
});

test("a cancelled pause map does not begin catalog or placement reads", async () => {
  const data = new Blob();
  expect(await StreetNativeCatalog.queryPauseMapEntries(data, data, data, () => false)).toEqual([]);
  const catalog = new StreetNativeCatalog(data, data);
  const reads = spyOn(catalog["directory"], "readMembers");
  expect(await catalog["readPauseMapEntries"](() => false)).toEqual([]);
  expect(reads).not.toHaveBeenCalled();
});

test("the pause scan reuses empty and matching packs without populating Explore caches", async () => {
  const catalog = new StreetNativeCatalog(new Blob(), new Blob());
  const empty = member(200, { type: 0x4a, nameHash: 3 });
  const pack = member(216, { type: 0x4a, nameHash: 4 });
  catalog["packs"].set(
    0,
    new Map([
      [3, empty],
      [4, pack],
    ]),
  );
  const map = member(16, { archetypePack: 3, archetypeDependencies: [4] });
  const maps = new Map([[16, map]]);
  const instance = (x: number): StreetInteriorInstance => ({
    placement: { position: [x, 0, 1], rotation: [0, 0, 0, 1], scale: [1, 1] },
    key: 2n,
    hash: 5,
    ordinal: 0,
    spatialKey: 0n,
    defaultSets: [],
  });
  const placements = new Map([[16, [instance(5), instance(10)]]]);
  const room: StreetInterior["rooms"][number] = {
    name: 0,
    entities: [0],
    bounds: [0, 0, 0, 4, 4, 3],
  };
  const interior: StreetInterior = {
    key: 2n,
    name: 5,
    bounds: room.bounds,
    entities: [instance(0)],
    sets: [{ name: 2, locations: [0], entities: [instance(1)] }],
    rooms: [room, room],
    portals: [
      {
        from: 0,
        to: 1,
        flags: 0,
        corners: [
          [0, 1, 0],
          [0, 3, 0],
          [0, 2, 3],
        ],
        entities: [],
      },
    ],
  };
  const reads: [StreetArchiveMember, string][] = [];
  catalog["readInteriorPack"] = async (item, purpose) => {
    reads.push([item, purpose]);
    return item === empty
      ? []
      : [{ ...interior, name: 1, portals: [] }, { ...interior, key: 1n, portals: [] }, interior];
  };
  const entries = await catalog["projectPauseMapEntries"](maps, placements, () => true);
  expect(entries).toEqual([
    [6, 2, 2],
    [7, 2, 1],
    [11, 2, 2],
    [12, 2, 1],
  ]);
  expect(reads).toEqual([
    [empty, "entrances"],
    [pack, "entrances"],
  ]);
  expect(catalog["interiorDefinitions"].size).toBe(0);
  expect(catalog["definitions"].size).toBe(0);
  expect(await catalog["loadInteriorPack"](pack)).toContain(interior);
  expect(reads.at(-1)).toEqual([pack, "explore"]);
});
