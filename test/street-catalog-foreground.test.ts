import { expect, test } from "bun:test";
import { StreetNativeCatalog } from "../src/explore/assets/street-native-catalog";
import type { IndexedPlacement } from "../src/explore/index/street-index-placement";
import type { StreetAsset } from "../src/explore/assets/street-mesh";
import type { StreetArchiveMember } from "../src/explore/assets/street-rpf9";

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
