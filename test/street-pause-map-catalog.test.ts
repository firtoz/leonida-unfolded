import { expect, spyOn, test } from "bun:test";
import { StreetNativeCatalog } from "../src/explore/assets/street-native-catalog";
import type { StreetArchiveMember } from "../src/explore/assets/street-rpf9";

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
