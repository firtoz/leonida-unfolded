import { expect, test } from "bun:test";
import { emptyBounds, extendBounds, type Bounds } from "../src/map/native-spatial";
import type { StreetChunk } from "../src/explore/assets/street-mesh";
import { streetFocusPriority, streetFrustum } from "../src/explore/streaming/street-priority";
import { streetAffineInstanceLayout } from "../src/explore/world/street-instance-layout";
import { StreetWorld } from "../src/explore/world/street-world";
import { vegetationDistance } from "../src/explore/foliage/street-vegetation";

function packed(id: string, offset: number): StreetChunk {
  const tiles = Array.from({ length: 97 }, (_, i) => {
    const x = (((i * 7) % 11) - 5) * 180 + offset;
    const y = (Math.floor(i / 11) - 4) * 170;
    const bounds: Bounds = [x, y, 0, x + 35, y + 25, 22];
    return { first: i * 2, count: 2, bounds };
  });
  return {
    id,
    kind: "foliage",
    origin: [0, 0, 0],
    bounds: [-1100, -900, 0, 1100, 900, 22],
    vegetation: 975,
    packedSlodCenter: [0, 0, 0],
    textureDemand: { canopy: [id] },
    instances: {
      tiles,
      poses: new Float32Array(streetAffineInstanceLayout.strideFloats * 2 * tiles.length),
      affine: true,
    },
    vertices: new Float32Array(),
    indices: new Uint16Array(),
  };
}

test("packed foliage cells preserve exact draw ranges and independent texture priorities", () => {
  const world = new StreetWorld(
    null,
    [64, -96, 7],
    () => {},
    () => {},
  );
  Object.defineProperty(world, "usesNativeRenderer", { value: true });
  world.install(null, [packed("a", -20), packed("b", 90), packed("c", 40)]);
  for (let i = 0; i < 28; i++) {
    if (i === 14) world.install(null, [packed("b", -110)]);
    const batches = [...world.chunks.values()];
    const camera = {
      yaw: (i * Math.PI) / 14,
      pitch: 0.22 * Math.sin(i),
      aspect: 1.6,
      fov: 55,
      farPlane: 560,
      eye: [Math.cos(i / 4) * 225, Math.sin(i / 5) * 360, 12] as const,
    };
    const plan = world.visibleChunks(camera, streetFrustum(camera), true);
    const draw = streetFrustum(camera, 1, camera.farPlane);
    const preload = streetFrustum(camera, 1.18);
    const focus = streetFocusPriority(camera);
    const priorities = batches.map((chunk) => {
      const expected: { first: number; count: number }[] = [];
      const [x, y] = camera.eye;
      let best = Infinity;
      for (const { first, count, bounds } of chunk.tiles!) {
        if (preload(bounds, chunk.horizon)) best = Math.min(best, focus(bounds));
        if (
          !draw(bounds, chunk.horizon) ||
          vegetationDistance(x, y, bounds[0], bounds[1], bounds[3], bounds[4]) > chunk.horizon
        )
          continue;
        const prior = expected.at(-1);
        if (prior && prior.first + prior.count === first) prior.count += count;
        else expected.push({ first, count });
      }
      expect(plan.instanceRanges.get(chunk) ?? []).toEqual(expected);
      return {
        id: chunk.mesh.id,
        priority: Math.fround(Number.isFinite(best) ? best : focus(chunk.bounds)),
      };
    });
    world.prepareTextures(batches, camera, preload, [], true);
    priorities.sort((a, b) => a.priority - b.priority || a.id.localeCompare(b.id));
    expect([...world.canopyWanted]).toEqual(priorities.map((p) => p.id));
  }
  world.install(["a"], [], undefined, "vegetation");
  expect(world.packedTileCells.size).toBeGreaterThan(0);
  world.install([], [], undefined, "vegetation");
  expect(world.packedTileCells.size).toBe(0);
});

test("packed texture focus follows new tile bounds at rest and a moving camera", () => {
  const world = new StreetWorld(
    null,
    [0, 0, 0],
    () => {},
    () => {},
  );
  Object.defineProperty(world, "usesNativeRenderer", { value: true });
  function batch(id: string, points: [number, number][]) {
    const mesh = packed(id, 0);
    const instances = mesh.instances!;
    instances.poses = new Float32Array(points.length * streetAffineInstanceLayout.strideFloats);
    instances.tiles = points.map(([x, y], first) => ({
      first,
      count: 1,
      bounds: [x, y, 0, x + 1, y + 1, 1],
    }));
    mesh.bounds = emptyBounds();
    for (const tile of instances.tiles) extendBounds(mesh.bounds, tile.bounds);
    return mesh;
  }
  const view = {
    yaw: 0,
    pitch: 0,
    aspect: 1.5,
    fov: 70,
    eye: [0, 0, 0] as const,
  };
  const plan = (x: number, moving: boolean) => {
    const camera = { ...view, eye: [x, 0, 0] as const };
    world.prepareTextures(
      [...world.chunks.values()],
      camera,
      streetFrustum(camera, 1.18),
      [],
      moving,
    );
  };
  world.install(null, [batch("edge", [[80, 58]])]);
  plan(0, false);
  const [cell] = world.packedTileCells.values();
  const priority = cell.minimumPriority;
  world.install(null, [
    batch("pair", [
      [90, 0],
      [80, 0],
    ]),
    batch("middle", [[85, 0]]),
  ]);
  plan(0, false);
  const pair = world.chunks.get("pair")!;
  expect(pair.packedTileCells![1]).toBe(cell);
  expect(cell.minimumPriority).toBeLessThan(priority);
  expect(pair.focusTile).toBe(pair.tiles![1]);
  expect([...world.canopyWanted].slice(0, 2)).toEqual(["pair", "middle"]);
  plan(83, true);
  expect(pair.focusTile).toBe(pair.tiles![0]);
  expect([...world.canopyWanted].slice(0, 2)).toEqual(["middle", "pair"]);
  plan(0, true);
  expect(pair.focusTile).toBe(pair.tiles![1]);
  expect([...world.canopyWanted].slice(0, 2)).toEqual(["pair", "middle"]);
});

test("packed tiles preserve gaps, depth boundaries and fallback child order", () => {
  const world = new StreetWorld(
    null,
    [0, 0, 0],
    () => {},
    () => {},
  );
  const tile = (first: number, x: number) => {
    const bounds: Bounds = [x, 0, 0, x + 4, 1, 10];
    return { first, count: 1, bounds };
  };
  const parent = packed("fallback", 0);
  parent.bounds = [128, 0, 0, 517, 1, 10];
  parent.vegetation = 512;
  parent.vegetationLod = {
    key: parent.id,
    count: 9,
    level: 1,
    fallback: true,
    instanceSlots: true,
  };
  parent.instances!.poses = new Float32Array(streetAffineInstanceLayout.strideFloats * 9);
  parent.instances!.tiles = [
    tile(0, 128),
    tile(1, 140),
    tile(4, 170),
    tile(5, 256),
    tile(6, 256.0000001),
    tile(7, 512),
    tile(8, 512.0000001),
  ];
  function child(id: string, parentInstance: number, x: number) {
    const mesh = packed(id, 0);
    const placed = tile(0, x);
    mesh.bounds = placed.bounds;
    mesh.instances!.poses = new Float32Array(streetAffineInstanceLayout.strideFloats);
    mesh.instances!.tiles = [placed];
    mesh.vegetationLod = { key: id, parent: parent.id, parentInstance, level: 0, count: 1 };
    return mesh;
  }
  world.install(null, [parent, child("b", 6, 256.0000001), child("a", 5, 256)]);
  const batch = world.chunks.get(parent.id)!;
  function inspect(farPlane: number) {
    const camera = { eye: [0, 0, 5] as const, yaw: 0, pitch: 0, aspect: 1, farPlane };
    const plan = world.visibleChunks(camera, streetFrustum(camera), true);
    return [
      plan.instanceRanges.get(batch),
      plan.replacements.get(batch)?.map(({ mesh }) => mesh.id),
    ];
  }
  expect(inspect(256)).toEqual([
    [
      { first: 0, count: 2 },
      { first: 4, count: 2 },
    ],
    ["a"],
  ]);
  expect(inspect(600)).toEqual([
    [
      { first: 0, count: 2 },
      { first: 4, count: 4 },
    ],
    ["b", "a"],
  ]);
  expect(inspect(128)).toEqual([[{ first: 0, count: 1 }], undefined]);
});
