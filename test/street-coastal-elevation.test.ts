import { expect, test } from "bun:test";
import {
  oceanConnectedSamples,
  refineCoastalElevation,
} from "../src/explore/water/street-coastal-elevation";

test("the coastal height grid opens sea-connected channels and preserves inland terrain", () => {
  const width = 7,
    height = 7;
  const index = (x: number, y: number) => y * width + x;
  const original = new Uint16Array(width * height).fill(120);
  const coastal = new Uint16Array(width * height).fill(135);
  for (let y = 0; y < height; y++) {
    original[index(0, y)] = 80;
    coastal[index(0, y)] = 81;
  }
  coastal[index(1, 2)] = 92;
  coastal[index(2, 2)] = 95;
  coastal[index(5, 4)] = 92;
  coastal[index(0, 4)] = 220;
  const grid = {
    width,
    height,
    west: 0,
    north: 7,
    stepX: 1,
    stepY: 1,
    datum: 100,
    metersPerUnit: 0.1,
  };
  const result = refineCoastalElevation(
    { ...grid, samples: original },
    { ...grid, samples: coastal },
    0.15,
  );
  const ocean = oceanConnectedSamples(result, width, height, 98.5);
  expect(result[index(1, 2)]).toBe(92);
  expect(ocean[index(2, 2)]).toBe(1);
  expect(result[index(5, 4)]).toBe(120);
  expect(ocean[index(5, 4)]).toBe(0);
  expect(result[index(1, 1)]).toBe(120);
  expect(result[index(4, 4)]).toBe(120);
  expect(result[index(0, 4)]).toBe(grid.datum);
  expect(ocean[index(0, 4)]).toBe(0);
  expect(original[index(1, 2)]).toBe(120);
});
