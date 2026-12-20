import { expect, test } from "bun:test";
import { prepareStreetLocalGeometry } from "../src/explore/streaming/street-local-geometry";
import type { StreetChunk } from "../src/explore/assets/street-mesh";
import { streetWorldScene } from "../src/explore/world/street-world-scene";

test("only large sloping district faces are prepared and rebased with their vertices", () => {
  const shell: StreetChunk = {
    id: "district",
    kind: "skyline",
    origin: [100, 50, 0],
    bounds: [0, 0, 0, 30, 20, 18],
    vertices: new Float32Array(
      [
        [0, 0, 0, 75],
        [20, 0, 0, 75],
        [0, 20, 18, 75],
        [20, 20, 18, 75],
        [0, 0, 18, 75],
        [0, 20, 1, 75],
        [0, 1, 18, 75],
      ].flat(),
    ),
    // Vertical wall, opposite windings of the slope, short rise, short run and degenerate.
    indices: new Uint32Array([0, 1, 4, 0, 1, 2, 1, 2, 3, 0, 1, 5, 0, 1, 6, 0, 4, 0]),
    placementLod: { map: 1, ordinal: 1, level: 6, children: 4 },
  };
  expect(prepareStreetLocalGeometry(shell, shell.origin).skylineSlopes).toBeUndefined();
  shell.aggregate = true;
  shell.localGeometry = prepareStreetLocalGeometry(shell, [95, 40, 2]);
  const first = shell.localGeometry.skylineSlopes!;
  expect(first.map(({ first }) => first)).toEqual([3, 6]);
  expect(first[0].bounds).toEqual([5, 10, -2, 25, 30, 16]);
  expect(first[1].run).toBeCloseTo(20);
  const copy = structuredClone(shell);
  expect(prepareStreetLocalGeometry(copy, [95, 40, 2])).toBe(copy.localGeometry!);
  const chunk = streetWorldScene.locate.call({ origin: [90, 55, 0] }, copy);
  expect(chunk.skylineSlopes?.[0].bounds).toEqual([10, -5, 0, 30, 15, 18]);
});

test("a late shoreline transfer keeps the fine and coarse meshes in the same reference frame", () => {
  const origin = [512, 256, 0] as const;
  const fine: StreetChunk = {
    id: "ocean:shore:1,0",
    kind: "water",
    origin: [...origin],
    bounds: [0, 0, 0, 1, 1, 0],
    vertices: new Float32Array([0, 0, 0, 71, 1, 0, 0, 71, 0, 1, 0, 71]),
    indices: new Uint16Array([0, 1, 2]),
  };
  const coarse = structuredClone(fine);
  fine.coarseCoast = coarse;
  for (const m of [fine, coarse]) m.localGeometry = prepareStreetLocalGeometry(m, [370, 155, 0]);
  const view = { origin: [380, 159, 2] as const };
  streetWorldScene.locate.call(view, fine);
  expect(fine.vertices.slice(0, 4)).toEqual(new Float32Array([132, 97, -2, 71]));
  expect(fine.vertices).toEqual(coarse.vertices);
  expect(fine.localGeometry?.origin).toEqual(view.origin);
  expect(coarse.localGeometry?.origin).toEqual(view.origin);
});

test("transferring region positions preserves local terrain, texture and collision coordinates", () => {
  const mesh = {
    kind: "terrain",
    id: "patch",
    origin: [160, 30, 3],
    bounds: [-4, 0, 2, 4, 5, 6],
    vertices: new Float32Array([1, 0, 6, 9, 4, 0, 2, 8, 2, 5, 5, 7, -4, 2, 4, 6]),
    indices: new Uint32Array([2, 3, 1, 1, 0, 2]),
    collision: { vertices: new Float32Array([4, 2, 6]), indices: new Uint32Array() },
    appearance: {
      spans: [
        { first: 0, count: 3, textureBounds: [-4, 0, 2, 4, 5, 6] },
        { first: 3, count: 3, texture: "dynamic-terrain:test", textureBounds: [-4, 0, 2, 4, 5, 6] },
      ],
    },
  } as StreetChunk;
  const view = { origin: [140, 40, 2] as const };
  const direct = streetWorldScene.locate.call(view, structuredClone(mesh));
  mesh.localGeometry = prepareStreetLocalGeometry(mesh, view.origin);
  const transfer = structuredClone(mesh, { transfer: [mesh.vertices.buffer, mesh.indices.buffer] });
  expect(prepareStreetLocalGeometry(transfer, view.origin)).toBe(transfer.localGeometry);
  const prepared = streetWorldScene.locate.call(view, transfer);
  expect(prepared.mesh.origin).toEqual([160, 30, 3]);
  expect(prepared.mesh.vertices).toEqual(direct.mesh.vertices);
  expect(prepared.mesh.collision?.vertices).toEqual(new Float32Array([24, -8, 7]));
  expect(prepared.spanBounds).toEqual([
    [16, -10, 3, 24, -5, 7],
    [21, -10, 3, 24, -5, 7],
  ]);
  expect(prepared.textureBounds).toEqual(direct.textureBounds);
  expect(prepared.mesh.vertices[3]).toBe(9);
  const moved = prepareStreetLocalGeometry(transfer, [160, 30, 3]);
  expect(moved.terrainBounds?.[1]).toEqual([1, 0, 2, 4, 5, 6]);
});
