import { expect, test } from "bun:test";
import { StreetOceanDrawBatch } from "../src/explore/water/street-ocean-draw-batch";
import {
  streetOceanRenderBatch,
  streetWaterMaterial,
} from "../src/explore/water/street-water-constants";
import type { StreetWebgpuWaterPacket } from "../src/explore/webgpu/street-webgpu-water";

const sceneOrigin = [100, 200, 0] as const;

function tile(x: number): StreetWebgpuWaterPacket {
  const ocean = streetWaterMaterial.ocean;
  return {
    ocean: true,
    first: 0,
    count: 3,
    mesh: {
      id: `ocean:${x},0`,
      kind: "water",
      origin: [sceneOrigin[0] + x, sceneOrigin[1], 0],
      bounds: [0, 0, 0, 2, 2, 0],
      vertices: new Float32Array([x, 0, 0, ocean, x + 2, 0, 0, ocean, x, 2, 0, ocean]),
      indices: new Uint16Array([2, 0, 1]),
      appearance: {
        uv: new Float32Array([2, 0, 3, 0, 5, 0]),
        spans: [{ texture: null, first: 0, count: 3 }],
      },
    },
  };
}

test("ocean packing preserves relocated positions, wave depths, and index order", () => {
  const a = tile(5);
  const b = tile(20);
  const draw = new StreetOceanDrawBatch().prepare([a, b], sceneOrigin, 0);
  expect(draw?.first).toBe(0);
  expect(draw?.end).toBe(2);
  expect(draw?.packet.mesh.origin).toEqual([...sceneOrigin]);
  expect(draw?.packet.mesh.bounds).toEqual([5, 0, 0, 22, 2, 0]);
  expect(draw?.packet.mesh.vertices).toEqual(
    new Float32Array([...a.mesh.vertices, ...b.mesh.vertices]),
  );
  expect(draw?.packet.mesh.appearance?.uv).toEqual(
    new Float32Array([2, 0, 3, 0, 5, 0, 2, 0, 3, 0, 5, 0]),
  );
  expect(draw?.packet.mesh.indices).toEqual(new Uint32Array([2, 0, 1, 5, 3, 4]));
});

test("separate water states remain at their original positions", () => {
  const a = tile(0);
  const b = tile(2);
  const c = tile(4);
  const inland = { ...a, ocean: false };
  const clipped = { ...a, clip: new Float32Array([1, 2, 3]) };
  const ranged = { ...a, ranges: [{ first: 0, count: 1 }] };
  const draw = new StreetOceanDrawBatch().prepare(
    [inland, a, clipped, b, c, ranged],
    sceneOrigin,
    0,
  );
  expect(draw?.first).toBe(3);
  expect(draw?.end).toBe(5);
});

test("a changed visible tile set falls back during the rebuild interval", () => {
  const a = tile(0);
  const b = tile(2);
  const c = tile(4);
  const cache = new StreetOceanDrawBatch();
  const initial = cache.prepare([a, b], sceneOrigin, 0)!;
  expect(cache.prepare([a, b], sceneOrigin, 1)?.packet).toBe(initial.packet);
  expect(cache.prepare([a, c], sceneOrigin, 1)).toBeUndefined();
  const next = cache.prepare(
    [a, c],
    sceneOrigin,
    streetOceanRenderBatch.rebuildIntervalMilliseconds,
  );
  expect(next?.retired).toBe(initial.packet.mesh);
  expect(next?.packet.mesh.bounds).toEqual([0, 0, 0, 6, 2, 0]);
});
