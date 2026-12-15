import { expect, test } from "bun:test";
import type { Bounds } from "../src/map/native-spatial";
import {
  hiddenExteriorFoliage,
  visibleIndoorFoliage,
  type IndoorFoliageRoom,
} from "../src/explore/foliage/street-indoor-foliage";

test("indoor foliage excludes only exterior bounds outside the padded portal view", () => {
  const room: IndoorFoliageRoom = {
    scene: {
      id: "room",
      placement: { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1] },
      bounds: [-2, -2, -2, 2, 2, 2],
      rooms: [],
      portals: [],
    },
    bounds: [-2, -2, -2, 2, 2, 2],
    openings: [
      {
        polygon: [
          [-0.2, -0.2],
          [0.2, -0.2],
          [0.2, 0.2],
          [-0.2, 0.2],
        ],
        bounds: [-0.2, -0.2, 0.2, 0.2],
      },
    ],
  };
  const hidden = hiddenExteriorFoliage(
    room,
    { eye: [0, 0, 0], yaw: 0, pitch: 0, aspect: 1, fov: 90, farPlane: 100 },
    1000,
    1000,
  )!;
  expect(hidden([10, 4, -1, 12, 5, 1])).toBe(true);
  expect(hidden([10, -0.5, -1, 12, 0.5, 1])).toBe(false);
  expect(hidden([10, 1.99, -1, 10.01, 2.05, 1])).toBe(false);
  expect(hidden([1, 0, -1, 4, 2, 1])).toBe(false);
  expect(hidden([-0.01, 3, -1, 4, 4, 1])).toBe(false);
  expect(hidden([100, 4, -1, 102, 5, 1])).toBe(false);
});

test("indoor foliage preserves gaps and the retained pieces of a partially selected tile range", () => {
  const hiddenBox: Bounds = [10, 4, -1, 12, 5, 1];
  const visibleBox: Bounds = [10, -0.5, -1, 12, 0.5, 1];
  const tiles = [
    { first: 2, count: 5, bounds: hiddenBox },
    { first: 8, count: 2, bounds: visibleBox },
  ];
  const ranges = [
    { first: 0, count: 4 },
    { first: 5, count: 5 },
  ];
  const filtered = visibleIndoorFoliage(
    ranges,
    tiles,
    visibleBox,
    10,
    (bounds) => bounds === hiddenBox,
  );
  expect(filtered).toEqual([
    { first: 0, count: 2 },
    { first: 7, count: 3 },
  ]);
  expect(visibleIndoorFoliage(ranges, tiles, visibleBox, 10, () => false)).toBe(ranges);
});

test("indoor foliage keeps earlier ranges and an implicit full range until a tile is hidden", () => {
  const box: Bounds = [1, 0, 0, 2, 1, 1];
  const tiles = [{ first: 6, count: 2, bounds: box }];
  const ranges = [
    { first: 0, count: 2 },
    { first: 4, count: 6 },
  ];
  expect(visibleIndoorFoliage(undefined, tiles, box, 10, () => false)).toBeUndefined();
  expect(visibleIndoorFoliage(undefined, tiles, box, 10, () => true)).toEqual([
    { first: 0, count: 6 },
    { first: 8, count: 2 },
  ]);
  expect(visibleIndoorFoliage(ranges, tiles, box, 10, () => true)).toEqual([
    ranges[0],
    { first: 4, count: 2 },
    { first: 8, count: 2 },
  ]);
  expect(ranges[1]).toEqual({ first: 4, count: 6 });
});
