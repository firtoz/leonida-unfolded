import { expect, test } from "bun:test";
import { overviewTerrainColors } from "../src/explore/terrain/street-overview-albedo";
import { streetOceanFromElevation } from "../src/explore/water/street-ocean";
import {
  streetOverviewAlbedoColorMarker,
  streetOverviewLandMaterial,
} from "../src/explore/materials/street-material-constants";

test("overview albedo samples linear colors north down and marks the fallback outside its bounds", () => {
  const colors = overviewTerrainColors(
    {
      width: 2,
      height: 2,
      bounds: [0, 0, 2, 2],
      rgba: Uint8Array.from([255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 255, 255, 255, 255]),
    },
    [
      0.5,
      1.5,
      0,
      streetOverviewLandMaterial,
      1,
      1,
      0,
      streetOverviewLandMaterial,
      2.5,
      1,
      0,
      streetOverviewLandMaterial,
    ],
    [0, 0, 0],
  );
  expect([...colors]).toEqual([
    255,
    0,
    0,
    streetOverviewAlbedoColorMarker,
    128,
    128,
    128,
    streetOverviewAlbedoColorMarker,
    0,
    0,
    0,
    255,
  ]);
});

test("overview color preserves land geometry, ocean geometry and the uncolored fallback", () => {
  const elevation = Uint16Array.from([
    28009, 27901, 28009, 28009, 28009, 27901, 28009, 28009, 28009, 27901, 28009, 28009, 28009,
    27901, 28009, 28009,
  ]);
  const uncolored = streetOceanFromElevation([0, 0, 4, 4], elevation, 4, 4);
  const colored = streetOceanFromElevation([0, 0, 4, 4], elevation, 4, 4, undefined, undefined, {
    width: 1,
    height: 1,
    bounds: [0, -512, 512, 0],
    rgba: Uint8Array.of(0, 0, 0, 255),
  });
  const main = uncolored.terrain([0, 0], new Set()).meshes[0];
  const tinted = colored.terrain([0, 0], new Set()).meshes[0];
  expect(main.terrainColors).toBeUndefined();
  expect(tinted.vertices).toEqual(main.vertices);
  expect(tinted.indices).toEqual(main.indices);
  expect(tinted.normals).toEqual(main.normals);
  expect(tinted.terrainColors?.length).toBe(main.vertices.length);
  expect(
    tinted.terrainColors?.every(
      (component, i) => component === (i % 4 === 3 ? streetOverviewAlbedoColorMarker : 0),
    ),
  ).toBe(true);
  expect(colored.water([0, 0], new Set())).toEqual(uncolored.water([0, 0], new Set()));
});
