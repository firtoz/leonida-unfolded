import { expect, test } from "bun:test";
import { zlibSync } from "fflate";
import { Archive } from "../src/archives/archive.disk";
import {
  levelData,
  storyPackPath,
  storyTerrainImages,
  storyMaps,
} from "../src/archives/level-packs";
import { addStoryLevelMounts, type Rpf9Mount } from "../src/archives/rpf9-level-manifest";
import type { PreparedRpf9Directory } from "../src/archives/rpf9-directory";
import { drawableNameKey } from "../src/explore/assets/street-drawable-identity";
import { accept } from "../src/viewer/inputs";

test("story texture sources coexist with other packs of the same name", () => {
  const file = (path: string) =>
    Object.defineProperty(new File([], path.split("/").at(-1)!), "webkitRelativePath", {
      value: path,
    });
  const story = file("root/pack/" + storyPackPath);
  const maps = file("root/pack/story000/data/ttdb/maps/ttdb_maps.ttpf");
  const terrain = file("root/pack/story000/data/ttdb/terrain/ttdb_terrain_image_based.ttpf");
  const other = file("root/pack/other/data/ttdb/maps/ttdb_maps.ttpf");
  const inputs: Record<string, File> = {};
  accept([story, maps, terrain, other], inputs);
  expect(inputs[storyPackPath]).toBe(story);
  expect(inputs[storyMaps]).toBe(maps);
  expect(inputs[storyTerrainImages]).toBe(terrain);
  expect(inputs["data/ttdb/maps/ttdb_maps.ttpf"]).toBe(other);
});

test("optional mounts use pack-relative ranges and keep existing base entries", async () => {
  const prefix = "levels/americas/map/terrain/";
  const key = (s: string) => BigInt("0x" + drawableNameKey(s));
  const xml =
    "<CDataFileMgr__ContentChangeSetDef><id>story000_terrain</id><fileList>" +
    ["base", "extra", "missing", "bad"]
      .map((name) => "<Item><filename>$(target)/" + prefix + name + ".rpf</filename></Item>")
      .join("") +
    "</fileList></CDataFileMgr__ContentChangeSetDef>";
  const packed = zlibSync(new TextEncoder().encode(xml));
  const base = new Blob(["base"]),
    story = new Blob([packed, "extra"]);
  const combined = levelData(base, story);
  expect(levelData(base)).toBe(base);
  const members = [
    {
      nameKey: key("changesets/ccs_story000_terrain.meta"),
      offset: 0,
      storedBytes: packed.length,
      logicalBytes: xml.length,
      type: 11,
    },
    ...["base", "extra", "bad"].map((name) => ({
      nameKey: key(prefix + name),
      offset: packed.length,
      storedBytes: name === "bad" ? 6 : 5,
      type: 0,
    })),
  ];
  const directory = {
    layout: { entryCount: members.length },
    member: (i: number) => members[i],
  } as unknown as PreparedRpf9Directory;
  const original = { key: key(prefix + "base"), path: "base", base: 0, end: 4 };
  const mounts = new Map<bigint, Rpf9Mount>([[original.key, original]]);
  await addStoryLevelMounts(mounts, new Archive(storyPackPath, story), directory, base.size);
  expect(mounts.size).toBe(2);
  expect(mounts.get(original.key)).toBe(original);
  const extra = mounts.get(key(prefix + "extra"))!;
  expect(await combined.slice(extra.base, extra.end).text()).toBe("extra");
});
