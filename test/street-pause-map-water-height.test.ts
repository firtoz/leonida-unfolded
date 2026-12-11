import { expect, test } from "bun:test";
import {
  clipPauseMapWaterHeight,
  samplePauseMapWaterBed,
} from "../src/explore/water/street-pause-map-water-height";
const grid = {
  samples: Uint16Array.from([8, 8, 24, 24, 8, 8, 24, 24, 8, 8, 24, 24, 8, 8, 24, 24]),
  width: 4,
  height: 4,
  west: 0,
  north: 4,
  stepX: 1,
  stepY: 1,
  datum: 0,
  metersPerUnit: 1,
};
type V = [number, number, number];
const rect = (left: number, right: number, z: number): V[] => [
  [left, 3.2, z],
  [left, 0.8, z],
  [right, 0.8, z],
  [right, 3.2, z],
];
function area(poly: V[]) {
  let result = 0;
  for (const [i, [x, y]] of poly.entries()) {
    const [u, v] = poly[(i + 1) % poly.length];
    result += x * v - y * u;
  }
  return result * 0.5;
}
test("presentation surface clips against the matching atlas height with unchanged elevation", () => {
  // Between texel centers 1.5 and 2.5, height goes from 8 to 24. Water
  // at Z=16 intersects exactly at X=2, leaving a 1×2.4 m rectangle.
  const source = rect(1, 3, 16);
  const result = clipPauseMapWaterHeight(source, grid);
  expect(result.reduce((sum, p) => sum + area(p), 0)).toBeCloseTo(2.4, 7);
  expect(result.flat().every((p) => p[0] <= 2 && p[2] === 16)).toBe(true);
  const allWet = rect(0.75, 1.25, 16);
  expect(clipPauseMapWaterHeight(allWet, grid)).toEqual([allWet]);
  expect(clipPauseMapWaterHeight(rect(2.6, 3.0, 16), grid)).toEqual([]);
  const outside = rect(-1, 3, 16);
  expect(clipPauseMapWaterHeight(outside, grid)).toEqual([outside]);
});

test("water bed depths follow the two terrain planes across the atlas diagonal", () => {
  const beds = {
    ...grid,
    samples: Uint16Array.of(10, 30, 50, 110),
    width: 2,
    height: 2,
    datum: 10,
    metersPerUnit: 0.25,
  };
  expect(samplePauseMapWaterBed(beds, 0.75, 3.25)).toBe(3.75);
  expect(samplePauseMapWaterBed(beds, 1.25, 2.75)).toBe(16.25);
  expect(samplePauseMapWaterBed(beds, 1.25, 3.25)).toBe(6.25);
  expect(samplePauseMapWaterBed(beds, 0.49, 3.25)).toBeUndefined();
});
