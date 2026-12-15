import { expect, test } from "bun:test";
import { StreetWaterPackets } from "../src/explore/water/street-water-packets.hot";
import { waterHeightCoverageKey } from "../src/explore/water/street-inland-water";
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

test("ocean batch reuse checks the world origin independently of the retained list", () => {
  const cache = new StreetOceanDrawBatch();
  const packets = [tile(0), tile(2)];
  const old = cache.prepare(packets, sceneOrigin, 0)!;
  const moved = [101, 200, 0] as const;
  expect(cache.prepare(packets, moved, 1)).toBeUndefined();
  const next = cache.prepare(packets, moved, streetOceanRenderBatch.rebuildIntervalMilliseconds)!;
  expect(next.retired).toBe(old.packet.mesh);
  expect(next.packet.mesh.origin).toEqual([...moved]);
  expect(next.packet.mesh.bounds).toEqual([-1, 0, 0, 3, 2, 0]);
  expect(cache.prepare(packets, moved, 1000)?.retired).toBeUndefined();
});

function surface(x: number, ocean: boolean) {
  const { mesh, first, count } = tile(x);
  if (!ocean) mesh.id = "inland:" + x;
  return { mesh, first, count, ocean, bounds: mesh.bounds, coveredByOpaqueDepth: false };
}

test("water packets retain a stable partition and follow depth, portals, owners and selection", () => {
  const list = new StreetWaterPackets();
  const textures = new Map();
  const a = surface(0, true),
    b = surface(2, false),
    c = surface(4, true),
    d = surface(6, false);
  const owner = { ...d, nativeWaterOwners: [b.mesh] };
  const first = list.prepare([a, b, c, owner], true, true, textures);
  expect(first.map((p) => p.mesh)).toEqual([b.mesh, d.mesh, a.mesh, c.mesh]);
  expect(
    list.prepare([a, b, c, { ...owner, nativeWaterOwners: [b.mesh] }], true, true, textures),
  ).toBe(first);
  const dropped = list.prepare(
    [a, { ...b, coveredByOpaqueDepth: true }, c, d],
    true,
    true,
    textures,
  );
  expect(dropped.map((p) => p.mesh)).toEqual([d.mesh, a.mesh, c.mesh]);
  expect(dropped[0].ownership).toBeUndefined();
  const clip = new Float32Array(4),
    ranges = [{ first: 1, count: 2 }];
  const restored = list.prepare(
    [c, { ...b, coveredByOpaqueDepth: true, clip, ranges }, a, d],
    false,
    true,
    textures,
  );
  expect(restored.map((p) => p.mesh)).toEqual([b.mesh, d.mesh, c.mesh, a.mesh]);
  expect(restored[0].clip).toBe(clip);
  expect(restored[0].ranges).toBe(ranges);
  expect(list.prepare([], true, true, textures)).toEqual([]);
});

test("inland coverage arrival and retirement replan otherwise stationary packets", () => {
  const list = new StreetWaterPackets();
  const textures = new Map();
  const draw = surface(0, false);
  draw.mesh.indices = new Uint16Array([0, 1, 2, 1, 2, 0]);
  draw.count = 6;
  const unused = { enabled: false, texture: null };
  const part = {
    first: 0,
    count: 3,
    hasHeightUV: true as const,
    maps: { height: { enabled: true, texture: "lake" }, flow: unused, surface: unused },
  };
  draw.mesh.inlandWater = { uv: new Float32Array(6), parts: [part, { first: 3, count: 3 }] };
  const key = waterHeightCoverageKey(part)!;
  const before = list.prepare([draw], false, true, textures);
  expect(before.length).toBe(1);
  const handle = { webgl: null };
  textures.set(key, handle);
  const arrived = list.prepare([draw], false, true, textures);
  expect(arrived.map((p) => p.first)).toEqual([0, 3]);
  expect(arrived[0].coverage).toBe(handle);
  textures.set("other", { webgl: null });
  expect(list.prepare([draw], false, true, textures)).toBe(arrived);
  expect(list.prepare([draw], false, false, textures).length).toBe(1);
  textures.delete(key);
  expect(list.prepare([draw], false, true, textures)).toEqual(before);
});

test("authored material boundaries survive with height coverage disabled", () => {
  const list = new StreetWaterPackets();
  const draw = surface(0, false);
  const unused = { enabled: false, texture: null };
  const maps = { flow: unused, height: unused, surface: unused, archiveMedium: true as const };
  draw.mesh.indices = new Uint16Array([0, 1, 2, 1, 2, 0]);
  draw.count = 6;
  draw.mesh.inlandWater = {
    parts: [
      { first: 0, count: 3, maps },
      { first: 3, count: 3 },
    ],
  };
  const packets = list.prepare([draw], false, false, new Map());
  expect(packets.map((p) => [p.first, p.archiveMedium])).toEqual([
    [0, true],
    [3, false],
  ]);
  const portal = list.prepare([{ ...draw, clip: new Float32Array(4) }], false, false, new Map());
  expect(portal).toHaveLength(1);
  expect(portal[0].count).toBe(6);
});
