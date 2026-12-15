import { expect, test } from "bun:test";
import type { InstanceTile } from "../src/explore/assets/street-mesh";
import { streetFrustum } from "../src/explore/streaming/street-priority";
import { streetWebgpuCanopyResidency } from "../src/explore/webgpu/street-webgpu-constants";
import { hasStreetCanopyDetail } from "../src/explore/world/street-canopy-detail.hot";
import type { Chunk } from "../src/explore/world/street-world-types";
import { StreetCanopyTiles } from "../src/explore/world/street-world-visibility.hot";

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

test("nearby packed atlas detail agrees with the full visibility ranges", () => {
  const tiles = [tile(0, -8), tile(3, 8), tile(6, 8, 6), tile(9, 12, 0), tile(12, r)];
  const chunk = {
    tiles,
    bounds: [-8, 0, 0, r + 1, 7, 1],
    packedCanopy: { instances: 15 },
    visibilityTiles: new Float64Array(
      tiles.flatMap(({ bounds, first, count }) => [...bounds, first, count]),
    ),
    fullTileRange: { bounds: [-8, 0, 0, r + 1, 7, 1], ranges: [{ first: 0, count: 15 }] },
  } as Chunk;
  const eye = [0, 0, 0] as const;
  for (const [far, horizon, radius, yaw, fov] of [
    [50, 50, 50, 0, 90],
    [50, 50, 50, Math.PI, 90],
    [8, 50, 50, 0, 90],
    [50, 8, 50, 0, 90],
    [50, 50, 10, 0, 90],
    [50, 50, 9.99, 0, 90],
    [50, 50, 50, 0, 30],
  ]) {
    const frustum = streetFrustum({ eye, aspect: 1, yaw, pitch: 0, fov }, 1, far);
    const selected = new StreetCanopyTiles(chunk, { x: 0, y: 0, frustum }, horizon, radius);
    for (const { bounds } of tiles) {
      const sparse = hasStreetCanopyDetail(chunk, selected, eye, (b) => b === bounds);
      const direct = hasStreetCanopyDetail(chunk, selected.ranges(), eye, (b) => b === bounds);
      expect(sparse).toBe(direct);
    }
  }
});

test("parent detail uses its regular frustum and the current uncovered ordinals", () => {
  const tiles = [tile(0, 8), tile(3, 20)];
  const ordinals = new Uint16Array([2, 4, 0, 1, 5, 3]);
  const chunk = {
    tiles,
    mesh: { instances: { ordinals } },
    bounds: [8, 0, 0, 21, 1, 1],
    parentCanopy: { instances: 6, witness: 0, poseByOrdinal: new Uint32Array([3, 4, 1, 6, 2, 5]) },
    visibilityTiles: new Float64Array(
      tiles.flatMap(({ bounds, first, count }) => [...bounds, first, count]),
    ),
  } as Chunk;
  const eye = [0, 0, 0] as const;
  const camera = { eye, aspect: 1, yaw: 0, pitch: 0 };
  const view = { x: 0, y: 0, frustum: streetFrustum(camera, 1, 2), regular: streetFrustum(camera) };
  const base = new StreetCanopyTiles(chunk, view, 50, 50);
  for (const covered of [new Set([0, 2]), new Set([0, 2, 4]), new Set([5, 3, 1])]) {
    const selected = base.excluding(covered)!;
    for (const { bounds } of tiles) {
      const sparse = hasStreetCanopyDetail(chunk, selected, eye, (b) => b === bounds);
      const direct = hasStreetCanopyDetail(chunk, selected.ranges(), eye, (b) => b === bounds);
      expect(sparse).toBe(direct);
    }
  }
  expect(base.excluding(new Set(ordinals))).toBeUndefined();
  expect(hasStreetCanopyDetail(chunk, base, eye, () => true)).toBe(true);
});

test("only projected nearby candidates consult the visibility mask", () => {
  const tiles = [tile(0, 4 * r), tile(3, r), tile(6, 12), tile(9, 1), tile(12, 2), tile(15, 3)];
  const query: number[] = [];
  const visible = hasStreetCanopyDetail(
    { tiles, bounds: [1, 0, 0, 4 * r + 1, 1, 1] },
    {
      includesTile({ first }) {
        query.push(first);
        return first === 12;
      },
    },
    [0, 0, 0],
    (bounds) => bounds !== tiles[2].bounds,
  );
  expect(visible).toBe(true);
  expect(query).toEqual([9, 12]);
});
