import { expect, test } from "bun:test";
import type { InstanceTile } from "../src/explore/assets/street-mesh";
import { streetWebgpuCanopyResidency } from "../src/explore/webgpu/street-webgpu-constants";
import { hasStreetCanopyDetail } from "../src/explore/world/street-canopy-detail.hot";

const r = streetWebgpuCanopyResidency.detailRangeMeters;
const tile = (first: number, x: number, y = 0, z = 0): InstanceTile => ({
  first,
  count: 3,
  bounds: [x, y, z, x + 1, y + 1, z + 1],
});

test("canopy detail follows camera motion across the whole cached neighborhood", () => {
  const tiles = [tile(10, 2 * r - 1, r, r), tile(20, 2 * r + 1, r, r), tile(30, 8 * r)];
  const chunk = { tiles, bounds: tiles[0].bounds };
  const visible = (x: number, y: number, z: number, first: number) =>
    hasStreetCanopyDetail(chunk, [{ first, count: 1 }], [x, y, z], () => true);
  expect(visible(0, 0, 0, 10)).toBe(false);
  expect(visible(r, r, r, 10)).toBe(true);
  expect(visible(r, r, r, 20)).toBe(false);
  expect(visible(r + 1, r, r, 20)).toBe(false);
  expect(visible(r + 2, r, r, 20)).toBe(true);
  expect(visible(8 * r, 0, 0, 30)).toBe(true);
  expect(visible(0, 0, 0, 30)).toBe(false);
});

test("camera projection and selected canopy ranges stay live while the eye is still", () => {
  const tiles = [tile(6, 1), tile(0, 2), tile(3, 3)];
  const chunk = { tiles, bounds: tiles[0].bounds };
  const visible = (first: number, count: number, index: number) =>
    hasStreetCanopyDetail(chunk, [{ first, count }], [0, 0, 0], (b) => b === tiles[index].bounds);
  expect(visible(0, 3, 2)).toBe(false);
  expect(visible(0, 4, 2)).toBe(true);
  expect(visible(0, 4, 0)).toBe(false);
  expect(visible(6, 1, 2)).toBe(false);
  expect(visible(5, 1, 2)).toBe(true);
  expect(hasStreetCanopyDetail(chunk, [], [0, 0, 0], () => true)).toBe(false);
  expect(hasStreetCanopyDetail(chunk, undefined, [0, 0, 0], () => true)).toBe(true);
});

test("untiled canopies and replacement batches test their own bounds", () => {
  const bounds = tile(0, r).bounds;
  expect(hasStreetCanopyDetail({ bounds }, undefined, [0, 0, 0], () => true)).toBe(false);
  expect(hasStreetCanopyDetail({ bounds }, undefined, [1, 0, 0], () => true)).toBe(true);
  expect(hasStreetCanopyDetail({ bounds }, undefined, [1, 0, 0], () => false)).toBe(false);
  const chunk = { bounds, tiles: [tile(0, 5 * r), tile(3, 6 * r)] };
  expect(hasStreetCanopyDetail(chunk, undefined, [0, 0, 0], () => true)).toBe(false);
  chunk.tiles = [tile(0, 7 * r), tile(3, 2)];
  expect(hasStreetCanopyDetail(chunk, undefined, [0, 0, 0], () => true)).toBe(true);
});
