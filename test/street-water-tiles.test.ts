import { expect, test } from "bun:test";
import { zlibSync } from "fflate";
import type { Archive } from "../src/archives/archive.disk";
import { mapBytes, type StreetWaterTileIndex } from "../src/explore/water/street-water-tiles";
import { loadStreetWaterTileRegion } from "../src/explore/water/street-water-tiles.disk";

function source() {
  const data = new Uint8Array(2 * mapBytes).fill(11);
  data.fill(23, mapBytes);
  const compressed = zlibSync(data);
  let reads = 0,
    fail = false;
  const archive = {
    file: { size: 1 << 20 },
    async read() {
      reads++;
      return fail ? new Uint8Array(1) : compressed;
    },
  } as unknown as Archive;
  return {
    archive,
    reads: () => reads,
    corrupt: (value: boolean) => {
      fail = value;
    },
  };
}

test("adjacent water regions share decoded tiles but not transferred output bytes", async () => {
  const index: StreetWaterTileIndex = {
    bounds: [0, 5, 6, 5],
    tileSize: 1,
    offsets: Float64Array.from({ length: 30 }, (_, i) => i + 1),
  };
  const a = source();
  const load = (x: number) => loadStreetWaterTileRegion(a.archive, index, [x, 2], () => true);
  const first = (await load(2))!;
  expect(a.reads()).toBe(25);
  structuredClone(first, {
    transfer: [first.extinction.bytes.buffer, first.scattering.bytes.buffer],
  });
  const moved = (await load(3))!;
  expect(a.reads()).toBe(30);
  expect(moved.extinction.bytes.every((v) => v === 11)).toBeTrue();
  expect(moved.scattering.bytes.every((v) => v === 23)).toBeTrue();
  const b = source();
  await loadStreetWaterTileRegion(b.archive, index, [3, 2], () => true);
  expect(b.reads()).toBe(25);
});

test("water tile failures retry and opposite channel orders stay separate", async () => {
  const { archive, corrupt, reads } = source();
  const index: StreetWaterTileIndex = {
    bounds: [0, 1, 1, 1],
    tileSize: 1,
    offsets: Float64Array.of(2),
  };
  const load = () => loadStreetWaterTileRegion(archive, index, [0, 0], () => true);
  corrupt(true);
  expect(await load()).toBeUndefined();
  corrupt(false);
  const first = (await load())!;
  const at = first.extinction.bytes.findIndex((byte) => byte !== 0);
  expect(first.extinction.bytes[at]).toBe(11);
  index.offsets[0] = -2;
  const next = (await load())!;
  expect(next.extinction.bytes[at]).toBe(23);
  expect(next.scattering.bytes[at]).toBe(11);
  expect(reads()).toBe(3);
  expect(await loadStreetWaterTileRegion(archive, index, [0, 0], () => false)).toBeUndefined();
});

test("water tile reuse keeps only the two most recently visited regions", async () => {
  const { archive, reads } = source();
  const index: StreetWaterTileIndex = {
    bounds: [0, 5, 15, 5],
    tileSize: 1,
    offsets: Float64Array.from({ length: 75 }, (_, i) => i + 1),
  };
  const load = (x: number) => loadStreetWaterTileRegion(archive, index, [x, 2], () => true);
  await load(2);
  await load(7);
  await load(2);
  expect(reads()).toBe(50);
  await load(12);
  await load(2);
  expect(reads()).toBe(75);
  await load(7);
  expect(reads()).toBe(100);
});
