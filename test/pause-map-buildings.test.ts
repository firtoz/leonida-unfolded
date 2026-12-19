import { expect, test } from "bun:test";
import type { NativePart } from "../src/map/native-spatial";
import { pauseMapEntries, shadePauseMapEntries } from "../src/map/pause-map-buildings";
import { pauseMapBuildingPalette } from "../src/map/pause-map-constants";
import type { StreetInterior } from "../src/explore/world/street-interior";
import { CELL } from "../src/map/recover";

test("pause-map entry probes follow exterior portals and the interior placement", () => {
  const rooms: StreetInterior["rooms"] = [
    { name: 0, bounds: [0, 0, 0, 0, 0, 0], entities: [] },
    { name: 1, bounds: [0, 0, 0, 4, 4, 3], entities: [] },
    { name: 2, bounds: [0, 5, 0, 4, 8, 3], entities: [] },
  ];
  const corners: StreetInterior["portals"][number]["corners"] = [
    [0, 1, 0],
    [0, 3, 0],
    [0, 3, 2],
    [0, 1, 2],
  ];
  const definitions: StreetInterior = {
    key: 1n,
    name: 1,
    bounds: [0, 0, 0, 4, 8, 3],
    rooms,
    entities: [],
    sets: [],
    portals: [
      { from: 0, to: 1, flags: 0, corners, entities: [] },
      { from: 1, to: 2, flags: 0, corners, entities: [] },
      { from: 0, to: 2, flags: 4, corners, entities: [] },
    ],
  };
  expect(
    pauseMapEntries(definitions, { position: [10, 20, 3], rotation: [0, 0, 0, 1], scale: [1, 1] }),
  ).toEqual([
    [11, 22, 4],
    [12, 22, 3],
  ]);
});

test("pause-map coloring applies to the complete matching building and leaves adjacent and lower roofs alone", () => {
  const square = (x: number, z: number) =>
    [x, 0, z, 0, x + 4, 0, z, 0, x + 4, -4, z, 0, x, -4, z, 0].map((n) => n / CELL);
  const part: NativePart = {
    name: "buildings_std",
    vertices: new Float32Array([...square(0, 8), ...square(8, 8), ...square(0, 1)]),
    indices: new Uint32Array([0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7, 8, 9, 10, 8, 10, 11]),
    spans: [{ first: 0, count: 18 }],
    bounds: [0, -4 / CELL, 1 / CELL, 12 / CELL, 0, 8 / CELL],
  };
  const colors = new Uint8Array(part.vertices.buffer);
  for (let i = 0; i < 12; i++) colors.set([...pauseMapBuildingPalette.ordinary, 2], i * 16 + 12);
  expect(
    shadePauseMapEntries(
      [part],
      [
        [3, 1, 5],
        [100, 100, 0],
      ],
    ),
  ).toBe(1);
  for (let i = 0; i < 12; i++) {
    const expected =
      i < 4 ? pauseMapBuildingPalette.exteriorEntry : pauseMapBuildingPalette.ordinary;
    expect([...colors.subarray(i * 16 + 12, i * 16 + 16)]).toEqual([...expected, 2]);
  }
});

test("roof matching includes grid edges and keeps the first roof at equal height", () => {
  const roof = (x: number, y: number, width: number, height: number): NativePart => ({
    name: "buildings_std",
    vertices: new Float32Array(
      [x, y, height, 0, x + width, y, height, 0, x, y + width, height, 0].map((v) => v / CELL),
    ),
    indices: new Uint32Array([0, 1, 2]),
    spans: [{ first: 0, count: 3 }],
    bounds: [
      x / CELL,
      y / CELL,
      height / CELL,
      (x + width) / CELL,
      (y + width) / CELL,
      height / CELL,
    ],
  });
  const first = roof(-128, -64, 192, 5);
  const sameHeight = roof(-128, -64, 192, 5);
  const adjacent = roof(64, 0, 64, 8);
  const higher = roof(-70, -10, 48, 10);
  const parts = [first, sameHeight, adjacent, higher];
  const order: number[] = [];
  const count = shadePauseMapEntries(
    parts,
    [
      [64, 64, 0],
      [-128, -128, 0],
      [64, 0, 0],
      [-64, 0, 0],
      [-64, 0, 0],
    ],
    (part, index) => order.push(parts.indexOf(part) * 3 + index),
  );
  expect(count).toBe(3);
  expect(order).toEqual([0, 1, 2, 9, 10, 11, 6, 7, 8]);
});

test("roof probes outside the part bounds stay excluded within a shared cell", () => {
  const part: NativePart = {
    name: "buildings_std",
    vertices: new Float32Array([0, 0, 2, 0, 30, 0, 2, 0, 0, 30, 2, 0].map((v) => v / CELL)),
    indices: new Uint32Array([0, 1, 2]),
    spans: [{ first: 0, count: 3 }],
    bounds: [0, 0, 2 / CELL, 8 / CELL, 8 / CELL, 2 / CELL],
  };
  expect(shadePauseMapEntries([part], [[9, -1, 0]])).toBe(0);
  expect(shadePauseMapEntries([part], [[8, -1, 0]])).toBe(1);
});
