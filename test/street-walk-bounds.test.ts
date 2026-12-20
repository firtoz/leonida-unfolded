import { expect, test } from "bun:test";
import type { StreetChunk } from "../src/explore/assets/street-mesh";
import { StreetWorld } from "../src/explore/world/street-world";

function plane(id: string, x: number, z: number, wall = false): StreetChunk {
  const right = wall ? x : x + 6;
  const top = wall ? z + 2 : z;
  const vertices = [x, -1, z, 0, right, -1, top, 0, x, 1, z, 0, right, 1, top, 0];
  return {
    id,
    kind: wall ? "structure" : "terrain",
    origin: [0, 0, 0],
    bounds: [x, -1, z, right, 1, top],
    indices: new Uint32Array([0, 1, 2, 2, 1, 3]),
    vertices: new Float32Array(vertices),
  };
}

test("walk probes follow replaced surfaces across the loaded scene", () => {
  const world = new StreetWorld(
    null,
    [0, 0, 0],
    () => {},
    () => {},
  );
  world.install(null, [plane("west", -31, 1), plane("east", 24, 3), plane("roof", 24, 5)]);
  expect(world.floor(-28, 0, 1)).toBe(1);
  expect(world.floor(27, 0, 3)).toBe(3);
  expect(world.ceiling(27, 0, 4, 5)).toBe(5);
  expect(world.floorBelow(30, 1, 4)).toBe(3);
  world.install(null, [plane("east", 24, 3.25)]);
  expect(world.stepFloor(27, 0, 27.1, 0.1, 3)).toBe(3.25);
  world.install(["west", "roof"], []);
  expect(world.floorBelow(27, 0, 4)).toBeNull();
  expect(world.floor(-31, -1, 1)).toBe(1);
});

test("obstructions along a long movement segment block it in either direction", () => {
  const world = new StreetWorld(
    null,
    [0, 0, 0],
    () => {},
    () => {},
  );
  world.install(null, [plane("floor", -2, 0), plane("wall", 14, 0, true)]);
  expect(world.floor(0, 0)).toBe(0);
  expect(world.blocked(0, 0, 1, 0, 0)).toBeFalse();
  expect(world.blocked(0, 0, 26, 0, 0)).toBeTrue();
  expect(world.blocked(26, 0, 0, 0, 0)).toBeTrue();
  expect(world.blocked(0, 2, 26, 2, 0)).toBeFalse();
  world.install(["floor"], []);
  expect(world.blocked(0, 0, 26, 0, 0)).toBeFalse();
});

test("large triangles remain available when the collision window moves", () => {
  const world = new StreetWorld(
    null,
    [0, 0, 0],
    () => {},
    () => {},
  );
  const mesh = plane("ground", 0, 0);
  mesh.bounds = [0, 0, 0, 160, 160, 1];
  mesh.vertices = new Float32Array([
    0, 0, 0, 0, 160, 0, 0, 0, 0, 160, 0, 0, 1, 1, 1, 0, 5, 1, 1, 0, 1, 5, 1, 0,
  ]);
  mesh.indices = new Uint32Array([0, 1, 2, 3, 4, 5]);
  world.install(null, [mesh]);
  expect(world.floor(2, 2)).toBe(1);
  expect(world.floorBelow(2, 2, 0.5)).toBe(0);
  expect(world.floor(45, 40)).toBe(0);
  expect(world.floor(137, 125)).toBeNull();
  expect(world.floor(2, 2)).toBe(1);
});

test("a new surface can fill a cached gap without displacing a roof or blocking a step", () => {
  const world = new StreetWorld(
    null,
    [0, 0, 0],
    () => {},
    () => {},
  );
  world.install(null, [plane("roof", -3, 4)]);
  expect(world.floorBelow(0, 0, 1)).toBeNull();
  world.install(null, [plane("floor", -3, 1)]);
  expect(world.floorBelow(0, 0, 1)).toBe(1);
  expect(world.ceiling(0, 0, 1.1, 5)).toBe(4);
  expect(world.blocked(0, 0, -0.2, 0, 1)).toBeFalse();
  world.install(null, [plane("gate", -0.1, 1, true)]);
  expect(world.blocked(0, 0, -0.2, 0, 1)).toBeTrue();
  world.install(["floor", "roof"], []);
  expect(world.blocked(-0.2, 0, 0, 0, 1)).toBeFalse();
});

test("walk probes reuse only faces inside the local window and keep boundary contacts", () => {
  const world = new StreetWorld(
    null,
    [0, 0, 0],
    () => {},
    () => {},
  );
  const tile = plane("ground", -6, 0);
  tile.vertices = new Float32Array([...tile.vertices, ...plane("other", 3, 2).vertices]);
  tile.indices = new Uint32Array([0, 1, 2, 2, 1, 3, 4, 5, 6, 6, 5, 7]);
  tile.bounds = [-6, -1, 0, 9, 1, 2];
  world.install(null, [tile]);
  const chunk = world.chunks.get(tile.id)!;
  const west = world.collision.faces(chunk, -2, 0);
  expect(west).toHaveLength(2);
  expect(world.collision.faces(chunk, -2.4, 0)).toBe(west);
  expect(world.floor(0, 1)).toBe(0);
  expect(world.floor(1.5, 0)).toBeNull();
  expect(world.floor(3, -1)).toBe(2);
  expect(world.floor(-6, -1)).toBe(0);
  expect(world.collision.faces(chunk, -6, 0, 9, 0)).toHaveLength(4);
});
